"""Administrative actions must re-check the live policy inside the same transaction."""

from uuid import uuid4

import pytest
from fastapi import HTTPException

from server import accounts, admin, oidc, ops
from server.db import db, digest, encode, ident, now
from server.policy import current

from .helpers import PASS, account, ok, provider, start


def member(a, uid):
    return next(x for x in ok(a.get("/api/admin/state"))["users"] if x["id"] == uid)


def test_cpu_model_template_cannot_grant_network_access(monkeypatch):
    with start() as admin_client:
        _, user = account(admin_client)
        monkeypatch.delenv("CHATBOB_BUNDLED_TEXT", raising=False)
        monkeypatch.delenv("CHATBOB_BUNDLED_WHISPER", raising=False)
        status = ok(admin_client.get("/api/admin/state"))
        assert not status["bundledText"] and not status["bundledWhisper"]
        for key in ("TEXT", "WHISPER"):
            monkeypatch.setenv("CHATBOB_BUNDLED_" + key, "1")
            status = ok(admin_client.get("/api/admin/state"))
            assert status["bundledText"] == (key == "TEXT")
            assert status["bundledWhisper"] == (key == "WHISPER")
            assert not status["internal"]
            monkeypatch.delenv("CHATBOB_BUNDLED_" + key)
        assert not ok(admin_client.get("/api/connections"))["items"]
        assert user.get("/api/admin/state").status_code == 403
        assert {"bundledText", "bundledWhisper"}.isdisjoint(ok(user.get("/api/boot")))


def test_administration_requires_fresh_confirmation_and_atomic_validation():
    a = start()
    who = ok(a.get("/api/boot"))["user"]["id"]
    uid, _ = account(a)
    gid = ok(a.post("/api/admin/groups", json={"name": "Testgruppe"}))["id"]
    with db(True) as c:
        c.run("UPDATE sessions SET confirmed=0 WHERE owner=?", who)
    # The operator can inspect effective access, but cannot apply a change with old credentials.
    assert member(a, uid)["state"] == "active"
    ok(a.patch("/api/admin/accounts/" + uid + "?preview=true", json={"groups": [gid]}))
    ok(a.post("/api/admin/groups?preview=true", json={"name": "Personen"}))
    for action, path, body in (
        ("patch", "settings", {"name": "Soll zurückrollen", "registration": "invite"}),
        ("patch", "settings", {"allowInternal": True}),
        ("patch", "settings", {"allowCode": True}),
        ("patch", "settings", {"retention": {"trash": 2}}),
        ("patch", "accounts/" + uid, {"revoke": True}),
        ("patch", "accounts/" + uid, {"role": "admin"}),
        ("patch", "accounts/" + uid, {"limits": {"images": 10}}),
        ("patch", "accounts/" + uid, {"groups": [gid]}),
        ("patch", "accounts/" + uid, {"state": "archived"}),
        ("post", "groups", {"name": "Personen"}),
        ("delete", "groups/" + gid, None),
        ("post", "tickets/reset", {"email": "Lena@example.test"}),
        ("post", "tickets/invite", {"email": "test@example.test"}),
        ("post", "accounts", {"name": "Test", "email": "test@example.test", "password": PASS}),
        ("post", "accounts/export", {}),
        ("post", "oidc/preview", {"issuer": "https://idp.invalid"}),
    ):
        result = a.request(action.upper(), "/api/admin/" + path, json=body)
        assert result.status_code == 428, (path, result.text)
    st = ok(a.get("/api/admin/state"))
    assert st["name"] != "Soll zurückrollen" and not st["internal"] and not st["allowCode"]
    assert member(a, uid)["state"] == "active" and member(a, uid)["role"] == "user"
    ok(a.post("/api/confirm", json={"password": PASS}))
    ok(a.patch("/api/admin/accounts/" + uid, json={"groups": [gid]}))
    assert gid in {g["id"] for g in member(a, uid)["groups"]}


