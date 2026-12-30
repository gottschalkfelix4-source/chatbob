"""Private browser transport. The renderer cannot open an Internet socket."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import parse_qsl, urljoin, urlsplit

from fastapi import HTTPException
from yarl import URL

from .browser_reader import allowed_url
from .db import check, ident, now
from .network import bounded, outbound_client
from .research import PUBLIC_CONFIG

SOCKET = Path("/browser-bridge/chromium.sock")
UNAVAILABLE = "Interaktiver Browser nicht verfügbar. Browserdienst und Sandbox prüfen."
BROKEN = "Browsersitzung unterbrochen. Den Stand beim Ziel prüfen, bevor du erneut sendest."
STALE = "Die Vorschau ist abgelaufen. Anforderung erneut auslösen."
WIRE_LIMIT = 5 * 1024 * 1024
REQUEST_LIMIT = 48 * 1024
RESPONSE_LIMIT = 2 * 1024 * 1024
STEPS = 96
BUDGET = 24 * 1024 * 1024
TYPES = {"Document", "Stylesheet", "Image", "Font", "Script", "XHR", "Fetch"}
ASSETS = {"Stylesheet", "Image", "Font", "Script"}
SEND = {
    "accept",
    "content-type",
    "cookie",
    "origin",
    "x-csrf-token",
    "x-xsrf-token",
    "x-requested-with",
    "authorization",
}
RECEIVE = {
    "content-type",
    "set-cookie",
    "content-security-policy",
    "location",
    "x-content-type-options",
    "content-language",
    "www-authenticate",
    "cross-origin-resource-policy",
    "x-frame-options",
}
CSP = (
    "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; "
    "style-src 'self' 'unsafe-inline'; frame-src 'none'; child-src 'none'; "
    "connect-src 'self'; base-uri 'self'; form-action 'self'; worker-src 'none'; object-src 'none'"
)
REDIRECT = {301, 302, 303, 307, 308}


class Bridge:
    """One Unix connection, one fresh process. Dropping the connection tears it down."""

    def __init__(self):
        self.writer = None
        self.reader = None

    def close(self):
        if self.writer:
            self.writer.close()
            self.writer = None

    async def command(self, action, **data):
        initial = self.writer is None
        try:
            async with asyncio.timeout(18 if initial else 7):
                if initial:
                    check(action in ("start", "ping") and SOCKET.is_socket(), UNAVAILABLE, 503)
                    self.reader, self.writer = await asyncio.open_unix_connection(SOCKET, limit=WIRE_LIMIT)
                payload = json.dumps({"action": action, **data}, ensure_ascii=False).encode()
                if len(payload) > WIRE_LIMIT:
                    raise ValueError()
                self.writer.write(payload + b"\n")
                await self.writer.drain()
                line = await self.reader.readline()
                result = json.loads(line)
                if not isinstance(result, dict):
                    raise TypeError()
                check(
                    not result.get("full"),
                    "Alle drei Browserplätze sind belegt. Eine Sitzung beenden.",
                    429,
                )
                return result
        except (OSError, EOFError, ValueError, TypeError, RecursionError, RuntimeError):
            self.close()
            raise HTTPException(503 if initial else 502, UNAVAILABLE if initial else BROKEN) from None


async def available():
    if not SOCKET.is_socket():
        return False
    bridge = Bridge()
    try:
        async with asyncio.timeout(2):
            return (await bridge.command("ping")).get("ready") is True
    except (TimeoutError, HTTPException):
        return False
    finally:
        bridge.close()


def target_url(value, host):
    """The preview is the exact HTTPS destination. Never silently rewrite form parameters."""
    clean = allowed_url(value, [host])
    u = urlsplit(value)
    check(
        u.scheme == "https" and u.netloc == host and not u.fragment and value.isascii(),
        "Die Sitzung ist auf eine freigegebene HTTPS-Domain begrenzt.",
        403,
    )
    check(
        clean.split("?", 1)[0] == value.split("?", 1)[0]
        and parse_qsl(urlsplit(clean).query, keep_blank_values=True)
        == parse_qsl(u.query, keep_blank_values=True),
        "Die Adresse enthält nicht zugelassene Angaben.",
        403,
    )
    return value


def unpack(packet, host):
    check(
        isinstance(packet, dict) and set(packet) == {"url", "method", "kind", "headers", "body"}, STALE, 409
    )
    url = target_url(packet["url"], host)
    method = packet["method"]
    kind = packet["kind"]
    check(method in ("GET", "POST") and kind in TYPES, "Anfragetyp gesperrt")
    headers = packet["headers"]
    check(
        isinstance(headers, dict)
        and set(headers) <= SEND
        and all(
            isinstance(v, str) and v.isascii() and all(32 <= ord(c) < 127 for c in v)
            for v in headers.values()
        )
        and sum(map(len, headers.values())) <= 24 * 1024,
        "Kopfzeile gesperrt",
    )
    check(headers.get("origin", "https://" + host) == "https://" + host, "Andere Herkunft gesperrt")
    try:
        data = base64.b64decode(packet["body"], validate=True)
    except (ValueError, TypeError):
        raise HTTPException(409, STALE) from None
    mime = headers.get("content-type", "").split(";", 1)[0].strip().lower()
    check(
        len(data) <= REQUEST_LIMIT and (method == "POST" or not data),
        "Anfragedaten zu groß oder nicht zulässig",
        413,
    )
    if method == "POST":
        check(
            kind in ("Document", "XHR", "Fetch")
            and mime in ("application/x-www-form-urlencoded", "application/json", "text/plain", ""),
            "Dieser Formulartyp wird nicht unterstützt",
        )
    return url, method, kind, headers, data, mime


def form_fields(data, mime):
    # No field contents or page-supplied HTML are ever copied to the approval card.
    try:
        if mime == "application/x-www-form-urlencoded":
            keys = [key for key, _ in parse_qsl(data.decode(), keep_blank_values=True, max_num_fields=100)]
        elif mime == "application/json":
            obj = json.loads(data)
            keys = list(obj) if isinstance(obj, dict) else []
        else:
            return []
        return list(dict.fromkeys(k for k in keys if re.fullmatch(r"[a-zA-Z_][\w.\[\]:-]{0,47}", k)))[:20]
    except (UnicodeError, ValueError, RecursionError):
        return []


def fingerprint(packet):
    return hashlib.sha256(json.dumps(packet, sort_keys=True, separators=(",", ":")).encode()).digest()


@dataclass(frozen=True)
class Offer:
    digest: bytes
    public: dict


@dataclass
class Live:
    host: str
    width: int
    height: int
    wire: Bridge = field(default_factory=Bridge)
    offers: dict[str, Offer] = field(default_factory=dict)
    idle: int = field(default_factory=lambda: now() + 5 * 60_000)
    blocked: int = 0

    def close(self):
        self.offers.clear()
        self.wire.close()


def prepare(packet, host, expires):
    url, method, kind, headers, data, mime = unpack(packet, host)
    return Offer(
        fingerprint(packet),
        {
            "ticket": ident(),
            "expires": min(now() + 85_000, expires),
            "url": url,
            "method": method,
            "kind": kind,
            "type": mime,
            "size": len(data),
            "fields": form_fields(data, mime),
            "cookies": "cookie" in headers,
            "account": bool(set(headers) & {"authorization", "x-csrf-token", "x-xsrf-token"}),
            "asset": kind in ASSETS and method == "GET",
        },
    )


def response_headers(resp, url, host):
    check(
        "attachment" not in resp.headers.get("Content-Disposition", "").lower(),
        "Downloads sind im Browser gesperrt",
        502,
    )
    check(
        resp.headers.get("Content-Encoding", "identity").lower() == "identity",
        "Das Ziel hat die Antwort komprimiert.",
        502,
    )
    headers = []
    for name, value in resp.headers.items():
        key = name.lower()
        if key not in RECEIVE or key == "www-authenticate":
            continue
        if key == "location":
            if resp.status not in REDIRECT:
                continue
            # A redirect is a new paused request in Chromium. aiohttp never follows it.
            value = target_url(urljoin(url, value).split("#", 1)[0], host)
        if key == "set-cookie" and len(value) > 4096:
            continue
        check(not re.search(r"[\r\n\x00]", value) and value.isascii(), "Ungültige Antwort des Ziels", 502)
        headers.append({"name": key, "value": value})
    check(sum(len(h["value"]) for h in headers) < 64 * 1024, "Antwortkopf zu groß", 502)
    for name, value in (
        ("cache-control", "no-store"),
        ("referrer-policy", "same-origin"),
        ("permissions-policy", "camera=(), microphone=(), geolocation=(), display-capture=(), usb=()"),
        ("content-security-policy", CSP),
    ):
        headers.append({"name": name, "value": value})
    return headers


async def forward(packet, host, limit, guard):
    """The only egress path. No application cookies, proxy, redirects or stored provider keys."""
    url, method, _, headers, data, _ = unpack(packet, host)
    guard()
    async with outbound_client(PUBLIC_CONFIG, "", url, guard) as client:
        guard()
        async with client.request(
            method,
            URL(url, encoded=True),
            allow_redirects=False,
            headers=headers,
            data=data if method == "POST" else None,
            skip_auto_headers={"Content-Type"},
        ) as resp:
            check(
                200 <= resp.status < 600
                and (resp.status not in range(300, 400) or resp.status in REDIRECT),
                "Unerwartete Antwort des Ziels",
                502,
            )
            result = response_headers(resp, url, host)
            body = await bounded(resp, limit)
            guard()
            return {"status": resp.status, "headers": result, "body": base64.b64encode(body).decode()}, len(
                body
            )
