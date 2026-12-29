"""Project-bound personal reminders. All credentials, events and deliveries are synthetic."""

import json
from io import BytesIO
from uuid import uuid4
from zipfile import ZipFile

import pytest

from server import maintenance, tasks
from server.db import db, decode, migrate, now
from server.policy import grant, resource

from .helpers import PASS, account, client, ok, start
from .test_accounts import apply, plan
from .test_tasks import action, dispatch, draft, mail_config, notes, save, source, verify_mail
from .test_tasks import transport as transport  # noqa: PLC0414

ROOT = "/api/tasks"
NAME = "Private Projektkontrolle"


def context(*, local=False):
    a = start()
    uid, b = account(a)
    pid = ok(a.post("/api/items", json={"kind": "project", "name": "Werkgruppe", "local": local}))["id"]
    f = source(a)["id"]
    with db(True) as c:
        grant(c, resource(c, pid), "user", uid, ["use"])
        c.run("UPDATE resources SET project=? WHERE id=?", pid, f)
    return a, b, uid, pid, f


def revoke(pid, uid):
    with db(True) as c:
        grant(c, resource(c, pid), "user", uid, [])


def visible(b, pid):
    return ok(b.post("/api/search", json={"kind": "task", "project": pid, "q": "Projektkontrolle"}))[
        "items"
    ]


def exported(b):
    out = b.get("/api/profile/export")
    assert out.status_code == 200
    with ZipFile(BytesIO(out.content)) as archive:
        return json.loads(archive.read("aufgaben.json"))


def test_project_assignment_is_personal_and_immutable_and_requires_use_even_with_view():
    a, b, uid, pid, f = context()
    draft1 = draft(f, NAME, project=pid)
    personal = save(b, draft(title="Bisher privat"))
    plan = ok(b.post(ROOT + "/preview", json=draft1))
    assert plan["project"]["id"] == pid and plan["project"]["name"] == "Werkgruppe"
    with db(True) as c:
        c.run("UPDATE resources SET rev=rev+1 WHERE id=?", pid)
    assert b.put(ROOT + "/new", json={**draft1, "preview": plan["preview"]}).status_code == 428
    project = save(b, draft1)
    for oid in (pid, f):
        assert NAME in str(ok(b.get("/api/items/" + oid + "/impact"))["linked"])
        assert NAME not in str(ok(a.get("/api/items/" + oid + "/impact"))["linked"])
    assert not ok(a.get(ROOT + "?project=" + pid))
    assert not visible(a, pid)
    assert not exported(a)
    assert visible(b, pid)[0]["id"] == project["id"]
    assert {r["title"] for r in exported(b)} == {NAME, "Bisher privat"}
    (one,) = ok(b.get(ROOT + "?project=" + pid))
    assert one["project"]["name"] == "Werkgruppe" and one["file"]["id"] == f
    for job, other in ((project, draft()), (personal, draft(project=pid))):
        assert (
            b.post(ROOT + "/preview", json={**other, "id": job["id"], "rev": job["rev"]}).status_code == 409
        )
    wrong = source(b)["id"]
    assert b.post(ROOT + "/preview", json=draft(wrong, project=pid)).status_code == 404
    assert b.post(ROOT + "/preview", json=draft(project=f)).status_code == 404
    assert b.get(ROOT + "?project=" + pid + "&owner=someone").status_code == 403
    with db(True) as c:
        grant(c, resource(c, pid), "user", uid, ["view"])
    assert ok(b.get("/api/items/" + pid))["name"] == "Werkgruppe"
    assert b.get(ROOT + "?project=" + pid).status_code == 404
    assert b.post(ROOT + "/preview", json=draft1).status_code == 404
    assert not visible(b, pid)
    (private,) = ok(b.get(ROOT))
    assert private["id"] == personal["id"] and "project" not in private["schedule"]
    assert [r["title"] for r in exported(b)] == ["Bisher privat"]


@pytest.mark.parametrize("event", ["revoked", "expired", "archived", "removed", "file_moved", "downgraded"])
def test_t06_open_notifications_historical_runs_and_future_dispatch_recheck_project(event):
    _a, b, uid, pid, f = context()
    job = save(b, draft(f, NAME, project=pid))
    private = save(b, draft(title="Private Aufgabe"))
    tasks.tick(max(private["next"], job["next"]))
    feed = ok(b.get("/api/notifications/feed"))["items"]
    item = next(n for n in feed if n["task"] == job["id"])
    assert item["file"]["id"] == f and item["project"]["id"] == pid and item["text"] == NAME
    assert ok(b.get("/api/notifications/count"))["unread"] == 2
    path = ROOT + "/" + job["id"]
    history = path + "/runs/" + str(job["next"])
    address = path + "/file?rev=1"
    assert ok(b.get(history))["detail"]["sourceRev"] == 1
    assert ok(b.get(address))["id"] == f
    with db(True) as c:
        if event == "revoked":
            grant(c, resource(c, pid), "user", uid, [])
        elif event == "expired":
            c.run("UPDATE grants SET expires=? WHERE object=?", now() - 1, pid)
        elif event == "archived":
            c.run("UPDATE resources SET meta=json_set(meta,'$.archive',1) WHERE id=?", pid)
        elif event == "removed":
            c.run("UPDATE resources SET deleted=? WHERE id=?", now(), pid)
        elif event == "file_moved":
            c.run("UPDATE resources SET project=NULL WHERE id=?", f)
            grant(c, resource(c, f), "user", uid, ["use"])
        else:
            grant(c, resource(c, pid), "user", uid, ["view"])
    assert b.post("/api/notifications/read", json={"id": item["id"]}).status_code == 404
    assert all(n["task"] == private["id"] for n in notes(b))
    assert ok(b.get("/api/notifications/count"))["unread"] == 1
    assert b.get(history).status_code == 404 and b.get(address).status_code == 404
    assert action(b, job, "now").status_code == 404 and action(b, job, "resume").status_code == 404
    assert not visible(b, pid)
    ok(b.post("/api/notifications/read", json={"id": "all"}))
    tasks.tick(job["next"] + 86400000)
    with db() as c:
        assert c.one("SELECT state FROM tasks WHERE id=?", job["id"])["state"] == "failed"
        assert not c.one("SELECT 1 FROM notifications WHERE task=? AND read IS NOT NULL", job["id"])
        assert c.one("SELECT COUNT(*) n FROM notifications WHERE task=?", job["id"])["n"] == 1
        assert not c.one("SELECT 1 FROM task_outbox WHERE task=?", job["id"])


