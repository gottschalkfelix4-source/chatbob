"""Bounded public page retrieval and an in-memory passage index for a single question."""

from __future__ import annotations

import asyncio
import json
import sqlite3
from contextlib import closing
from io import StringIO
from urllib.parse import unquote, urljoin, urlsplit
from urllib.robotparser import RobotFileParser

from bs4 import NavigableString, Tag
from fastapi import HTTPException

from .db import check
from .network import bounded, outbound_client

AGENT = "Chatbob"
MAX_BYTES = 1024 * 1024
BLOCKS = frozenset(
    [
        "address",
        "article",
        "aside",
        "blockquote",
        "br",
        "caption",
        "dd",
        "details",
        "div",
        "dl",
        "dt",
        "fieldset",
        "figcaption",
        "figure",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "hr",
        "li",
        "main",
        "ol",
        "p",
        "pre",
        "section",
        "summary",
        "table",
        "td",
        "th",
        "tr",
        "ul",
    ]
)
ARTICLES = {
    "Article",
    "NewsArticle",
    "ReportageNewsArticle",
    "BlogPosting",
    "TechArticle",
    "ScholarlyArticle",
}


def article_details(dom):
    """Read a single article's embedded metadata as bounded JSON, never resolve a context or URL."""
    from .research import clean_text
    from .research_flow import timestamp

    articles = []
    budget = 96 * 1024
    for node in dom.find_all("script", type="application/ld+json", limit=16):
        body = node.string
        if not body:
            continue
        budget -= len(body)
        if budget < 0:
            return "", ""
        try:
            data = json.loads(body)
        except (ValueError, RecursionError):
            continue
        if isinstance(data, dict):
            data = data.get("@graph", [data])
        if not isinstance(data, list) or len(data) > 100:
            continue
        for item in data:
            if not isinstance(item, dict):
                continue
            kind = item.get("@type")
            kinds = kind if isinstance(kind, list) else [kind]
            if any(isinstance(k, str) and k in ARTICLES for k in kinds):
                articles.append(item)
    if len(articles) != 1:
        return "", ""
    item = articles[0]
    stamp = clean_text(item.get("datePublished"), 48)
    authors = item.get("author", [])
    people = []
    for author in (authors if isinstance(authors, list) else [authors])[:3]:
        name = clean_text(author.get("name") if isinstance(author, dict) else author, 80)
        if name and "@" not in name and "://" not in name:
            people.append(name)
    # JSON may contain unmatched surrogate escapes, which are not UTF-8.
    byline = ", ".join(people)[:120].encode("utf-8", "ignore").decode()
    return (stamp if timestamp(stamp) is not None else ""), byline


def _named_rows(table, budget):
    """Keep the original column labels with each short data row. Never guess merged headings."""
    if table.find("table"):
        return
    rows = table.find_all("tr", limit=502)
    if not 2 <= len(rows) <= 501:
        return
    labels = []
    output = []
    if caption := table.find("caption", recursive=False):
        output.append(caption.get_text(" ", strip=True))
        budget -= len(output[0].encode("utf-8")) + 1
    for row in rows:
        cells = row.find_all(["td", "th"], recursive=False, limit=17)
        if not 2 <= len(cells) <= 16 or any(
            c.get("rowspan", "1") != "1" or c.get("colspan", "1") != "1" for c in cells
        ):
            return
        values = [" ".join(c.get_text(" ", strip=True).split()) for c in cells]
        if not labels:
            if (
                any(c.name != "th" or c.get("scope", "col") != "col" for c in cells)
                or not all(values)
                or len(set(values)) != len(values)
            ):
                return
            labels = values
            continue
        if len(values) != len(labels) or any(
            c.name == "th" and (i != 0 or c.get("scope", "row") != "row") for i, c in enumerate(cells)
        ):
            return
        line = " | ".join(f"{key}: {value}" for key, value in zip(labels, values, strict=True))
        budget -= len(line.encode("utf-8")) + 1
        if len(line) > 380 or budget < 0:
            return
        output.append(line)
    return "\n".join(output)


