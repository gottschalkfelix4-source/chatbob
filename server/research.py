"""Consent-bound, sequential retrieval. Untrusted sources never schedule another query."""

from __future__ import annotations

import asyncio
import json
import re
import unicodedata
from collections import defaultdict
from ipaddress import ip_address
from typing import Literal
from urllib.parse import parse_qsl, unquote, urlencode, urlsplit, urlunsplit

from bs4 import BeautifulSoup
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, PrivateAttr, ValidationError

from .auth import User
from .db import check, db, encode, now
from .network import bounded, parts, permitted, request, route
from .policy import current, policy_local, require
from .providers import builtin_search_enabled, service_for
from .quotas import ceilings
from .research_flow import (
    Flow,
    Intervention,
    OriginalCheck,
    evidence,
    original_check,
    quality,
    retained,
    timestamp,
)

router = APIRouter(prefix="/api")
_active: dict[str, Flow] = {}
PUBLIC_CONFIG = {"internal": False, "timeout": 9, "idle": 5, "connect": 4, "queue": 3}
DOMAIN = r"(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}"
SENSITIVE = re.compile(
    r"(?i)\b(?:x[-_]?)?(?:api[_ -]?key|credential|secret|password|passwort|bearer|auth(?:orization)?|"
    r"(?:(?:refresh|access|id)[_-]?)?token|session(?:id)?|signature|jwt|cookie|"
    r"kundennummer|kunden[- ]?(?:nr|id)|kontonummer|customer[- ]?id)"
    r"""["']?(?:\s*[:=]\s*|\s+)(?:(?:bearer|basic)\s+)?(?:"[^"\r\n]*"|'[^'\r\n]*'|„[^“\r\n]*“|\S+)"""
    r"|\b(?:sk-|ghp_|xox[bp]-)\S+"
)
PRIVATE_DOMAINS = (".local", ".lan", ".internal", ".intranet", ".localhost", ".home.arpa")
PRIVATE_HOST = re.compile(
    r"(?i)(?<![\w.-])(?:localhost|[\w.-]+\.(?:local|lan|internal|intranet|localhost|home\.arpa)"
    r"|(?:\d{1,3}\.){3}\d{1,3}|\[?[a-f0-9]{0,4}:(?::[a-f0-9:]*|[a-f0-9]+:[a-f0-9]+:[a-f0-9:]*)\]?)"
    r"(?::\d+)?(?![\w-]|\.\w)"
)
FILE_EXT = r"(?:pdf|doc[xm]?|xls[xm]?|ppt[xm]?|csv|tsv|txt|od[tsp]|md|rtf|json|xml|zip|log|png|jpe?g|webp|wav|mp[34]|mov|webm)"
# Stop at the filename, even if a folder or filename contains spaces. An
# unquoted absolute path without a clear end consumes the rest of the clause.
FILE_PATH = re.compile(
    r"(?i)(?<!\w)(?:[a-z]:[\\/]|(?:~|\.\.?)?[\\/]|[\w.-]+\\)"
    rf"[^\n\r;,]*?(?:\.{FILE_EXT}\b|(?=[\n\r;,]|$))"
)
PRIVATE_FILE = re.compile(rf"(?i)(?<!\w)[\w.-]+\.{FILE_EXT}\b")
PHONE = re.compile(r"(?<!\w)\+?\d(?:[ ().-]*\d){6,}(?!\w)")
YEAR_OR_DATE = re.compile(
    r"(?:(?:19|20)\d{2}(?:[- ](?:19|20)\d{2})+|\d{1,2}[.-]\d{1,2}[.-]\d{4}|\d{4}-\d\d-\d\d)"
)
TRACKING = {"fbclid", "gclid", "msclkid", "mc_eid", "mc_cid"}
PRIVATE_QUERY = re.compile(
    r"(?i)(?:auth|pass|key|token|sign|cookie|secret|credential|session|email|^sid$|^code$|^sig$|^jwt$)"
)
URL = re.compile(r"https?://[^\s<>\"']+", re.IGNORECASE)
RANGES = {"day": 1, "week": 7, "month": 31, "year": 366}
LANGUAGES = {"de": "german", "en": "english", "it": "italian", "es": "spanish", "fr": "french"}


class Search(BaseModel):
    _builtin: bool = PrivateAttr(default=False)
    _robots: dict = PrivateAttr(default_factory=dict)
    model_config = ConfigDict(extra="forbid", strict=True)
    web: bool = True
    social: bool = False
    fulltext: bool = False
    language: Literal["de", "en", "fr", "it", "es"] = "de"
    region: str = Field(default="DE", pattern=r"^[A-Z]{2}$")
    period: Literal["", "day", "week", "month", "year"] = ""
    limit: int = Field(default=6, ge=1, le=12)
    timeout: int = Field(default=40, ge=3, le=120)
    pages: int | None = Field(default=None, ge=0, le=12)
    checkpoints: bool = False
    datedOnly: bool = False
    previous: str = Field(default="", max_length=64)
    keep: list[int] = Field(default=[], max_length=12)
    connector: str = Field(default="", max_length=64)
    recheck: OriginalCheck | None = None
    allow: list[str] = Field(default=[], max_length=20)
    deny: list[str] = Field(default=[], max_length=20)
    urls: list[str] = Field(default=[], max_length=12)


def clean_text(value, n=480):
    if not isinstance(value, str):
        return ""
    return " ".join(re.sub(r"[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]", " ", value).split())[:n]


