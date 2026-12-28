"""Synthetic event sources, isolated SQLite storage and an in-process ASGI client."""

import hashlib
import hmac
import sqlite3
from concurrent.futures import ThreadPoolExecutor

import pytest

from server import network, task_events
from server.db import db, encode, ident, migrate, now
from tests.helpers import account, client, ok, start

BASE = "/api/task-events"


@pytest.fixture(autouse=True)
def ready(workspace, monkeypatch):
    async def no_external(*args, **kwargs):
        raise AssertionError("This worker never contacts another server")

    monkeypatch.setattr(network, "resolve", no_external)


def new(browser, name="Eingang", limit=4):
    owner = ok(browser.get("/api/boot"))["user"]["id"]
    body = {"owner": owner, "name": name, "message": "Die Prüfung ist beendet.", "dayLimit": limit}
    return ok(browser.post(BASE, json=body))


def action(browser, source, kind):
    return browser.post(
        BASE + "/" + source["id"] + "/" + kind, json={"owner": source["owner"], "rev": source["rev"]}
    )


def packet(source, number=1, *, stamp=None, raw=None):
    oid = source["source"]["id"]
    body = raw if raw is not None else encode({"id": number}).encode()
    timestamp = task_events.now() // 1000 if stamp is None else stamp
    content = f"chatbob.task-events.v1\n{oid}\n{timestamp}\n".encode() + body
    signature = hmac.new(source["key"].encode(), content, hashlib.sha256).hexdigest()
    return {
        "url": BASE + "/incoming/" + oid,
        "headers": {
            "X-Chatbob-Time": str(timestamp),
            "X-Chatbob-Signature": "v1=" + signature,
            "Content-Type": "application/json",
        },
        "content": body,
    }


def send(source, number=1, **opts):
    return client().post(**packet(source, number, **opts))


def source_info(a, source):
    return ok(a.get(BASE + "/" + source["source"]["id"]))


def test_fixed_private_notification_no_external_delivery_model_or_key_disclosure():
    a = start()
    uid, b = account(a)
    item = new(b)
    row, key = item["source"], item["key"]
    assert row["owner"] == uid and row["sequence"] == 0 and row["rev"] == 1
    assert b.post(**packet(item)).status_code == 403
    assert ok(send(item)) == {"ok": True, "id": 1}
    [notice] = ok(b.get("/api/notifications"))
    assert notice["owner"] == uid and notice["text"] == row["message"]
    assert not notice["read"] and notice["task"] is None and notice["source"] is None
    target = BASE + "/by-notification/" + notice["id"]
    view = ok(b.get(target))
    assert view == source_info(b, item)
    assert view["runs"][0]["notification"] == notice["id"] and view["runs"][0]["result"] == "delivered"
    assert key not in encode(view) and key not in encode(ok(b.get(BASE)))
    assert not ok(a.get(BASE))["items"] and not ok(a.get("/api/notifications"))
    assert a.get(target).status_code == 404
    assert a.get(BASE + "/" + row["id"]).status_code == 404
    assert action(a, {**row, "owner": ok(a.get("/api/boot"))["user"]["id"]}, "pause").status_code == 404
    assert action(a, row, "rotate").status_code == 403
    forged = {k: row[k] for k in ("owner", "message", "name", "dayLimit")}
    assert a.post(BASE, json=forged).status_code == 403
    with db() as c:
        secret = c.one("SELECT secret FROM task_event_sources WHERE id=?", row["id"])["secret"]
        assert key not in secret and secret not in encode(view)
        assert not any(
            key in encode(c.all(f"SELECT * FROM {table}"))
            for table in ("audit", "task_event_log", "task_event_history", "notifications")
        )
        for table in ("task_outbox", "task_channels", "jobs", "usage", "approvals", "tasks"):
            assert not c.one(f"SELECT 1 FROM {table}")