def html_text(root):
    """Join inline text within a paragraph before ranking and preserve semantic block boundaries."""
    parts = []
    stack = [root]
    budget = 128 * 1024
    candidates = 32
    formatted = False
    while stack:
        node = stack.pop()
        if node is None:
            parts.append("\n")
        elif type(node) is NavigableString:
            # Exclude HTML comments, doctypes and other subclasses. Keep inline
            # punctuation, spacing and word joins (e.g. <strong>41</strong> %).
            parts.append(str(node).replace("\r", " ").replace("\n", " "))
        elif isinstance(node, Tag):
            if node.name == "table" and candidates and budget > 0:
                candidates -= 1
                if rows := _named_rows(node, budget):
                    budget -= len(rows.encode("utf-8"))
                    formatted = True
                    parts.extend(("\n", rows, "\n"))
                    continue
            if node.name in BLOCKS:
                parts.append("\n")
                stack.append(None)
            stack.extend(reversed(node.contents))
    return "".join(parts), formatted


def blocks_for(text):
    """Keep long paragraphs searchable, including terms near their end."""
    from .research import clean_text

    blocks = []
    for raw in StringIO(text, newline=None):
        line = clean_text(raw, len(raw))
        start = 0
        while start < len(line):
            # A matching block must fit even when all three ranked hits
            # share the 1,200-character passage budget.
            stop = min(start + 380, len(line))
            if stop < len(line):
                boundary = line.rfind(" ", start + 230, stop + 1)
                if boundary > start:
                    stop = boundary
            blocks.append(line[start:stop].strip())
            if len(blocks) == 4096:
                return blocks
            start = stop
    return blocks


def passages(blocks, words):
    """Select neighboring paragraphs, never passing the user's raw query as FTS syntax."""
    from .knowledge_index import STOP

    terms = {t.casefold()[:60] for t in words if t.isalnum()}
    tokens = sorted(terms - STOP or terms)[:36]
    if not tokens or len(blocks) < 3:
        return None
    try:
        with closing(sqlite3.connect(":memory:")) as c:
            c.execute(
                "CREATE VIRTUAL TABLE parts USING fts5(body, tokenize='unicode61 remove_diacritics 2')"
            )
            c.executemany("INSERT INTO parts(rowid,body) VALUES (?,?)", enumerate(blocks, 1))
            rows = c.execute(
                "SELECT rowid FROM parts WHERE parts MATCH ? ORDER BY rank LIMIT 3",
                (" OR ".join('"' + x + '"' for x in tokens),),
            ).fetchall()
    except sqlite3.OperationalError:
        # Some custom SQLite builds lack FTS5. The ordinary text scorer remains available.
        return None
    if not rows:
        return None
    selected = []
    starts = {row - 1 for (row,) in rows}
    budget = (1200 - 3 * (len(rows) - 1)) // len(rows)
    for (row,) in rows:
        items = [blocks[row - 1]]
        for i in range(row, min(len(blocks), row + 5)):
            if i in starts:
                break
            items.append(blocks[i])
        selected.append(" ".join(items)[:budget])
    return " … ".join(selected)


def _extra_disallows(lines):
    """Keep robots disallows that Python's literal-prefix parser can miss."""
    groups = {"*": [], AGENT.lower(): []}
    agents = set()
    have_rules = False
    for line in lines:
        key, _, content = line.partition("#")[0].partition(":")
        key, value = key.strip().lower(), content.strip()
        if key == "user-agent":
            if have_rules:
                agents.clear()
                have_rules = False
            if value.lower() in groups:
                agents.add(value.lower())
        elif key in ("allow", "disallow", "crawl-delay", "request-rate"):
            have_rules = True
            if key == "disallow" and value and ("*" in value or "$" in value):
                for agent in agents:
                    groups[agent].append(value)
    return groups[AGENT.lower()] + groups["*"]