def wants_web(text, *, document=False):
    """Require an explicit lookup or URL when there is a document to consult."""
    value = text.strip().lower()
    if re.search(
        r"\b(?:(?:ohne|keine?|nicht)(?: im| das| dem| ins)? (?:web(?:suche)?|internet(?:suche)?|netz|online|recherche)"
        r"|(?:suche?|recherchiere?|google) (?:bitte )?nicht|nicht (?:suchen|recherchieren|googeln)"
        r"|(?:do not|don['’]t) (?:search|browse|look up)|no (?:web|internet)|offline)\b",
        value,
    ):
        return False
    if URL.search(value) or re.search(
        r"\b(?:durchsuche? (?:das )?(?:web|internet)|websuche|internetsuche|google mal|"
        r"(?:such(?:e)?|finde|prüfe|recherchiere|schau|guck|sieh|schlage|suche nach|vergleiche?)\b.{0,65}?"
        r"\b(?:im (?:web|internet|netz)|online|internet|auf google)|"
        r"(?:look up|compare|search)\b.{0,65}?\b(?:online|on the (?:web|internet))|"
        r"recherchier(?:e|en)?|search (?:the )?(?:web|internet|online)|browse the web)\b",
        value,
    ):
        return True
    # "Aktueller Stand" and "look up the latest value in D5" refer to a
    # document version. Do not send search terms or reserve a search budget.
    if document:
        return False
    return bool(
        re.search(
            r"\b(?:look up|aktuell(?:e|er|es|en|em)?|neueste[nrs]?|neuste[nrs]?|tagesaktuell|"
            r"wetter(?:vorhersage|bericht)?|nachrichtenlage|schlagzeilen|news|latest|weather|headlines|"
            r"(?:kurs|preis|wetter|ergebnisse|nachrichten|spielplan|spielstand) (?:von |für )?(?:heute|morgen))\b",
            value,
        )
    )


def safe_quick_search(body, opts):
    # Do not silently forward sensitive details, private context or URL parameters.
    if len(body.text) > 220 or _public_input(body.text) != body.text:
        return False
    return not any(
        (
            body.mode == "research",
            body.search,
            body.questions,
            body.files,
            body.edit,
            body.project,
            body.assistant,
            body.collection,
            opts.urls,
            opts.social,
            opts.connector,
            re.search(
                r"(?i)[@/\\:\n%=]|\d{6,}|\b(?:privat\w*|vertraulich|geheim\w*|password|passwort|intern(?:e[nrsm]?)?|"
                r"customer|kunde[nr]*|adresse|email|mein(?:e|en|er|es)?|my|unser\w*|ich|we|our|"
                r"\w+\.(?:pdf|txt|docx?|pptx?|xlsx?|csv)|[\w-]{30,})\b",
                body.text,
            ),
        )
    )


def document_terms(text):
    """Keep document instructions out of an automatically derived public query."""
    first = re.split(
        r"(?i)(?:[,;.!]\s*|\s+(?:und|and)\s+)(?:dann\s+|then\s+)?"
        r"(?:erstell\w*|mach\w*|bau\w*|generier\w*|schreib\w*|exportier\w*|create|make|write|export)\b",
        text[:4096],
        maxsplit=1,
    )[0]
    return re.sub(
        r"(?i)\b(?:erstell\w*|generier\w*|erstelle|exportier\w*|powerpoint|pdf|pptx?|xlsx|docx|"
        r"(?:excel|word)(?:[- ]?(?:tabelle|vergleichstabelle|datei|dokument|liste))?|"
        r"präsentation|diagramm\w*|create|spreadsheet|workbook|presentation|charts?)\b",
        " ",
        _public_input(first),
    )


def _decoded(text):
    """Unmask common copied URL / clipboard tokens before splitting into words."""
    for _ in range(3):
        if "%" not in text:
            break
        text = unquote(text)
    check(not re.search(r"%[a-fA-F0-9]{2}", text), "Mehrfach kodierte Angaben entfernen", 422)
    return "".join(
        c
        for c in unicodedata.normalize("NFKC", text)
        if c in "\n\t\r" or unicodedata.category(c) not in ("Cf", "Cc")
    )


def _public_input(text):
    text = _decoded(text[:4096])
    text = re.sub(r"(?i)\b(?:cookie|set-cookie|(?:proxy-)?authorization|x-api-key)\s*:[^\r\n]*", " ", text)
    text = SENSITIVE.sub(" ", text)
    text = re.sub(r"(?i)\b(?:IBAN[ :]*?)?[a-z]{2}\d{2}(?:[ -]?[a-z0-9]){11,30}\b", " ", text)
    text = re.sub(r"""["'„“][^"'„“”\r\n]*[\\/@][^"'„“”\r\n]*["'“”]""", " ", text)
    text = URL.sub(" ", text)
    text = FILE_PATH.sub(" ", text)
    text = PRIVATE_FILE.sub(" ", text)
    text = PRIVATE_HOST.sub(" ", text)
    text = re.sub(r"(?<!\S)\S+[ \t]*@[ \t]*\S+", " ", text)
    text = re.sub(r"(?i)(?<!\S)(?:\S*[\\/@]\S*|[a-z0-9_-]{30,}\b)", " ", text)
    return PHONE.sub(lambda m: m[0] if YEAR_OR_DATE.fullmatch(m[0]) else " ", text)


def _keywords(text, auto):
    tokens = re.findall(r"[\w][\w-]{0,40}", text)
    if auto:
        skip = {
            "wie",
            "bitte",
            "welche",
            "what",
            "the",
            "eine",
            "und",
            "oder",
            "ist",
            "über",
            "gibt",
            "was",
            "aus",
            "für",
            "please",
            "are",
            "wer",
            "hat",
            "dem",
            "der",
            "das",
            "die",
            "and",
            "mit",
            "zum",
            "von",
            "show",
            "find",
            "recherchiere",
            "suche",
            "such",
            "internet",
            "web",
            "online",
            "im",
            "nach",
            "mir",
            "mal",
            "search",
            "browse",
            "for",
            "finde",
            "netz",
            "auf",
            "schau",
        }
        tokens = [x for x in tokens if x.lower() not in skip][:14]
    return " ".join(tokens)[:260].strip()


