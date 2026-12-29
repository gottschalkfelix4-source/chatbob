"""Outbound boundary shared by models, search, voice, indexing and tools."""

import asyncio
import ipaddress
import re
import socket
import ssl
import weakref
from contextlib import asynccontextmanager
from urllib.parse import urlsplit, urlunsplit

import aiohttp
from aiohttp.abc import AbstractResolver
from fastapi import HTTPException

from .db import check
from .ops_metrics import outbound

# One FIFO per hostname for the whole ASGI event loop, independent of key/profile/port.
# A single worker is intentional. Check access again after waiting.
_queues = weakref.WeakKeyDictionary()
BLOCKED = {
    0,
    22,
    23,
    25,
    53,
    110,
    135,
    137,
    139,
    143,
    389,
    445,
    465,
    587,
    631,
    636,
    993,
    995,
    1433,
    1521,
    2049,
    2375,
    2376,
    2379,
    2380,
    3306,
    3389,
    5432,
    5900,
    5985,
    5986,
    6379,
    6443,
    8001,
    9001,
    9200,
    10250,
    11211,
    27017,
}
LAN = tuple(
    ipaddress.ip_network(v)
    for v in ("127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "::1/128", "fc00::/7")
)
DENY = (
    "localhost.localdomain",
    "metadata.google.internal",
    "metadata",
    "instance-data",
    "kubernetes.default.svc",
)
STATUS = {
    400: "Anfrage abgelehnt · Parameter und Kontext prüfen",
    401: "Zugangsdaten ungültig · Schlüssel in Verbindungen prüfen",
    403: "Anbieter verweigert Zugriff",
    404: "Route oder Modell unbekannt",
    405: "Methode nicht unterstützt",
    408: "Zeitüberschreitung",
    413: "Kontext oder Datei zu groß",
    422: "Anbieter erwartet andere Parameter",
    429: "Kapazitätsgrenze erreicht · später erneut versuchen",
    502: "Gateway nicht erreichbar",
    503: "Dienst derzeit nicht verfügbar",
    504: "Zeitüberschreitung",
}
ROUTES = {
    "chat": {"models": "models", "chat": "chat/completions"},
    "responses": {"models": "models", "chat": "responses"},
    "ollama": {"models": "tags", "chat": "chat"},
    "anthropic": {"models": "models", "chat": "messages"},
    "google": {"models": "models", "chat": "models/{model}:streamGenerateContent"},
    "common": {
        "realtime": "realtime",
        "stt": "audio/transcriptions",
        "tts": "audio/speech",
        "embedding": "embeddings",
        "rerank": "rerank",
        "image": "images/generations",
        "video": "videos",
        "audio": "audio/generations",
        "editImage": "images/edits",
    },
}


def parts(url):
    try:
        check(
            isinstance(url, str) and 0 < len(url) <= 2048 and not re.search(r"[\s\\#@]|[\x00-\x1f]", url),
            "Ungültige Adresse",
            422,
        )
        u = urlsplit(url)
        host = (u.hostname or "").rstrip(".").encode("idna").decode().lower()
        check(
            host
            and not u.username
            and not u.password
            and u.scheme in ("https", "http")
            and not u.fragment
            and not re.search("[^0-9a-z.:-]", host)
            and host not in DENY
            and not host.endswith((".internal.google", "metadata.google.internal")),
            "Ziel nicht zulässig",
            422,
        )
        port = u.port if u.port is not None else (443 if u.scheme == "https" else 80)
        check(port not in BLOCKED, "Port nicht zulässig", 422)
        return u, host, port
    except (UnicodeError, ValueError):
        raise HTTPException(422, "Ungültige Adresse") from None


def normalize(url):
    u, host, port = parts(url.strip())
    check(
        not u.query
        and "%" not in u.path
        and not any(x in (".", "..") for x in u.path.split("/"))
        and re.fullmatch(r"/?[\w./:~-]*", u.path),
        "Nur Basis-URL ohne Anmeldedaten oder Abfrage",
        422,
    )
    base = "[" + host + "]" if ":" in host else host
    if u.port:
        base += ":" + str(port)
    return urlunsplit((u.scheme, base, u.path.rstrip("/"), "", ""))


def route(cfg, action, model=""):
    from urllib.parse import quote

    base = normalize(cfg["url"])
    protocol = cfg.get("protocol", "chat")
    custom = cfg.get("routes", {}).get(action)
    if custom:
        check(
            re.fullmatch(r"[\w./:{}-]+", custom) and ".." not in custom and "//" not in custom,
            "Route prüfen",
            422,
        )
        return base + "/" + custom.strip("/").replace("{model}", quote(model, safe=""))
    if action in ("search", "tool", "page", "social", "connector"):
        return base
    suffix = ROUTES.get(protocol, {}).get(action, ROUTES["common"].get(action))
    check(suffix, "Route nicht konfiguriert", 422)
    version = "api" if protocol == "ollama" else "v1beta" if protocol == "google" else "v1"
    if not re.search(r"/(v\d+(?:[a-z0-9.]+)?|api)$", base, re.IGNORECASE):
        base += "/" + version
    return base + "/" + suffix.replace("{model}", quote(model, safe=""))


def permitted(ip, internal):
    addr = ipaddress.ip_address(ip.split("%")[0])
    if getattr(addr, "ipv4_mapped", None):
        addr = addr.ipv4_mapped
    if (
        addr.is_multicast
        or addr.is_reserved
        and not addr.is_loopback
        or addr.is_link_local
        or addr.is_unspecified
    ):
        return False
    if str(addr) in ("168.63.129.16", "100.100.100.200", "192.0.0.192", "fd00:ec2::254"):
        return False
    if internal:
        return any(addr in net for net in LAN)
    return (
        addr.is_global
        and not addr.is_loopback
        and not addr.is_private
        and not getattr(addr, "sixtofour", None)
    )


async def resolve(url, internal=False):
    u, host, port = parts(url)
    check(
        internal or (u.scheme == "https" and port in (443, 8443)),
        "Externe Ziele erfordern HTTPS auf Port 443 oder 8443",
        422,
    )
    try:
        ips = sorted(
            {
                r[4][0]
                for r in await asyncio.wait_for(
                    asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM), 6
                )
            }
        )
    except (TimeoutError, OSError):
        raise HTTPException(502, "DNS-Auflösung fehlgeschlagen") from None
    check(ips and all(permitted(ip, internal) for ip in ips), "Ziel außerhalb des erlaubten Netzes")
    return ips


