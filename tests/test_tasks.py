"""Task execution, signed previews and isolated delivery tests. No network dispatch."""

import asyncio
import json
import re
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import http_ece
import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import HTTPException

from server import network
from server import task_delivery as delivery
from server.db import db, migrate, now
from server.policy import grant, resource
from server.tasks import Rule, next_dates, tick

from .helpers import account, ok, provider, start
from .test_documents import change

VERIFY = "/api/task-channels/verify"
CHALLENGE = "/api/task-channels/challenge"
CHANNELS = "/api/task-channels"
CONFIG = CHANNELS + "/config"
PUSH = CHANNELS + "/push/"
TASKS = "/api/tasks"
PREVIEW = TASKS + "/preview"


@pytest.fixture(autouse=True)
def transport(monkeypatch):
    resolver = network.resolve

    async def resolve(url, internal=False):
        assert internal and url.startswith("http://127.0.0.1:")
        return await resolver(url, internal)

    monkeypatch.setattr(network, "resolve", resolve)
    events = SimpleNamespace(sent=[], before=None, fail=None, response=b'{"id":"receipt-1"}', status=201)

    @asynccontextmanager
    async def fake(cfg, key, url, guard, **kwargs):
        if events.before:
            events.before()
        guard()
        events.sent.append({"url": url, "authenticated": bool(key), **kwargs})
        if events.fail:
            raise events.fail

        async def chunks(size):
            yield events.response

        yield SimpleNamespace(status=events.status, content=SimpleNamespace(iter_chunked=chunks))

    monkeypatch.setattr(delivery, "request", fake)
    return events


def instant(minutes=60):
    return (
        (datetime.now(UTC) + timedelta(minutes=minutes)).replace(tzinfo=None).isoformat(timespec="minutes")
    )


def draft(source=None, title="Privater Termin", **opts):
    return {
        "title": title,
        "source": source,
        "schedule": {"zone": "UTC", "start": instant(), "repeat": "daily", **opts},
    }


def save(a, body):
    plan = ok(a.post(PREVIEW, json=body))
    return ok(a.put(TASKS + "/" + body.get("id", "new"), json={**body, "preview": plan["preview"]}))


def action(a, r, name, **opts):
    return a.post(TASKS + "/" + r["id"] + "/" + name, json={"rev": r["rev"], **opts})


def state(a):
    return ok(a.get(TASKS))[0]


def notes(a):
    return ok(a.get("/api/notifications"))


def source(a):
    return ok(a.post("/api/files", files={"file": ("Stand.txt", b"Alt")}))


def edit(a, f, text, base=1):
    return ok(change(a, f, [{"target": "text", "value": text}], base))


def dispatch():
    return asyncio.run(delivery.dispatch_once())


def test_T19_preview_bound_to_owner_destination_and_task_version():
    a = start()
    _, b = account(a)
    body = draft()
    plan = ok(a.post(PREVIEW, json=body))
    assert plan["channel"] == "Chatbob" and plan["owner"] == "Ada" and plan["cost"] == 0
    proposal = {**body, "preview": plan["preview"]}
    assert b.put(TASKS + "/new", json=proposal).status_code == 428
    assert a.put(TASKS + "/new", json={**proposal, "title": "Geändert"}).status_code == 428
    saved = ok(a.put(TASKS + "/new", json=proposal))
    assert a.put(TASKS + "/new", json=proposal).status_code == 409
    updated = {**body, "title": "Mein Bericht", "id": saved["id"], "rev": 1}
    plan = ok(a.post(PREVIEW, json=updated))
    assert a.put(TASKS + "/new", json={**updated, "preview": plan["preview"]}).status_code == 428
    saved = save(a, updated)
    assert saved["rev"] == 2
    assert a.post(PREVIEW, json=updated).status_code == 409
    assert action(b, saved, "pause").status_code == 409
    ok(action(a, saved, "pause"))
    assert not state(a)["next"]
    ok(action(a, state(a), "resume"))
    resumed = state(a)
    ok(action(a, resumed, "snooze", minutes=10))
    snoozed = state(a)
    assert 590000 < snoozed["next"] - now() <= 600000
    ok(action(a, snoozed, "now"))
    assert state(a)["next"] == snoozed["next"]
    assert notes(a)[0]["due"] < 0
    assert state(a)["runs"][0]["detail"]["manual"]
    assert [v["action"] for v in state(a)["versions"]] == ["snooze", "resume", "pause", "edit", "create"]
    ok(action(a, snoozed, "done"))
    assert a.delete(TASKS + "/" + saved["id"] + "?rev=1").status_code == 404
    ok(a.delete(TASKS + "/" + saved["id"] + "?rev=" + str(state(a)["rev"])))
    assert not notes(a)
    with db() as c:
        assert not c.all("SELECT * FROM task_versions")


