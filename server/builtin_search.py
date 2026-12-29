"""Keyless search providers. Only return normalized links, never fetch a result here."""

from __future__ import annotations

import asyncio
import json
import re
import weakref
from datetime import datetime
from urllib.parse import parse_qs, quote, urlsplit

from fastapi import HTTPException
from lxml import etree

from . import network

DDG = "https://html.duckduckgo.com/html/"
WIBY = "https://wiby.me/json/"
NEWS = "https://www.tagesschau.de/api2u/search"
WIKI = {
    lang: f"https://{lang}.wikipedia.org/w/rest.php/v1/search/page"
    for lang in ("de", "en", "es", "it", "fr")
}
RANGE = {"day": "d", "week": "w", "month": "m", "year": "y"}
MAX_RESPONSE = 1024 * 1024
# A challenge or explicit refusal is not an invitation to retry with another identity.
_paused = weakref.WeakKeyDictionary()


def targets(opts) -> list[str]:
    """The complete list of potential query recipients, also used by the consent UI."""
    urls = [DDG]
    if not opts.period and not (opts.datedOnly and (not opts.fulltext or opts.pages == 0)):
        urls.extend((WIBY, WIKI[opts.language]))
    if opts.language == "de":
        urls.append(NEWS)

    def enabled(url):
        host = urlsplit(url).hostname
        if any(host == d or host.endswith("." + d) for d in opts.deny):
            return False
        # A site-specific index cannot produce a match outside that site.
        if opts.allow and url not in (DDG, WIBY):
            return any(host == d or host.endswith("." + d) for d in opts.allow)
        return True

    return [url for url in urls if enabled(url)]


def _params(target, query, opts):
    if target == DDG:
        region = "uk" if opts.region == "GB" else opts.region.lower()
        params = {"q": query, "kl": f"{region}-{opts.language}", "kp": "1"}
        if opts.period:
            params["df"] = RANGE[opts.period]
        return params
    if target == NEWS:
        return {"searchText": query, "pageSize": str(min(16, opts.limit * 2))}
    if target == WIBY:
        return {"q": query}
    return {"q": query, "limit": str(min(20, opts.limit * 2))}


def _html(raw):
    parser = etree.HTMLParser(encoding="utf-8", no_network=True, recover=True, huge_tree=False)
    doc = etree.fromstring(raw, parser)
    if doc is None:
        raise ValueError
    for node in doc.xpath("//script|//style|//template|//svg|//noscript|//*[@hidden]"):
        parent = node.getparent()
        if parent is None:
            raise ValueError
        parent.remove(node)
    return doc


def _text(node):
    return " ".join(node.itertext()).strip()


def _plain(value):
    if not isinstance(value, str) or not value.strip():
        return ""
    sample = value[:4096]
    if "<" not in sample and "&" not in sample:
        return sample
    return _text(_html(("<div>" + sample + "</div>").encode()))


def _link(value):
    """Unwrap only a DuckDuckGo result envelope. Never follow a redirect."""
    if not isinstance(value, str):
        return ""
    try:
        u = urlsplit(value)
        host = (u.hostname or "").lower().rstrip(".")
        if host in ("", "duckduckgo.com", "html.duckduckgo.com", "www.duckduckgo.com"):
            if u.path not in ("/l/", "/l"):
                return ""
            urls = parse_qs(u.query, max_num_fields=16).get("uddg", [])
            return urls[0] if len(urls) == 1 else ""
        if host.endswith(".duckduckgo.com"):
            return ""
        return value
    except ValueError:
        return ""


def _ddg(raw):
    doc = _html(raw)
    nodes = doc.xpath("//*[contains(concat(' ',normalize-space(@class),' '),' result ')]")
    results = []
    for node in nodes[:80]:
        classes = set(node.get("class", "").split())
        if classes.intersection({"result--ad", "result--sponsored", "result--ad--small"}) or node.xpath(
            ".//*[contains(@class,'badge--ad')]"
        ):
            continue
        anchors = node.xpath(".//a[contains(concat(' ',normalize-space(@class),' '),' result__a ')]")
        if not anchors:
            continue
        dest = _link(anchors[0].get("href"))
        snippet = node.xpath(".//*[contains(concat(' ',normalize-space(@class),' '),' result__snippet ')]")
        # Only structured metadata counts. Never promote a date from the
        # summary, which might refer to a different event altogether.
        dates = node.xpath(".//time/@datetime|.//*[contains(@class,'result__extras')]//span/text()")
        published = next(
            (
                date.strip()
                for date in dates
                if re.fullmatch(r"\d{4}-\d\d-\d\d(?:T[\d:.+Z-]+)?", date.strip())
            ),
            None,
        )
        results.append(
            {
                "url": dest,
                "title": _text(anchors[0]),
                "content": _text(snippet[0]) if snippet else "",
                "date": published,
            }
        )
    if not nodes and not doc.xpath("//*[contains(@class,'no-results')]"):
        raise ValueError  # Consent, challenge, or an unexpected markup change.
    return results


