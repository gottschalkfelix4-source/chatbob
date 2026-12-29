"""The directory binds a genuine version, a direct audience and the native use pipeline."""

import asyncio

import pytest

from server import network, tools
from server.db import db, encode, migrate
from server.maintenance import scrub
from server.policy import grant, resource

from .helpers import account, ok, provider, start
from .test_assistants import endpoint, review, run_trial, save, share
from .test_chat import question
from .test_chat import stream as stream  # noqa: PLC0414
from .test_tools import create, prepare

ROOT = "/api/assistants/directory"
LOCAL = "http://127.0.0.1:18429"


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    resolver = network.resolve

    async def resolve(url, internal=False):
        assert internal and url.startswith(LOCAL)
        return await resolver(url, internal)

    monkeypatch.setattr(network, "resolve", resolve)


def template(a, name="Im Team", **updates):
    return ok(
        a.post(
            "/api/items",
            json={
                "kind": "template",
                "name": name,
                "meta": {"text": "Schreibe über {{Thema}}", "description": "Wöchentliche Notiz", **updates},
            },
        )
    )


def caller():
    with db() as c:
        return c.one("SELECT id FROM accounts WHERE role='admin'")["id"]


def catalog(a, view="catalog", **kwargs):
    return ok(a.get(ROOT, params={"view": view, **kwargs}))["items"]


def options(a, obj):
    return ok(a.get(ROOT + "/options/" + obj["id"]))


def submit(a, obj, target="all", kind="group", **override):
    preview = options(a, obj)
    body = {
        "stamp": preview["stamp"],
        "confirmed": True,
        "audience": [{"type": kind, "id": target}],
        **override,
    }
    return a.post(ROOT + "/submit/" + obj["id"], json=body)


def entry(a, eid, view="manage"):
    return ok(a.get(ROOT + "/entry/" + eid, params={"view": view}))


def action(a, row, decision, **override):
    body = {"stamp": row["stamp"], **({} if decision == "open" else {"confirmed": True}), **override}
    return a.post(ROOT + "/entry/" + row["id"] + "/" + decision, json=body)


def release(a, obj, target="all", kind="group", reviewer=None):
    admin = reviewer or a
    row = entry(admin, ok(submit(a, obj, target, kind))["id"])
    assert ok(action(admin, row, "approve"))["state"] == "approved"
    assert ok(action(admin, row, "publish"))["state"] == "published"
    return row


def test_separate_submission_review_publication_and_revocation():
    with start() as a:
        admin = caller()
        _, owner = account(a, "Kira")
        uid, b = account(a)
        _, other = account(a, "Lin")
        obj = template(owner)
        assert not options(owner, obj)["audience"]
        assert submit(owner, obj, uid, "user").status_code == 409
        ok(share(owner, obj, uid))
        old = options(owner, obj)
        ok(share(owner, obj, admin))
        assert submit(owner, obj, uid, "user", stamp=old["stamp"]).status_code == 409
        assert submit(owner, obj, uid, "user", confirmed=False).status_code == 428
        eid = ok(submit(owner, obj, uid, "user"))["id"]
        assert submit(owner, obj, uid, "user").status_code == 409
        assert not catalog(b) and not catalog(b, "manage")
        item = entry(a, eid)
        assert item["state"] == "pending" and item["audience"][0]["id"] == uid
        assert item["plan"]["content"]["text"] == obj["meta"]["text"]
        assert action(owner, item, "approve").status_code == 403
        assert action(b, item, "approve").status_code == 404
        assert action(a, item, "publish").status_code == 409
        assert action(a, item, "approve", stamp="1" * 64).status_code == 409
        assert action(a, item, "approve", confirmed=False).status_code == 428
        ok(action(a, item, "approve"))
        assert not catalog(b) and action(b, item, "open").status_code == 404
        ok(action(a, item, "publish"))
        assert not catalog(a) and not catalog(other)
        assert catalog(b, q="WÖCH")[0]["id"] == eid
        assert not catalog(b, q="fremd")
        details = entry(b, eid, "catalog")
        assert "audience" not in details and "submitted_by" not in details
        assert action(other, item, "open").status_code == 404
        launched = ok(action(b, item, "open"))
        assert launched["id"] == obj["id"] and launched["releaseId"] == eid
        payload = {"release": eid, "rev": obj["rev"]}
        ok(b.post(endpoint(obj, "resolve"), json=payload))
        assert action(b, item, "withdraw").status_code == 404
        ok(action(owner, item, "withdraw"))
        assert not catalog(b)
        assert b.post(endpoint(obj, "resolve"), json=payload).status_code == 404
        assert action(b, item, "open").status_code == 404
        # The directory has no authority to undo the separate direct grant.
        ok(b.post(endpoint(obj, "resolve"), json={"rev": obj["rev"]}))
        with db() as c:
            events = c.all("SELECT * FROM audit WHERE target=? ORDER BY n", eid)
            assert [v["action"] for v in events] == [
                "extension.submit",
                "extension.approve",
                "extension.publish",
                "extension.open",
                "extension.withdraw",
            ]
            assert all(
                s not in encode(events) for s in ["Thema", "Kira", obj["name"], "Wöchentliche", "Lena"]
            )
            assert c.one("SELECT audience FROM extension_releases WHERE id=?", eid)["audience"] == "[]"


