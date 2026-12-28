"""Bounded public page retrieval and an in-memory passage index for a single question."""

from __future__ import annotations

import asyncio
import sqlite3
from contextlib import closing
from urllib.parse import urljoin, urlsplit
from urllib.robotparser import RobotFileParser

from fastapi import HTTPException

from .db import check
from .network import bounded, outbound_client

AGENT = "Chatbob"
MAX_BYTES = 1024 * 1024


def passages(blocks, words):
    """Select neighboring paragraphs, never passing the user's raw query as FTS syntax."""
    tokens = sorted({t.casefold()[:60] for t in words if t.isalnum()})[:36]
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
    seen = set()
    selected = []
    for (row,) in rows:
        items = []
        for i in (row - 1, row, row + 1):
            if i < len(blocks) and i not in seen:
                seen.add(i)
                items.append(blocks[i])
        if items:
            selected.append(" ".join(items)[: max(400, 1200 // len(rows))])
    return " … ".join(selected)


async def robots(client, root, opts, guard):
    if root not in opts._robots:
        guard()
        async with client.request("GET", root + "/robots.txt", allow_redirects=False) as response:
            if response.status in (404, 410):
                opts._robots[root] = None
            else:
                check(
                    response.status == 200 and response.content_type == "text/plain",
                    "Crawler-Regeln nicht verfügbar",
                    502,
                )
                raw = await bounded(response, 512 * 1024)
                rules = RobotFileParser()
                rules.parse(raw.decode("utf-8-sig", "replace").splitlines())
                opts._robots[root] = rules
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
        rules = await robots(client, root, opts, guard)
        for _ in range(3):
            guard()
            check(
                not rules or rules.can_fetch(AGENT, clean), "Seite erlaubt keinen automatischen Abruf", 502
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