@pytest.mark.parametrize("event", ["revoked", "local", "archived"])
def test_t20_target_guard_rechecks_project_before_external_handoff_and_cost(event, transport):
    a, b, uid, pid, _ = context()
    mail_config(a)
    destination = verify_mail(b, transport)
    job = save(b, draft(channel="email", destination=destination, project=pid))
    tasks.tick(job["next"])
    assert len(transport.sent) == 1  # simulated verification only

    def changed():
        if event == "revoked":
            revoke(pid, uid)
        else:
            with db(True) as c:
                if event == "local":
                    c.run("UPDATE resources SET local=1 WHERE id=?", pid)
                else:
                    c.run("UPDATE resources SET meta=json_set(meta,'$.archive',1) WHERE id=?", pid)

    transport.before = changed
    assert dispatch() and not dispatch()
    assert len(transport.sent) == 1
    with db() as c:
        row = c.one("SELECT id,state FROM task_outbox WHERE task=?", job["id"])
        assert row["state"] == "failed"
        assert not c.one("SELECT 1 FROM usage WHERE id=?", row["id"])


def test_t06_owner_deletion_stops_fileless_project_tasks_and_never_touches_private_reminders():
    a = start()
    owner, lead = account(a)
    uid, b = account(a, "Colleague")
    pid = ok(lead.post("/api/items", json={"kind": "project", "name": "Auslaufend"}))["id"]
    with db(True) as c:
        grant(c, resource(c, pid), "user", uid, ["use"])
    job = save(b, draft(project=pid))
    private = save(b, draft(title="Nur persönlich"))
    tasks.tick(max(job["next"], private["next"]))
    assert len(notes(b)) == 2
    ok(a.patch("/api/admin/accounts/" + owner, json={"state": "archived"}))
    proposal = plan(a, owner)
    assert proposal["counts"]["externalTasks"] == 1
    ok(apply(a, owner, proposal))
    assert [n["task"] for n in notes(b)] == [private["id"]]
    with db() as c:
        assert not c.one("SELECT 1 FROM notifications WHERE task=?", job["id"])
        assert c.one("SELECT state FROM tasks WHERE id=?", job["id"])["state"] == "failed"
        assert c.one("SELECT state FROM tasks WHERE id=?", private["id"])["state"] == "active"


def test_t19_project_local_only_and_frozen_project_assignment():
    _a, b, _uid, pid, _ = context(local=True)
    job = save(b, draft(project=pid))
    assert ok(b.get(ROOT))[0]["schedule"]["local"] is True
    assert (
        b.post(ROOT + "/preview", json=draft(project=pid, channel="email", destination="x")).status_code
        == 403
    )
    with db(True) as c:
        c.run("UPDATE resources SET local=0 WHERE id=?", pid)
    body = {**draft(project=pid), "id": job["id"], "rev": job["rev"]}
    assert ok(b.post(ROOT + "/preview", json=body))["local"] is True


@pytest.mark.parametrize("event", ["revoked", "archived"])
def test_t27_old_snapshot_cannot_resurrect_a_revoked_project_notification(tmp_path, monkeypatch, event):
    _a, b, uid, pid, f = context()
    job = save(b, draft(f, NAME, project=pid))
    tasks.tick(job["next"])
    assert len(notes(b)) == 1
    path, secret = tmp_path / "project.cba", uuid4().hex.encode()
    maintenance.backup(path, secret)
    if event == "revoked":
        revoke(pid, uid)
    else:
        with db(True) as c:
            c.run("UPDATE resources SET meta=json_set(meta,'$.archive',1) WHERE id=?", pid)
    target = tmp_path / "restore"
    maintenance.restore(path, secret, target)
    monkeypatch.setenv("CHATBOB_DATA", str(target))
    migrate()
    restored = client()
    ok(restored.post("/api/login", json={"email": "lena@example.test", "password": PASS}))
    assert not notes(restored) and not ok(restored.get(ROOT))
    tasks.tick(job["next"] + 86400000)
    assert not notes(restored)
    with db() as c:
        if event == "archived":
            assert resource(c, pid)["meta"].get("archive")
        assert c.one("SELECT state FROM tasks WHERE id=?", job["id"])["state"] == "failed"
        assert all(decode(r["detail"])["channel"] == "internal" for r in c.all("SELECT detail FROM runs"))
