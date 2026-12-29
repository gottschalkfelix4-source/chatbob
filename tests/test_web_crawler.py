import asyncio
from contextlib import asynccontextmanager
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from server import web_crawler
from server.research import Search, extract_page, fetch_page, wants_web

from .helpers import ok, start


def test_builtin_owner_can_disable_and_restore_search():
    a = start()

    def available():
        return ok(a.get("/api/catalog"))["services"].get("search")

    assert available()["builtin"]
    ok(a.put("/api/services/search", json={}))
    assert not available()
    ok(a.put("/api/services/search", json={"connection": "builtin"}))
    assert available()["builtin"]


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Durchsuche das Internet nach Bremen", True),
        ("Suche im Internet nach Berlin", True),
        ("schau mal bitte im Netz nach", True),
        ("Wie wird das Wetter in Berlin?", True),
        ("Ohne Internet bitte das Wetter erklären", False),
        ("Wie geht es dir heute?", False),
        ("Was ist 2026 plus 12?", False),
        ("Lies https://museum.example/info", True),
    ],
)
def test_intent(text, expected):
    assert wants_web(text) == expected


def test_ranked_index_and_literal_queries():
    html = b"<main>" + b"<p>irrelevant</p>" * 200 + b"<p>Gebiet Nordsee verstreute Inseln</p></main>"
    answer = extract_page(html, "text/html", "utf-8", ['"Nordsee" * OR NEAR('])
    assert "Nordsee" in answer["text"]
    assert web_crawler.passages(["Regen", "Wind", "Sonne"], ["sonne"]).startswith("Sonne")
    adjacent = [word + (" Wiese" * 59) for word in ("Nord", "Ost", "West")]
    excerpt = web_crawler.passages(adjacent, ["Nord", "Ost", "West"])
    assert len(excerpt) <= 1200 and all(word in excerpt for word in ("Nord", "Ost", "West"))


@pytest.mark.parametrize(
    "event",
    [
        "normal",
        "denied",
        "oversize",
        "cross-site",
        "redirect",
        "revoked",
        "wildcard",
        "wildcard-redirect",
        "exact",
        "encoded",
        "challenge",
        "oversize-rules",
    ],
)
def test_scoped_crawling(event, monkeypatch):
    visits = []
    root = "https://stadt.example"
    opts = Search(fulltext=True)
    opts._builtin = True

    def guard():
        if event == "revoked" and visits:
            raise HTTPException(403, "revoked")

    @asynccontextmanager
    async def get(method, url, **kwargs):
        assert kwargs == {"allow_redirects": False} and method == "GET"
        visits.append(url)
        status = 200
        headers = {}
        raw = b"Testseite"
        if url.endswith("/robots.txt"):
            raw = (
                b"User-agent: *\nDisallow: /privat\nDisallow: /archiv/*/intern\n"
                b"Disallow: /exakt$\nUser-agent: other\nDisallow: /*\n"
            )
            if event == "oversize-rules":
                raw += b"#" * (512 * 1024 + 1)
        elif event == "oversize":
            raw = b"x" * (web_crawler.MAX_BYTES + 1)
        elif event == "wildcard-redirect":
            headers["Location"] = "/archiv/heute/intern"
            status = 302
        elif event == "challenge":
            raw = b"<title>Just a moment...</title><form id='challenge-form'>Verify first</form>"
        elif event in ("cross-site", "redirect") and not url.endswith("/neu"):
            headers["Location"] = "https://fremd.example/" if event == "cross-site" else "/neu"
            status = 302

        async def chunks(size):
            yield raw

        yield SimpleNamespace(
            content_type="text/html"
            if event == "challenge" and not url.endswith("/robots.txt")
            else "text/plain",
            charset="utf-8",
            status=status,
            headers=headers,
            content=SimpleNamespace(iter_chunked=chunks),
        )

    @asynccontextmanager
    async def client(cfg, key, url, guard):
        assert not cfg["internal"] and not key
        guard()
        yield SimpleNamespace(request=get)

    monkeypatch.setattr(web_crawler, "outbound_client", client)

    def run(path):
        return asyncio.run(fetch_page(root + path, opts, [], guard))

    if event in ("normal", "redirect"):
        hit = run("/stadt")
        assert hit["text"] == "Testseite"
        assert hit["url"] == root + ("/neu" if event == "redirect" else "/stadt")
        run("/zweite")
        run("/exakt-oeffentlich")
        run("/archiv/heute/extern")
        assert visits.count(root + "/robots.txt") == 1
    else:
        urls = {
            "denied": "/privat",
            "wildcard": "/archiv/heute/intern",
            "exact": "/exakt",
            "encoded": "/archiv/heute/%69ntern",
        }
        with pytest.raises(HTTPException):
            run(urls.get(event, "/stadt"))
        if event in (*urls, "revoked", "oversize-rules"):
            assert visits == [root + "/robots.txt"]
        if event == "wildcard-redirect":
            assert visits == [root + "/robots.txt", root + "/stadt"]
        assert all(url.startswith(root + "/") for url in visits)


def test_long_overview_preserves_late_excerpt_and_distinguishes_event_dates(monkeypatch):
    snippet = "Die Radtour Ostsee endet an der Seebrücke."
    raw = (
        "<title>Ferienprogramm</title><time datetime='1992-01-01'>Kalender</time>"
        "<main><article>Wandertour im Nachbarort</article><article><p>"
        + "Langer Eintrag " * 530
        + snippet
        + "</p></article><aside hidden>Privat</aside></main>"
    )
    for fallback in (False, True):
        if fallback:
            monkeypatch.setattr(web_crawler, "passages", lambda *_: None)
        page = extract_page(raw.encode(), "text/html", "utf-8", ["Ostsee Seebrücke"])
        assert page["title"] == "Ferienprogramm" and not page["published"]
        assert snippet in page["text"] and "Privat" not in page["text"]
        assert len(page["text"]) <= 1200
    html = b"<meta itemprop='datePublished' content='2025-03-15'><article>Beitrag</article>"
    assert extract_page(html, "text/html", "utf-8", [])["published"] == "2025-03-15"


def test_text_bounds_and_fallback_for_incomplete_markup():
    assert len(web_crawler.blocks_for("Wiese\n" * 9000)) == 4096
    raw = b"<main>Aktuelles<article hidden><script>hidden</script></article><p>Bericht"
    assert extract_page(raw, "text/html", "utf-8", [])["text"] == "Aktuelles Bericht"