def test_T19_dst_exceptions_monthly_and_interval_survive_long_gaps():
    tz = ZoneInfo("Europe/Berlin")

    def local(value):
        return datetime.fromtimestamp(value / 1000, tz).strftime("%Y-%m-%d %H:%M")

    rule = Rule(start="2026-03-29T02:05", zone=tz.key, repeat="daily")
    with pytest.raises(HTTPException, match="Sommerzeit"):
        next_dates(rule, 0)
    rule.gap = "skip"
    assert local(next_dates(rule, 0, 1)[0]) == "2026-03-30 02:05"
    rule.start = "2026-10-25T02:30"
    with pytest.raises(HTTPException, match="doppeldeutig"):
        next_dates(rule, 0)
    rule = Rule(
        start="2026-01-31T08:30",
        zone=tz.key,
        repeat="monthly",
        until="2026-05-31T23:59",
        exceptDates=["2026-03-31"],
    )
    assert [local(x) for x in next_dates(rule, 0)] == ["2026-01-31 08:30", "2026-05-31 08:30"]
    rule = Rule(
        start="2001-01-01T08:00", zone=tz.key, repeat="minutes", interval=10, fold="first", gap="skip"
    )
    times = next_dates(rule, now())
    assert len(set(times)) == 5 and times == sorted(times) and times[0] > now() - 1000
    rule = Rule(
        start="2026-03-01T10:00",
        zone=tz.key,
        repeat="minutes",
        interval=1,
        exceptDates=[(datetime(2026, 3, 1) + timedelta(days=i)).date().isoformat() for i in range(150)],
    )
    assert local(next_dates(rule, 0, 1)[0]) == "2026-07-29 00:00"


def test_T19_catch_up_and_skip_at_most_once_per_occurrence():
    a = start()
    one = save(a, draft(missed="once"))
    skip = save(a, draft(missed="skip"))
    late = max(one["next"], skip["next"]) + 3 * 86400000
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(tick, [late] * 4))
    migrate()
    tick(late + 1)
    assert len(notes(a)) == 1 and notes(a)[0]["task"] == one["id"]
    states = {item["id"]: item for item in ok(a.get(TASKS))}
    assert [r["state"] for r in states[skip["id"]]["runs"]] == ["skipped"]
    assert all(v["next"] > late and len(v["runs"]) == 1 for v in states.values())


def test_T20_only_changed_content_and_revoked_file_not_exposed():
    a = start()
    uid, b = account(a)
    f = source(a)
    with db(True) as c:
        grant(c, resource(c, f["id"]), "user", uid, ["use"])
    r = save(b, draft(f["id"], changesOnly=True))
    tick(r["next"] + 1)
    assert state(b)["runs"][0]["state"] == "baseline"
    tick(state(b)["next"] + 1)
    assert state(b)["runs"][0]["state"] == "unchanged" and not notes(b)
    edit(a, f, "Neu")
    tick(state(b)["next"] + 1)
    assert len(notes(b)) == 1 and notes(b)[0]["sourceRev"] == 2
    assert notes(b)[0]["due"] == state(b)["runs"][0]["due"]
    with db(True) as c:
        grant(c, resource(c, f["id"]), "user", uid, [])
    assert all(n["source"] is None and "file" not in n and "Privater" not in n["text"] for n in notes(b))
    tick(state(b)["next"] + 1)
    assert state(b)["state"] == "failed" and state(b)["unavailable"]
    assert not notes(a)


