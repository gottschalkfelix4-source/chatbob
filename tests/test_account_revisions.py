"""State transitions across two synthetic sessions. No real providers or messages."""

from contextlib import closing
from uuid import uuid4

import pyotp
import pytest
from fastapi import HTTPException

from server import auth
from server import maintenance as ops
from server.db import db, decode, digest, encode, now, seal
from server.policy import current, grant, make, principal, resource

from .helpers import PASS, account, client, ok, provider, start
from .test_accounts import apply, plan

BASE = "/api/admin"
TARGET = "http://127.0.0.1:18449/synthetic"


def revision(admin):
    return ok(admin.get(BASE + "/state"))["policyRevision"]


def visit(admin, member, uid):
    file = ok(admin.post("/api/files", files={"file": ("probe.txt", b"only a test")}))
    with db(True) as c:
        grant(c, resource(c, file["id"]), "user", uid, ["view"])
    ok(member.post("/api/items/library/opened", json={"id": file["id"], "actor": uid}))
    with db() as c:
        assert c.one("SELECT 1 FROM library_visits WHERE owner=? AND object=?", uid, file["id"])


def test_t01_pending_login_and_boot_disclose_no_prior_profile_or_group_defaults():
    a = start()
    group = ok(a.post(BASE + "/groups", json={"name": "Vertrauliche Arbeitsgruppe", "rights": ["office"]}))
    uid, b = account(a, groups=[group["id"]])
    ok(b.patch("/api/profile", json={"instructions": "Nicht anzeigen"}))
    ok(a.patch(BASE + "/accounts/" + uid, json={"state": "pending"}))
    creds = {"email": "lena@example.test", "password": PASS}
    limited = {"id": uid, "prefs": {}, "state": "pending"}
    assert ok(b.post("/api/login", json=creds)) == limited
    assert ok(b.get("/api/boot"))["user"] == limited
    assert b.get("/api/catalog").status_code == 403
    ok(a.patch(BASE + "/accounts/" + uid, json={"state": "active"}))
    assert ok(b.get("/api/boot"))["user"]["prefs"]["instructions"] == "Nicht anzeigen"


def test_t06_security_actions_recheck_revocation_and_confirmation_under_write_lock():
    a = start()
    uid, b = account(a)
    with db(True) as c:
        stale = current(c, digest(b.cookies["chatbob"]))
        c.run("UPDATE sessions SET confirmed=0 WHERE owner=?", uid)
    with pytest.raises(HTTPException) as expired:
        auth.security("prepare", {}, stale)
    assert expired.value.status_code == 428
    ok(a.patch(BASE + "/accounts/" + uid, json={"revoke": True}))
    for fn in (
        lambda: auth.security("password", {"password": "Neue Testanmeldung"}, stale),
        lambda: auth.sessions(stale),
        lambda: auth.revoke("all", stale),
    ):
        with pytest.raises(HTTPException) as revoked:
            fn()
        assert revoked.value.status_code == 401
    ok(client().post("/api/login", json={"email": "lena@example.test", "password": PASS}))


def test_t06_rotation_expires_old_reset_and_prepared_mfa_and_otp_cannot_be_replayed(totp_time):
    a = start()
    uid, b = account(a)
    mail = "lena@example.test"
    ticket = ok(a.post(BASE + "/tickets/reset", json={"email": mail}))
    prepared = ok(b.post("/api/security/prepare", json={}))
    secret = prepared["secret"]
    assert b.post("/api/security/password", json={"password": None}).status_code == 422
    assert b.post("/api/confirm", json={"password": False}).status_code == 422
    assert b.post("/api/security/enable", json={"otp": [1]}).status_code == 422
    new = "Synthetic replacement passphrase"
    ok(b.post("/api/security/password", json={"password": new}))
    reset = {"email": mail, "password": PASS, "code": ticket["code"]}
    assert client().post("/api/reset", json=reset).status_code == 403
    assert b.post("/api/security/enable", json={"otp": pyotp.TOTP(secret).at(totp_time)}).status_code == 422
    secret = ok(b.post("/api/security/prepare", json={}))["secret"]
    otp = pyotp.TOTP(secret).at(totp_time)
    codes = ok(b.post("/api/security/enable", json={"otp": otp}))["codes"]
    other = client()
    assert other.post("/api/login", json={"email": mail, "password": new, "otp": otp}).status_code == 401
    ok(other.post("/api/login", json={"email": mail, "password": new, "otp": codes[0]}))
    ok(b.post("/api/security/disable", json={}))
    assert other.get("/api/sessions").status_code == 401
    with db() as c:
        assert not c.one("SELECT 1 FROM tickets WHERE email=?", mail)
        assert not c.one("SELECT totp FROM accounts WHERE id=?", uid)["totp"]


