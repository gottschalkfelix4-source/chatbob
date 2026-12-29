"""Offline search fixtures: no credentials, DNS, providers or public searches."""

import asyncio
import json
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta

import pytest
from fastapi import HTTPException

from server import builtin_search as engine
from server import network, research

DDG = engine.DDG
WIBY = engine.WIBY
WIKI = engine.WIKI["de"]
NEWS = engine.NEWS


@pytest.mark.asyncio
async def test_page_timeout_retains_search_excerpt(monkeypatch):
    async def lookup(*args):
        return [
            {
                "url": "https://example.org/",
                "title": "Tor",
                "text": "Berlin",
                "origin": "example.org",
                "kind": "snippet",
                "published": None,
            }
        ]

    async def slow_page(*args):
        raise TimeoutError

    monkeypatch.setattr(research, "query_provider", lookup)
    monkeypatch.setattr(research, "fetch_page", slow_page)
    plan = {
        "queries": ["Berlin"],
        "services": {"search": {}},
        "options": {"fulltext": True},
        "builtin": True,
    }
    packet = await research.investigate(
        None, {"search": plan, "jid": "slow-page"}, None, lambda: None, lambda _: None
    )
    assert packet["sources"][0]["kind"] == "snippet"
    assert packet["sources"][0]["text"] == "Berlin"
    assert "Zeitlimit" in packet["failed"][0]["reason"]


def stub(monkeypatch, responses):
    calls = []
    active = False

    class Stream:
        def __init__(self, status, raw):
            self.status = status
            self.content = self
            self.raw = raw if isinstance(raw, bytes) else json.dumps(raw).encode()

        async def iter_chunked(self, n):
            for i in range(0, len(self.raw), n):
                yield self.raw[i : i + n]

    @asynccontextmanager
    async def request(cfg, key, url, method, *, guard, params):
        nonlocal active
        assert not active and not cfg["internal"] and key is None and method == "GET"
        assert not set(cfg["headers"]) - {"Accept-Language"}
        assert url.startswith("https://")
        guard()
        active = True
        calls.append((url, params))
        try:
            res = responses.get(url, HTTPException(502, "HTTP 503 · unavailable"))
            if isinstance(res, BaseException):
                raise res
            yield Stream(*res) if isinstance(res, tuple) else Stream(200, res)
        finally:
            active = False

    monkeypatch.setattr(network, "request", request)
    return calls


async def run(**kwargs):
    return await engine.search("Brandenburger Tor Berlin", research.Search(**kwargs), lambda: None)


async def test_real_ddg_shape_unwrap_filter_and_normalize_only_once(monkeypatch):
    html = b"""
    <div class="result result--ad"><a class="result__a" href="https://ads.example/">ad</a>
    <a class="result__snippet">Not a result</a></div>
    <div class="result results_links"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fportal.example%2Fplatz%3Futm_source%3Ddemo%26n%3D42&amp;rut=ignore">Berlin <b>Mitte</b></a>
    <a class="result__snippet">Ein <b>Tor</b> am Platz<script>hidden</script></a></div>
    <div class="result"><a class="result__a" href="https://127.0.0.1/admin">Hidden</a><a class="result__snippet">No</a></div>
    <div class="result"><a class="result__a" href="https://portal.example/platz?n=42">Dup</a><a class="result__snippet">Dup</a></div>
    <div class="result"><a class="result__a" href="https://zweite.example/weg">Weg</a><a class="result__snippet">Beschreibung</a></div>
    """
    calls = stub(monkeypatch, {DDG: html})
    original = research.normalize_results
    normalized = []

    def record(data, opts):
        normalized.append(data)
        return original(data, opts)

    monkeypatch.setattr(research, "normalize_results", record)
    rows = await run(limit=2)
    assert len(normalized) == len(calls) == 1 and calls[0][0] == DDG
    assert calls[0][1]["kl"] == "de-de" and calls[0][1]["q"] == "Brandenburger Tor Berlin"
    assert [r["url"] for r in rows] == ["https://portal.example/platz?n=42", "https://zweite.example/weg"]
    assert rows[0]["text"] == "Ein Tor am Platz" and rows[0]["title"] == "Berlin Mitte"
    assert rows[0]["kind"] == "snippet" and rows[0]["origin"] == "portal.example" and rows[0]["fetched"]


