"""Synthetic retention cutoffs and activity export, with session and source changes."""

import json
from io import BytesIO
from zipfile import ZipFile

from server import monitor, retention, tasks
from server.db import cleanup, db, encode, ident, now
from server.policy import grant, resource

from .helpers import account, ok, start
from .test_task_projects import NAME, context, revoke
from .test_tasks import draft, save

POLICY = "/api/admin/settings"
PREVIEW = "/api/admin/retention/preview"
ACTIVITY = "/api/profile/activity"


def test_preview_only_direct_rows_and_nested_file_versions_no_names_or_writes():
    a = start()
    uid, member = account(a)
    project = ok(member.post("/api/items", json={"kind": "project", "name": "Secret folder"}))["id"]
    file = ok(
        member.post(
            "/api/files", data={"project": project}, files={"file": ("Vertraulich.txt", b"never shown")}
        )
    )["id"]
    old = now() - 7 * retention.DAY
    with db(True) as c:
        c.run("UPDATE resources SET deleted=? WHERE id=?", old, project)
        c.run("INSERT INTO drafts VALUES(?,?,?,?)", uid, "draft", "private marker", old)
        before = c.setting("ops.cleanup")
        # A project has its own versioned instructions in addition to the child file.
        versions = c.one(
            "SELECT count(*) versions,sum(length(data)) bytes FROM versions WHERE object IN (?,?)",
            project,
            file,
        )
    assert member.post(PREVIEW, json={}).status_code == 403
    for invalid in (
        {"visits": 31},
        {"indexes": True},
        {"unknown": 1},
        {"notifications": 0},
        {"trash": 0},
        {"indexes": -1},
        {"visits": 0},
    ):
        assert a.post(PREVIEW, json=invalid).status_code == 422
        assert a.patch(POLICY, json={"retention": invalid}).status_code == 422
    response = a.post(PREVIEW, json={"trash": 2, "drafts": 2})
    report = ok(response)
    assert not any(
        key in response.text
        for key in (project, file, uid, "Secret folder", "never shown", "Vertraulich", "private marker")
    )
    assert report["rules"]["trash"] == {"before": 30, "days": 2, "total": 1, "due": 1, "additional": 1}
    assert report["rules"]["drafts"]["additional"] == 1
    assert versions["versions"] == 2 and versions["bytes"] > 11
    assert report["trash"] == {"resources": 2, **versions}
    with db(True) as c:
        assert c.setting("ops.cleanup") == before and c.setting("retention", {}) == {}
        cleanup(c)
        assert c.one("SELECT 1 FROM versions WHERE object=?", file)
        assert c.one("SELECT 1 FROM drafts WHERE owner=?", uid)
    ok(a.patch(POLICY, json={"retention": {"trash": 2}}))
    with db(True) as c:
        cleanup(c)
        assert not c.one("SELECT 1 FROM resources WHERE id IN (?,?)", project, file)
        assert not c.one("SELECT 1 FROM versions WHERE object=?", file)
        assert c.one("SELECT 1 FROM drafts WHERE owner=?", uid)
        assert c.setting("ops.cleanup")["last"]["counts"]["trash"] == 1


def test_partial_patch_preserves_old_longer_limits_indexes_only_expire_on_opt_in():
    a = start()
    uid, member = account(a)
    file = ok(member.post("/api/files", files={"file": ("Buch.txt", b"Referenzwert")}))["id"]
    ok(member.post("/api/items/library/opened", json={"id": file, "actor": uid}))
    ok(member.post("/api/knowledge/rebuild", json={"files": [{"id": file}]}))
    with db(True) as c:
        c.set("retention", {"audit": 365, "notifications": 365, "drafts": 21})
        c.run("UPDATE library_visits SET opened=?", now() - 3 * retention.DAY)
        c.run("UPDATE knowledge_index SET created=?", now() - 500 * retention.DAY)
        c.audit(uid, "test.audit")
        c.run("UPDATE audit SET at=? WHERE action='test.audit'", now() - 120 * retention.DAY)
        cleanup(c)
        assert c.one("SELECT 1 FROM knowledge_index")
    path = "/api/items/library/files?mode=recent"
    assert ok(member.get(path))["count"] == 1
    preview = ok(a.post(PREVIEW, json={"indexes": 30, "visits": 2}))
    assert preview["rules"]["indexes"]["additional"] == preview["rules"]["visits"]["additional"] == 1
    ok(a.patch(POLICY, json={"retention": {"indexes": 30, "visits": 2}}))
    ok(a.patch(POLICY, json={"retention": {"trash": 35}}))
    assert ok(a.get("/api/admin/state"))["retention"] == {
        "audit": 365,
        "notifications": 365,
        "drafts": 21,
        "visits": 2,
        "indexes": 30,
        "trash": 35,
    }
    listing = ok(member.get(path))
    assert listing["count"] == 0 and listing["recentDays"] == 2
    with db(True) as c:
        assert c.one("SELECT 1 FROM library_visits")
        cleanup(c)
        assert c.one("SELECT 1 FROM audit WHERE action='test.audit'")
        assert not c.one("SELECT 1 FROM knowledge_index")
        assert not c.one("SELECT 1 FROM library_visits")
        assert c.one("SELECT 1 FROM versions WHERE object=?", file)
        assert c.setting("ops.cleanup")["last"]["counts"] == {"visits": 1, "indexes": 1}
    assert (
        ok(member.post("/api/knowledge/query", json={"files": [{"id": file}], "query": "Referenzwert"}))[0][
            "text"
        ]
        == "Referenzwert"
    )


