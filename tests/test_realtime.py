"""Security and protocol tests for independent direct audio over a local WebSocket."""

from concurrent.futures import ThreadPoolExecutor
from time import sleep

import pytest
from fastapi import FastAPI, WebSocketDisconnect
from fastapi.testclient import TestClient

from server import realtime
from server.db import db, decode, encode

from .helpers import account, ok, provider, start
from .voice.realtime_gateway import KEY, PCM, realtime_server

ORIGIN = {"origin": "http://testserver"}
PATH = "/api/voice/realtime"


def configure(a, s, *, price=0.07, **opts):
    co, _ = provider(a, s.base, key=KEY, **opts)
    ok(
        a.put(
            "/api/services/realtime",
            json={
                "connection": co,
                "model": "voice-test",
                "transcriptionModel": "transcribe-test",
                "voice": "lang",
                "unitPrice": price,
            },
        )
    )
    sv = ok(a.get("/api/catalog"))["services"]["realtime"]
    return {
        "connection": co,
        "connectionRev": sv["rev"],
        "model": "voice-test",
        "transcriptionModel": "transcribe-test",
        "voice": "lang",
        "language": "de",
    }


def preview(a, scope):
    return ok(a.post(PATH + "/plan", json=scope))


def feed(ws, ticket):
    ws.send_text(ticket)
    event = ws.receive_json()
    assert event == {"type": "ready"}
    ws.send_bytes(bytes(4800))
    ws.send_text("commit")


def captions(ws):
    assert ws.receive_json() == {"type": "question", "text": "Zwei plus viel", "final": False}
    assert ws.receive_json() == {"type": "question", "text": "Zwei plus drei?", "final": True}
    assert ws.receive_json() == {"type": "answer", "text": "Das sind", "final": False}


def finish(ws, audio=True):
    captions(ws)
    if audio:
        assert ws.receive_bytes() == PCM
    assert ws.receive_json() == {"type": "answer", "text": "Das sind fünf.", "final": True}
    assert ws.receive_json() == {"type": "playback", "ms": 2000 if audio else 0}
    ws.send_text("played:2000" if audio else "played:0")
    result = ws.receive_json()
    assert result["type"] == "done"
    return result


def test_realtime_turns_keep_active_branch_only_and_never_expose_keys():
    with realtime_server() as s, start() as a:
        scope = configure(a, s, forwarding=True)
        doc = ok(a.post("/api/files", files={"file": ("Budget.txt", "Synthetische Belegzahlen")}))
        scope["files"] = [{"id": doc["id"], "rev": doc["rev"]}]
        plan = preview(a, scope)
        assert not s.calls and plan["external"] and KEY not in encode(plan)
        assert plan["unitPrice"] == 0.07 and plan["context"][0]["name"] == doc["name"]
        with a.websocket_connect(PATH, headers=ORIGIN) as ws:
            feed(ws, plan["ticket"])
            result = finish(ws)
        assert len(s.calls) == 1 and s.auth and s.calls[0] == "/v1/realtime?model=voice-test"
        session = s.commands[0]["session"]
        assert session["audio"]["input"]["turn_detection"] is None
        assert session["audio"]["input"]["transcription"] == {"model": "transcribe-test", "language": "de"}
        assert session["audio"]["output"]["format"]["rate"] == 24000
        assert session["tools"] == [] and session["tool_choice"] == "none"
        assert "Synthetische Belegzahlen" in encode(s.commands)
        chat = ok(a.get("/api/chats/" + result["chat"]))
        assert [x["text"] for x in chat["messages"]] == ["Zwei plus drei?", "Das sind fünf."]
        assert chat["messages"][0]["meta"]["files"][0]["id"] == doc["id"]
        assert KEY not in encode(chat) and KEY not in encode(s.commands)
        s.mode = "text"
        nextplan = preview(a, {**scope, "chat": result["chat"], "parent": result["answer"]})
        assert nextplan["turns"] == 2
        with a.websocket_connect(PATH, headers=ORIGIN) as ws:
            feed(ws, nextplan["ticket"])
            second = finish(ws, False)
        assert result["chat"] == second["chat"]
        assert len(ok(a.get("/api/chats/" + result["chat"]))["messages"]) == 4
        assert "Zwei plus drei?" in encode(s.commands)
        with db() as c:
            rows = c.all("SELECT counters,measured FROM usage")
            assert len(rows) == 2 and all(r["measured"] and "_held" not in r["counters"] for r in rows)
            assert all(decode(r["counters"])["cost"] == 0.07 for r in rows)
            assert not c.one("SELECT 1 FROM resources WHERE kind='file' AND name!='Budget.txt'")