@pytest.mark.parametrize("event", ["session", "role", "blocked", "expired"])
def test_admin_rechecks_stale_principal_after_waiting_for_write_lock(event):
    a = start()
    uid, _ = account(a)
    with db(True) as c:
        stale = current(c, digest(a.cookies["chatbob"]))
        if event == "session":
            c.run("DELETE FROM sessions WHERE owner=?", stale.id)
        elif event == "role":
            c.run("UPDATE accounts SET role='user' WHERE id=?", stale.id)
        elif event == "blocked":
            c.run("UPDATE accounts SET state='blocked' WHERE id=?", stale.id)
        else:
            c.run("UPDATE sessions SET expires=0 WHERE owner=?", stale.id)
    for endpoint in (
        lambda: admin.save_group(admin.Group(name="Draft"), stale),
        lambda: admin.update_user(uid, {"state": "blocked"}, stale),
        lambda: admin.delete_group("all", stale),
        lambda: admin.invite("invite", {"email": "e@example.test"}, stale),
        lambda: admin.create_user({"email": "e@example.test", "password": PASS}, stale),
        lambda: admin.settings({"name": "Unzulässig"}, stale),
        lambda: admin.state(stale),
        lambda: admin.health(stale),
        lambda: accounts.metadata(stale),
        lambda: oidc.status(stale),
        lambda: ops.backup_status(stale),
    ):
        with pytest.raises(HTTPException) as denied:
            endpoint()
        assert denied.value.status_code in {401, 403}
    with db() as c:
        assert c.one("SELECT state FROM accounts WHERE id=?", uid)["state"] == "active"
        assert not c.one("SELECT 1 FROM groups WHERE name='Draft'")
        assert c.setting("name") != "Unzulässig"


def test_effective_rights_reproduce_catalog_and_preview_without_side_effects():
    a = start()
    parent = ok(a.post("/api/admin/groups", json={"name": "Forschung", "rights": ["research"]}))
    child = ok(a.post("/api/admin/groups", json={"name": "Team", "parents": [parent["id"]]}))
    uid, b = account(a, groups=[child["id"]])
    other, _ = account(a, "Andere")
    conn, model = provider(a, "http://127.0.0.1:18581", groups=[parent["id"]])
    ok(a.post("/api/admin/groups", json={**parent, "defaults": {"model": model}}))

    def effective(wanted):
        view = member(a, uid)["effective"]
        assert [m["id"] for m in view["models"]] == wanted
        assert [m["id"] for m in ok(b.get("/api/catalog"))["models"]] == wanted
        assert view["defaults"].get("model") == (model if wanted else None)
        return view

    before = effective([model])
    assert before["models"][0]["via"] == ["Forschung"]
    assert not member(a, other)["effective"]["models"]
    changes = ok(a.post("/api/admin/groups?preview=true", json={**child, "parents": []}))
    assert len(changes) == 1 and changes[0]["id"] == uid
    assert changes[0]["before"] == before and changes[0]["after"]["models"] == []
    assert "research" in changes[0]["removed"]
    assert effective([model]) == before
    patch = "/api/admin/accounts/" + uid
    for new_state in ("pending", "blocked", "archived"):
        preview = ok(a.patch(patch + "?preview=true", json={"state": new_state}))
        assert preview["before"] == before
        assert preview["after"] == {"rights": {}, "models": [], "defaults": {}}
        assert effective([model]) == before
    promoted = ok(a.patch("/api/admin/accounts/" + other + "?preview=true", json={"role": "admin"}))
    assert promoted["after"]["models"][0]["via"] == ["Admin"]
    assert member(a, other)["role"] == "user"
    removed = ok(a.patch(patch + "?preview=true", json={"groups": []}))
    assert removed["after"]["models"] == [] and effective([model]) == before
    ok(a.patch("/api/admin/settings", json={"allowInternal": False}))
    effective([])
    ok(a.patch("/api/admin/settings", json={"allowInternal": True}))
    for oid, field, value in (
        (conn, "active", False),
        (model, "active", False),
        (conn, "allowedUsers", [other]),
        (conn, "allowedModels", ["other/model"]),
    ):
        with db(True) as c:
            prior = c.one("SELECT meta FROM resources WHERE id=?", oid)["meta"]
            c.run(
                "UPDATE resources SET meta=json_set(meta,?,json(?)) WHERE id=?",
                "$." + field,
                encode(value),
                oid,
            )
        effective([])
        with db(True) as c:
            c.run("UPDATE resources SET meta=? WHERE id=?", prior, oid)
        assert effective([model]) == before
    ok(a.patch(patch, json={"state": "blocked"}))
    assert member(a, uid)["effective"] == {"rights": {}, "models": [], "defaults": {}}
    assert b.get("/api/catalog").status_code == 401