def _rows(target, raw, opts):
    if target == DDG:
        return _ddg(raw)
    doc = json.loads(raw)
    if target == WIBY:
        rows = doc
    elif isinstance(doc, dict):
        rows = doc.get("searchResults" if target == NEWS else "pages")
    else:
        raise ValueError
    if not isinstance(rows, list):
        raise TypeError
    out = []
    for row in rows[:80]:
        if not isinstance(row, dict):
            continue
        if target == WIBY:
            out.append(
                {
                    "url": row.get("URL"),
                    "title": _plain(row.get("Title")),
                    "content": _plain(row.get("Snippet") or row.get("Description")),
                }
            )
        elif target == NEWS:
            when = row.get("date")
            if opts.period:
                if not isinstance(when, str):
                    continue
                try:
                    datetime.fromisoformat(when)
                except ValueError:
                    continue
            text = _plain(row.get("firstSentence") or row.get("teasertext") or row.get("description"))
            parts = row.get("content")
            if not text and isinstance(parts, list):
                for part in parts[:12]:
                    if isinstance(part, dict) and part.get("type") in ("text", "paragraph", "intro", None):
                        text = _plain(part.get("value"))
                        if text:
                            break
            out.append(
                {
                    "url": row.get("detailsweb") or row.get("shareURL"),
                    "title": _plain(row.get("title")),
                    "content": text[:560],
                    "date": when,
                }
            )
        else:
            key = row.get("key")
            if not isinstance(key, str) or not key or len(key) > 512 or key.startswith(("/", ".")):
                continue
            url = f"https://{urlsplit(target).hostname}/wiki/" + quote(key, safe=":_()-")
            out.append(
                {
                    "url": url,
                    "title": row.get("title"),
                    "content": _plain(row.get("excerpt") or row.get("description")),
                }
            )
    return out


async def search(query: str, opts, guard) -> list[dict]:
    from .research import PUBLIC_CONFIG, normalize_results, terms
    from .research_flow import timestamp

    query = terms(query)
    loop = asyncio.get_running_loop()
    paused = _paused.setdefault(loop, {})
    success = False
    hits = []
    denied = False

    def authorize():
        nonlocal denied
        denied = True
        guard()
        denied = False

    cfg = {
        **PUBLIC_CONFIG,
        "timeout": min(7, max(2, opts.timeout // 3)),
        "internal": False,
        "headers": {"Accept-Language": f"{opts.language}-{opts.region},{opts.language};q=0.9"},
    }
    destinations = targets(opts)
    if not destinations:
        raise HTTPException(
            422, "Keine zulässige Suchquelle für diese Filter. Bitte Zeitraum und Domains prüfen."
        )
    for target in destinations:
        authorize()
        if paused.get(target, 0) > loop.time():
            continue
        try:
            async with network.request(
                cfg, None, target, "GET", guard=authorize, params=_params(target, query, opts)
            ) as response:
                if response.status != 200:
                    if response.status == 202:
                        paused[target] = loop.time() + 900
                    continue
                raw = await network.bounded(response, MAX_RESPONSE)
            authorize()
            rows = _rows(target, raw, opts)
            batch = normalize_results({"results": rows}, opts)
        except HTTPException as error:
            if denied or error.status_code not in (502, 504):
                raise
            if str(error.detail).startswith(("HTTP 403 ", "HTTP 429 ")):
                paused[target] = loop.time() + 900
            continue
        except (TypeError, ValueError, RecursionError, etree.LxmlError):
            if denied:
                raise
            if target == DDG:
                paused[target] = loop.time() + 900
            continue
        success = True
        # Undated snippets only qualify if an allowed original-page visit
        # can still supply the missing date. Keep searching for dated hits.
        eligible = [
            item for item in batch if not opts.datedOnly or timestamp(item.get("published")) is not None
        ]
        if target == DDG and len(eligible) >= opts.limit:
            return eligible[: opts.limit]
        if not opts.fulltext or opts.pages == 0:
            batch = eligible
        hits.extend(batch)
    authorize()
    if not success:
        raise HTTPException(
            502,
            "Die integrierte Websuche ist derzeit nicht erreichbar. Bitte später erneut versuchen oder einen eigenen Suchdienst einrichten.",
        )
    # A named subject such as "Brandenburger Tor" is a closer match than
    # an article about the nearby station that happens to add "Berlin".
    # Keep provider order for ties, diversify the first results when possible.
    phrase = query.casefold()
    words = set(phrase.split())

    def rank(hit):
        title = hit["title"].casefold()
        tokens = set(re.findall(r"[\w-]+", title))
        matches = len(words & tokens)
        exact = bool(title and (title == phrase or (len(tokens) > 1 and title in phrase)))
        return matches + matches / max(len(tokens), 1) + 2 * exact

    found = {}
    for hit in sorted(
        hits,
        key=lambda hit: (opts.datedOnly and timestamp(hit.get("published")) is not None, rank(hit)),
        reverse=True,
    ):
        found.setdefault(hit["url"].rstrip("/"), hit)
    primary, extra, hosts = [], [], {}
    for hit in found.values():
        host = hit["origin"]
        hosts[host] = hosts.get(host, 0) + 1
        (primary if hosts[host] <= 2 and rank(hit) > 0 else extra).append(hit)
    matches = primary + extra
    if opts.datedOnly:
        matches.sort(key=lambda hit: timestamp(hit.get("published")) is None)
    return matches[: opts.limit]