def _preview(text, auto):
    clean = _public_input(text)
    result = _keywords(clean, auto)
    # A second pass may find adjacent tokens created by stripping punctuation.
    # Check the final form exactly as it will be used in a reviewed search.
    for _ in range(3):
        reviewed = _keywords(_public_input(result), False)
        if reviewed == result:
            return {"query": result, "redacted": clean != text or result != _keywords(clean, auto)}
        result = reviewed
    raise HTTPException(422, "Bitte eindeutige öffentliche Suchbegriffe angeben")


def terms(text, auto=False):
    """Use only the user's reviewed terms, never document/history content or result text."""
    result = _preview(text, auto)["query"]
    check(result, "Bitte kurze öffentliche Suchbegriffe ohne persönliche Daten angeben", 422)
    return result


def domain(value):
    try:
        s = value.strip().lower().rstrip(".").encode("idna").decode("ascii")
    except UnicodeError:
        s = ""
    check(re.fullmatch(DOMAIN, s), "Domain ohne Protokoll und Pfad angeben", 422)
    return s


def public_url(value, opts):
    """Reject private links early. Public DNS and transport are checked again by network.request."""
    check(isinstance(value, str), "Seitenadresse prüfen", 422)
    u, host, port = parts(value.strip().split("#", 1)[0])
    try:
        address = ip_address(host)
    except ValueError:
        check(
            re.fullmatch(DOMAIN, host) and not host.endswith(PRIVATE_DOMAINS),
            "Keine öffentliche Adresse",
            422,
        )
    else:
        check(permitted(str(address), False), "Keine öffentliche Adresse", 422)
    check(u.scheme == "https" and port in (443, 8443), "Nur öffentliche HTTPS-Seiten sind erlaubt", 422)

    def matches(names):
        return any(host == d or host.endswith("." + d) for d in names)

    check(
        not matches(opts.deny) and (not opts.allow or matches(opts.allow)),
        "Domain durch Suchfilter ausgeschlossen",
        422,
    )
    decoded = _decoded(u.path + "?" + u.query)
    check(
        not re.search(r"[@\\\x00-\x1f]", decoded)
        and not re.search(r"(?i)%(?:25){0,2}(?:0[0-9a-f]|1[0-9a-f]|7f)", u.path + u.query)
        and not SENSITIVE.search(decoded),
        "Private Links sind gesperrt",
        422,
    )
    query = []
    for k, v in parse_qsl(u.query, keep_blank_values=True):
        if k.lower() in TRACKING or k.lower().startswith("utm_"):
            continue
        check(
            not PRIVATE_QUERY.search(_decoded(k)) and not re.fullmatch(r"[a-zA-Z0-9_-]{40,}", _decoded(v)),
            "Zugangsdaten aus dem Link entfernen",
            422,
        )
        query.append((k, v))
    netloc = ("[" + host + "]" if ":" in host else host) + (":8443" if port != 443 else "")
    return urlunsplit(("https", netloc, u.path or "/", urlencode(query), "")), host


def options(raw):
    try:
        obj = Search.model_validate(raw)
    except ValidationError:
        raise HTTPException(422, "Rechercheeinstellungen prüfen") from None
    obj.allow = [domain(d) for d in obj.allow]
    obj.deny = [domain(d) for d in obj.deny]
    obj.urls = list(dict.fromkeys(public_url(v, obj)[0] for v in obj.urls))
    check(
        len(obj.urls) + len(obj.keep) + bool(obj.connector) <= obj.limit,
        "Quellenlimit ist kleiner als die Vorauswahl",
        422,
    )
    check(
        obj.pages is None or obj.pages >= len(obj.urls),
        "Seitenlimit ist kleiner als die Zahl der direkten Links",
        422,
    )
    return obj


def service(c, p, kind):
    if kind == "search" and builtin_search_enabled(c):
        p.need("web")
        for name, limits, _ in ceilings(p):
            check("cost" not in limits, name + " · Suchkosten unbekannt, hartes Limit aktiv", 429)
        return (
            {
                "connection": "builtin",
                "rev": 1,
                "profile": "builtin",
                "selection": "builtin",
                "target": "Chatbob · öffentliche Websuche und Seitenabruf",
            },
            {},
            "",
        )
    co, sv, key = service_for(c, p, kind, False, True)
    profile = sv["model"].lower()
    if kind == "social":
        check(profile in ("x", "default") and key, "Autorisierter X-Zugang fehlt", 409)
        profile = "x"
    else:
        check(
            profile in ("default", "searxng", "tavily", "custom"),
            "Suchprofil searxng, tavily oder custom angeben",
            409,
        )
        if profile == "tavily":
            check(key, "Autorisierter Suchzugang fehlt", 409)
    for name, limits, _ in ceilings(p, conn=co):
        check("cost" not in limits, name + " · Suchkosten unbekannt, hartes Limit aktiv", 429)
    return (
        {
            "connection": co["id"],
            "rev": co["rev"],
            "profile": profile,
            "selection": sv["model"],
            "target": route(co["meta"], kind),
        },
        co["meta"],
        key,
    )


def verify_search(c, p, refs):
    """Revalidate the selected services until the final model response is saved."""
    for ref in refs:
        if kind := ref.get("searchService"):
            check(
                service(c, p, kind)[0] == ref["selection"],
                "Suchdienst geändert · Vorschau erneut prüfen",
                409,
            )


def direct_links(text):
    """Keep balanced parentheses inside article URLs, dropping enclosing prose punctuation."""
    links = []
    for match in URL.finditer(text):
        url = match[0].rstrip(".,;!?»”’")
        excess = min(len(url) - len(url.rstrip(")")), url.count(")") - url.count("("))
        if excess > 0:
            url = url[:-excess]
        if url not in links:
            links.append(url)
        if len(links) == 6:
            break
    return links


