"""Optional live test: public search plus robots-aware crawl. No accounts or LLM."""

import asyncio
import sys
import time

from fastapi import HTTPException

from server import builtin_search, web_crawler
from server.research import Search


async def run():
    # Fixed public fixture; do not allow arbitrary URLs or personal terms.
    query = "Brandenburger Tor"
    opts = Search(limit=4, fulltext=True, pages=1, timeout=24, allow=["de.wikipedia.org"])
    opts._builtin = True
    start = time.monotonic()
    hits = await builtin_search.search(query, opts, lambda: None)
    assert hits and all(row["origin"] == "de.wikipedia.org" for row in hits)
    hit = next((h for h in hits if query.lower() in h["title"].lower()), None)
    assert hit, "No relevant matching result"
    elapsed = time.monotonic() - start
    print(f"search: {len(hits)} matching source(s) in {elapsed:.2f}s", flush=True)
    start = time.monotonic()
    page = await web_crawler.crawl(hit["url"], opts, [query], lambda: None)
    assert page["kind"] == "fulltext" and page["origin"] == hit["origin"]
    assert len(page["text"]) > 160 and "brandenburger" in page["text"].lower()
    print(
        f"crawl: verified {page['origin']} excerpt ({len(page['text'])} chars), {time.monotonic() - start:.2f}s"
    )


if __name__ == "__main__":
    try:
        asyncio.run(run())
    except HTTPException as error:
        print(f"HTTP {error.status_code}: {error.detail}", file=sys.stderr)
        raise SystemExit(1) from None
