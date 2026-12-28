"""Administration with disposable accounts only. No external service calls."""

from __future__ import annotations

import secrets

from server import bootstrap, maintenance
from server.accounts import is_removed
from server.db import db, now
from server.policy import grant, make, principal, resource

from .helpers import PASS, account, client, ok, start
from .test_documents import get, upload
from .test_personal import task

ROOT = "/api/admin/accounts/"


def signed(email):
    c = client()
    ok(c.post("/api/login", json={"email": email, "password": PASS}))
    return c


def group(admin):
    return ok(admin.post("/api/admin/groups", json={"name": "Technik", "rights": ["web"]}))["id"]


def plan(admin, uid, action="delete", target=""):
    return ok(admin.post(ROOT + uid + "/preview", json={"action": action, "target": target}))


def apply(admin, uid, preview, email="lena@example.test", **changes):
    body = {
        "action": preview["action"],
        "target": preview["target"],
        "ticket": preview["ticket"],
        "email": email,
        "confirm": True,
        **changes,
    }
    return admin.post(ROOT + uid + "/apply", json=body)


def test_preview_is_session_bound_atomic_and_never_promotes_or_overwrites():
    admin = start()
    _, user = account(admin)
    gid = group(admin)
    ok(admin.post("/api/admin/tickets/invite", json={"email": "invited@example.test", "groups": []}))
    text = (
        "\ufeffemail;name;groups\r\n"
        "new@example.test;Ada Neu;Technik\r\n"
        "Lena@example.test;Overwrite;Technik\r\n"
        "duplicate@example.test;One;\r\nDUPLICATE@example.test;Two;\r\n"
        "error@example.test;Error;Missing\r\nmissing-at;Invalid;\r\n"
        "invited@example.test;Already invited;\r\n"
        "forbidden@removed.invalid;Gone;\r\n"
    )
    path = ROOT + "import/"
    assert user.post(path + "preview", json={"csv": text}).status_code == 403
    assert user.post(ROOT + "export").status_code == 403
    for invalid in (
        "email,name,role\nadmin2@test.example,New,admin",
        "email,name,password\na@example.test,Test,Pass",
        "email,name\n" + "a@example.test,Name\n" * 201,
    ):
        assert admin.post(path + "preview", json={"csv": invalid}).status_code in (422, 413)
    report = ok(admin.post(path + "preview", json={"csv": text}))
    assert report["ready"] == 1 and report["skipped"] == 7
    assert [r["state"] for r in report["rows"]] == [
        "ready",
        "exists",
        "duplicate",
        "duplicate",
        "group",
        "invalid",
        "invited",
        "invalid",
    ]
    assert report["rows"][0]["groups"] == {gid: "Technik"}
    assert len(ok(admin.get("/api/admin/state"))["users"]) == 2
    params = {"csv": text, "ticket": report["ticket"], "confirm": True}
    other = signed("admin@example.test")
    assert other.post(path + "apply", json=params).status_code == 409
    assert (
        admin.post(path + "apply", json={**params, "csv": text + "x@example.test;X;\n"}).status_code == 409
    )
    assert admin.post(path + "apply", json={**params, "confirm": False}).status_code == 422
    created = ok(admin.post(path + "apply", json=params))["created"][0]
    assert created["email"] == "new@example.test"
    assert admin.post(path + "apply", json=params).status_code == 409
    fresh = client()
    credentials = {"email": created["email"], "password": PASS}
    assert fresh.post("/api/login", json=credentials).status_code == 401
    with db() as c:
        assert not c.one("SELECT 1 FROM tickets WHERE token=?", created["code"])
        assert created["code"] not in str(c.all("SELECT * FROM audit"))
    ok(fresh.post("/api/reset", json={**credentials, "code": created["code"]}))
    assert fresh.post("/api/reset", json={**credentials, "code": created["code"]}).status_code == 403
    profile = ok(fresh.post("/api/login", json=credentials))
    assert profile["role"] == "user" and "web" in profile["rights"]
    assert ok(user.get("/api/boot"))["user"]["name"] == "Lena"
    metadata = ok(admin.post(ROOT + "export"))
    assert len(metadata["accounts"]) == 3
    for person in metadata["accounts"]:
        assert set(person) == {"id", "name", "email", "created", "seen", "sso", "state", "role", "groups"}
    assert created["code"] not in str(metadata) and PASS not in str(metadata)


