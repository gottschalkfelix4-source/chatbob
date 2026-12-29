"""Ticket privacy, replacement, expiry, races and atomic policy writes."""

from server.db import db, digest, now

from .helpers import PASS, account, client, ok, start

TICKETS = "/api/admin/tickets"
INVITE = TICKETS + "/invite"
MAIL = "synthetic@example.test"


def test_pending_signup_cannot_squat_a_live_invitation_or_learn_its_status():
    a = start()
    gid = ok(a.post("/api/admin/groups", json={"name": "Testteam"}))["id"]
    issued = ok(a.post(INVITE, json={"email": MAIL, "groups": [gid]}))
    other = client()
    creds = {"email": MAIL, "password": "Eine erst erfundene Passphrase"}
    assert ok(other.post("/api/register", json=creds)) == {"ok": True}
    assert other.post("/api/login", json=creds).status_code == 401
    with db() as c:
        assert not c.one("SELECT 1 FROM accounts WHERE email=?", MAIL)
    invited = client()
    actual = {"email": MAIL.upper(), "password": PASS}
    ok(invited.post("/api/register", json={**actual, "code": issued["code"]}))
    profile = ok(invited.post("/api/login", json=actual))
    assert profile["state"] == "active"
    assert gid in {g["id"] for g in profile["groups"]}
    assert invited.post("/api/register", json={**actual, "code": issued["code"]}).status_code == 403
    assert not ok(a.get(TICKETS))["items"]


def test_ticket_replacement_revocation_visibility_and_recent_authentication():
    a = start()
    _, user = account(a)
    uid = ok(a.get("/api/boot"))["user"]["id"]
    ok(a.post("/api/security/prepare", json={}))
    issued = ok(a.post(INVITE, json={"email": MAIL}))
    replacement = ok(a.post(TICKETS + "/reset", json={"email": "lena@example.test"}))
    rows = ok(a.get(TICKETS))["items"]
    assert len(rows) == 2
    assert all(set(r) == {"kind", "revision", "groups", "expires", "email"} for r in rows)
    for code in (issued["code"], replacement["code"]):
        assert code not in str(rows) and digest(code) not in str(rows)
    assert user.get(TICKETS).status_code == 403
    old = next(r for r in rows if r["kind"] == "invite")
    reset = next(r for r in rows if r["kind"] == "reset")
    fresh = ok(a.post(INVITE, json={"email": MAIL}))
    assert a.post(INVITE + "/revoke", json=old).status_code == 409
    latest = next(r for r in ok(a.get(TICKETS))["items"] if r["kind"] == "invite")
    assert old["revision"] != latest["revision"]
    assert user.post(INVITE + "/revoke", json=latest).status_code == 403
    with db(True) as c:
        c.run("UPDATE sessions SET confirmed=0 WHERE owner=?", uid)
    assert a.get(TICKETS).status_code == 428
    assert a.post(INVITE + "/revoke", json=latest).status_code == 428
    ok(a.post("/api/confirm", json={"password": PASS}))
    ok(a.post(INVITE + "/revoke", json=latest))
    ok(a.post(TICKETS + "/reset/revoke", json=reset))
    assert not ok(a.get(TICKETS))["items"]
    assert (
        client()
        .post(
            "/api/reset", json={"email": "lena@example.test", "password": PASS, "code": replacement["code"]}
        )
        .status_code
        == 403
    )
    assert (
        client()
        .post("/api/register", json={"email": MAIL, "password": PASS, "code": fresh["code"]})
        .status_code
        == 403
    )
    with db() as c:
        assert c.one("SELECT 1 FROM tickets WHERE kind='totp'")
        log = str(c.all("SELECT * FROM audit WHERE action LIKE 'ticket.revoke.%'"))
        assert MAIL not in log and fresh["code"] not in log and replacement["code"] not in log


def test_expired_invite_frees_the_address_and_ticket_lists_are_bounded():
    a = start()
    with db(True) as c:
        for i in range(31):
            c.run(
                "INSERT INTO tickets VALUES(?,'invite',?,?,'{}')",
                digest("issue:" + str(i)),
                f"guest{i}@example.test",
                now() + 60000,
            )
        c.run("INSERT INTO tickets VALUES(?,'invite',?,?,'{}')", digest("old"), MAIL, now() - 1000)
    first = ok(a.get(TICKETS))
    second = ok(a.get(TICKETS + "?offset=30"))
    assert first["more"] and not second["more"]
    assert len(first["items"]) == 30 and len(second["items"]) == 1
    assert MAIL not in str(first) + str(second)
    user = client()
    details = {"email": MAIL, "password": PASS}
    ok(user.post("/api/register", json=details))
    assert ok(user.post("/api/login", json=details))["state"] == "pending"


def test_stale_settings_revision_never_overwrites_a_newer_retention_policy():
    a = start()
    initial = ok(a.get("/api/admin/state"))
    headers = {"If-Match": '"' + initial["settingsRevision"] + '"'}
    ok(a.patch("/api/admin/settings", headers=headers, json={"retention": {"trash": 14}}))
    stale = a.patch(
        "/api/admin/settings", headers=headers, json={"retention": {"trash": 90}, "registration": "closed"}
    )
    assert stale.status_code == 412
    current = ok(a.get("/api/admin/state"))
    assert current["retention"] == {"trash": 14} and current["registration"] == initial["registration"]
    assert current["settingsRevision"] != initial["settingsRevision"]
    ok(a.patch("/api/admin/settings", json={"name": "Kompatibel"}))
