"""Synthetic jobs and account state only. The media endpoint always runs on loopback."""

import asyncio
from threading import Event
from time import monotonic, sleep
from uuid import uuid4

import pytest

from server import media
from server.db import db, encode, now
from server.policy import grant, resource

from .helpers import account, ok, start
from .test_media import body, configure, dispatch, reviewed, wait
from .test_media_gateway import media_server, picture

MEDIA = "/api/media/"


@pytest.fixture(autouse=True)
def fast_poll(monkeypatch):
    monkeypatch.setattr(media, "POLL", 0.04)


def upload(a, name):
    f = ok(a.post("/api/files", files={"file": (name, picture("wheat", size=(170, 110)), "image/png")}))
    return {"id": f["id"], "rev": f["rev"]}


def details(client, result):
    return client.get(MEDIA + "files/" + result)


def share(oid, uid, actions):
    with db(True) as c:
        grant(c, resource(c, oid), "user", uid, actions)


def member(a):
    g = ok(a.post("/api/admin/groups", json={"name": "Test", "rights": ["media"]}))["id"]
    return account(a, groups=[g])


def test_historical_detail_unrelated_to_activity_window_and_no_source_leak():
    with media_server() as studio, start() as a:
        configure(a, studio, forwarding=True)
        source = upload(a, "Erste.png")
        second = upload(a, "Zweite.png")
        mask = {"x": 0.3, "y": 0.2, "w": 0.5, "h": 0.5}
        d = wait(a, dispatch(a, body(references=[source, second], masks=[mask])))
        oid = d["result"]
        assert ok(details(a, source["id"]))["attributes"] == {"width": 170, "height": 110}
        assert a.get(MEDIA + "files/" + oid + "?rev=9").status_code == 409
        assert ok(a.get(MEDIA + "gallery?source=generated"))["count"] == 1
        assert ok(a.get(MEDIA + "gallery?source=upload"))["count"] == 2
        assert ok(a.get(MEDIA + "gallery?source=edited&q=fixture-image"))["count"] == 1
        assert a.get(MEDIA + "gallery?source=private").status_code == 422
        with db(True) as c:
            own = c.one("SELECT owner FROM media_jobs WHERE id=?", d["id"])["owner"]
            for i in range(55):
                new = uuid4().hex
                c.run(
                    "INSERT INTO media_jobs VALUES(?,?,?,'image','done',1,?,'{}',NULL,NULL)",
                    new,
                    own,
                    new,
                    now() + i + 10,
                )
        listing = ok(a.get(MEDIA + "jobs"))
        assert len(listing) == 50 and not any(entry["result"] == oid for entry in listing)
        result = ok(details(a, oid))
        assert result["job"]["masks"] == 1 and result["job"]["external"]
        assert result["job"]["accounting"] == "estimated"
        assert result["attributes"] == {"width": 128, "height": 96}
        assert [(r["index"], r["name"], r["rev"]) for r in result["sources"]] == [
            (0, "Erste.png", 1),
            (1, "Zweite.png", 1),
        ]
        uid, b = member(a)
        with b:
            assert details(b, oid).status_code == 404
            share(oid, uid, ["view"])
            visible = ok(details(b, oid))
            assert not visible["job"] and not visible["sources"]
            assert source["id"] not in str(visible) and "Erste.png" not in str(visible)
            share(oid, uid, [])
            assert details(b, oid).status_code == 404
        with db(True) as c:
            c.run("UPDATE resources SET deleted=? WHERE id=?", now(), source["id"])
        remaining = ok(details(a, oid))
        assert source["id"] not in str(remaining)
        assert [x["index"] for x in remaining["sources"]] == [1]
        assert remaining["job"]["references"] == [second]
        with db(True) as c:
            c.run("UPDATE resources SET deleted=? WHERE id=?", now(), oid)
        assert details(a, oid).status_code == 404
        assert ok(a.get(MEDIA + "jobs/" + d["id"]))["result"] is None


