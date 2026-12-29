"""Consent-bound, sequential retrieval. Untrusted sources never schedule another query."""

from __future__ import annotations

import asyncio
import json
import re
from collections import defaultdict
from datetime import UTC, datetime
from ipaddress import ip_address
from typing import Literal
from urllib.parse import parse_qsl, unquote, urlencode, urlunsplit

from bs4 import BeautifulSoup
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, PrivateAttr, ValidationError

from .auth import User
from .db import check, db, encode, now
from .network import bounded, parts, permitted, request, route
from .policy import current, policy_local, require
from .providers import builtin_search_enabled, service_for
from .quotas import ceilings

router = APIRouter(prefix="/api")
_stops: dict[str, asyncio.Event] = {}
PUBLIC_CONFIG = {"internal": False, "timeout": 9, "idle": 5, "connect": 4, "queue": 3}
DOMAIN = r"(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}"
SENSITIVE = re.compile(
    r"(?i)(?:api[_-]?key|credential|secret|password|passwort|bearer|auth(?:orization)?|token|session|signature|jwt|cookie)(?:\s*[:=]\s*|\s+)\S+|(?:sk-|g[h]p_|xox[bp]-)\S+"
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
    connector: str = Field(default="", max_length=64)
    allow: list[str] = Field(default=[], max_length=20)
    deny: list[str] = Field(default=[], max_length=20)
    urls: list[str] = Field(default=[], max_length=12)


def clean_text(value, n=480):
    if not isinstance(value, str):
        return ""
    return " ".join(re.sub(r"[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]", " ", value).split())[:n]


def wants_web(text):
    """Only explicit web requests, public links and clearly time-sensitive questions."""
    value = text.strip().lower()
    if re.search(
        r"\b(?:ohne (?:web|internet|online)|nicht (?:im (?:web|internet)|online)|do not search|no web|offline)\b",
        value,
    ):
        return False
    return bool(
        URL.search(value)
        or re.search(
            r"\b(?:durchsuche? (?:das )?(?:web|internet)|websuche|internetsuche|google mal|"
            r"(?:such(?:e)?|finde|prüfe|recherchiere|schau|guck|sieh|schlage|suche nach)\b.{0,65}?"
            r"\b(?:im (?:web|internet|netz)|online|internet|auf google)|"
            r"recherchier(?:e|en)?|search (?:the )?(?:web|internet|online)|look up|browse the web|"
            r"aktuell(?:e|er|es|en|em)?|neueste[nrs]?|neuste[nrs]?|tagesaktuell|"
            r"wetter(?:vorhersage|bericht)?|nachrichtenlage|schlagzeilen|news|latest|weather|headlines|"
            r"(?:kurs|preis|wetter|ergebnisse|nachrichten|spielplan|spielstand) (?:von |für )?(?:heute|morgen))\b",
            value,
        )
    )


def safe_quick_search(body, opts):
    # Do not silently forward sensitive details, private context or URL parameters.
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
            len(body.text) > 220,
            SENSITIVE.search(body.text),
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
        first,
    )