class Pinned(AbstractResolver):
    def __init__(self, host, ips):
        self.host, self.ips = host, ips

    async def resolve(self, host, port=0, family=socket.AF_INET):
        check(host.rstrip(".").lower() == self.host, "Ziel hat sich geändert")
        return [
            {
                "hostname": host,
                "host": ip,
                "port": port,
                "family": socket.AF_INET6 if ":" in ip else socket.AF_INET,
                "proto": socket.IPPROTO_TCP,
                "flags": socket.AI_NUMERICHOST,
            }
            for ip in self.ips
        ]

    async def close(self):
        pass


def headers_for(cfg, key):
    headers = {"User-Agent": "Chatbob/0.1"}
    for k, v in cfg.get("headers", {}).items():
        check(
            k.lower()
            in (
                "openai-organization",
                "openai-project",
                "anthropic-version",
                "x-api-version",
                "accept-language",
            )
            and isinstance(v, str)
            and not re.search(r"[\r\n]", v),
            "Header nicht zugelassen",
            422,
        )
        headers[k] = v
    if key:
        name = cfg.get("header", "Authorization")
        check(
            name.lower() in ("authorization", "x-api-key", "api-key", "x-goog-api-key")
            and not re.search(r"[\r\n]", key),
            "Header prüfen",
            422,
        )
        headers[name] = ("Bearer " if name.lower() == "authorization" else "") + key
    if cfg.get("protocol") == "anthropic":
        headers.setdefault("anthropic-version", "2023-06-01")
    return headers