def test_reviewer_does_not_inherit_owner_access_or_private_file_names():
    a = start()
    _, owner = account(a, "Ines")
    uid, b = account(a)
    f = ok(owner.post("/api/files", files={"file": ("Vertraulich.txt", b"Not for review")}))
    obj = template(owner, files=[{"id": f["id"]}])
    ok(share(owner, obj, uid))
    eid = ok(submit(owner, obj, uid, "user"))["id"]
    assert not catalog(a, "manage")
    assert a.get(ROOT + "/entry/" + eid + "?view=manage").status_code == 404
    ok(share(owner, obj, caller()))
    blocked = entry(a, eid)
    assert blocked["problem"] and f["name"] not in encode(blocked)
    assert action(a, blocked, "approve").status_code == 404
    ok(share(owner, f, caller()))
    row = entry(a, eid)
    assert row["plan"]["files"][0]["name"] == f["name"]
    assert "Not for review" not in encode(row)
    ok(action(a, row, "approve"))
    ok(action(a, row, "publish"))
    assert not catalog(b)
    ok(share(owner, f, uid))
    assert catalog(b)
    ok(share(owner, f, uid, actions=[]))
    assert not catalog(b) and action(b, row, "open").status_code == 404


def test_targeted_grant_changes_and_revision_cannot_republish_old_entries():
    a = start()
    uid, b = account(a)
    sid, _ = account(a, "Anne")
    obj = template(a)
    ok(share(a, obj, uid))
    first = release(a, obj, uid, "user")
    ok(share(a, obj, sid))
    assert catalog(b)
    ok(share(a, obj, uid, actions=["view"]))
    assert not catalog(b)
    ok(share(a, obj, uid))
    assert not catalog(b)
    assert entry(a, first["id"])["state"] == "retired"
    fresh = release(a, obj, uid, "user")
    edited = ok(a.patch("/api/items/" + obj["id"], json={"rev": 1, "meta": {"text": "Anderer Inhalt"}}))
    assert edited["rev"] == 2
    assert action(b, fresh, "open").status_code == 404 and not catalog(b)
    assert entry(a, fresh["id"])["state"] == "retired"
    new = release(a, edited, uid, "user")
    assert ok(action(b, new, "open"))["meta"]["text"] == "Anderer Inhalt"
    assert action(a, fresh, "withdraw").status_code == 409


def test_reject_and_mismatched_definition_both_stop_publication():
    a = start()
    obj = template(a)
    ok(share(a, obj, "all", audience="group"))
    row = entry(a, ok(submit(a, obj))["id"])
    ok(action(a, row, "reject"))
    assert action(a, row, "approve").status_code == 409 and not catalog(a)
    row = entry(a, ok(submit(a, obj))["id"])
    ok(action(a, row, "approve"))
    with db(True) as c:
        c.run("UPDATE versions SET hash='wrong' WHERE object=?", obj["id"])
    assert action(a, row, "publish").status_code == 409
    assert not catalog(a)
    assert entry(a, row["id"])["problem"]
    ok(action(a, row, "withdraw"))


