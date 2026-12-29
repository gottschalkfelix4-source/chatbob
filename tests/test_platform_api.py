"""Only generated identities and a local in-memory transport. No provider traffic."""

import asyncio
import time

import pytest

from server import chat
from server.db import GENERAL, db, digest, encode, now
from server.protocols import Chunk

from .helpers import account, ok, provider, start
from .test_chat import finish, question

API = "/api/v1/"
URL = "http://127.0.0.1:18437"


@pytest.fixture
def observed(monkeypatch):
    received = []

    async def dummy(cfg, key, mid, messages, settings, guard, stream):
        guard()
        received.append(messages)
        yield Chunk("Eins")
        if "langsam" in messages[-1]["content"]:
            await asyncio.sleep(0.55)
        guard()
        yield Chunk(" Zwei", {"prompt_tokens": 60, "completion_tokens": 2}, "stop")

    monkeypatch.setattr(chat, "stream_response", dummy)
    return received


def key(a, mid, **opts):
    return ok(a.post("/api/security/api", json={"models": [mid], "actions": ["chat"], "days": 1, **opts}))[
        "token"
    ]


def headers(token):
    return {"Authorization": "Bearer " + token}


def test_key_scope_expiry_reference_and_audits():
    with start() as a:
        _, m = provider(a, URL, key="synthetic-provider-only")
        entry = ok(a.get("/api/catalog"))["models"][0]
        revisions = {m: [entry["rev"], entry["connectionRev"]]}
        for opts in (
            {"days": True},
            {"days": 0},
            {"days": 91},
            {"localOnly": "false"},
            {"models": [m, m]},
            {"revisions": {m: [True, 1]}},
            {"revisions": {}},
            {"actions": ["admin", "chat"]},
            {"actions": []},
            {"owner": "other"},
        ):
            assert (
                a.post("/api/security/api", json={"models": [m], "actions": ["chat"], **opts}).status_code
                == 422
            )
        assert (
            a.post(
                "/api/security/api", json={"models": [m], "actions": ["chat"], "revisions": {m: [77, 73]}}
            ).status_code
            == 409
        )
        token = key(a, m, localOnly=True, actions=["export", "chat"], revisions=revisions)
        h = headers(token)
        listing = a.get("/api/sessions")
        assert token not in listing.text
        session = next(x for x in ok(listing) if x["kind"] == "api")
        assert session["apiScope"] == {"models": [m], "localOnly": True, "actions": ["chat", "export"]}
        assert session["expires"] - session["created"] in range(86399000, 86401000)
        assert session["reference"] == digest("audit:" + session["id"])[:16]
        assert session["id"] == digest("api:" + token)
        assert ok(a.get(API + "scope", headers=h)) == {**session["apiScope"], "expires": session["expires"]}
        assert "synthetic-provider-only" not in a.get(API + "models", headers=h).text
        denied = a.get(API + "scope", headers=[("Authorization", h["Authorization"])] * 2)
        assert denied.status_code == 401 and "no-store" in denied.headers["cache-control"]
        assert denied.headers["x-content-type-options"] == "nosniff"
        ok(a.delete("/api/sessions/" + session["id"]))
        assert a.get(API + "scope", headers=h).status_code == 401
        with db() as c:
            records = c.all("SELECT action,target FROM audit WHERE action LIKE 'api.%' ORDER BY n")
            assert [r["action"] for r in records] == ["api.issue", "api.revoke"]
            assert {r["target"] for r in records} == {session["reference"]}
            assert token not in str(c.all("SELECT * FROM audit"))


def test_key_locality_tracks_live_connection_and_plan(observed):
    with start() as a:
        co, m = provider(a, URL)
        h = headers(key(a, m, localOnly=True))
        plain = headers(key(a, m))
        q = question(m, local=False)
        plan = ok(a.post(API + "plan", headers=h, json=q))
        assert plan["local"] and not plan["consent"]
        d = ok(a.post(API + "send", headers=h, json=q))
        assert finish(a, d)[0]["text"] == "Eins Zwei"
        with db(True) as c:
            c.run(
                "UPDATE resources SET rev=rev+1,meta=json_set(meta,'$.forwarding',json('true')) WHERE id=?",
                co,
            )
        assert ok(a.get(API + "scope", headers=h))["models"] == []
        assert ok(a.get(API + "models", headers=h))["models"] == []
        assert (
            a.post(
                "/api/security/api", json={"models": [m], "actions": ["chat"], "localOnly": True}
            ).status_code
            == 403
        )
        assert a.post(API + "plan", headers=h, json=q).status_code == 403
        assert a.post(API + "send", headers=h, json=question(m)).status_code == 403
        assert a.get(API + "messages/" + d["answers"][0], headers=h).status_code == 403
        plan = ok(a.post(API + "plan", headers=plain, json=q))
        assert plan["consent"] and plan["targets"][0]["external"]
        assert a.post(API + "send", headers=plain, json=q).status_code == 428
        q["approval"] = plan["approval"]
        assert a.post(API + "send", headers=plain, json={**q, "text": "Anderer Inhalt"}).status_code == 428
        other = headers(key(a, m))
        assert a.post(API + "send", headers=other, json=q).status_code == 428
        d = ok(a.post(API + "send", headers=plain, json=q))
        assert finish(a, d)[0]["state"] == "done"
        assert len(observed) == 2


