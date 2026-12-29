"""T22. Synthetic, isolated runs, with no public network or external model."""

import time
from io import BytesIO

import pytest
from docx import Document
from pypdf import PdfReader

from server import network, research

from .helpers import account, ok, start
from .test_chat import finish, question
from .test_research import pages as pages  # noqa: PLC0414
from .test_research import send
from .test_research_gateway import local_gateway, provision


@pytest.fixture(autouse=True)
def only_loopback(monkeypatch):
    resolver = network.resolve

    async def resolve(url, internal=False):
        assert internal and url.startswith("http://127.0.0.1:")
        return await resolver(url, internal)

    monkeypatch.setattr(network, "resolve", resolve)


def wait_for(a, run, stage):
    at = time.monotonic()
    while time.monotonic() - at < 4:
        row = next(
            m for m in ok(a.get("/api/chats/" + run["chat"]))["messages"] if m["id"] == run["answers"][0]
        )
        events = row["meta"].get("events")
        if events:
            packet = events[-1]["packet"]
            if packet["research"]["status"] == stage:
                return packet
        time.sleep(0.02)
    raise AssertionError(str(row))


def plan(m, **opts):
    return question(
        m,
        "Anteil?",
        mode="research",
        questions=["Erste Messung", "Zweite Studie", "Dritt Archiv"],
        search={"fulltext": False, "checkpoints": True, **opts},
    )


def test_t22_checkpoint_skip_only_pending_questions_and_stale_controls():
    with local_gateway() as g, start() as a:
        _, m = provision(a, g)
        _, b = account(a)
        run = send(a, plan(m))
        path = "/api/research/" + run["answers"][0] + "/control"
        packet = wait_for(a, run, "paused")
        assert packet["sources"][0]["origin"] == "stadt.example"
        assert len(g.calls) == 1 and "Zweite Studie" not in str(packet)
        assert b.get(path).status_code == 403
        state = ok(a.get(path))
        assert [x["query"] for x in state["pending"]] == ["Zweite Studie", "Dritt Archiv"]
        payload = {"action": "resume", "revision": state["revision"], "skip": [2]}
        assert b.post(path, json=payload).status_code == 403
        for wrong in ({"skip": [1]}, {"skip": [4]}, {"skip": [2, 2]}, {"query": "Neue Frage"}):
            assert a.post(path, json={**payload, **wrong}).status_code == 422
        assert a.post(path, json={**payload, "revision": 0}).status_code == 409
        assert len(g.calls) == 1
        ok(a.post(path, json=payload))
        answer = finish(a, run)[0]
        assert answer["state"] == "done"
        summary = answer["meta"]["research"]
        assert [s["status"] for s in summary["steps"]] == ["done", "skipped", "done"]
        assert [x["query"]["q"][0] for x in g.calls if x["path"] == "/search"] == [
            "Erste Messung",
            "Dritt Archiv",
        ]
        assert a.post(path, json=payload).status_code == 409


def test_t22_manual_pause_finishes_current_lookup_but_never_sends_next():
    with local_gateway() as g, start() as a:
        _, m = provision(a, g)
        g.search_delay = 0.6
        q = plan(m, checkpoints=False)
        q["questions"][1] = "Warten"
        run = send(a, q)
        start_at = time.monotonic()
        while len(g.calls) < 2:
            assert time.monotonic() - start_at < 3
            time.sleep(0.015)
        path = "/api/research/" + run["answers"][0]
        ok(a.post(path + "/control", json={"action": "pause", "revision": 0}))
        wait_for(a, run, "paused")
        assert len(g.calls) == 2
        ok(a.post(path + "/complete"))
        answer = finish(a, run)[0]
        assert answer["state"] == "done" and answer["meta"]["research"]["status"] == "partial"
        assert [x["path"] for x in g.calls] == ["/search", "/search", "/v1/chat/completions"]


def test_t22_pause_expiry_stops_without_model_or_lost_evidence():
    with local_gateway() as g, start() as a:
        _, m = provision(a, g)
        run = send(a, plan(m, timeout=3))
        wait_for(a, run, "paused")
        row = finish(a, run)[0]
        assert row["state"] == "stopped"
        packet = row["meta"]["events"][-1]["packet"]
        assert packet["research"]["status"] == "timeout" and len(packet["sources"]) == 1
        assert [x["path"] for x in g.calls] == ["/search"]