def test_membership_and_account_roles_checked_live():
    a = start()
    group = ok(a.post("/api/admin/groups", json={"name": "Saal"}))["id"]
    uid, b = account(a, groups=[group])
    obj = template(a)
    ok(share(a, obj, group, audience="group"))
    row = release(a, obj, group)
    assert catalog(b)
    admin = caller()
    with db(True) as c:
        c.run("DELETE FROM members WHERE owner=? AND gid=?", uid, group)
    assert not catalog(b) and action(b, row, "open").status_code == 404
    with db(True) as c:
        c.run("INSERT INTO members VALUES(?,?)", uid, group)
    assert catalog(b)
    with db(True) as c:
        c.run("UPDATE accounts SET role='user' WHERE id=?", admin)
        c.run("UPDATE accounts SET role='admin' WHERE id=?", admin)
    assert not catalog(b) and entry(a, row["id"])["state"] == "retired"
    with db(True) as c:
        c.run("UPDATE accounts SET state='archived',password='' WHERE id=?", admin)
        assert not c.one("SELECT 1 FROM audit WHERE actor=? AND action LIKE 'extension.%'", admin)


def test_tool_rechecks_directory_access_at_every_native_approval(monkeypatch):
    calls = []

    async def fake(_cfg, _key, _target, _spec, args, guard, submit):
        guard()
        submit()
        calls.append(args)
        return {"answer": "Nur Test"}

    monkeypatch.setattr(tools, "invoke", fake)
    a = start()
    co, _ = provider(a, LOCAL, key="DirectoryFixtureExample")
    tool = create(a, co, groups=["all"])
    row = release(a, tool)
    assert row["plan"]["tools"][0]["target"].endswith("/lookup")
    assert "DirectoryFixtureExample" not in encode(row)
    opened = ok(action(a, row, "open"))
    assert opened["releaseId"] == row["id"] and not calls
    path, body, _ = prepare(a, tool, approve=False, release=row["id"])
    assert a.post(path + "/execute", json=body).status_code == 409
    ok(a.post(path + "/approve", json=body))
    assert not calls
    assert ok(a.post(path + "/execute", json=body))["state"] == "done"
    assert len(calls) == 1
    assert len(ok(a.get("/api/tool-actions"))) == 1
    path, body, _ = prepare(a, tool, release=row["id"])
    # Omitting the release id changes the reviewed proposal fingerprint.
    assert (
        a.post(path + "/execute", json={k: v for k, v in body.items() if k != "release"}).status_code == 409
    )
    pending, unapproved, _ = prepare(a, tool, approve=False, release=row["id"])
    path, body, _ = prepare(a, tool, release=row["id"])
    ok(action(a, row, "withdraw"))
    assert a.post(pending + "/approve", json=unapproved).status_code == 404
    assert a.post(path + "/execute", json=body).status_code == 404
    assert len(calls) == 1


def test_assistant_needs_published_trial_and_active_grant_until_send(stream):
    with start() as a:
        _, model = provider(a, LOCAL, groups=["all"], manual={"context": 32768})
        assistant = save(a, model)
        assert a.get(ROOT + "/options/" + assistant["id"]).status_code == 409
        run_trial(a, assistant, model, "Nur im privaten Test")
        assistant = ok(review(a, assistant))
        ok(share(a, assistant, "all", audience="group"))
        row = release(a, assistant)
        assert "Nur im privaten Test" not in encode(row) and "trial" not in encode(row)
        live = ok(action(a, row, "open"))
        assert live["meta"]["model"] == model and not live["meta"]["draft"]
        req = question(model, assistant=live["id"], assistantRelease=row["id"])
        plan = ok(a.post("/api/plan", json=req))
        assert a.post("/api/plan", json={**req, "assistantRelease": "a" * 32}).status_code == 404
        assert a.post("/api/plan", json={**req, "assistant": None}).status_code == 422
        ok(action(a, row, "withdraw"))
        assert a.post("/api/send", json={**req, "approval": plan["approval"]}).status_code == 404
        assert len(stream) == 1
        ok(a.post("/api/plan", json=question(model, assistant=live["id"])))