def test_removing_reference_share_hides_it_in_detail_and_job_history():
    with media_server() as studio, start() as a:
        configure(a, studio)
        source = upload(a, "Befristet.png")
        uid, b = member(a)
        with b:
            share(source["id"], uid, ["view", "use"])
            prepared = reviewed(b, body(references=[source]))
            job = wait(b, dispatch(b, body(references=[source])))
            assert ok(details(b, job["result"]))["sources"][0]["id"] == source["id"]
            share(source["id"], uid, [])
            assert b.post(MEDIA + "jobs", json=prepared).status_code == 404
            for response in (
                details(b, job["result"]),
                b.get(MEDIA + "jobs"),
                b.get(MEDIA + "jobs/" + job["id"]),
            ):
                assert response.status_code == 200
                assert source["id"] not in response.text and "Befristet.png" not in response.text
        assert len(studio.calls) == 1


@pytest.mark.parametrize("event", ["dropQuota", "stop"])
def test_job_queued_policy_and_stop_never_dispatch(event, monkeypatch):
    gate = Event()
    entered = Event()
    original = media.payload

    async def hold(*args):
        entered.set()
        while not gate.is_set():
            await asyncio.sleep(0.01)
        return await original(*args)

    monkeypatch.setattr(media, "payload", hold)
    with media_server() as studio, start() as a:
        configure(a, studio)
        job = dispatch(a, body())
        path = MEDIA + "jobs/" + job["id"]
        try:
            assert entered.wait(3)
            assert ok(a.get(path))["accounting"] == "reserved"
            if event == "dropQuota":
                with db(True) as c:
                    c.run("UPDATE accounts SET limits=?", encode({"images": 0}))
            else:
                stopped = ok(a.post(path + "/stop"))
                assert stopped["accounting"] == "released" and stopped["cancellation"] == "not_sent"
        finally:
            gate.set()
        final = wait(a, job, "failed" if event == "dropQuota" else "stopped")
        assert final["accounting"] == "released"
        with db() as c:
            assert not c.one("SELECT 1 FROM usage WHERE id=?", job["id"])
        assert not studio.calls


def test_new_soft_limit_requires_fresh_approval_and_full_storage_blocks_dispatch():
    with media_server() as studio, start() as a:
        configure(a, studio)
        q = body()
        command = reviewed(a, q)
        with db(True) as c:
            c.run("UPDATE accounts SET limits=?", encode({"images": 1}))
        assert a.post(MEDIA + "jobs", json=command).status_code == 428
        assert ok(a.post(MEDIA + "plan", json=q))["warnings"][0]["key"] == "images"
        with db(True) as c:
            c.run("UPDATE accounts SET limits=?", encode({"storageMB": 0}))
        assert a.post(MEDIA + "plan", json=q).status_code == 413
        assert not studio.calls and not ok(a.get(MEDIA + "jobs"))


@pytest.mark.parametrize("mode", ["pending", "pending-refused", "pending-ignored", "pending-mismatched"])
def test_remote_stop_only_claims_confirmed_for_matching_provider_acknowledgement(mode):
    with media_server() as studio, start() as a:
        configure(a, studio)
        studio.mode = mode
        d = dispatch(a, body("video"))
        path = MEDIA + "jobs/" + d["id"]
        assert studio.polled.wait(3)
        ok(a.post(path + "/stop"))
        assert studio.cancelled.wait(3)
        deadline = monotonic() + 3
        while monotonic() < deadline:
            result = ok(a.get(path))
            if result["cancellation"] != "pending":
                break
            sleep(0.025)
        assert result["state"] == "stopped"
        assert result["accounting"] == "estimated"
        assert result["cancellation"] == ("confirmed" if mode == "pending" else "unconfirmed")
        assert not ok(a.get(MEDIA + "gallery"))["count"]
        ok(a.post(path + "/stop"))
        assert len([r for r in studio.calls if r[1].endswith("/cancel")]) == 1


@pytest.mark.parametrize("mode", ["secret-license", "secret-raw", "changed-id"])
def test_mismatched_status_or_provider_credential_echo_is_never_published(mode):
    with media_server() as studio, start() as a:
        synthetic = "fixture-credential-only"
        configure(a, studio, key=synthetic)
        studio.mode = mode
        job = dispatch(a, body("video" if mode == "changed-id" else "image"))
        result = wait(a, job, "failed")
        assert not result["result"] and synthetic not in str(result)
        assert not ok(a.get(MEDIA + "gallery"))["count"]
        assert all(not call[1].endswith("/content") for call in studio.calls)
        with db() as c:
            assert synthetic not in str(c.all("SELECT * FROM media_jobs"))
            assert synthetic not in str(c.all("SELECT * FROM audit"))