async def test_challenge_is_not_retried_and_fallback_uses_genuine_urls(monkeypatch):
    calls = stub(
        monkeypatch,
        {
            DDG: (202, b"<title>challenge</title>"),
            WIBY: [
                {"URL": "https://museum.example/info", "Title": "Berlin", "Snippet": "Echte Quelle"},
                {
                    "URL": "https://museum.example/info?utm_source=dup",
                    "Title": "Berlin",
                    "Snippet": "Duplikat",
                },
                {"URL": "http://localhost:5000", "Title": "X", "Description": "Verboten"},
            ],
            WIKI: {
                "pages": [
                    {
                        "key": "Brandenburger_Tor",
                        "title": "Brandenburger Tor",
                        "excerpt": "<span class='searchmatch'>Berlin</span> Mitte",
                    }
                ]
            },
            NEWS: {
                "searchResults": [
                    {
                        "title": "Berlin heute",
                        "detailsweb": "https://www.tagesschau.de/inland/beispiel.html",
                        "date": "2026-03-10T12:05:00+01:00",
                        "content": [{"type": "text", "value": "<p>Am Platz</p>"}],
                    }
                ]
            },
        },
    )
    result = await run()
    assert [url for url, _ in calls] == engine.targets(research.Search()) == [DDG, WIBY, WIKI, NEWS]
    assert len(result) == 3 and result[0]["url"] == "https://de.wikipedia.org/wiki/Brandenburger_Tor"
    assert result[0]["text"] == "Berlin Mitte"
    assert any(r["text"] == "Am Platz" and r["published"] for r in result)
    again = await run(deny=["museum.example", "tagesschau.de"])
    assert [r["origin"] for r in again] == ["de.wikipedia.org"]
    assert [url for url, _ in calls].count(DDG) == 1


async def test_period_only_requests_date_aware_providers(monkeypatch):
    def item(name, date):
        return {
            "title": name,
            "date": date,
            "shareURL": "https://www.tagesschau.de/" + name,
            "firstSentence": "Bericht",
        }

    now = datetime.now(UTC)
    calls = stub(
        monkeypatch,
        {
            DDG: b'<div class="no-results"></div>',
            NEWS: {
                "searchResults": [
                    item("Frisch", now.isoformat()),
                    item("ZuAlt", (now - timedelta(days=12)).isoformat()),
                    item("Fehlt", ""),
                    item("Falsch", "unbekannt"),
                ]
            },
        },
    )
    rows = await run(period="week")
    assert [r["title"] for r in rows] == ["Frisch"]
    assert [url for url, _ in calls] == [DDG, NEWS] and calls[0][1]["df"] == "w"
    assert engine.targets(research.Search(language="fr", period="month")) == [DDG]


async def test_language_routing_and_empty_answer(monkeypatch):
    fr = engine.WIKI["fr"]
    calls = stub(monkeypatch, {WIBY: [], fr: {"pages": []}})
    assert await run(language="fr", region="FR") == []
    assert [url for url, _ in calls] == [DDG, WIBY, fr] and calls[0][1]["kl"] == "fr-fr"


@pytest.mark.parametrize("fulltext", [True, False])
async def test_strict_dates_prioritize_real_metadata_without_treating_a_snippet_as_a_date(
    monkeypatch, fulltext
):
    html = (
        b'<div class="result"><a class="result__a" href="https://stadt.example/bericht">Brandenburger Tor</a>'
        b'<a class="result__snippet">Ereignis 2026-03-01 in Berlin</a></div>'
    )
    news = {
        "searchResults": [
            {
                "title": "Neuer Bericht",
                "detailsweb": "https://www.tagesschau.de/bericht",
                "firstSentence": "Berlin",
                "date": "2026-02-25",
            }
        ]
    }
    calls = stub(monkeypatch, {DDG: html, NEWS: news})
    hits = await run(fulltext=fulltext, datedOnly=True, limit=1)
    assert hits[0]["published"] == "2026-02-25" and hits[0]["title"] == "Neuer Bericht"
    if not fulltext:
        assert [c[0] for c in calls] == [DDG, NEWS]
    stamp = b'<div class="result__extras"><span>2026-02-26</span></div>'
    calls = stub(monkeypatch, {DDG: html.replace(b"</div>", stamp + b"</div>")})
    hits = await run(fulltext=fulltext, datedOnly=True, limit=1)
    assert hits[0]["published"] == "2026-02-26" and len(calls) == 1