def test_authenticated_events_exclude_earlier_versions_and_never_replay():
    a = start()
    f = source(a)
    body = draft(f["id"], start=instant(-1), repeat="event")
    assert a.post(PREVIEW, json=draft(repeat="event")).status_code == 422
    assert a.post(PREVIEW, json={**body, "callback": "external"}).status_code == 422
    r = save(a, body)
    assert r["next"] is None
    tick()
    assert not notes(a)
    edit(a, f, "Version zwei")
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(tick, [now()] * 4))
    migrate()
    tick()
    assert len(notes(a)) == 1 and notes(a)[0]["sourceRev"] == 2
    ok(action(a, state(a), "pause"))
    edit(a, f, "Version drei", 2)
    ok(action(a, state(a), "resume"))
    tick()
    assert len(notes(a)) == 1
    edit(a, f, "Version vier", 3)
    tick()
    assert len(notes(a)) == 2 and notes(a)[0]["sourceRev"] == 4
    next_file = source(a)
    save(a, draft(next_file["id"], start=instant(60), repeat="event"))
    edit(a, next_file, "Zu früh")
    tick(now() + 7200000)
    assert len(notes(a)) == 2


def mail_config(a):
    co, _ = provider(a, "http://127.0.0.1:18581/emails", key="LocalTransportFixture")
    cfg = {"email": co, "emailRev": 1, "sender": "notify@example.test", "emailPrice": 0.1}
    ok(a.put(CONFIG, json=cfg))
    return co


def verify_mail(a, transport):
    body = {"kind": "email", "revision": 1, "consent": True}
    record = ok(a.post(CHALLENGE, json=body))
    proof = re.search(r"\b\d{8}\b", transport.sent[-1]["json"]["text"])[0]
    ok(a.post(VERIFY, json={"id": record["id"], "proof": proof}))
    return record["id"]


def test_email_test_requires_explicit_request_code_owner_and_fresh_config(transport):
    a = start()
    _, b = account(a)
    mail_config(a)
    request = {"kind": "email", "revision": 1}
    assert b.post(CHALLENGE, json=request).status_code == 428
    request.update(consent=True)
    assert b.post(CHALLENGE, json={**request, "recipient": "someone@example.test"}).status_code == 422
    assert b.post(CHALLENGE, json={**request, "revision": 0}).status_code == 409
    assert not transport.sent
    item = ok(b.post(CHALLENGE, json=request))
    assert item["state"] == "submitted"
    assert transport.sent[0]["json"]["to"] == ["lena@example.test"]
    assert transport.sent[0]["authenticated"]
    proof = {"id": item["id"], "proof": re.search(r"\b\d{8}\b", transport.sent[0]["json"]["text"])[0]}
    body = draft(channel="email", destination=item["id"])
    assert b.post(PREVIEW, json=body).status_code == 409
    assert a.post(VERIFY, json=proof).status_code == 409
    assert b.post(VERIFY, json={**proof, "proof": "wrong"}).status_code == 422
    ok(b.post(VERIFY, json=proof))
    assert b.post(VERIFY, json=proof).status_code == 409
    assert b.post(CHALLENGE, json=request).status_code == 429
    assert ok(b.get(CHANNELS))["items"][0]["verified"]
    assert a.post(PREVIEW, json=body).status_code == 409
    assert (
        b.post(PREVIEW, json=draft(channel="email", destination=item["id"], local=True)).status_code == 403
    )
    plan = ok(b.post(PREVIEW, json=body))
    assert plan["target"] == "lena@example.test" and plan["cost"] == 0.1
    with db() as c:
        raw = c.one("SELECT * FROM task_channels")
        assert "lena@example.test" not in str(raw) and raw["challenge"] is None
    saved = save(b, body)
    assert action(b, saved, "now").status_code == 428
    ok(b.post("/api/logout"))
    tick(saved["next"] + 1)
    assert dispatch() and not dispatch()
    sent = transport.sent[-1]
    assert sent["json"]["to"] == ["lena@example.test"] and "Privater" not in str(sent)
    with db() as c:
        row = c.one("SELECT * FROM task_outbox")
        assert row["state"] == "submitted" and sent["headers"]["Idempotency-Key"] == row["id"]
    assert not notes(a)
    cfg = ok(a.get(CONFIG))
    assert a.put(CONFIG, json={**cfg, "email": None}).status_code == 428
    ok(a.put(CONFIG, json={**cfg, "email": None, "confirm": True}))
    with db() as c:
        assert not c.one("SELECT * FROM task_channels")