@asynccontextmanager
async def outbound_client(cfg, key, url, guard=None, *, basic_auth: tuple[str, str] | None = None):
    """Reserve this origin until the last byte, cancellation or close."""
    _, host, _ = parts(url)
    queues = _queues.setdefault(asyncio.get_running_loop(), weakref.WeakValueDictionary())
    lock = queues.setdefault(host, asyncio.Lock())
    internal = cfg.get("internal", False)
    if internal or (key and cfg.get("url")):
        check(normalize(cfg["url"]).split("/", 3)[2] == urlsplit(url).netloc, "Unzulässiges Ziel")
    headers = headers_for(cfg, key)
    if basic_auth:
        check(
            not key and not cfg.get("headers") and not cfg.get("header") and url.startswith("https://"),
            "Ungültige Authentifizierung",
        )
        headers["Authorization"] = aiohttp.encode_basic_auth(*basic_auth)
    sample = outbound.begin()
    try:
        async with asyncio.timeout(cfg.get("queue", 300)):
            await lock.acquire()
    except TimeoutError:
        outbound.finish_wait(sample, "timeout")
        raise HTTPException(504, "Warteschlange voll · später erneut versuchen") from None
    except BaseException:
        outbound.finish_wait(sample, "cancelled")
        raise
    try:
        outbound.finish_wait(sample, "acquired")
        async with asyncio.timeout(cfg.get("timeout", 180)):
            ips = await resolve(url, internal)
            if internal:
                check(set(ips) <= set(cfg.get("ips", [])), "Interne Adresse geändert · erneut freigeben")
            if guard:
                guard()
            tls = True
            if cfg.get("ca"):
                tls = ssl.create_default_context(cadata=cfg["ca"])
            con = aiohttp.TCPConnector(resolver=Pinned(host, ips), force_close=True, ssl=tls)
            timeout = aiohttp.ClientTimeout(
                total=cfg.get("timeout", 180), connect=cfg.get("connect", 12), sock_read=cfg.get("idle", 90)
            )
            trace = aiohttp.TraceConfig()

            async def deny_redirect(*args):
                raise HTTPException(502, "Weiterleitung blockiert")

            trace.on_request_redirect.append(deny_redirect)
            async with aiohttp.ClientSession(
                connector=con,
                timeout=timeout,
                trust_env=False,
                trace_configs=[trace],
                cookie_jar=aiohttp.DummyCookieJar(),
                auto_decompress=False,
                headers={"Accept-Encoding": "identity", **headers},
            ) as client:
                yield client
    except aiohttp.ConnectionTimeoutError:
        raise HTTPException(
            504, "Zeitüberschreitung beim Verbindungsaufbau · Dienst prüfen und erneut versuchen."
        ) from None
    except aiohttp.SocketTimeoutError:
        raise HTTPException(
            504, "Zeitüberschreitung beim Warten auf weitere Daten vom Anbieter · Lesefrist prüfen."
        ) from None
    except TimeoutError:
        raise HTTPException(
            504, "Zeitüberschreitung beim Anbieter · Gesamtlaufzeit der Verbindung prüfen."
        ) from None
    except (aiohttp.ClientError, OSError, ssl.SSLError):
        raise HTTPException(502, "Verbindung fehlgeschlagen · Netzwerk und Zertifikat prüfen") from None
    finally:
        lock.release()
        outbound.release(sample)


@asynccontextmanager
async def request(
    cfg, key, url, method="POST", guard=None, *, basic_auth: tuple[str, str] | None = None, **kwargs
):
    async with (
        outbound_client(cfg, key, url, guard, basic_auth=basic_auth) as client,
        client.request(method, url, allow_redirects=False, **kwargs) as response,
    ):
        if response.status >= 300:
            msg = STATUS.get(
                response.status,
                "Weiterleitung blockiert" if response.status < 400 else "Anbieterfehler",
            )
            raise HTTPException(502, f"HTTP {response.status} · {msg}")
        check(
            response.headers.get("Content-Encoding", "identity") == "identity",
            "Kompression des Ziels nicht unterstützt",
            502,
        )
        yield response


async def bounded(resp, limit=4 * 1024 * 1024):
    result = bytearray()
    async for b in resp.content.iter_chunked(32768):
        result.extend(b)
        check(len(result) <= limit, "Anbieterantwort zu groß", 502)
    return bytes(result)


async def get_json(cfg, key, url, method="POST", guard=None, **kwargs):
    import json

    async with request(cfg, key, url, method, guard=guard, **kwargs) as resp:
        try:
            result = json.loads(await bounded(resp, 12 * 1024 * 1024))
            if key:
                check(
                    not contains_secret(result, key),
                    "Anbieterantwort enthielt Zugangsdaten und wurde blockiert",
                    502,
                )
            return result
        except (ValueError, TypeError):
            raise HTTPException(502, "Keine gültige JSON-Antwort") from None


def contains_secret(result, key):
    if isinstance(result, dict):
        return any(contains_secret(k, key) or contains_secret(v, key) for k, v in result.items())
    if isinstance(result, list):
        return any(contains_secret(x, key) for x in result)
    return isinstance(result, str) and bool(key) and (result == key or len(key) >= 6 and key in result)