def resume(m, run, **opts):
    return question(
        m,
        "Ordne die bisherigen Auszüge ein.",
        mode="research",
        chat=run["chat"],
        parent=run["answers"][0],
        search={"previous": run["answers"][0], "keep": [1], "web": False, **opts},
    )


def test_t22_stop_and_reuse_only_selected_validated_public_evidence():
    with local_gateway() as g, start() as a:
        _, m = provision(a, g)
        run = send(a, plan(m))
        prior = wait_for(a, run, "paused")["sources"][0]
        ok(a.post("/api/messages/" + run["answers"][0] + "/stop"))
        row = finish(a, run)[0]
        assert row["state"] == "stopped"
        for wrong in (
            {"keep": [0]},
            {"keep": [2]},
            {"keep": [1, 1]},
            {"deny": ["stadt.example"]},
            {"keep": []},
            {"keep": [True]},
            {"retained": [prior]},
            {"urls": [prior["url"]]},
        ):
            assert a.post("/api/plan", json=resume(m, run, **wrong)).status_code == 422
        q = resume(m, run)
        assert a.post("/api/plan", json={**q, "parent": None}).status_code == 422
        assert a.post("/api/plan", json={**q, "local": True}).status_code == 403
        info = ok(a.post("/api/plan", json=q))
        assert info["search"]["retained"] == [prior]
        assert info["search"]["maxCalls"] == info["search"]["maxPages"] == 0
        assert info["consent"] and not info["search"]["quick"]
        assert a.post("/api/send", json=q).status_code == 428
        modified = resume(m, run, web=True, fulltext=False)
        assert a.post("/api/send", json={**modified, "approval": info["approval"]}).status_code == 428
        assert len(g.calls) == 1
        answer = finish(a, send(a, q))[0]
        assert answer["state"] == "done" and answer["meta"]["sources"] == [prior]
        assert answer["meta"]["research"]["reused"] == 1
        assert answer["meta"]["citations"] == [1]
        path = "/api/research/" + answer["id"] + "/report?format="
        word = Document(BytesIO(a.get(path + "docx").content))
        pdf = PdfReader(BytesIO(a.get(path + "pdf").content))
        for text in (
            " ".join(p.text for p in word.paragraphs),
            " ".join(p.extract_text() for p in pdf.pages),
        ):
            text = " ".join(text.split())
            assert "Prüfstand der Quellen" in text and "Übernommener Beleg" in text
            assert "Im Bericht zitiert" in text
        assert [x["path"] for x in g.calls] == ["/search", "/v1/chat/completions"]
        enriched = resume(m, run, web=True, fulltext=False)
        enriched["questions"] = ["Zweite Studie"]
        reply = finish(a, send(a, enriched))[0]
        assert reply["meta"]["sources"][0] == prior and len(reply["meta"]["sources"]) == 3
        assert g.calls[-2]["query"]["q"] == ["Zweite Studie"]
        assert "41 Prozent" not in str(g.calls[-2])


def test_t22_article_budget_and_quality(pages):
    with local_gateway() as g, start() as a:
        _, m = provision(a, g)
        q = plan(m, checkpoints=False, fulltext=True, pages=1)
        assert ok(a.post("/api/plan", json=q))["search"]["maxPages"] == 1
        result = finish(a, send(a, q))[0]["meta"]
        assert pages == ["https://stadt.example/bericht"]
        assert result["quality"] == {"domains": 3, "originals": 1, "snippets": 2, "undated": 2}
        assert result["research"]["pages"] == 1 and result["research"]["duplicates"] >= 1
        q = plan(m, checkpoints=False, fulltext=True, datedOnly=True, pages=0)
        result = finish(a, send(a, q))[0]["meta"]
        assert len(result["sources"]) == 1 and result["research"]["undatedRejected"] == 2
        assert len(pages) == 1
        assert not research.recent("2010-01-01", "week")
        assert not research.recent("Wed, 01 Jan 2003 12:00:00 GMT", "month")
        assert not research.recent("2290-01-01", "")
        assert research.terms('Anteil API key: NurTest "C:\\Team Ordner\\Projekt A.xlsx"') == "Anteil"
        assert (
            research.quality([{"kind": "snippet", "origin": "foo.example", "published": "fehlt"}])[
                "undated"
            ]
            == 1
        )