@pytest.mark.parametrize("event", ["budget", "permission", "local", "cancel"])
def test_dispatch_rechecks_current_policy_at_network_handoff(transport, event):
    a = start()
    uid, b = account(a)
    mail_config(a)
    destination = verify_mail(b, transport)
    f = source(a)
    with db(True) as c:
        grant(c, resource(c, f["id"]), "user", uid, ["use"])
    r = save(b, draft(f["id"], channel="email", destination=destination))
    tick(r["next"] + 1)

    def revoke():
        if event == "budget":
            ok(a.patch("/api/admin/accounts/" + uid, json={"limits": {"cost": 0.1}}))
        elif event == "cancel":
            ok(action(b, r, "pause"))
        else:
            with db(True) as c:
                if event == "permission":
                    grant(c, resource(c, f["id"]), "user", uid, [])
                else:
                    c.run("UPDATE resources SET local=1 WHERE id=?", f["id"])

    transport.before = revoke
    assert dispatch() and not dispatch()
    assert len(transport.sent) == 1
    assert state(b)["runs"][0]["delivery"]["state"] == "failed"


@pytest.mark.parametrize("response", ["timeout", "invalid", "rejected", "worker-restart"])
def test_ambiguous_handoff_never_replayed(transport, response):
    a = start()
    mail_config(a)
    destination = verify_mail(a, transport)
    r = save(a, draft(channel="email", destination=destination))
    tick(r["next"] + 1)
    if response == "worker-restart":
        with db(True) as c:
            c.run("UPDATE task_outbox SET state='sending',updated=?", now() - 180000)
    elif response == "timeout":
        transport.fail = TimeoutError()
    elif response == "invalid":
        transport.response = b"{}"
    else:
        transport.fail = HTTPException(502, "HTTP 403 · Verweigert")
    dispatch()
    migrate()
    assert not dispatch()
    assert state(a)["runs"][0]["delivery"]["state"] == ("failed" if response == "rejected" else "unknown")
    assert len(transport.sent) == (1 if response == "worker-restart" else 2)


def test_email_disconnect_and_manual_delivery_while_timer_paused(transport):
    a = start()
    mail_config(a)
    destination = verify_mail(a, transport)
    schedule = save(a, draft(channel="email", destination=destination))
    ok(action(a, schedule, "pause"))
    paused = state(a)
    ok(action(a, paused, "now", confirm=True))
    assert dispatch() and state(a)["state"] == "paused"
    assert state(a)["runs"][0]["delivery"]["state"] == "submitted"
    ok(action(a, paused, "resume"))
    tick(state(a)["next"] + 1)
    ok(a.delete(CHANNELS + "/" + destination))
    assert not dispatch()
    assert len(transport.sent) == 2
    assert state(a)["runs"][0]["delivery"]["state"] == "removed"


def push_key():
    private = ec.generate_private_key(ec.SECP256R1())
    public = private.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
    )
    auth = b"device-fixture-A"
    sub = {
        "endpoint": "https://fcm.googleapis.com/fcm/send/isolated-device-1",
        "keys": {"p256dh": delivery.encoded(public), "auth": delivery.encoded(auth)},
    }

    def open_message(packet):
        return json.loads(
            http_ece.decrypt(packet["data"], private_key=private, auth_secret=auth, version="aes128gcm")
        )

    return sub, open_message