def test_receipt_replay_and_snapshot_separated_by_key(observed):
    with start() as a:
        _, m = provider(a, URL)
        ok(a.patch("/api/profile", json={"instructions": "Browserdaten bleiben im Profil"}))
        h = headers(key(a, m, actions=["chat", "export"]))
        other = headers(key(a, m))
        q = question(m, "Meine Testfrage", noPersonal=False)
        lookup = {"request": q["request"]}
        assert ok(a.post(API + "requests/status", headers=h, json=lookup)) == {"received": False}
        d = ok(a.post(API + "send", headers=h, json=q))
        assert finish(a, d)[0]["state"] == "done"
        assert ok(a.post(API + "requests/status", headers=h, json=lookup)) == {"received": True, **d}
        assert ok(a.post(API + "requests/status", headers=other, json=lookup)) == {"received": False}
        assert ok(a.post(API + "send", headers=h, json=q)) == d
        for changes in (
            {"text": "Andere Frage"},
            {"models": ["anderes"]},
            {"chat": "andere"},
            {"parent": "anderer"},
        ):
            assert a.post(API + "send", headers=h, json={**q, **changes}).status_code == 409
        path = API + "messages/" + d["answers"][0]
        msg = ok(a.get(path, headers=h))
        assert msg["text"] == "Eins Zwei"
        event = a.get(path + "/events?delta=true&after=" + str(msg["seq"]), headers=h)
        assert event.status_code == 200 and "Eins Zwei" in event.text
        assert event.headers["cache-control"] == "no-store, no-transform"
        for suffix in ("", "/events"):
            assert a.get(path + suffix, headers=other).status_code == 404
        assert a.post(path + "/stop", headers=other).status_code == 404
        assert a.get(API + "chats/" + d["chat"] + "/export", headers=h).status_code == 200
        assert len(observed) == 1 and "Browserdaten bleiben" not in str(observed)
        with db() as c:
            assert {
                row["action"] for row in c.all("SELECT action FROM audit WHERE action LIKE 'api.%'")
            } >= {"api.send", "api.export"}
        reply = question(m, "Weitere Frage", chat=d["chat"], parent=d["answers"][0])
        assert finish(a, ok(a.post(API + "send", headers=h, json=reply)))[0]["state"] == "done"
        assert len(observed) == 2 and "Meine Testfrage" in str(observed[-1])
        browser = ok(
            a.post("/api/send", json=question(m, "Im Browser", chat=d["chat"], parent=d["answers"][0]))
        )
        finish(a, browser)
        assert a.get(path, headers=h).status_code == 404
        assert a.post(API + "requests/status", headers=h, json=lookup).status_code == 404


def test_unknown_or_nontext_parameters_never_run(observed):
    with start() as a:
        _, m = provider(a, URL)
        h = headers(key(a, m))
        for opts in (
            {"unknown": True},
            {"teamRevision": 0},
            {"assistantRelease": "other"},
            {"search": {"fresh": True}},
            {"vision": True},
            {"files": [{"id": "other"}]},
            {"mode": "research"},
            {"temporary": True},
            {"project": "foreign"},
            {"collectionRevision": 2},
            {"questions": ["q"]},
            {"request": " " * 9},
            {"web": "auto"},
            {"local": "false"},
            {"text": "x", "output": True},
        ):
            assert a.post(API + "send", headers=h, json={**question(m), **opts}).status_code == 422
        assert not observed


