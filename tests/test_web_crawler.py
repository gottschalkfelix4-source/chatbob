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


@pytest.mark.parametrize("event", ["normal", "denied", "oversize", "cross-site", "redirect", "revoked"])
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
            raw = b"User-agent: *\nDisallow: /privat\n"
        elif event == "oversize":
            raw = b"x" * (web_crawler.MAX_BYTES + 1)
        elif event in ("cross-site", "redirect") and not url.endswith("/neu"):
            headers["Location"] = "https://fremd.example/" if event == "cross-site" else "/neu"
            status = 302

        async def chunks(size):
            yield raw

        yield SimpleNamespace(
            content_type="text/plain",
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
        assert visits.count(root + "/robots.txt") == 1
    else:
        with pytest.raises(HTTPException):
            run("/privat" if event == "denied" else "/stadt")
        if event in ("denied", "revoked"):
            assert visits == [root + "/robots.txt"]
        assert all(url.startswith(root + "/") for url in visits)
