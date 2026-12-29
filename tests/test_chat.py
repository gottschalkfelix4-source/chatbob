import time
from uuid import uuid4

import pytest

from server import chat
from server.db import db
from server.protocols import Chunk

from .helpers import account, ok, provider, start


@pytest.fixture
def stream(monkeypatch):
    received = []

    async def dummy(cfg, key, mid, messages, settings, guard, stream):
        import asyncio

        guard()
        received.append(messages)
        yield Chunk("Eins")
        if "langsam" in messages[-1]["content"]:
            await asyncio.sleep(0.8)
        yield Chunk(" Zwei", {"prompt_tokens": 60, "completion_tokens": 2}, "stop")

    monkeypatch.setattr(chat, "stream_response", dummy)
    return received


def question(m, text="Test", **kw):
    return {"text": text, "request": uuid4().hex, "models": [m], **kw}


def finish(client, data, timeout=4):
    start = time.monotonic()
    while time.monotonic() - start < timeout:
        messages = ok(client.get("/api/chats/" + data["chat"]))["messages"]
        replies = [r for r in messages if r["id"] in data["answers"]]
        if all(r["state"] not in ("waiting", "running") for r in replies):
            return replies
        time.sleep(0.025)
    raise AssertionError("job still active")


def test_T04_T07_T08_T09_T28(stream):
    with start() as a:
        g = ok(a.post("/api/admin/groups", json={"name": "Lokal", "rights": ["office"]}))["id"]
        uid, b = account(a, groups=[g])
        with b:
            _, m = provider(a, "http://127.0.0.1:18581", groups=[g])
            _, m2 = provider(a, "http://127.0.0.1:18582", users=[uid])
            q = question(m, models=[m, m2])
            d = ok(b.post("/api/send", json=q))
            assert len(d["answers"]) == 2 and ok(b.post("/api/send", json=q)) == d
            assert [r["text"] for r in finish(b, d)] == ["Eins Zwei"] * 2
            assert a.get("/api/chats/" + d["chat"]).status_code == 404
            q = question(m, "Weiter", chat=d["chat"], parent=d["answers"][1])
            n = ok(b.post("/api/send", json=q))
            assert finish(b, n)[0]["state"] == "done"
            assert len(stream[-1]) == 4
            q = question(m, "Alternative", chat=d["chat"])
            assert finish(b, ok(b.post("/api/send", json=q)))[0]["state"] == "done"
            assert len(stream[-1]) == 2
            x = ok(b.post("/api/send", json=question(m, "langsam")))
            time.sleep(0.1)
            ok(b.post("/api/messages/" + x["answers"][0] + "/stop"))
            assert finish(b, x)[0]["state"] == "stopped"
            assert "Eins" in b.get("/api/messages/" + x["answers"][0] + "/events").text
            assert b.post("/api/send", json=question(m, "A" * 9999)).status_code == 413
            ok(a.patch("/api/admin/accounts/" + uid, json={"limits": {"concurrent": 1}}))
            assert b.post("/api/send", json=question(m, models=[m, m2])).status_code == 429
            x = ok(b.post("/api/send", json=question(m, "langsam")))
            time.sleep(0.1)
            ok(a.patch("/api/admin/accounts/" + uid, json={"groups": []}))
            time.sleep(0.3)
            assert finish(b, x)[0]["state"] == "interrupted"
            assert b.post("/api/send", json=question(m)).status_code == 404


def test_T07_pending_tokens_visible_before_provider_resumes_and_preserved_on_stop(monkeypatch):
    import asyncio

    async def burst(cfg, key, mid, messages, settings, guard, stream):
        guard()
        yield Chunk("Erster Absatz.\n\n")
        # Back-to-back chunks fall within the write throttle. The provider
        # could then wait for a long time before delivering the next piece.
        yield Chunk("## Abschnitt 45\n\n")
        yield Chunk("Vollständig.")
        await asyncio.sleep(8)
        yield Chunk(" Nachlauf.", finish="stop")

    monkeypatch.setattr(chat, "stream_response", burst)
    with start() as a:
        _, model = provider(a, "http://127.0.0.1:18581")
        job = ok(a.post("/api/send", json=question(model)))
        answer = job["answers"][0]
        deadline = time.monotonic() + 1.5
        try:
            while True:
                messages = ok(a.get("/api/chats/" + job["chat"]))["messages"]
                reply = next(m for m in messages if m["id"] == answer)
                if reply["text"].endswith("Vollständig.") or time.monotonic() > deadline:
                    break
                time.sleep(0.025)
            assert reply["state"] == "running"
            assert reply["text"] == "Erster Absatz.\n\n## Abschnitt 45\n\nVollständig."
        finally:
            ok(a.post("/api/messages/" + answer + "/stop"))
        saved = finish(a, job)[0]
        assert saved["state"] == "stopped" and saved["text"] == reply["text"]


def test_external_approval(stream):
    with start() as a:
        co, m = provider(a, "http://127.0.0.1:18581")
        with db(True) as c:
            c.run("UPDATE resources SET meta=json_set(meta,'$.forwarding',1) WHERE id=?", co)
        assert a.post("/api/plan", json=question(m, local=True)).status_code == 403
        q = question(m)
        assert a.post("/api/send", json=q).status_code == 428
        q["approval"] = ok(a.post("/api/plan", json=q))["approval"]
        assert a.post("/api/send", json={**q, "text": "Anders"}).status_code == 428
        assert finish(a, ok(a.post("/api/send", json=q)))[0]["state"] == "done"