def test_member_limits_and_group_revocation(observed):
    with start() as a:
        g = ok(a.post("/api/admin/groups", json={"name": "API", "rights": ["api"]}))["id"]
        uid, b = account(a, groups=[g])
        _, m = provider(a, URL, groups=[g])
        with b:
            h = headers(key(b, m))
            assert ok(b.get(API + "scope", headers=h))["models"] == [m]
            with db(True) as c:
                c.run("UPDATE accounts SET limits=? WHERE id=?", encode({"messages": 0}), uid)
            assert b.post(API + "send", headers=h, json=question(m)).status_code == 429
            assert not observed
            with db(True) as c:
                c.run("DELETE FROM members WHERE owner=?", uid)
            assert b.get(API + "scope", headers=h).status_code == 403
            assert b.post(API + "plan", headers=h, json=question(m)).status_code == 403
            assert b.post("/api/security/api", json={"models": [m], "actions": ["chat"]}).status_code == 403


def test_model_and_export_grants_are_never_copied_into_permanent_access(observed):
    with start() as a:
        group = ok(a.post("/api/admin/groups", json={"name": "Testgruppe", "rights": ["api"]}))["id"]
        _, b = account(a, groups=[group])
        _, m = provider(a, URL, groups=[group])
        with b:
            h = headers(key(b, m, actions=["chat", "export"]))
            d = ok(b.post(API + "send", headers=h, json=question(m)))
            assert finish(b, d)[0]["state"] == "done"
            route = API + "chats/" + d["chat"]
            assert b.get(route + "/export", headers=h).status_code == 200
            with db(True) as c:
                c.run(
                    "UPDATE groups SET rights=? WHERE id='all'",
                    encode([item for item in GENERAL if item != "export"]),
                )
            assert ok(b.get(API + "scope", headers=h))["actions"] == ["chat"]
            assert b.get(route + "/export", headers=h).status_code == 403
            assert b.get(route, headers=h).status_code == 200
            with db(True) as c:
                c.run("DELETE FROM grants WHERE object=? AND target=?", m, group)
            assert ok(b.get(API + "scope", headers=h))["models"] == []
            assert b.get(route, headers=h).status_code == 404
            assert b.get(API + "messages/" + d["answers"][0] + "/events", headers=h).status_code == 404
            assert b.post(API + "send", headers=h, json=question(m)).status_code == 404
            assert len(observed) == 1


def test_browser_personal_models_are_not_api_candidates(monkeypatch, observed):
    async def resolve_fixture(url, internal):
        assert url.startswith("https://example.test") and not internal
        return []

    monkeypatch.setattr("server.providers.resolve", resolve_fixture)
    with start() as a:
        _, m = provider(
            a, "https://example.test", internal=False, personal=True, key="synthetic-secret-provider"
        )
        entry = ok(a.get("/api/catalog"))["models"][0]
        assert entry["personal"] and entry["id"] == m
        assert a.post("/api/security/api", json={"models": [m], "actions": ["chat"]}).status_code == 404
        assert not any(session["kind"] == "api" for session in ok(a.get("/api/sessions")))
        assert not observed


@pytest.mark.parametrize("event", ["revoke", "expire", "stop"])
def test_active_job_interrupt(observed, event):
    with start() as a:
        _, m = provider(a, URL)
        raw = key(a, m)
        h = headers(raw)
        d = ok(a.post(API + "send", headers=h, json=question(m, "langsam")))
        path = API + "messages/" + d["answers"][0]
        deadline = time.monotonic() + 2
        while not observed and time.monotonic() < deadline:
            time.sleep(0.015)
        assert observed
        if event == "revoke":
            ok(a.delete("/api/sessions/" + digest("api:" + raw)))
        elif event == "expire":
            with db(True) as c:
                c.run("UPDATE sessions SET expires=? WHERE kind='api'", now() - 1)
        else:
            ok(a.post(path + "/stop", headers=h))
        if event != "stop":
            assert a.get(path, headers=h).status_code == 401
        expected = "stopped" if event == "stop" else "interrupted"
        answer = finish(a, d)[0]
        assert answer["state"] == expected and "Zwei" not in answer["text"]
        # Access disappears synchronously. The worker's monitor then settles the reservation.
        deadline = time.monotonic() + 2
        while time.monotonic() < deadline:
            with db() as c:
                state = c.one("SELECT state FROM jobs WHERE id=?", d["answers"][0])["state"]
            if state not in {"waiting", "running"}:
                break
            time.sleep(0.025)
        assert state == expected
        with db() as c:
            usage = c.one("SELECT * FROM usage WHERE id=?", d["answers"][0])
            assert usage and usage["duration"] >= 0 and "_held" not in usage["counters"]