def test_t02_stale_account_group_and_invitation_previews_never_overwrite_another_change():
    a = start()
    group = ok(a.post(BASE + "/groups", json={"name": "Team"}))
    uid, b = account(a, groups=[group["id"]])
    token = revision(a)
    url = BASE + "/accounts/" + uid + "?expected=" + token
    action = {"groups": []}
    ok(a.patch(url + "&preview=true", json=action))
    proposal = {**group, "rights": ["web"]}
    ok(a.post(BASE + "/groups?expected=" + token + "&preview=true", json=proposal))
    ok(b.patch("/api/profile", json={"instructions": "Private Notiz"}))
    assert revision(a) == token
    ok(a.patch(BASE + "/accounts/" + uid, json={"limits": {"concurrent": 2}}))
    assert revision(a) != token
    assert a.patch(url, json=action).status_code == 409
    assert a.post(BASE + "/groups?expected=" + token, json=proposal).status_code == 409
    assert (
        a.post(BASE + "/tickets/invite?expected=" + token, json={"email": "never@example.test"}).status_code
        == 409
    )
    assert a.post(BASE + "/groups", json={"name": "Team"}).status_code == 409
    fresh = revision(a)
    ok(a.post(BASE + "/groups?expected=" + fresh, json=proposal))
    profile = ok(b.get("/api/boot"))["user"]
    assert "web" in profile["rights"] and group["id"] in [g["id"] for g in profile["groups"]]


def test_t02_group_delete_cleans_invites_and_model_grants_and_same_name_is_a_new_identity():
    a = start()
    group = ok(a.post(BASE + "/groups", json={"name": "Projekt", "rights": ["web"]}))
    gid = group["id"]
    uid, user = account(a, groups=[gid])
    _, mid = provider(a, TARGET, groups=[gid])
    ok(a.post(BASE + "/groups", json={**group, "defaults": {"model": mid}}))
    invite = {"groups": [gid], "email": "guest@example.test"}
    ok(a.post(BASE + "/tickets/invite", json=invite))
    # Other ticket payloads are not necessarily JSON.
    ok(user.post("/api/security/prepare", json={}))
    url = BASE + "/groups/" + gid
    expected = "?expected=" + revision(a)
    impact = ok(a.post(url + "/deletion-preview" + expected))
    assert impact["members"] == impact["grants"] == impact["invitations"] == 1
    change = impact["changes"][0]
    assert change["id"] == uid and change["before"]["defaults"]["model"] == mid
    assert "web" in change["removed"] and "model" not in change["after"]["defaults"]
    assert len(ok(user.get("/api/catalog"))["models"]) == 1
    ok(a.post(BASE + "/tickets/invite", json=invite))
    assert a.delete(url + expected + "&impact=" + impact["impact"]).status_code == 409
    revised = ok(a.post(url + "/deletion-preview" + expected))
    ok(a.delete(url + expected + "&impact=" + revised["impact"]))
    new = ok(a.post(BASE + "/groups", json={"name": "Projekt", "rights": ["web"]}))
    assert new["id"] != gid
    assert "web" not in ok(user.get("/api/boot"))["user"]["rights"]
    ok(a.patch(BASE + "/accounts/" + uid, json={"groups": [new["id"]]}))
    assert not ok(user.get("/api/catalog"))["models"]
    with db() as c:
        assert not c.one("SELECT 1 FROM grants WHERE target=?", gid)
        assert not c.one("SELECT 1 FROM tickets WHERE kind='invite' AND email=?", invite["email"])
        assert c.one("SELECT 1 FROM tickets WHERE kind='totp'")
        assert not decode(c.one("SELECT meta FROM resources WHERE id=?", mid)["meta"])["allowedGroups"]


def test_t02_group_delete_must_not_implicitly_open_a_restricted_connection():
    a = start()
    gid = ok(a.post(BASE + "/groups", json={"name": "Beschränkt"}))["id"]
    uid, user = account(a, groups=[gid])
    _, outsider = account(a, "Outsider")
    co, _ = provider(a, TARGET, groups=["all"], allowedGroups=[gid])
    url = BASE + "/groups/" + gid
    assert a.post(url + "/deletion-preview").status_code == 409
    assert a.delete(url).status_code == 409
    assert ok(user.get("/api/catalog"))["models"]
    assert not ok(outsider.get("/api/catalog"))["models"]
    body = {"name": "Ziel", "url": TARGET, "internal": True, "approved": True}
    ok(a.put("/api/connections/" + co, json={**body, "allowedUsers": [uid]}))
    # Adding a user leaves the existing group intact until it is explicitly removed.
    assert a.delete(url).status_code == 409
    assert not ok(outsider.get("/api/catalog"))["models"]
    ok(a.put("/api/connections/" + co, json={**body, "allowedUsers": [uid], "allowedGroups": []}))
    ok(a.delete(url))
    assert a.put("/api/connections/" + co, json={**body, "allowedGroups": [gid]}).status_code == 409
    assert not ok(outsider.get("/api/catalog"))["models"]
    assert ok(user.get("/api/catalog"))["models"]