def test_fresh_group_rights_required_at_apply():
    admin = start()
    group(admin)
    text = "email,name,groups\nperson@example.test,Person,Technik"
    report = ok(admin.post(ROOT + "import/preview", json={"csv": text}))
    with db(True) as c:
        c.run("UPDATE groups SET rights='[]' WHERE name='Technik'")
    assert (
        admin.post(
            ROOT + "import/apply", json={"csv": text, "ticket": report["ticket"], "confirm": True}
        ).status_code
        == 409
    )
    assert len(ok(admin.get("/api/admin/state"))["users"]) == 1
    with db(True) as c:
        c.run("UPDATE sessions SET confirmed=0")
    assert admin.post(ROOT + "export").status_code == 428


def test_transfer_only_for_eligible_group_items_and_no_private_preview_leak():
    admin = start()
    gid = group(admin)
    uid, lena = account(admin, groups=[gid])
    target, ben = account(admin, name="Ben", groups=[gid])
    other, _ = account(admin, name="Ida")
    shared = upload(lena, "Kosten.xlsx")
    private = upload(lena, "Bericht.docx")
    previous = get(lena, shared)
    with db(True) as c:
        owner = principal(c, uid)

        def share(obj, expires=None):
            grant(c, obj, "group", gid, ["edit", "download"], expires)

        share(resource(c, shared["id"]))
        grant(c, resource(c, private["id"]), "user", target, ["edit", "download"])
        project = make(c, owner, "project", "Teamvorhaben")
        share(project)
        docs = make(c, owner, "collection", "Teamsammlung", {}, project["id"])
        mixed = make(c, owner, "project", "Mit Diskussion")
        share(mixed)
        chat = make(c, owner, "chat", "Nicht übertragen", {}, mixed["id"])
        expiring = make(c, owner, "template", "Nur kurz")
        share(expiring, now() + 100_000)
        personal = make(c, owner, "tool", "Privates Werkzeug", {"personal": True})
        readonly = make(c, owner, "file", "Lesend")
        grant(c, readonly, "group", gid, ["view"])
        everyone = make(c, owner, "template", "Alle")
        grant(c, everyone, "group", "all", ["edit", "download"])
    assert "noTeam" in plan(admin, uid, "transfer", other)["blocked"]
    assert (
        ben.post(ROOT + uid + "/preview", json={"action": "transfer", "target": target}).status_code == 403
    )
    first = plan(admin, uid, "transfer", target)
    assert first["counts"]["objects"] == 3 and first["counts"]["file"] == 1
    assert all(
        v not in str(first)
        for v in ("Kosten.xlsx", "Nicht übertragen", "Bericht.docx", chat["id"], project["id"])
    )
    with db(True) as c:
        grant(c, resource(c, shared["id"]), "group", gid, [])
    assert apply(admin, uid, first).status_code == 409
    with db(True) as c:
        grant(c, resource(c, shared["id"]), "group", gid, ["edit", "download"])
    ok(admin.patch(ROOT + target, json={"limits": {"storageMB": 0}}))
    assert "quota" in plan(admin, uid, "transfer", target)["blocked"]
    ok(admin.patch(ROOT + target, json={"limits": {}}))
    ready = plan(admin, uid, "transfer", target)
    assert apply(admin, uid, ready, email="wrong@example.test").status_code == 422
    assert apply(admin, uid, ready, confirm=False).status_code == 422
    ok(apply(admin, uid, ready))
    assert apply(admin, uid, ready).status_code == 409
    with db() as c:
        for record in (shared, project, docs):
            assert resource(c, record["id"])["owner"] == target
        for record in (private, mixed, chat, expiring, personal, readonly, everyone):
            assert resource(c, record["id"])["owner"] == uid
    assert get(ben, shared) == previous