def terms(text, auto=False):
    """Use only the user's reviewed terms, never document/history content or result text."""
    text = unquote(text[:4096])
    text = SENSITIVE.sub(" ", text)
    text = re.sub(
        r"(?i)https?://\S+|\S*@\S*|(?:\S*[\\/])\S*|\b(?:[a-z0-9_-]{30,}|\w+\.(?:pdf|docx?|xlsx?|pptx?|csv|txt))\b",
        " ",
        text,
    )
    text = re.sub(r"(?<!\w)\+?\d(?:[ ().-]*\d){6,}(?!\w)", " ", text)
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
    result = " ".join(tokens)[:260].strip()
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
            re.fullmatch(DOMAIN, host)
            and not host.endswith((".local", ".lan", ".internal", ".localhost", ".home.arpa")),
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
    decoded = unquote(unquote(u.path + "?" + u.query))
    check(
        not re.search(r"[@\\\x00-\x1f]", decoded) and not SENSITIVE.search(decoded),
        "Private Links sind gesperrt",
        422,
    )
    query = []
    for k, v in parse_qsl(u.query, keep_blank_values=True):
        if k.lower() in TRACKING or k.lower().startswith("utm_"):
            continue
        check(
            not PRIVATE_QUERY.search(unquote(k)) and not re.fullmatch(r"[a-zA-Z0-9_-]{40,}", v),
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
        len(obj.urls) + bool(obj.connector) <= obj.limit, "Quellenlimit ist kleiner als die Vorauswahl", 422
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


def prepare_search(c, p, ctx, body):
    p.need("web")
    check(not ctx["local"], "Nur lokal · Websuche gesperrt")
    deep = body.mode == "research"
    if deep:
        p.need("research")
        ctx["refs"].append({"feature": "research"})
    ctx["refs"].append({"feature": "web", "external": True})
    direct = [v.rstrip(").,;") for v in URL.findall(body.text)][:6] if not body.search else []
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
    check(opts.web or opts.social or opts.urls, "Mindestens eine öffentliche Quelle wählen", 422)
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
    builtin = services.get("search", {}).get("profile") == "builtin"
    calls = len(services)
    if builtin:
        from .builtin_search import targets

        destinations = targets(opts)
        calls += len(destinations) - 1
        labels.extend(destinations)
    if opts.fulltext and opts.web:
        labels.append(f"öffentliche HTTPS-Originalseiten · maximal {opts.limit}")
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
    count = len(body.models)
    if count > 1:
        labels.append(f"Abrufe pro Modell · {count} getrennte Läufe")
    return {
        "target": " · ".join(labels),
        "builtin": builtin,
        "quick": builtin and safe_quick_search(body, opts) and not ctx["project"] and not ctx["temporary"],
        "queries": queries,
        "services": services,
        "options": opts.model_dump(),
        "maxCalls": count * len(queries) * calls,
        "maxPages": count * (opts.limit if opts.web and opts.fulltext else len(opts.urls)),
    }


def recent(date, period):
    if not date or not period:
        return True
    try:
        parsed = datetime.fromisoformat(date)
        delta = now() / 1000 - (parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)).timestamp()
        return -86400 <= delta <= RANGES[period] * 86400
    except (ValueError, TypeError, OverflowError, OSError):
        return True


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


class TestQuery(BaseModel):
    query: str = Field(min_length=1, max_length=260)
    project: str | None = None
    chat: str | None = None
    consent: bool = False
    connection: str
    rev: int
    profile: str = Field(min_length=1, max_length=250)
    search: dict = {}


@router.post("/research/test")
async def test_query(body: TestQuery, p: User):
    check(body.consent, "Suchabfrage ausdrücklich bestätigen", 428)
    opts = options(body.search)
    check(
        opts.web and not (opts.social or opts.urls or opts.connector),
        "Nur eine Testabfrage zugelassen",
        422,
    )

    def guard():
        with db() as c:
            user = current(c, p.session)
            user.need("web")
            for oid, kind in ((body.chat, "chat"), (body.project, "project")):
                if oid:
                    check(
                        not policy_local(c, require(c, user, oid, kind, "edit")),
                        "Nur lokal · Websuche gesperrt",
                    )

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
            matches = await query_provider(p, "search", desc, terms(body.query), opts, guard)
    except TimeoutError:
        raise HTTPException(504, "Suchdienst antwortet zu langsam") from None
    return {"count": min(opts.limit, len(matches)), "ms": now() - start, "message": desc["profile"]}


def extract_page(data, mime, encoding, queries):
    try:
        text = data.decode(encoding or "utf-8", "replace")
    except (ValueError, LookupError, TypeError):
        text = data.decode("utf-8", "replace")
    title = ""
    published = ""
    if mime != "text/plain":
        dom = BeautifulSoup(text, "html.parser")
        if dom.title:
            title = clean_text(dom.title.get_text(" "), 145)
        stamp = dom.select_one("meta[property='article:published_time'], meta[name='date'], time[datetime]")
        if stamp:
            published = clean_text(stamp.get("content") or stamp.get("datetime"), 48)
        for tag in dom.select(
            "script,style,noscript,svg,template,object,form,nav,iframe,footer,header,[hidden],[aria-hidden=true]"
        ):
            tag.decompose()
        root = dom.find("article") or dom.find("main") or dom.body or dom
        text = root.get_text("\n", strip=True)
    blocks = [clean_text(x, 1600) for x in text.splitlines() if x.strip()][:1200]
    words = set(re.findall(r"\w{3,}", " ".join(queries).lower()))

    def rank(i):
        matches = sum(w in blocks[i].lower() for w in words)
        return matches, min(180, len(blocks[i]))

    if not title:
        title = blocks[0][:95] if blocks else ""
    first = max(range(len(blocks)), key=rank) if blocks and words else 0
    from .web_crawler import passages

    excerpt = clean_text(passages(blocks, words) or " ".join(blocks[first : first + 12]), 1200)
    check(excerpt, "Kein lesbarer Seitentext", 502)
    return {"kind": "fulltext", "text": excerpt, "published": published, "title": title, "fetched": now()}


