"""Check visibility, invalidation and cleanup across HTTP and the background worker."""

import asyncio
import time

import pytest

from server import chat
from server.db import db
from server.live_stream import current_view
from server.protocols import Chunk

from .helpers import ok, provider, start
from .test_chat import finish, question
from .test_documents import change, get


@pytest.mark.parametrize("concurrent_save", [False, True])
def test_paused_edit_never_publishes_partial_json(monkeypatch, concurrent_save):
    async def stream(cfg, key, mid, messages, settings, guard, stream):
        guard()
        await asyncio.sleep(0.08)
        yield Chunk('{"changes":[{"target":"L1","before":"Alt","value":"Neu"},{"tar')
        await asyncio.sleep(15)

    monkeypatch.setattr(chat, "stream_response", stream)
    with start() as client:
        _, model = provider(client, "http://127.0.0.1:18581")
        f = ok(client.post("/api/files", files={"file": ("Plan.txt", b"Alt")}))
        req = question(model, "Verbessere den Text", edit=True, files=[{"id": f["id"], "rev": 1}])
        job = ok(client.post("/api/send", json=req))
        jid = job["answers"][0]
        try:
            until = time.monotonic() + 5
            while current_view(jid) is None and time.monotonic() < until:
                time.sleep(0.025)
            messages = ok(client.get("/api/chats/" + job["chat"]))["messages"]
            assert messages[0]["text"] == req["text"]
            msg = next(m for m in messages if m["id"] == jid)
            assert msg["state"] == "running" and not msg["text"]
            assert msg["meta"]["liveOffice"]["lines"] == ["Neu"]
            assert msg["meta"]["liveTarget"]["id"] == f["id"]
            assert get(client, f) == b"Alt"
            with db() as c:
                stored = c.one("SELECT meta FROM messages WHERE id=?", jid)
                assert "liveOffice" not in stored["meta"]
            if concurrent_save:
                ok(change(client, f, [{"target": "L1", "value": "Manuell"}]))
        finally:
            if not concurrent_save:
                ok(client.post(f"/api/messages/{jid}/stop"))
        until = time.monotonic() + 5
        while current_view(jid) is not None and time.monotonic() < until:
            time.sleep(0.025)
        assert current_view(jid) is None
        final = finish(client, job)[0]
        assert final["state"] in ("stopped", "interrupted")
        assert not final["text"] and "liveOffice" not in final["meta"]
        assert get(client, f) == (b"Manuell" if concurrent_save else b"Alt")
        with db() as c:
            assert not c.one("SELECT 1 FROM edits")