def test_t06_remove_drops_recent_visits_but_retains_a_denial_for_the_last_connection_target():
    a = start()
    uid, user = account(a)
    _, outsider = account(a, "Unrelated")
    co, mid = provider(a, TARGET, users=[uid], groups=["all"], allowedUsers=[uid])
    visit(a, user, uid)
    with db(True) as c:
        c.run(
            "INSERT INTO usage VALUES(?,?,?,?,?,?,?,?)", uuid4().hex, uid, mid, now(), encode({}), 0, 0, 0
        )
    ok(a.patch(BASE + "/accounts/" + uid, json={"state": "archived"}))
    ok(apply(a, uid, plan(a, uid)))
    with db() as c:
        assert c.one("SELECT id FROM accounts WHERE id=?", uid)
        assert not c.one("SELECT 1 FROM library_visits WHERE owner=?", uid)
        assert not decode(c.one("SELECT meta FROM resources WHERE id=?", mid)["meta"])["allowedUsers"]
        assert decode(c.one("SELECT meta FROM resources WHERE id=?", co)["meta"])["allowedUsers"] == [uid]
    _, replacement = account(a)
    assert not ok(outsider.get("/api/catalog"))["models"]
    assert not ok(replacement.get("/api/catalog"))["models"]


@pytest.mark.parametrize("kind", ["connection", "oidc", "task_vapid"])
def test_t27_active_destinations_with_lost_credentials_fail_closed(tmp_path, kind):
    a = start()
    uid = ok(a.get("/api/boot"))["user"]["id"]
    with db(True) as c:
        person = principal(c, uid)
        target = make(c, person, kind, "Privates Ziel", {"internal": False, "active": True})
        if kind == "oidc":
            c.set("oidc", {"confidential": True, "ref": target["id"]})
        if kind == "task_vapid":
            c.set("task_delivery", {"push": True, "vapid": target["id"]})
    path = tmp_path / "invalid.cba"
    with pytest.raises(ops.RecoveryError, match="Tresoreintrag"):
        ops.backup(path, uuid4().hex.encode())
    assert not path.exists()
    with db(True) as c:
        c.run("INSERT INTO vault VALUES(?,?)", target["id"], seal("placeholder"))
    ops.backup(path, uuid4().hex.encode())
    assert path.is_file()


def test_t27_recovery_respects_recreated_groups_and_discards_visits(tmp_path):
    a = start()
    gid = ok(a.post(BASE + "/groups", json={"name": "Archiv", "rights": ["web"]}))["id"]
    uid, user = account(a, groups=[gid])
    provider(a, TARGET, groups=[gid])
    visit(a, user, uid)
    archive, state, pw = tmp_path / "old.cba", tmp_path / "roles.cbp", uuid4().hex.encode()
    ops.backup(archive, pw)
    ok(a.delete(BASE + "/groups/" + gid))
    new = ok(a.post(BASE + "/groups", json={"name": "Archiv", "rights": ["web"]}))
    assert gid != new["id"]
    ops.backup(state, pw, policy=True)
    target = tmp_path / "restored"
    ops.restore(archive, pw, target)
    for path, suffix, kind in ((archive, "full", ops.ARCHIVE), (state, "roles", ops.POLICY)):
        extracted = tmp_path / (suffix + ".sqlite")
        ops.decrypt(path, extracted, kind, pw)
        with closing(ops.readonly(extracted)) as c:
            assert not c.execute("SELECT 1 FROM library_visits").fetchone()
    with closing(ops.readonly(target / ops.DB)) as c:
        assert not c.execute("SELECT 1 FROM grants WHERE target=?", (gid,)).fetchone()
        assert not c.execute("SELECT 1 FROM groups WHERE id=?", (gid,)).fetchone()
        assert c.execute("SELECT 1 FROM groups WHERE id=?", (new["id"],)).fetchone()
        assert not c.execute("SELECT 1 FROM members WHERE owner=?", (uid,)).fetchone()
        assert not c.execute("SELECT 1 FROM library_visits").fetchone()