async def fetch_page(url, opts, queries, guard):
    if opts._builtin:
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


def fit_sources(items):
    # The chat planner reserves 6,000 UTF-8 bytes for evidence and citation instructions.
    selected = []
    for s in items:
        if len(encode([*selected, {**s, "text": s["text"][:80]}]).encode()) > 5450:
            continue
        selected.append({**s, "text": s["text"][:80]})
    for n, item in enumerate(selected):
        remaining = (5450 - len(encode(selected).encode())) // (len(selected) - n)
        full = next(s["text"] for s in items if s["url"] == item["url"])
        tail = full[len(item["text"]) :].encode()[:remaining].decode("utf-8", "ignore")
        item["text"] += tail
        while len(encode(selected).encode()) > 5450:
            item["text"] = item["text"][:-1]
    return selected


async def investigate(p, ctx, body, guard, progress):
    plan = ctx["search"]
    opts = options(plan["options"])
    opts._builtin = plan.get("builtin", False)
    started = now()
    deadline = asyncio.get_running_loop().time() + opts.timeout
    events = []
    accepted = []
    failures = []
    seen = set()
    seen_text = set()
    later = []
    visits = 0
    stop = _stops[ctx["jid"]] = asyncio.Event()

    def packet():
        sources = fit_sources(accepted)
        return {"sources": sources, "failed": failures.copy(), "conflicts": conflicts(sources)}

    def event(text, phase="search", host=None):
        guard()
        if events:
            events[-1].pop("packet", None)
        events.append(
            {"text": text, "phase": phase, "host": host, "ms": now() - started, "packet": packet()}
        )
        progress(events)

    def unavailable(origin, reason):
        if len(failures) < 30:
            failures.append({"origin": origin, "reason": reason})
        event(origin + " · " + reason)

    def push(item):
        token = " ".join(item["text"].lower().split())
        if token and token not in seen_text and len(accepted) < opts.limit:
            seen_text.add(token)
            accepted.append(item)
            event(item["origin"] + " · " + item["title"][:90], "analyze")

    async def accept(hit, original=False):
        nonlocal visits
        if stop.is_set() or len(accepted) >= opts.limit:
            return
        if original or (opts.fulltext and hit["kind"] == "snippet" and visits < opts.limit):
            visits += 1
            event("Originalseite prüfen · " + hit["origin"], "fetch", hit["origin"])
            try:
                # Leave time to retain the search excerpt before the outer deadline.
                async with asyncio.timeout_at(deadline - 0.25):
                    page = await fetch_page(hit["url"], opts, plan["queries"], guard)
                if page["published"] and not recent(page["published"], opts.period):
                    unavailable(hit["origin"], "Außerhalb des Zeitraums")
                    return
                hit = {**hit, **{k: v for k, v in page.items() if v}}
            except TimeoutError:
                unavailable(hit["origin"], "Zeitlimit für Seitenabruf erreicht")
            except HTTPException as e:
                guard()
                unavailable(hit["origin"], e.detail)
        push(hit)

    async def retrieve():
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
                    "text": clean_text(encode(row["result"]), 1200),
                    "kind": "connector",
                    "url": "",
                    "fetched": row["created"],
                }
            )
        for url in opts.urls:
            if stop.is_set():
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
        jobs = [(kind, desc, q) for q in plan["queries"] for kind, desc in plan["services"].items()]
        for n, (kind, desc, q) in enumerate(jobs, 1):
            if stop.is_set() or len(accepted) >= opts.limit:
                break
            event(f"Suchlauf {n}/{len(jobs)} · {q}")
            try:
                rows = await query_provider(p, kind, desc, q, opts, guard)
            except HTTPException as e:
                guard()
                if e.status_code not in (502, 504):
                    raise
                unavailable(desc["target"], e.detail)
                continue
            hosts = {x["origin"] for x in accepted}
            # Give later approved steps a chance to provide independent evidence.
            rows.sort(key=lambda hit: (hit["origin"] in hosts, not bool(hit["published"])))
            count = max(1, (opts.limit - len(accepted)) // (len(jobs) - n + 1))
            for hit in rows:
                if stop.is_set():
                    return
                token = hit["url"].rstrip("/")
                if token in seen:
                    continue
                seen.add(token)
                if count > 0:
                    await accept(hit)
                    count -= 1
                elif len(later) < 36:
                    later.append(hit)
        for hit in later:
            if stop.is_set() or len(accepted) >= opts.limit:
                break
            await accept(hit)

    try:
        event("Recherche gestartet")
        task = asyncio.create_task(retrieve())
        signal = asyncio.create_task(stop.wait())
        try:
            finished, _ = await asyncio.wait(
                [task, signal], timeout=opts.timeout, return_when=asyncio.FIRST_COMPLETED
            )
            if task in finished:
                await task
            elif signal in finished:
                event("Zwischenstand zur Auswertung übernommen")
            else:
                unavailable("Recherche", "Zeitlimit erreicht")
        finally:
            task.cancel()
            signal.cancel()
            await asyncio.gather(task, signal, return_exceptions=True)
        guard()
        result = packet()
        if not result["sources"]:
            reason = failures[0]["reason"] if failures else "Suche oder Filter ändern"
            raise HTTPException(502, "Keine erreichbaren, belegbaren Quellen · " + reason)
        event(f"{len(result['sources'])} Belege ausgewählt", "analyze")
        return result
    finally:
        _stops.pop(ctx["jid"], None)


@router.post("/research/{jid}/complete")
async def complete(jid: str, p: User):
    from .chat import verify_job

    with db() as c:
        user, _, _ = verify_job(c, jid)
        check(user.session == p.session)
    check(jid in _stops, "Recherche bereits abgeschlossen", 409)
    _stops[jid].set()
    return {"ok": True}


def check_citations(text, extra):
    sources = extra["sources"]
    urls = {x["url"]: i for i, x in enumerate(sources, 1) if x.get("url")}
    found = set()
    bad = False

    def cited(n):
        nonlocal bad
        if not 1 <= n <= len(sources):
            bad = True
            return "(Beleg fehlt)"
        found.add(n)
        return f"[{n}](#source-{n})"

    def link(m):
        nonlocal bad
        url = m.group(0).rstrip(".,;:)")
        if url in urls:
            return "[" + str(urls[url]) + "]"
        bad = True
        return "(unbestätigter Link entfernt)"

    text = re.sub(
        r"!?\[([^\]\n]*)\]\(([^)\n]+)\)",
        lambda m: m.group(2) if m.group(2).lower().startswith(("http:", "https:")) else m.group(1),
        text,
    )
    text = URL.sub(link, text)
    text = re.sub(r"\[(\d{1,8})\]", lambda m: cited(int(m.group(1))), text)
    extra["uncited"] = bad or not found
    return text


@router.get("/research/{mid}/report")
def report(mid: str, p: User, format: Literal["docx", "pdf"] = "docx"):
    from .chat import accessible
    from .research_report import render

    def load():
        with db() as c:
            user = current(c, p.session)
            user.need("export")
            msg = c.one("SELECT * FROM messages WHERE id=? AND role='assistant'", mid)
            check(msg, "Antwort fehlt", 404)
            require(c, user, msg["chat"], "chat")
            clean = accessible(c, user, msg)
            meta = clean["meta"]
            packet = (
                meta
                if meta.get("sources")
                else next((e["packet"] for e in reversed(meta.get("events", [])) if e.get("packet")), {})
            )
            check(packet.get("sources"), "Keine verfügbaren Belege", 404)
            return clean["text"], packet, clean["state"]

    response = render(format, *load())
    load()
    return response