def test_native_object_and_release_cannot_be_substituted():
    a = start()
    one, two = template(a), template(a, "Andere")
    ok(share(a, one, "all", audience="group"))
    row = release(a, one)
    assert a.post(endpoint(two, "resolve"), json={"rev": 1, "release": row["id"]}).status_code == 404
    assert action(a, row, "open", grant=True).status_code == 422
    with db(True) as c:
        grant(c, resource(c, one["id"]), "group", "all", [])
    assert not catalog(a)


def test_migration_maintains_active_review_and_backup_never_revives_it():
    a = start()
    obj = template(a)
    ok(share(a, obj, "all", audience="group"))
    row = release(a, obj)
    migrate()
    assert catalog(a)[0]["id"] == row["id"]
    with db(True) as c:
        scrub(c)
        assert not c.one("SELECT 1 FROM extension_releases")
        assert c.one("SELECT 1 FROM versions WHERE object=?", obj["id"])
        assert not c.all("PRAGMA foreign_key_check")


@pytest.mark.parametrize("role", ["applicant", "reviewer"])
def test_dependency_loss_by_either_signatory_blocks_all_catalog_uses(role):
    a = start()
    applicant, owner = account(a, "Ines")
    uid, viewer = account(a)
    _, storage = account(a, "Fenja")
    f = ok(storage.post("/api/files", files={"file": ("Muster.txt", b"fixture")}))
    for who in [applicant, caller(), uid]:
        ok(share(storage, f, who))
    obj = template(owner, files=[{"id": f["id"]}])
    ok(share(owner, obj, caller()))
    ok(share(owner, obj, uid))
    row = release(owner, obj, uid, "user", reviewer=a)
    assert ok(action(viewer, row, "open"))["id"] == obj["id"]
    ok(share(storage, f, applicant if role == "applicant" else caller(), actions=[]))
    assert not catalog(viewer)
    for res in (
        action(viewer, row, "open"),
        viewer.post(endpoint(obj, "resolve"), json={"rev": obj["rev"], "release": row["id"]}),
    ):
        assert res.status_code == 409 and f["name"] not in res.text
    status = entry(a, row["id"])
    assert (
        status["problem"] and status["withdraw"] and "plan" not in status and f["id"] not in encode(status)
    )
    ok(action(a, row, "withdraw"))


def test_review_signatory_can_withdraw_without_being_shown_a_lost_source():
    a = start()
    _, owner = account(a, "Ines")
    uid, b = account(a)
    other, admin2 = account(a, "Maya")
    with db(True) as c:
        c.run("UPDATE accounts SET role='admin' WHERE id=?", other)
    obj = template(owner)
    ok(share(owner, obj, caller()))
    ok(share(owner, obj, uid))
    row = release(owner, obj, uid, "user", reviewer=a)
    ok(share(owner, obj, caller(), actions=[]))
    assert not catalog(b)
    assert not catalog(admin2, "manage")
    assert not catalog(a, "manage", q=obj["name"])
    hidden = entry(a, row["id"])
    assert hidden["kind"] == "hidden" and hidden["withdraw"] and hidden["problem"]
    assert all(value not in encode(hidden) for value in (obj["id"], obj["name"], uid, "Thema"))
    assert action(a, hidden, "publish").status_code == 404
    ok(action(a, hidden, "withdraw"))
    assert not catalog(a, "manage")
    assert entry(owner, row["id"])["state"] == "withdrawn"