def prepare_search(c, p, ctx, body):
    p.need("web")
    check(not ctx["local"], "Nur lokal · Websuche gesperrt")
    deep = body.mode == "research"
    if deep:
        p.need("research")
        ctx["refs"].append({"feature": "research"})
    ctx["refs"].append({"feature": "web", "external": True})
    direct = direct_links(body.text) if not body.search else []
    native = builtin_search_enabled(c)
    opts = options(
        {
            "urls": direct,
            "web": not direct,
            "fulltext": deep or native,
            "limit": 4 if native and not deep and not direct else 6,
            "timeout": 25 if native and not deep else 40,
            **body.search,
        }
    )
    check(not opts.checkpoints or deep, "Haltepunkte sind nur für Recherchen verfügbar", 422)
    if opts.recheck:
        original_check(c, p, ctx, body, opts)
    elif opts.urls:
        # Rank a direct page against the question locally even without a search service.
        # The URL is the only outbound input to the original page.
        try:
            ctx["pageTerms"] = [_preview(body.text, True)["query"]]
        except HTTPException:
            ctx["pageTerms"] = []
    saved = retained(c, p, body, opts)
    check(opts.web or opts.social or opts.urls or saved, "Mindestens eine öffentliche Quelle wählen", 422)
    remaining = opts.limit - len(saved) - int(bool(opts.connector))
    check(
        not (opts.web or opts.social) or remaining > 0,
        "Kein Platz für neue Suchtreffer. Quellenlimit erhöhen.",
        422,
    )
    pages = (
        min(remaining, opts.pages if opts.pages is not None else remaining)
        if opts.web and opts.fulltext
        else len(opts.urls)
    )
    services = {}
    for kind, enabled in (("search", opts.web), ("social", opts.social)):
        if enabled:
            services[kind] = service(c, p, kind)[0]
            ctx["refs"].append({"searchService": kind, "selection": services[kind]})
    queries = []
    if services:
        query = document_terms(body.text) if ctx.get("formats") else body.text
        queries = list(dict.fromkeys(terms(q) for q in body.questions)) or [terms(query, True)]
    labels = [s["target"] for s in services.values()] + opts.urls
    if opts.recheck:
        labels.append(
            "Eine zitierte Aussage an das Modell · robots.txt und Originalseite abrufen · keine Suchanfrage"
        )
    if saved:
        labels.append(f"{len(saved)} gespeicherte Belege an das Modell · ohne erneuten Abruf")
    builtin = services.get("search", {}).get("profile") == "builtin"
    calls = len(services)
    public_hosts = []
    if builtin:
        from .builtin_search import targets

        destinations = targets(opts)
        check(destinations, "Keine Suchdienste für diese Filter verfügbar", 422)
        calls += len(destinations) - 1
        labels.extend(destinations)
        if not (opts.social or opts.urls or opts.connector or saved):
            public_hosts = list(dict.fromkeys(urlsplit(target).netloc for target in destinations))
    if pages and opts.fulltext and opts.web:
        labels.append(f"öffentliche HTTPS-Originalseiten · maximal {pages}")
    if opts.connector:
        from .tools import connector_result

        check(not ctx["temporary"], "Keine Konnektoren in temporären Gesprächen")
        row, refs = connector_result(c, p, opts.connector, ctx["project"], body.chat)
        ctx["refs"].extend(refs)
        ctx["context"].append({"kind": "connector", "id": opts.connector, "name": row["name"]})
        labels.append(row["name"] + " · vorhandener Auszug an das Modell")
    if deep:
        ctx["messages"][0]["content"] += (
            "\nStructure the report with a short answer, findings with inline [n] references, "
            "uncertainty, disagreements and open questions. Separate social opinions and your own "
            "inferences from documented evidence. The application adds a verified source list. "
            "Do not include a bibliography, URLs or tool calls."
        )
        if saved:
            ctx["messages"][0]["content"] += (
                f" The first {len(saved)} sources are selected earlier excerpts. "
                "Use the supplied retrieval dates. Do not claim a fresh check for them. "
                "Only cite the current evidence. Earlier citation numbers in chat history are unrelated."
            )
    count = len(body.models)
    if count > 1:
        labels.append(f"Abrufe pro Modell · {count} getrennte Läufe")
    return {
        "target": " · ".join(labels),
        **({"publicHosts": public_hosts} if public_hosts else {}),
        "builtin": builtin,
        "quick": builtin
        and not ctx["files"]  # includes the prior attachment when continueFiles is on
        and safe_quick_search(body, opts)
        and not ctx["project"]
        and not ctx["temporary"],
        "queries": queries,
        "services": services,
        "options": opts.model_dump(),
        "maxCalls": count * len(queries) * calls,
        "maxPages": count * pages,
        "models": count,
        "retained": saved,
        "deep": deep,
    }


def recent(date, period):
    value = timestamp(date)
    if value is None:
        return True
    delta = now() / 1000 - value
    return -86400 <= delta and (not period or delta <= RANGES[period] * 86400)


def normalize_results(data, opts, social=False):
    check(isinstance(data, dict), "Ungültige Suchantwort", 502)
    if social:
        check(not data.get("errors"), "Keine autorisierte Social-Antwort", 502)
        users = data.get("includes", {})
        users = users.get("users", []) if isinstance(users, dict) else []
        names = (
            {str(u.get("id")): u.get("username") for u in users if isinstance(u, dict)}
            if isinstance(users, list)
            else {}
        )
        rows = data.get("data", [])
    else:
        rows = data.get("results")
    check(isinstance(rows, list), "Keine gültige Trefferliste", 502)
    found = []
    seen = set()
    for hit in rows[:80]:
        if not isinstance(hit, dict):
            continue
        author = None
        if social:
            author = clean_text(names.get(str(hit.get("author_id"))), 32)
            post = str(hit.get("id", ""))
            if not re.fullmatch(r"\d{1,32}", post):
                continue
            handle = author if re.fullmatch(r"[A-Za-z0-9_]{1,15}", author) else "i"
            url = f"https://x.com/{handle}/status/{post}"
            title = "X · " + ("@" + author if author else "Beitrag")
            text = clean_text(hit.get("text"), 1200)
        else:
            url = hit.get("url")
            title = clean_text(hit.get("title"), 145)
            text = clean_text(hit.get("content") or hit.get("snippet") or hit.get("text"), 1200)
        try:
            url, host = public_url(url, opts)
        except HTTPException:
            continue
        published = clean_text(
            hit.get("created_at")
            or hit.get("publishedDate")
            or hit.get("published_date")
            or hit.get("date"),
            48,
        )
        if timestamp(published) is None:
            published = ""
        if (
            url.rstrip("/") in seen
            or not recent(published, opts.period)
            or (not text and (social or not opts.fulltext))
        ):
            continue
        seen.add(url.rstrip("/"))
        found.append(
            {
                "url": url,
                "origin": host,
                "title": title or host,
                "kind": "social" if social else "snippet",
                "text": text,
                "author": author,
                "published": published,
                **({"dateOrigin": "post" if social else "search"} if published else {}),
                "fetched": now(),
            }
        )
    return found