async def test_every_provider_down_is_clear_without_private_input(monkeypatch):
    calls = stub(
        monkeypatch,
        {
            DDG: HTTPException(502, "HTTP 429 · throttled"),
            WIBY: b"invalid",
            WIKI: {"pages": False},
            NEWS: b"a" * (engine.MAX_RESPONSE + 1),
        },
    )
    with pytest.raises(HTTPException) as exc:
        await run()
    assert (
        exc.value.status_code == 502 and "Websuche" in exc.value.detail and "Berlin" not in exc.value.detail
    )
    assert len(calls) == 4


async def test_address_filters_and_secret_removal_before_destination(monkeypatch):
    calls = stub(
        monkeypatch,
        {
            WIBY: [
                {"URL": "https://ok.example/info", "Title": "Nutzbar", "Snippet": "Quelle"},
                {"URL": "https://ok.example/info?token=redacted", "Title": "Privat", "Snippet": "privat"},
                {"URL": "https://forbidden.example/", "Title": "Gesperrt", "Snippet": "gesperrt"},
                {"URL": "https://192.168.3.2/s", "Title": "Intern", "Snippet": "intern"},
            ]
        },
    )
    opts = research.Search(allow=["ok.example"])
    rows = await engine.search(
        "Berlin https://private.invalid/a?token=test token=12345678 person@example.com", opts, lambda: None
    )
    assert [r["title"] for r in rows] == ["Nutzbar"]
    for _, params in calls:
        assert (params.get("q") or params.get("searchText")) == "Berlin"
    before = len(calls)
    with pytest.raises(HTTPException) as failure:
        await engine.search("https://private.invalid/ token=12345678", opts, lambda: None)
    assert failure.value.status_code == 422 and len(calls) == before


@pytest.mark.parametrize("status", [403, 409, 502, 504])
async def test_guard_after_queue_cannot_be_swallowed_as_a_provider_failure(monkeypatch, status):
    calls = stub(monkeypatch, {})
    n = 0

    def guard():
        nonlocal n
        n += 1
        if n == 2:
            raise HTTPException(status, "Widerrufen")

    with pytest.raises(HTTPException) as exc:
        await engine.search("Berlin", research.Search(), guard)
    assert exc.value.detail == "Widerrufen" and not calls


async def test_cancel_stops_the_whole_search(monkeypatch):
    calls = stub(monkeypatch, {DDG: asyncio.CancelledError()})
    with pytest.raises(asyncio.CancelledError):
        await run()
    assert len(calls) == 1


async def test_named_subject_over_incidental_words_and_site_filters(monkeypatch):
    rows = [
        {"key": title.replace(" ", "_"), "title": title, "excerpt": "Informationen zum Ziel"}
        for title in ("Bahnhof Berlin Brandenburger Tor", "Brandenburger Tor", "Brandenburger Tor Potsdam")
    ]
    calls = stub(monkeypatch, {WIKI: {"pages": rows}})
    hits = await run(allow=["wikipedia.org"], deny=["duckduckgo.com", "wiby.me"])
    assert [url for url, _ in calls] == [WIKI]
    assert hits[0]["title"] == "Brandenburger Tor"
    with pytest.raises(HTTPException) as exc:
        await run(period="day", deny=["duckduckgo.com", "tagesschau.de"])
    assert exc.value.status_code == 422 and len(calls) == 1


async def test_robots_or_challenge_page_has_no_result_and_does_not_trigger_a_follow_up(monkeypatch):
    calls = stub(monkeypatch, {DDG: b"<html><a href='https://challenge.example/'>Verify</a></html>"})
    for _ in range(2):
        with pytest.raises(HTTPException) as exc:
            await run(period="month", language="it")
        assert exc.value.status_code == 502
    assert len(calls) == 1 and calls[0][0] == DDG