def test_audience_can_only_be_reduced_and_recipient_changes_are_locked():
    a = start()
    uid, removed = account(a, "Ada2")
    pid, pending = account(a)
    kept, b = account(a, "Irma")
    ids = [uid, pid, kept]
    obj = template(a)
    targets = [{"type": "user", "id": who} for who in ids]
    for who in ids:
        ok(share(a, obj, who))
    eid = ok(submit(a, obj, audience=targets))["id"]
    row = entry(a, eid)
    assert not row["exclude"]
    ok(action(a, row, "approve"))
    assert action(a, row, "exclude", scope=row["scope"], audience=targets[:1]).status_code == 409
    ok(action(a, row, "publish"))
    active = entry(a, eid)
    assert active["exclude"] and active["removed"] == 0
    selected = {"audience": targets[:1], "scope": active["scope"]}
    assert action(removed, active, "exclude", **selected).status_code == 404
    assert action(a, active, "exclude", **selected, confirmed=False).status_code == 428
    assert action(a, active, "exclude", audience=[], scope=active["scope"]).status_code == 422
    assert action(a, active, "exclude", audience=targets, scope=active["scope"]).status_code == 422
    assert action(a, active, "exclude", audience=targets[:1] * 2, scope=active["scope"]).status_code == 422
    forged = [{"type": "group", "id": "all"}]
    assert action(a, active, "exclude", audience=forged, scope=active["scope"]).status_code == 409
    with db(True) as c:
        c.run("UPDATE accounts SET name='Neue Bezeichnung' WHERE id=?", uid)
    assert action(a, active, "exclude", **selected).status_code == 409
    old = entry(a, eid)
    assert ok(action(a, old, "exclude", audience=targets[:1], scope=old["scope"]))["remaining"] == 2
    # A parallel dialog cannot silently narrow the set after somebody else's decision.
    assert action(a, old, "exclude", audience=targets[1:2], scope=old["scope"]).status_code == 409
    new = entry(a, eid)
    assert new["removed"] == 1 and new["scope"] != old["scope"] and new["stamp"] == old["stamp"]
    assert uid not in encode(new) and "Neue Bezeichnung" not in encode(new)
    assert action(a, new, "exclude", audience=targets[:1], scope=new["scope"]).status_code == 409
    assert not catalog(removed) and action(removed, active, "open").status_code == 404
    assert (
        removed.post(endpoint(obj, "resolve"), json={"rev": obj["rev"], "release": eid}).status_code == 404
    )
    ok(removed.post(endpoint(obj, "resolve"), json={"rev": obj["rev"]}))
    assert catalog(pending) and catalog(b)
    visitor = entry(b, eid, "catalog")
    assert not {"scope", "audience", "removed", "exclude"}.intersection(visitor)
    ok(action(a, new, "exclude", audience=targets[1:2], scope=new["scope"]))
    last = entry(a, eid)
    assert not last["exclude"] and last["removed"] == 2
    assert not catalog(pending) and ok(action(b, active, "open"))["id"] == obj["id"]
    ok(action(a, active, "withdraw"))
    assert not catalog(b)
    with db() as c:
        assert c.one("SELECT audience FROM extension_releases WHERE id=?", eid)["audience"] == "[]"
        events = c.all("SELECT * FROM audit WHERE target=? AND action='extension.exclude'", eid)
        assert len(events) == 2 and uid not in encode(events) and "Neue Bezeichnung" not in encode(events)


def test_overlapping_membership_is_independent_of_individual_directory_routes():
    a = start()
    team = ok(a.post("/api/admin/groups", json={"name": "Kurs"}))["id"]
    uid, b = account(a, groups=[team])
    pid, other = account(a, "Lin")
    obj = template(a)
    targets = [{"type": "user", "id": uid}, {"type": "group", "id": team}, {"type": "user", "id": pid}]
    for t in targets:
        ok(share(a, obj, t["id"], audience=t["type"]))
    eid = ok(submit(a, obj, audience=targets))["id"]
    row = entry(a, eid)
    ok(action(a, row, "approve"))
    ok(action(a, row, "publish"))
    ok(action(a, row, "exclude", scope=entry(a, eid)["scope"], audience=targets[:1]))
    assert catalog(b) and catalog(other)
    ok(action(a, row, "exclude", scope=entry(a, eid)["scope"], audience=targets[1:2]))
    assert not catalog(b) and catalog(other)
    # A partial directory withdrawal never replaces the source's native grants.
    ok(b.post(endpoint(obj, "resolve"), json={"rev": obj["rev"]}))
    ok(share(a, obj, team, actions=[], audience="group"))
    assert entry(a, eid)["state"] == "retired" and not catalog(other)