async def query_provider(p, kind, expected, query, opts, guard):
    def authorized():
        guard()
        with db() as c:
            user = current(c, p.session)
            user.need("web")
            desc, cfg, key = service(c, user, kind)
            check(desc == expected, "Suchdienst geändert · Vorschau erneut prüfen", 409)
            return cfg, key

    cfg, key = authorized()
    profile = expected["profile"]
    if profile == "builtin":
        from .builtin_search import search

        hits = await search(query, opts, authorized)
        authorized()
        return hits
    method = "GET"
    if profile == "x":
        kwargs = {
            "params": {
                "query": query + " lang:" + opts.language,
                "max_results": max(10, opts.limit),
                "tweet.fields": "created_at,author_id",
                "expansions": "author_id",
                "user.fields": "username",
            }
        }
    elif profile == "tavily":
        method = "POST"
        args = {
            "query": query,
            "max_results": opts.limit,
            "include_domains": opts.allow,
            "exclude_domains": opts.deny,
            "language": LANGUAGES[opts.language],
        }
        country = {
            "DE": "germany",
            "US": "united states",
            "CH": "switzerland",
            "AT": "austria",
            "GB": "united kingdom",
            "IT": "italy",
            "FR": "france",
            "ES": "spain",
        }.get(opts.region)
        if country:
            args["country"] = country
        if opts.period:
            args["time_range"] = opts.period
        kwargs = {"json": args}
    else:
        params = {
            "q": query,
            "format": "json",
            "language": opts.language + "-" + opts.region,
            "safesearch": "1",
        }
        if opts.period:
            params["time_range"] = "month" if opts.period == "week" and profile != "custom" else opts.period
        if profile == "custom":
            params.update({"region": opts.region, "limit": str(opts.limit)})
        kwargs = {"params": params}
    async with request(cfg, key, expected["target"], method, guard=authorized, **kwargs) as result:
        raw = await bounded(result, 1024 * 1024)
    authorized()
    try:
        data = json.loads(raw)
        if key:
            check(key not in encode(data), "Vertrauliche Suchantwort verworfen", 502)
    except (ValueError, RecursionError, UnicodeError, TypeError):
        raise HTTPException(502, "Suchdienst erwartet JSON") from None
    return normalize_results(data, opts, profile == "x")