def test_purge_restricted_bootstrap_owner_removes_provider_and_preserves_authorship(tmp_path, monkeypatch):
    # Synthetic local record. Bootstrap merely stages an encrypted preset. No provider request.
    bootstrap.stage("synthetic-" + secrets.token_urlsafe(20))
    owner = start()
    uid = ok(owner.get("/api/boot"))["user"]["id"]
    gid = group(owner)
    target, _ = account(owner, name="Second", groups=[gid])
    ok(owner.patch(ROOT + target, json={"role": "admin"}))
    admin = signed("Second@example.test")
    with db() as c:
        provider_id = c.one("SELECT id FROM resources WHERE kind='connection'")["id"]
        assert resource(c, provider_id)["meta"]["restricted"]
        assert c.one("SELECT 1 FROM vault WHERE id=?", provider_id)
    fixture = upload(owner, "Kosten.xlsx")
    original = get(owner, fixture)
    private = upload(owner, "Bericht.docx")
    scheduled = task(owner, private["id"])
    ok(owner.patch("/api/profile", json={"memoryMode": "explicit"}))
    ok(owner.put("/api/memory/new", json={"text": "Nur für die erste Person"}))
    with db(True) as c:
        grant(c, resource(c, fixture["id"]), "group", gid, ["edit", "download"])
    assert "archive" in plan(admin, uid)["blocked"]
    assert owner.post(ROOT + uid + "/preview", json={"action": "delete"}).status_code == 409
    move = plan(admin, uid, "transfer", target)
    assert move["counts"]["objects"] == 1
    ok(apply(admin, uid, move, email="admin@example.test"))
    archive = tmp_path / "before-delete.cba"
    passphrase = secrets.token_urlsafe(24).encode()
    maintenance.backup(archive, passphrase)
    ok(admin.patch(ROOT + uid, json={"state": "archived"}))
    preview = plan(admin, uid)
    assert preview["counts"]["credentials"] == 1 and preview["counts"]["services"] >= 1
    ok(apply(admin, uid, preview, email="admin@example.test"))
    assert not ok(owner.get("/api/boot"))["user"]
    assert not any(user["id"] == uid for user in ok(admin.get("/api/admin/state"))["users"])
    assert not any(user["id"] == uid for user in ok(admin.post(ROOT + "export"))["accounts"])
    assert admin.patch(ROOT + uid, json={"state": "active"}).status_code == 404
    assert admin.post(
        "/api/admin/tickets/reset", json={"email": "removed-" + uid + "@removed.invalid"}
    ).status_code in (404, 422)
    assert get(admin, fixture) == original

    def verify_gone():
        with db() as c:
            assert is_removed(c.one("SELECT * FROM accounts WHERE id=?", uid))
            assert not c.one("SELECT 1 FROM resources WHERE owner=?", uid)
            assert not c.one("SELECT 1 FROM vault WHERE id=?", provider_id)
            assert not c.setting("services")
            assert not c.one("SELECT 1 FROM tasks WHERE id=?", scheduled["id"])
            assert not c.one("SELECT 1 FROM memories WHERE owner=?", uid)
            assert not c.one("PRAGMA foreign_key_check")

    verify_gone()
    restored = tmp_path / "after-delete"
    maintenance.restore(archive, passphrase, restored)
    monkeypatch.setenv("CHATBOB_DATA", str(restored))
    verify_gone()


def test_decline_and_other_owners_are_protected():
    admin = start()
    first = client()
    pending = {"name": "Pending", "email": "pending@example.test", "password": PASS}
    ok(first.post("/api/register", json=pending))
    uid = ok(first.post("/api/login", json=pending))["id"]
    proposal = plan(admin, uid, "decline")
    ok(apply(admin, uid, proposal, email=pending["email"]))
    assert not ok(first.get("/api/boot"))["user"]
    with db() as c:
        assert not c.one("SELECT 1 FROM accounts WHERE id=?", uid)
    uid, _ = account(admin)
    other, _ = account(admin, name="Ben")
    with db(True) as c:
        who = principal(c, uid)
        project = make(c, who, "project", "Projekt")
        grant(c, project, "user", other, ["edit"])
        file = make(c, principal(c, other), "file", "Fremde Datei", {}, project["id"])
        make(c, who, "oidc", "SSO")
        make(c, who, "task_vapid", "Push")
    ok(admin.patch(ROOT + uid, json={"state": "archived"}))
    proposal = plan(admin, uid)
    assert "ticket" not in proposal and {"oidc", "push", "otherOwners"}.issubset(proposal["blocked"])
    with db() as c:
        assert resource(c, file["id"])["owner"] == other