def test_recipient_name_change_invalidates_open_review_and_publication_confirmations():
    a = start()
    uid, b = account(a)
    obj = template(a)
    ok(share(a, obj, uid))
    before = options(a, obj)
    with db(True) as c:
        c.run("UPDATE accounts SET name='Neuer Name' WHERE id=?", uid)
    assert submit(a, obj, uid, "user", stamp=before["stamp"]).status_code == 409
    eid = ok(submit(a, obj, uid, "user"))["id"]
    for decision in ("approve", "publish"):
        row = entry(a, eid)
        with db(True) as c:
            c.run("UPDATE accounts SET name=name||' X' WHERE id=?", uid)
        assert action(a, row, decision, scope=row["scope"]).status_code == 409
        assert not catalog(b)
        fresh = entry(a, eid)
        ok(action(a, fresh, decision, scope=fresh["scope"]))
    assert catalog(b)


@pytest.mark.parametrize("dispatched", [False, True])
def test_individual_exclusion_during_running_tool_prevents_dispatch_or_discards_result(
    monkeypatch, dispatched
):
    a = start()
    uid, viewer = account(a)
    co, _ = provider(a, LOCAL, key="DirectoryFixtureExample")
    tool = create(a, co, groups=["all"], users=[uid])
    targets = [{"type": "group", "id": "all"}, {"type": "user", "id": uid}]
    eid = ok(submit(a, tool, audience=targets))["id"]
    row = entry(a, eid)
    ok(action(a, row, "approve"))
    ok(action(a, row, "publish"))
    current = entry(a, eid)
    assert not catalog(viewer)  # Tool and directory grants alone do not enable the feature.
    group = ok(a.post("/api/admin/groups", json={"name": "Werkzeuge", "rights": ["tools"]}))["id"]
    ok(a.patch("/api/admin/accounts/" + uid, json={"groups": [group]}))
    assert catalog(viewer)
    sent = []

    async def fake(_cfg, _key, _target, _spec, args, guard, submit):
        guard()
        if dispatched:
            submit()
            sent.append(args)
        response = await asyncio.to_thread(
            action, a, current, "exclude", scope=current["scope"], audience=targets[:1]
        )
        ok(response)
        if not dispatched:
            submit()
            sent.append(args)
        return {"answer": "Nicht mehr sichtbar"}

    monkeypatch.setattr(tools, "invoke", fake)
    path, body, _ = prepare(a, tool, release=eid)
    result = ok(a.post(path + "/execute", json=body))
    assert result["sent"] == dispatched and bool(sent) == dispatched
    assert result["state"] == ("cancelled" if dispatched else "failed")
    assert "Nicht mehr sichtbar" not in encode(result)
    assert "Nicht mehr sichtbar" not in a.get("/api/tool-actions").text
    assert not catalog(a) and catalog(viewer)


@pytest.mark.parametrize("ext", ["pptx", "docx"])
def test_withdrawal_between_file_copy_preview_and_confirmation_does_not_create_a_file(ext):
    from . import test_assistant_templates as copies

    a = start()
    f = copies.upload(a, ext)
    obj = copies.create(a, f)
    ok(share(a, obj, "all", audience="group"))
    row = release(a, obj)
    assert {"chat", "upload", "export", "office"} <= set(row["plan"]["rights"])
    version = {"rev": obj["rev"], "release": row["id"]}
    form = ok(a.post(endpoint(obj, "document-fields"), json=version))
    data = {**version, "name": "Kopie", "values": copies.VALUES, "stamp": form["stamp"]}
    preview = ok(a.post(endpoint(obj, "preview-copy"), json=data))
    body = {**data, "approval": preview["approval"], "reviewed": True, "ack": True}
    ok(action(a, row, "withdraw"))
    assert a.post(endpoint(obj, "apply-copy"), json=body).status_code == 404
    # A gallery preview cannot be replayed as a direct-use request.
    assert a.post(endpoint(obj, "apply-copy"), json={**body, "release": None}).status_code == 409
    assert ok(a.get("/api/items?kind=file"))["count"] == 1