class QueryPreview(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    text: str = Field(max_length=4096)
    auto: bool = False
    builtin: dict | None = None


@router.post("/research/terms")
def preview_terms(body: QueryPreview, p: User):
    """Local only. Never dispatch, log or persist the original query."""
    p.need("web")
    preview = _preview(body.text, body.auto)
    if body.auto:
        from .chat_files import requested_files

        if requested_files(body.text):
            preview["query"] = _preview(document_terms(body.text), True)["query"]
    if body.builtin is not None:
        from .builtin_search import targets

        preview["targets"] = targets(options(body.builtin))
        check(preview["targets"], "Keine Suchdienste für diese Filter verfügbar", 422)
    return preview


class TestQuery(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    query: str = Field(min_length=1, max_length=260)
    project: str | None = Field(default=None, min_length=1, max_length=64)
    chat: str | None = Field(default=None, min_length=1, max_length=64)
    consent: bool = False
    connection: str = Field(min_length=1, max_length=64)
    rev: int = Field(ge=1)
    profile: str = Field(min_length=1, max_length=250)
    search: dict = {}


@router.post("/research/test")
async def test_query(body: TestQuery, p: User):
    check(body.consent, "Suchabfrage ausdrücklich bestätigen", 428)
    opts = options(body.search)
    opts.fulltext = False  # Diagnostics never load an original page.
    check(
        opts.web and not (opts.social or opts.urls or opts.connector or opts.previous or opts.keep),
        "Nur eine Testabfrage zugelassen",
        422,
    )

    def guard():
        with db() as c:
            user = current(c, p.session)
            user.need("web")
            project = body.project
            if body.chat:
                chat = require(c, user, body.chat, "chat", "edit")
                check(not policy_local(c, chat), "Nur lokal · Websuche gesperrt")
                check(not project or project == chat["project"], "Projektbezug geändert", 409)
                project = chat["project"]
            if project:
                item = require(c, user, project, "project", "edit")
                check(not policy_local(c, item), "Nur lokal · Websuche gesperrt")
                check(not item["meta"].get("isolated"), "Nur Projektwissen · keine Webquellen")

    guard()
    with db() as c:
        desc = service(c, p, "search")[0]
        check(
            (desc["connection"], desc["rev"], desc["selection"])
            == (body.connection, body.rev, body.profile),
            "Suchverbindung geändert",
            409,
        )
    start = now()
    try:
        async with asyncio.timeout(opts.timeout):
            query = terms(body.query)
            matches = await query_provider(p, "search", desc, query, opts, guard)
    except TimeoutError:
        raise HTTPException(504, "Suchdienst antwortet zu langsam") from None
    guard()
    if opts.datedOnly:
        matches = [hit for hit in matches if timestamp(hit.get("published")) is not None]
    return {
        "count": min(opts.limit, len(matches)),
        "ms": now() - start,
        "message": desc["profile"],
        "query": query,
    }


def extract_page(data, mime, encoding, queries):
    from .web_crawler import article_details, blocks_for, html_text, passages

    try:
        text = data.decode(encoding or "utf-8", "replace")
    except (ValueError, LookupError, TypeError):
        text = data.decode("utf-8", "replace")
    title = ""
    published = ""
    author = ""
    formatted = False
    if mime != "text/plain":
        dom = BeautifulSoup(text, "html.parser")
        if dom.title:
            title = clean_text(dom.title.get_text(" "), 145)
        check(
            not dom.select_one("form#challenge-form, #cf-challenge-running, #challenge-running")
            and not re.fullmatch(
                r"(?i)(?:access denied|403 forbidden|just a moment\.{0,3}|captcha|security check)", title
            ),
            "Zugangsprüfung der Quelle · kein Seitentext",
            502,
        )
        # A calendar, an event or another story on an overview page must
        # never be mistaken for the publication date of the current article.
        for selector in (
            "meta[property='article:published_time']",
            "meta[name='date']",
            "meta[itemprop='datePublished']",
        ):
            stamp = dom.select_one(selector)
            if stamp and timestamp(stamp.get("content")) is not None:
                published = clean_text(stamp.get("content"), 48)
                break
        metadata, byline = article_details(dom)
        if stamp := dom.select_one("meta[name='author'][content]"):
            name = clean_text(stamp.get("content"), 120)
            if name and "@" not in name and "://" not in name:
                byline = name
        for tag in dom.select(
            "script,style,noscript,svg,template,object,form,nav,iframe,footer,body > header,[hidden],[aria-hidden=true]"
        ):
            tag.decompose()
        root = dom.find("main") or dom.body or dom
        articles = root.find_all("article", limit=2)
        if len(articles) < 2:
            author = byline
            published = published or metadata
        if len(articles) == 1 and root.name != "main":
            root = articles[0]
        if len(articles) < 2 and not published:
            stamp = root.select_one("time[itemprop=datePublished][datetime], time[pubdate][datetime]")
            if stamp and timestamp(stamp.get("datetime")) is not None:
                published = clean_text(stamp.get("datetime"), 48)
        text, formatted = html_text(root)
    blocks = blocks_for(text)
    words = set(re.findall(r"\w{3,}", " ".join(queries).lower())[:64])

    def rank(i):
        line = blocks[i].lower()
        matches = sum(w in line for w in words)
        return matches, min(180, len(blocks[i]))

    if not title:
        title = blocks[0][:95] if blocks else ""
    selected = passages(blocks, words)
    if not selected:
        first = max(range(len(blocks)), key=rank) if blocks and words else 0
        selected = " ".join(blocks[first : first + 12])
    excerpt = clean_text(selected, 1200)
    check(excerpt, "Kein lesbarer Seitentext", 502)
    return {
        "kind": "fulltext",
        "text": excerpt,
        "published": published,
        **({"dateOrigin": "page"} if published else {}),
        **({"tableRows": True} if formatted else {}),
        **({"author": author} if author else {}),
        "title": title,
        "fetched": now(),
    }


async def fetch_page(url, opts, queries, guard):
    if opts._builtin or opts.recheck:
        from .web_crawler import crawl

        return await crawl(url, opts, queries, guard)
    clean, _ = public_url(url, opts)
    # Never inherit search-service credentials, cookies, internal DNS pins or trust certificates.
    async with request(PUBLIC_CONFIG, "", clean, "GET", guard=guard) as resp:
        check(
            resp.content_type in ("text/html", "application/xhtml+xml", "text/plain"),
            "Seitenformat nicht unterstützt",
            502,
        )
        data = await bounded(resp, 768 * 1024)
        mime, encoding = resp.content_type, resp.charset
    guard()
    try:
        return await asyncio.to_thread(extract_page, data, mime, encoding, queries)
    except (ValueError, RecursionError, AssertionError):
        raise HTTPException(502, "Seite nicht lesbar") from None


def conflicts(items):
    facts = defaultdict(list)
    for i, source in enumerate(items, 1):
        for m in re.finditer(
            r"(?i)\b(\d{1,10}(?:[.,]\d{1,3})?)\s*(%|prozent\b|percent\b|km\b|kg\b|euro\b|eur\b|€|tage\b|days\b|personen\b|millionen\b|million\b)",
            source["text"],
        ):
            unit = m.group(2).lower()
            unit = "%" if unit in ("prozent", "percent") else "€" if unit in ("euro", "eur") else unit
            generic = {
                "liegt",
                "beträgt",
                "rund",
                "knapp",
                "etwa",
                "sind",
                "mehr",
                "weniger",
                "haben",
                "diese",
                "this",
                "about",
                "around",
                "than",
            }
            words = [
                w
                for w in re.findall(r"[^\W\d_]{4,}", source["text"][: m.start()].lower())[-6:]
                if w not in generic
            ]
            value = m.group(1).replace(",", ".")
            if words:
                facts[(words[-1], unit)].append((i, value))
    output = []
    for (topic, unit), values in facts.items():
        first, n = values[0]
        for second, m in values[1:]:
            if second != first and float(n) != float(m):
                output.append(
                    f"{topic.capitalize()} · [{first}] {n} {unit}, [{second}] {m} {unit}. Bezugszeit und Definition prüfen."
                )
                break
    return output[:6]


MAX_SOURCE_BYTES = 5450
EVIDENCE_FRAMING = 550  # citation instructions, evidence prefix and message overhead


def reserve_evidence(plan, models, used, output):
    """Reserve the same bounded evidence space for every approved comparison target."""
    from .model_catalog import effective_limits

    size = MAX_SOURCE_BYTES
    for model, connection in models:
        limits = effective_limits(model["meta"], connection["meta"])
        # Leave room for a useful reply. Explicit output limits and separate
        # input caps still apply in parameters(), before any external request.
        reply = output or min(limits["output"], 1024)
        capacity = limits["context"] - reply
        if limits["input"]:
            capacity = min(capacity, limits["input"])
        size = min(size, capacity - used - EVIDENCE_FRAMING)
    if size < MAX_SOURCE_BYTES:
        # Don't squeeze out the evidence to make an oversized prompt pass.
        size = max(1024, size)
        plan["sourceBytes"] = size
        plan["quick"] = False
    return EVIDENCE_FRAMING + size


def fit_sources(items, budget=MAX_SOURCE_BYTES):
    # Measure the exact UTF-8 JSON sent to the model, including escaped characters.
    selected = []
    for s in items:
        if len(encode([*selected, {**s, "text": s["text"][:80]}]).encode()) > budget:
            continue
        selected.append({**s, "text": s["text"][:80]})
    for n, item in enumerate(selected):
        remaining = (budget - len(encode(selected).encode())) // (len(selected) - n)
        full = next(s["text"] for s in items if s["url"] == item["url"])
        tail = full[len(item["text"]) :].encode()[:remaining].decode("utf-8", "ignore")
        item["text"] += tail
        while len(encode(selected).encode()) > budget:
            item["text"] = item["text"][:-1]
    return selected


async def investigate(p, ctx, body, guard, progress):
    plan = ctx["search"]
    source_bytes = plan.get("sourceBytes", MAX_SOURCE_BYTES)
    opts = options(plan["options"])
    opts._builtin = plan.get("builtin", False)
    deep = plan.get("deep", False)
    deadline = asyncio.get_running_loop().time() + opts.timeout
    events = []
    accepted = []
    failures = []
    seen = set()
    seen_text = set()
    later = []
    flow = _active[ctx["jid"]] = Flow(plan, opts)

    def packet(*, intermediate=False):
        sources = fit_sources(accepted, source_bytes)
        if intermediate:
            # A revoked or expired connector must leave no excerpt or derived
            # numeric claims in interrupted progress packets or their exports.
            sources = [s for s in sources if s["kind"] != "connector"]
        result = {
            "sources": sources,
            "failed": failures.copy(),
            "conflicts": conflicts(sources),
            "quality": quality(sources),
        }
        if deep:
            result["research"] = flow.summary()
        return result

    def event(text, phase="search", host=None):
        guard()
        if events:
            events[-1].pop("packet", None)
        events.append(
            {
                "text": text,
                "phase": phase,
                "host": host,
                "ms": now() - flow.started,
                "packet": packet(intermediate=True),
            }
        )
        progress(events)

    def unavailable(origin, reason):
        if len(failures) < 30:
            failures.append({"origin": origin, "reason": reason})
        event(origin + " · " + reason)

    def push(item):
        if item["kind"] != "connector" and opts.datedOnly and timestamp(item.get("published")) is None:
            flow.undated += 1
            return
        token = " ".join(item["text"].casefold().split())
        if not token or len(accepted) >= opts.limit:
            return
        url = item.get("url", "").rstrip("/")
        if token in seen_text or (url and any(row["url"].rstrip("/") == url for row in accepted)):
            flow.duplicates += 1
            return
        # A long URL or title may exhaust the model's byte budget. Never count
        # an invisible citation toward the source limit or against later entries.
        if len(fit_sources([*accepted, item], source_bytes)) <= len(accepted):
            unavailable(item["origin"], "Beleg überschreitet das Textbudget")
            return
        if url:
            seen.add(url)
        seen_text.add(token)
        accepted.append(item)
        flow.collected = True
        event(item["origin"] + " · " + item["title"][:90], "analyze")

    async def accept(hit, original=False):
        if len(accepted) >= opts.limit or not await flow.checkpoint(event):
            return
        if original or (opts.fulltext and hit["kind"] == "snippet" and flow.pages < flow.maximum):
            flow.pages += 1
            event("Originalseite prüfen · " + hit["origin"], "fetch", hit["origin"])
            try:
                # Leave time to retain the search excerpt before the outer deadline.
                async with asyncio.timeout_at(deadline - 0.25):
                    topics = ctx.get("pageTerms") if original else None
                    page = await fetch_page(hit["url"], opts, topics or plan["queries"], guard)
                if page["published"] and not recent(page["published"], opts.period):
                    unavailable(hit["origin"], "Außerhalb des Zeitraums")
                    return
                date = timestamp(page.get("published"))
                other = timestamp(hit.get("published"))
                if date is None:
                    page.pop("published", None)
                elif other is not None and abs(date - other) >= 86400:
                    # Preserve a material discrepancy rather than silently replacing
                    # the search index date. A time zone alone is not a conflict.
                    page["searchDate"] = hit["published"]
                hit = {**hit, **{k: v for k, v in page.items() if v}}
            except TimeoutError:
                unavailable(hit["origin"], "Zeitlimit für Seitenabruf erreicht")
            except HTTPException as e:
                guard()
                unavailable(hit["origin"], e.detail)
        push(hit)

    async def retrieve():
        for cached in plan.get("retained", []):
            flow.reused += 1
            push(cached)
        if opts.connector:
            from .tools import connector_result

            with db() as c:
                row, _ = connector_result(
                    c, current(c, p.session), opts.connector, ctx["project"], body.chat
                )
            push(
                {
                    "origin": row["name"],
                    "title": row["name"],
                    "text": clean_text(row["excerpt"], 1200),
                    "kind": "connector",
                    "url": "",
                    "fetched": row["created"],
                }
            )
        for url in opts.urls:
            if flow.finish.is_set():
                return
            _, host = public_url(url, opts)
            seen.add(url.rstrip("/"))
            await accept(
                {
                    "origin": host,
                    "url": url,
                    "title": host,
                    "text": "",
                    "kind": "fulltext",
                    "fetched": now(),
                },
                True,
            )
        check_next = False
        for step, (kind, desc, q) in zip(flow.steps, flow.jobs, strict=True):
            if step["status"] == "skipped":
                continue
            if len(accepted) >= opts.limit:
                step["status"] = "limit"
                continue
            if not await flow.checkpoint(event, automatic=check_next):
                return
            check_next = False
            if step["status"] == "skipped":
                continue
            n = step["number"]
            step["status"] = "active"
            event(f"Suchlauf {n}/{len(flow.jobs)} · {q}")
            check_next = opts.checkpoints
            try:
                rows = await query_provider(p, kind, desc, q, opts, guard)
            except HTTPException as e:
                guard()
                if e.status_code not in (502, 504):
                    raise
                step["status"] = "failed"
                unavailable(desc["target"], e.detail)
                continue
            step["hits"] = len(rows)
            pending = len(flow.pending())
            count = max(1, (opts.limit - len(accepted)) // (pending + 1))
            candidates = []
            for hit in rows:
                token = hit["url"].rstrip("/")
                if token in seen:
                    flow.duplicates += 1
                    continue
                seen.add(token)
                candidates.append(hit)
            while candidates and count > 0 and len(accepted) < opts.limit:
                # Re-evaluate independence after each successful page, not just
                # once per provider. The next request still uses approved terms.
                hosts = {x["origin"].removeprefix("www.") for x in accepted}
                i = min(
                    range(len(candidates)),
                    key=lambda i: (
                        candidates[i]["origin"].removeprefix("www.") in hosts,
                        timestamp(candidates[i].get("published")) is None,
                    ),
                )
                before = len(accepted)
                await accept(candidates.pop(i))
                if flow.finish.is_set():
                    return
                count -= len(accepted) - before
            later.extend(candidates[: 36 - len(later)])
            step["status"] = "done" if rows else "empty"
        for hit in later:
            if flow.finish.is_set() or len(accepted) >= opts.limit:
                break
            await accept(hit)
        await flow.checkpoint(event)

    try:
        event("Recherche gestartet")
        task = asyncio.create_task(retrieve())
        signal = asyncio.create_task(flow.finish.wait())
        try:
            finished, _ = await asyncio.wait(
                [task, signal], timeout=opts.timeout, return_when=asyncio.FIRST_COMPLETED
            )
            if task in finished:
                await task
            if flow.finish.is_set():
                flow.status = "partial"
                event("Zwischenstand zur Auswertung übernommen")
            elif task not in finished:
                paused = flow.status in ("paused", "pausing")
                flow.status = "timeout"
                unavailable("Recherche", "Pausenzeit abgelaufen" if paused else "Zeitlimit erreicht")
                # A pause does not extend the budget or grant permission to send
                # the evidence to a model if time runs out while awaiting input.
                if paused:
                    raise asyncio.CancelledError
            else:
                flow.status = "done"
        finally:
            task.cancel()
            signal.cancel()
            await asyncio.gather(task, signal, return_exceptions=True)
        guard()
        result = packet()
        if not result["sources"]:
            reason = failures[0]["reason"] if failures else "Suche oder Filter ändern"
            if flow.undated:
                reason = "Keine Quelle mit überprüfbarem Veröffentlichungsdatum"
            raise HTTPException(502, "Keine erreichbaren, belegbaren Quellen · " + reason)
        event(f"{len(result['sources'])} Belege ausgewählt", "analyze")
        return result
    finally:
        _active.pop(ctx["jid"], None)


def active_flow(jid, p, *, deep=True):
    from .chat import verify_job

    with db() as c:
        user, _, _ = verify_job(c, jid)
        check(user.session == p.session and p.scope is None)
        if deep:
            user.need("research")
    flow = _active.get(jid)
    check(not deep or flow and flow.deep, "Keine mehrstufige Recherche", 409)
    check(
        flow and flow.status in ("paused", "pausing", "running") and not flow.finish.is_set(),
        "Recherche bereits abgeschlossen",
        409,
    )
    return flow


@router.get("/research/{jid}/control")
async def pending(jid: str, p: User):
    flow = active_flow(jid, p)
    check(flow.status == "paused", "Recherche ist nicht pausiert", 409)
    return {"revision": flow.revision, "pending": flow.pending()}


@router.post("/research/{jid}/control")
async def intervene(jid: str, body: Intervention, p: User):
    return active_flow(jid, p).change(body)


@router.post("/research/{jid}/complete")
async def complete(jid: str, p: User):
    flow = active_flow(jid, p, deep=False)
    check(flow.collected, "Noch keine Belege für eine Auswertung", 409)
    flow.finish.set()
    return {"ok": True}


def check_citations(text, extra):
    from .research_evidence import check_citations as bind

    return bind(text, extra)


def _read_evidence(p, mid, *, exporting=False):
    """Apply the same access checks on each read and after rendering a report."""
    from .chat import accessible

    with db() as c:
        user = current(c, p.session)
        if exporting:
            user.need("export")
        msg = c.one("SELECT * FROM messages WHERE id=? AND role='assistant'", mid)
        check(msg, "Antwort fehlt", 404)
        require(c, user, msg["chat"], "chat")
        clean = accessible(c, user, msg)
        meta = clean["meta"]
        packet = evidence(meta)
        check(packet.get("sources"), "Keine verfügbaren Belege", 404)
        # Never pass live context, tools, private settings or a hidden Office draft to the reader.
        data = {
            k: packet[k]
            for k in ("sources", "citations", "uncited", "failed", "conflicts", "quality", "research")
            if k in packet
        }
        if meta.get("generate") or meta.get("edit"):
            data["artifact"] = True
        return clean["text"], data, clean["state"]


@router.get("/research/{mid}/evidence")
def source_details(mid: str, p: User):
    from .research_evidence import review

    text, packet, state = _read_evidence(p, mid)
    if state == "done" and text and not packet.get("artifact"):
        packet["review"] = review(text, packet["sources"])
        _read_evidence(p, mid)
    return packet


@router.get("/research/{mid}/report")
def report(mid: str, p: User, format: Literal["docx", "pdf"] = "docx"):
    from .research_report import render

    response = render(format, *_read_evidence(p, mid, exporting=True))
    _read_evidence(p, mid, exporting=True)
    return response