def _matches(pattern, path):
    # Match '*' and terminal '$' without compiling a site's rules as regex.
    exact = pattern.endswith("$")
    first, *pieces = pattern.removesuffix("$").split("*")
    if not path.startswith(first):
        return False
    pos = len(first)
    if exact:
        if not pieces:
            return pos == len(path)
        end = pieces.pop()
        if not path.endswith(end):
            return False
        stop = len(path) - len(end)
    else:
        stop = len(path)
    for piece in pieces:
        if piece:
            found = path.find(piece, pos, stop)
            if found < 0:
                return False
            pos = found + len(piece)
    return pos <= stop


async def robots(client, root, opts, guard):
    if root not in opts._robots:
        guard()
        async with client.request("GET", root + "/robots.txt", allow_redirects=False) as response:
            if response.status in (404, 410):
                opts._robots[root] = (None, ())
            else:
                check(
                    response.status == 200
                    and response.content_type == "text/plain"
                    and response.headers.get("Content-Encoding", "identity") == "identity",
                    "Crawler-Regeln nicht verfügbar",
                    502,
                )
                raw = await bounded(response, 512 * 1024)
                rules = RobotFileParser()
                lines = raw.decode("utf-8-sig", "replace").splitlines()
                try:
                    rules.parse(lines)
                except (ValueError, TypeError, OverflowError):
                    raise HTTPException(502, "Crawler-Regeln nicht lesbar") from None
                opts._robots[root] = rules, _extra_disallows(lines)
    return opts._robots[root]


async def crawl(url, opts, queries, guard):
    from .research import PUBLIC_CONFIG, extract_page, public_url

    clean, host = public_url(url, opts)
    root = "https://" + urlsplit(clean).netloc
    config = {
        **PUBLIC_CONFIG,
        "timeout": 7,
        "headers": {"Accept-Language": opts.language + "-" + opts.region},
    }
    async with outbound_client(config, "", clean, guard) as client:
        rules, disallow = await robots(client, root, opts, guard)
        for _ in range(3):
            guard()
            path = clean.removeprefix(root)
            decoded = unquote(path)
            check(
                (not rules or rules.can_fetch(AGENT, clean))
                and not any(
                    _matches(pattern, path) or _matches(unquote(pattern), decoded) for pattern in disallow
                ),
                "Seite erlaubt keinen automatischen Abruf",
                502,
            )
            if rules:
                delay = rules.crawl_delay(AGENT)
                rate = rules.request_rate(AGENT)
                spacing = max(delay or 0, rate.seconds / max(1, rate.requests) if rate else 0)
                if spacing:
                    check(spacing <= 2, "Abrufabstand der Quelle zu groß", 502)
                    await asyncio.sleep(spacing)
                    guard()
            async with client.request("GET", clean, allow_redirects=False) as response:
                if response.status in (301, 302, 303, 307, 308):
                    check(not opts.recheck, "Originalseite wurde umgeleitet · Adresse erneut prüfen", 502)
                    try:
                        new, _ = public_url(urljoin(clean, response.headers.get("Location", "")), opts)
                    except (HTTPException, ValueError):
                        raise HTTPException(502, "Weiterleitung gesperrt") from None
                    check(
                        new != clean and "https://" + urlsplit(new).netloc == root,
                        "Zielwechsel gesperrt",
                        502,
                    )
                    clean = new
                    continue
                check(response.status == 200, f"HTTP {response.status} · Seite nicht verfügbar", 502)
                check(
                    response.headers.get("Content-Encoding", "identity") == "identity",
                    "Komprimierte Seite",
                    502,
                )
                mime, charset = response.content_type, response.charset
                check(
                    mime in ("text/html", "application/xhtml+xml", "text/plain"),
                    "Seitenformat nicht lesbar",
                    502,
                )
                raw = await bounded(response, MAX_BYTES)
                break
        else:
            raise HTTPException(502, "Zu viele Weiterleitungen")
    guard()
    try:
        page = await asyncio.to_thread(extract_page, raw, mime, charset, queries)
    except (ValueError, RecursionError, AssertionError, UnicodeError):
        raise HTTPException(502, "Seite nicht lesbar") from None
    guard()
    return {**page, "url": clean, "origin": host}