def test_t06_personal_activity_requires_confirmation_omits_revoked_and_others():
    a, b, uid, project, f = context()
    owner = ok(a.get("/api/boot"))["user"]["id"]
    payload = {"owner": uid, "confirm": True}
    assert a.post(ACTIVITY, json=payload).status_code == 409
    for invalid in ({}, {"owner": uid}, {"owner": uid, "confirm": 1}, {**payload, "role": "admin"}):
        assert b.post(ACTIVITY, json=invalid).status_code == 422
    ok(b.patch("/api/profile", json={"memoryMode": "explicit"}))
    m = ok(b.put("/api/memory/new", json={"text": "Beträge in Euro"}))
    ok(b.patch("/api/memory/" + m["id"], json={"base": m["updated"], "paused": True}))
    with db(True) as c:
        grant(c, resource(c, project), "user", uid, ["use", "download"])
        for identity, count in ((uid, 144), (owner, 9999)):
            c.run(
                "INSERT INTO usage VALUES(?,?,?,?,?,?,?,?)",
                ident(),
                identity,
                "hidden-model",
                now() - 1000,
                encode(
                    {
                        "input": count,
                        "groups": ["Group label"],
                        "connection": ident(),
                        "private": "Do not include",
                    }
                ),
                1,
                10,
                5,
            )
    record = save(b, draft(f, NAME, project=project))
    private = save(b, draft(title="Private Aufgabe"))
    tasks.tick(max(record["next"], private["next"]))
    result = b.post(ACTIVITY, json=payload)
    report = ok(result)
    assert (
        result.headers["cache-control"] == "no-store"
        and "attachment" in result.headers["content-disposition"]
    )
    assert report["format"] == "chatbob-activity/1" and report["usage"][0]["input"] == 144
    assert report["memory"][0]["paused"] and report["memory"][0]["status"] == "confirmed"
    assert {r["title"] for r in report["tasks"]} == {NAME, "Private Aufgabe"}
    assert all(len(r["runs"]) == 1 and r["runs"][0]["state"] == "done" for r in report["tasks"])
    assert len(report["notifications"]) == 2
    for forbidden in (
        uid,
        owner,
        project,
        f,
        record["id"],
        "Werkgruppe",
        "Group label",
        "hidden-model",
        "Beträge in Euro",
        "Do not include",
    ):
        assert forbidden not in result.text
    revoke(project, uid)
    after = ok(b.post(ACTIVITY, json=payload))
    assert [r["title"] for r in after["tasks"]] == ["Private Aufgabe"]
    assert len(after["notifications"]) == 1 and NAME not in json.dumps(after)
    with ZipFile(BytesIO(b.get("/api/profile/export").content)) as archive:
        assert not any("activity" in f for f in archive.namelist())
    with db(True) as c:
        c.run("UPDATE sessions SET confirmed=0 WHERE owner=?", uid)
    assert b.post(ACTIVITY, json=payload).status_code == 428


def test_activity_omits_unverifiable_history_and_linked_notices_without_changing_tasks():
    a = start()
    uid, user = account(a)
    original = save(user, draft(title="Old version"))
    tasks.tick(original["next"])
    updated = save(user, {**draft(title="Current version"), "id": original["id"], "rev": original["rev"]})

    def report():
        return ok(user.post(ACTIVITY, json={"owner": uid, "confirm": True}))

    assert len(report()["notifications"]) == 1
    with db() as c:
        old = c.one("SELECT snapshot FROM task_versions WHERE task=? AND rev=1", updated["id"])["snapshot"]
    values = json.loads(old)
    for rejected in (
        "{",
        encode({}),
        encode({"schedule": values["schedule"]}),
        encode({**values, "source": []}),
        encode({**values, "source": ident()}),
        encode({**values, "schedule": {"project": ident()}}),
        None,
    ):
        with db(True) as c:
            if rejected is None:
                c.run("DELETE FROM task_versions WHERE task=? AND rev=1", updated["id"])
            else:
                c.run("UPDATE task_versions SET snapshot=? WHERE task=? AND rev=1", rejected, updated["id"])
        data = report()
        assert data["tasks"] == [{"title": "Current version", "revision": updated["rev"], "runs": []}]
        assert data["notifications"] == []
    with db() as c:
        assert c.one("SELECT 1 FROM runs WHERE task=?", updated["id"])
        assert c.one("SELECT 1 FROM notifications WHERE task=?", updated["id"])


def test_revoked_after_totals_cannot_finish_download(monkeypatch):
    a = start()
    uid, user = account(a)
    real = monitor.usage

    def changed(*args, **kwargs):
        result = real(*args, **kwargs)
        with db(True) as c:
            c.run("DELETE FROM sessions WHERE owner=?", uid)
        return result

    monkeypatch.setattr(monitor, "usage", changed)
    assert user.post(ACTIVITY, json={"owner": uid, "confirm": True}).status_code == 401
    with db() as c:
        assert not c.one("SELECT 1 FROM audit WHERE action='profile.activity'")