def test_reject_malformed_admin_changes_without_partial_effects():
    a = start()
    uid, _ = account(a)
    before = member(a, uid)
    for body in [
        {"groups": [{}]},
        {"groups": {}},
        {"role": "owner"},
        {"revoke": 1},
        {"limits": {"warn": 101}},
        {"unknown": True},
    ]:
        assert a.patch("/api/admin/accounts/" + uid, json=body).status_code == 422
    for body in [
        {"retention": []},
        {"retention": {"drafts": True}},
        {"retention": {"bad": 1}},
        {"name": "X", "unknown": 1},
        {"allowCode": 1},
    ]:
        assert a.patch("/api/admin/settings", json=body).status_code == 422
    for body in [
        {"defaults": {"password": "secret"}},
        {"defaults": {"params": {"unknown": 1}}},
        {"priority": True},
        {"rights": ["no"]},
        {"parents": ["no"]},
    ]:
        assert a.post("/api/admin/groups", json={"name": "Not stored", **body}).status_code == 422
    assert member(a, uid) == before
    assert ok(a.get("/api/admin/state"))["name"] != "X"


def test_diagnostics_and_account_export_never_contain_credentials_or_private_inputs():
    a = start()
    operator = ok(a.get("/api/boot"))["user"]["id"]
    uid, _ = account(a)
    secret = "synthetic-" + uuid4().hex
    conn, model = provider(a, "http://127.0.0.1:18581", key=secret)
    token = ok(a.post("/api/admin/tickets/invite", json={"email": "invited@example.test"}))["code"]
    with db(True) as c:
        c.run(
            "UPDATE accounts SET prefs=?,identity=? WHERE id=?",
            encode({"private": secret}),
            "oidc:" + secret,
            uid,
        )
        c.run(
            "INSERT INTO usage VALUES(?,?,?,?,?,?,?,?)",
            ident(),
            uid,
            model,
            now(),
            encode({"input": 2, "output": 5, "cost": None, "private": secret, "minutes": secret}),
            1,
            100,
            10,
        )
        c.run(
            "INSERT INTO tickets VALUES(?,?,?,?,?)",
            ident(),
            "totp",
            "admin@example.test",
            now() + 300000,
            secret,
        )
        c.set("services", {"tts": {"connection": conn, "model": "voice", "unexpected": secret}})
        c.set("oidc", {"issuer": "https://idp.invalid", "secret": secret})
        c.audit(operator, "account.synthetic", uid)
    pages = [
        a.get("/api/" + name)
        for name in (
            "admin/state",
            "admin/health",
            "admin/backups",
            "admin/oidc",
            "oidc/identity",
            "connections",
        )
    ]
    pages.append(a.post("/api/admin/accounts/export", json={}))
    for page in pages:
        ok(page)
        assert all(value not in page.text for value in (secret, token, PASS, a.cookies["chatbob"]))
    assert pages[1].json()["usage"][0]["counters"] == {"input": 2, "output": 5, "cost": None}
    assert member(a, uid)["usage"] == {"count": 1, "tokens": 7}
    assert not member(a, uid)["effective"]["models"]