def test_push_uses_session_and_neutral_encrypted_payload_with_one_display_receipt(transport):
    a = start()
    _, b = account(a)
    cfg = {"push": True, "contact": "postmaster@example.test", "pushPrice": 0}
    assert b.put(CONFIG, json=cfg).status_code == 403
    ok(a.put(CONFIG, json=cfg))
    settings = ok(a.get(CHANNELS))
    assert settings["push"]
    sub, open_message = push_key()
    request = {"kind": "push", "consent": True, "revision": 1, "subscription": sub}
    for target in (
        "https://localhost/push",
        "https://fcm.googleapis.com.invalid/device",
        "http://fcm.googleapis.com/test",
    ):
        assert (
            a.post(CHALLENGE, json={**request, "subscription": {**sub, "endpoint": target}}).status_code
            == 422
        )
    assert not transport.sent
    item = ok(a.post(CHALLENGE, json=request))
    assert b.post(CHALLENGE, json=request).status_code == 409
    signed = transport.sent[-1]["headers"]["Authorization"].split("vapid t=", 1)[-1].split(", k=", 1)
    assert signed[1] == settings["publicKey"]
    key = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), delivery.decoded(signed[1], 65))
    claims = jwt.decode(signed[0], key, algorithms=["ES256"], audience="https://fcm.googleapis.com")
    assert claims["sub"] == "mailto:postmaster@example.test"
    verify = open_message(transport.sent[-1])
    assert verify.pop("purpose") == "verify" and verify["id"] == item["id"]
    assert b.post(VERIFY, json=verify).status_code == 409
    ok(a.post(VERIFY, json=verify))
    r = save(a, draft(channel="push", destination=item["id"]))
    tick(r["next"] + 1)
    assert dispatch()
    assert state(a)["runs"][0]["delivery"]["state"] == "submitted"
    notice = open_message(transport.sent[-1])
    assert set(notice) == {"purpose", "proof", "id"} and notice.pop("purpose") == "notify"
    assert b.post(PUSH + "permit", json=notice).status_code == 403
    assert a.post(PUSH + "shown", json=notice).status_code == 403
    ok(a.post(PUSH + "permit", json=notice))
    assert a.post(PUSH + "permit", json=notice).status_code == 403
    ok(a.post(PUSH + "shown", json=notice))
    assert state(a)["runs"][0]["delivery"]["state"] == "delivered"
    assert a.post(PUSH + "shown", json=notice).status_code == 403
    tick(state(a)["next"] + 1)
    assert dispatch()
    late = open_message(transport.sent[-1])
    late.pop("purpose")
    ok(a.post("/api/logout"))
    assert b.post(PUSH + "permit", json=late).status_code == 409
    assert not notes(b)
    with db() as c:
        assert not c.one("SELECT 1 FROM task_channels")
        assert not c.one("SELECT 1 FROM task_outbox")
    tick(r["next"] + 3 * 86400000)
    assert not dispatch() and len(transport.sent) == 3


def test_push_admin_can_destroy_signing_key_and_disconnect_with_confirmation(transport):
    a = start()
    ok(a.put(CONFIG, json={"push": True, "contact": "postmaster@example.test"}))
    sub, _ = push_key()
    ok(a.post(CHALLENGE, json={"kind": "push", "consent": True, "revision": 1, "subscription": sub}))
    with db() as c:
        key = c.setting("task_delivery")["vapid"]
        assert c.one("SELECT * FROM vault WHERE id=?", key)
        assert not c.one("SELECT * FROM task_channels WHERE instr(payload,'isolated-device')>0")
    assert a.put(CONFIG, json={"revision": 1, "push": False}).status_code == 428
    ok(a.put(CONFIG, json={"revision": 1, "push": False, "confirm": True}))
    with db() as c:
        assert not c.one("SELECT * FROM task_channels")
        assert not c.one("SELECT * FROM resources WHERE id=?", key)
        assert not c.one("SELECT * FROM vault WHERE id=?", key)
        assert "vapid" not in c.setting("task_delivery")