def test_realtime_session_origin_prefix_replay_and_revocation(monkeypatch):
    with realtime_server() as s, start() as a:
        scope = configure(a, s)
        ticket = preview(a, scope)["ticket"]
        for headers in (
            {},
            {"origin": "https://other.invalid"},
            {"origin": "http://testserver", "sec-fetch-site": "cross-site"},
        ):
            with pytest.raises(WebSocketDisconnect), a.websocket_connect(PATH, headers=headers):
                pass
        _, b = account(a)
        with b, b.websocket_connect(PATH, headers=ORIGIN) as ws:
            ws.send_text(ticket)
            assert ws.receive_json()["status"] == 428
        with a.websocket_connect(PATH, headers=ORIGIN) as ws:
            ws.send_text("0" * 32)
            assert ws.receive_json()["status"] == 428
        assert not s.calls
        wrapped = FastAPI()
        wrapped.include_router(realtime.router, prefix="/chatbob")
        monkeypatch.setenv("CHATBOB_ORIGIN", "https://chat.example.invalid")
        with (
            TestClient(wrapped, cookies=a.cookies) as prefixed,
            prefixed.websocket_connect(
                "/chatbob" + PATH, headers={"origin": "https://chat.example.invalid"}
            ) as ws,
        ):
            feed(ws, ticket)
            finish(ws)
        monkeypatch.delenv("CHATBOB_ORIGIN")
        with a.websocket_connect(PATH, headers=ORIGIN) as ws:
            ws.send_text(ticket)
            assert ws.receive_json()["status"] == 428
        plan = preview(a, scope)
        with db(True) as c:
            c.run("UPDATE resources SET rev=rev+1 WHERE id=?", scope["connection"])
        with a.websocket_connect(PATH, headers=ORIGIN) as ws:
            ws.send_text(plan["ticket"])
            assert ws.receive_json()["status"] == 409
        assert len(s.calls) == 1


def test_realtime_live_acl_guard_and_local_boundary():
    with realtime_server() as s, start() as a:
        scope = configure(a, s, forwarding=True)
        assert a.post(PATH + "/plan", json={**scope, "local": True}).status_code == 403
        f = ok(a.post("/api/files", files={"file": ("Intern.txt", "Privat")}, data={"local": True}))
        assert (
            a.post(PATH + "/plan", json={**scope, "files": [{"id": f["id"], "rev": 1}]}).status_code == 403
        )
        s.mode = "wait"
        uid, b = account(a)
        with b:
            plan = preview(b, scope)
            with b.websocket_connect(PATH, headers=ORIGIN) as ws:
                feed(ws, plan["ticket"])
                captions(ws)
                assert ws.receive_bytes() == PCM
                with db(True) as c:
                    c.run("UPDATE accounts SET state='blocked' WHERE id=?", uid)
                denial = ws.receive_json()
                assert denial["type"] == "error" and denial["status"] == 403
        with db() as c:
            assert not c.one("SELECT 1 FROM messages")
            assert all("_held" not in r["counters"] for r in c.all("SELECT counters FROM usage"))


def test_realtime_cancel_truncation_and_http_fifo():
    with realtime_server() as s, start() as a:
        scope = configure(a, s)
        s.mode = "wait"
        plan = preview(a, scope)
        with ThreadPoolExecutor(max_workers=1) as pool, a.websocket_connect(PATH, headers=ORIGIN) as ws:
            feed(ws, plan["ticket"])
            captions(ws)
            assert ws.receive_bytes() == PCM
            later = pool.submit(a.post, "/api/connections/" + scope["connection"] + "/probe", json={})
            sleep(0.12)
            assert not s.probed.is_set() and not later.done()
            ws.send_text("cancel:300")
            result = ws.receive_json()
            assert result["type"] == "done" and result["interrupted"]
            assert s.cancelled.wait(2) and s.truncated.wait(2)
            assert later.result(timeout=3).status_code == 200 and s.probed.is_set()
        assert (
            next(x for x in s.commands if x["type"] == "conversation.item.truncate")["audio_end_ms"] == 300
        )
        answer = ok(a.get("/api/chats/" + result["chat"]))["messages"][-1]
        assert answer["state"] == "interrupted" and answer["meta"]["heardMs"] == 300


@pytest.mark.parametrize("mode", ["redirect", "secret", "tool", "invalid"])
def test_realtime_unsafe_provider_events_and_redirects_are_not_forwarded(mode):
    with realtime_server() as s, start() as a:
        scope = configure(a, s)
        s.mode = mode
        plan = preview(a, scope)
        with a.websocket_connect(PATH, headers=ORIGIN) as ws:
            if mode == "redirect":
                ws.send_text(plan["ticket"])
            else:
                feed(ws, plan["ticket"])
            events = []
            for _ in range(7):
                ev = ws.receive_json()
                events.append(ev)
                if ev["type"] == "error":
                    break
            assert (
                events[-1]["type"] == "error"
                and KEY not in encode(events)
                and "blocked" not in encode(events)
            )
        assert not s.redirected.is_set()
        assert not ok(a.get("/api/items?kind=chat"))["items"]


def test_realtime_budget_unknown_price_and_changed_allowlist():
    with realtime_server() as s, start() as a:
        scope = configure(a, s, price=None, limits={"cost": 0.1})
        assert a.post(PATH + "/plan", json=scope).status_code == 429
        with db(True) as c:
            c.run(
                "UPDATE resources SET meta=json_set(meta,'$.allowedModels',json_array('voice-test')) WHERE id=?",
                scope["connection"],
            )
        assert a.post(PATH + "/plan", json=scope).status_code == 403
        assert not s.calls