def test_ingress_rejects_bad_signatures_headers_cookie_auth_and_arbitrary_content():
    owner = start()
    item = new(owner)
    other = new(owner, "Andere Quelle")
    data = packet(item)
    for stamp in (now() // 1000 - 302, now() // 1000 + 302):
        assert send(item, stamp=stamp).status_code == 401
    assert send({**item, "key": other["key"]}).status_code == 401
    assert client().post(**{**data, "url": packet(other)["url"]}).status_code == 401
    assert client().post(**{**data, "content": b'{"id":2}'}).status_code == 401
    assert client().post(**{**data, "url": data["url"] + "?token=fake"}).status_code == 403
    for extra in (
        {"Cookie": "session=sample"},
        {"Authorization": "Bearer fixture"},
        {"Origin": "https://example.test"},
        {"Content-Encoding": "gzip"},
        {"Transfer-Encoding": "chunked"},
        {"X-Chatbob": "0"},
        {"Content-Length": "983"},
        {"Content-Length": "5"},
        {"Content-Type": "text/plain"},
        {"Sec-Fetch-Site": "same-origin"},
        {"X-Chatbob-Signature": "v1=invalid"},
    ):
        assert 400 <= client().post(**{**data, "headers": {**data["headers"], **extra}}).status_code < 500
    repeated = [*data["headers"].items(), ("X-Chatbob-Time", data["headers"]["X-Chatbob-Time"])]
    assert client().post(**{**data, "headers": repeated}).status_code == 400
    for raw in (
        b'{"id":1,"id":2}',
        b'{"id":true}',
        b'{"id":"7"}',
        b'{"id":0}',
        b'{"id":-5}',
        b'{"id":9007199254740992}',
        b'{"id":1,"action":"write"}',
        b'{"id":1,"text":"foreign"}',
        b'{"id":1,"recipient":"another"}',
        b'{"id":1,"url":"https://example.test"}',
        b'{"id":1,"model":"mock"}',
        b'{"id":1,"file":"sample"}',
        b" " * 130,
    ):
        assert send(item, raw=raw).status_code in {413, 422}
    assert not source_info(owner, item)["runs"]
    assert ok(send(item, raw=b'{ "id": 1 }\n'))["id"] == 1


def test_replay_parallel_workers_restart_order_and_durable_counter():
    a = start()
    item = new(a)
    with ThreadPoolExecutor(max_workers=8) as pool:
        codes = list(pool.map(lambda _: send(item, 32).status_code, range(12)))
    assert sorted(codes) == [200] + [409] * 11
    migrate()
    assert send(item, 32).status_code == 409 and send(item, 31).status_code == 409
    assert send(item, 41).status_code == 200
    assert len(ok(a.get("/api/notifications"))) == 2
    assert [r["sequence"] for r in source_info(a, item)["runs"]] == [41, 32]


def test_owner_can_pause_edit_resume_rotate_and_revoke_with_optimistic_versions():
    owner = start()
    item = new(owner)
    row = item["source"]
    first = ok(action(owner, row, "pause"))["source"]
    assert action(owner, row, "resume").status_code == 409
    assert send(item).status_code == 409
    assert source_info(owner, item)["runs"][0]["result"] == "paused"
    edited = ok(
        owner.put(
            BASE + "/" + row["id"],
            json={
                "owner": row["owner"],
                "rev": first["rev"],
                "name": "Monitor",
                "message": "Neuer Titel",
                "dayLimit": 7,
            },
        )
    )["source"]
    assert edited["rev"] == 3 and edited["state"] == "paused"
    issued = ok(action(owner, edited, "rotate"))
    assert issued["key"] != item["key"] and issued["source"]["state"] == "paused"
    active = ok(action(owner, issued["source"], "resume"))["source"]
    assert send(item, 2).status_code == 401
    assert send(issued, 1).status_code == 409
    assert send(issued, 2).status_code == 200
    assert ok(owner.get("/api/notifications"))[0]["text"] == "Neuer Titel"
    gone = ok(action(owner, active, "revoke"))["source"]
    assert gone["state"] == "revoked"
    for cmd in ("pause", "resume", "rotate", "revoke"):
        assert action(owner, gone, cmd).status_code == 409
    assert send(issued, 3).status_code == 401
    with db() as c:
        assert c.one("SELECT secret FROM task_event_sources WHERE id=?", gone["id"])["secret"] is None
    info = source_info(owner, item)
    assert [v["action"] for v in info["versions"]] == [
        "revoke",
        "resume",
        "rotate",
        "edit",
        "pause",
        "create",
    ]
    assert [r["rev"] for r in info["runs"]] == [5, 2]


def test_current_rights_and_account_state_checked_on_each_signed_event():
    a = start()
    uid, b = account(a)
    item = new(b)
    with db(True) as c:
        rights = c.one("SELECT rights FROM groups WHERE id='all'")["rights"]
        c.run("UPDATE groups SET rights='[]' WHERE id='all'")
    assert send(item).status_code == 403
    assert b.get(BASE).status_code == 403
    with db(True) as c:
        c.run("UPDATE groups SET rights=? WHERE id='all'", rights)
        c.run("UPDATE accounts SET state='blocked' WHERE id=?", uid)
    assert send(item, 2).status_code == 403
    with db(True) as c:
        c.run("UPDATE accounts SET state='active' WHERE id=?", uid)
    assert send(item, 1).status_code == 409 and send(item, 2).status_code == 409
    assert send(item, 3).status_code == 200
    assert [r["result"] for r in source_info(b, item)["runs"]] == ["delivered", "denied", "denied"]
    assert len(ok(b.get("/api/notifications"))) == 1


def test_rolling_budgets_shared_across_sources_including_revoked_ones(monkeypatch):
    a = start()
    source = new(a, limit=1)
    other = new(a, "Zweite")
    _, b = account(a)
    private = new(b)
    stamp = now()
    monkeypatch.setattr(task_events, "now", lambda: stamp)
    monkeypatch.setattr(task_events, "ACCOUNT_LIMIT", 2)
    assert send(source).status_code == 200
    assert send(source, 2).status_code == 429
    assert source_info(a, source)["runs"][0]["result"] == "source_limit"
    assert ok(action(a, source["source"], "revoke"))
    assert send(other).status_code == 200
    assert send(other, 2).status_code == 429
    assert source_info(a, other)["runs"][0]["result"] == "account_limit"
    assert ok(a.get(BASE))["used"] == 2
    assert send(private).status_code == 200
    stamp += task_events.DAY
    assert send(other, 2).status_code == 409
    assert send(other, 3).status_code == 200
    assert ok(a.get(BASE))["used"] == 1


def test_rollback_prevents_half_saved_event_and_key_issuance_requires_recent_login():
    a = start()
    item = new(a)
    with db(True) as c:
        c.execute("""CREATE TRIGGER stop_event BEFORE INSERT ON task_event_log BEGIN
                   SELECT RAISE(ABORT,'simulated rollback'); END""")
    assert send(item).status_code in (409, 500)
    with db(True) as c:
        assert not c.one("SELECT * FROM notifications")
        assert c.one("SELECT sequence FROM task_event_sources")["sequence"] == 0
        c.execute("DROP TRIGGER stop_event")
        c.run("UPDATE sessions SET confirmed=0")
    assert action(a, item["source"], "rotate").status_code == 428
    assert ok(send(item))
    assert ok(action(a, item["source"], "revoke"))


def test_scrub_and_install_do_not_commit_remove_only_event_notes_and_support_tuple_rows():
    with sqlite3.connect(":memory:") as scratch:
        task_events.scrub(scratch)
        scratch.execute("BEGIN")
        task_events.install(scratch)
        task_events.install(scratch)
        task_events.scrub(scratch)
        assert scratch.in_transaction
        scratch.rollback()
        assert not scratch.execute("SELECT 1 FROM sqlite_schema WHERE name='task_event_sources'").fetchone()
    a = start()
    item = new(a)
    assert ok(send(item))
    unrelated = ident()
    with db(True) as c:
        c.run(
            "INSERT INTO notifications VALUES(?,?,NULL,'Unrelated',?,NULL,NULL)",
            unrelated,
            item["source"]["owner"],
            now(),
        )
        task_events.scrub(c)
        task_events.scrub(c)
        for table in ("task_event_log", "task_event_history", "task_event_sources"):
            assert not c.one(f"SELECT * FROM {table}")
    assert [n["id"] for n in ok(a.get("/api/notifications"))] == [unrelated]
    assert send(item, 2).status_code == 401


def test_unknown_config_fields_invalid_caps_and_unusable_stored_key_fail_closed():
    a = start()
    item = new(a)
    row = item["source"]
    allowed = {k: row[k] for k in ("owner", "message", "name", "dayLimit")}
    assert a.post(BASE, json=allowed).status_code == 409
    for bad in (
        {"dayLimit": 0},
        {"dayLimit": 101},
        {"dayLimit": True},
        {"action": "shell"},
        {"recipient": "other"},
        {"source": "file"},
        {"message": "\u202eunsafe"},
        {"body": "alt"},
    ):
        assert a.post(BASE, json={**allowed, "name": "Other", **bad}).status_code == 422
    with db(True) as c:
        c.run("UPDATE task_event_sources SET secret='not-a-valid-key'")
    assert send(item).status_code == 401
    assert not ok(a.get("/api/notifications"))
    assert ok(action(a, row, "revoke"))


def test_failed_history_is_bounded_and_older_accepted_notice_still_opens_the_exact_run():
    a = start()
    item = new(a)
    ok(send(item))
    notice = ok(a.get("/api/notifications"))[0]
    updated = ok(action(a, item["source"], "pause"))["source"]
    for number in range(2, 56):
        assert send(item, number).status_code == 409
    assert len(source_info(a, item)["runs"]) == 50
    selected = ok(a.get(BASE + "/by-notification/" + notice["id"]))
    assert selected["runs"][-1]["sequence"] == 1
    with db() as c:
        assert c.one("SELECT count(*) n FROM task_event_log")["n"] == 51
    ok(action(a, updated, "resume"))
    assert send(item, 2).status_code == 409
    assert ok(send(item, 56))


def test_concurrent_sources_cannot_overspend_the_last_private_notification(monkeypatch):
    a = start()
    one, two = new(a), new(a, "Parallel")
    monkeypatch.setattr(task_events, "ACCOUNT_LIMIT", 1)
    with ThreadPoolExecutor(max_workers=2) as pool:
        codes = list(pool.map(lambda item: send(item).status_code, (one, two)))
    assert sorted(codes) == [200, 429]
    assert len(ok(a.get("/api/notifications"))) == 1
    assert ok(a.get(BASE))["used"] == 1
