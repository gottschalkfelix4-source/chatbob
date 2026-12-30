import pyotp

from server.auth import attempts
from server.network import permitted, route

from .helpers import *


def test_T01():
    attempts.clear()
    b = client()
    creds = {"email": "user@test.local", "password": PASS}
    assert b.post("/api/register", json=creds).status_code == 403
    assert b.post("/api/setup", json=creds).status_code == 403
    a = start()
    assert b.post("/api/setup", json=creds).status_code == 409
    ok(b.post("/api/register", json=creds))
    assert ok(b.post("/api/login", json=creds))["state"] == "pending"
    for path in ["catalog", "admin/state", "connections"]:
        assert b.get("/api/" + path).status_code == 403
    me = ok(a.get("/api/boot"))["user"]
    assert a.patch("/api/admin/accounts/" + me["id"], json={"role": "user"}).status_code == 409
    assert b.post("/api/logout", headers={"Origin": "https://other.invalid"}).status_code == 403
    ok(b.post("/api/logout"))
    assert ok(b.get("/api/boot"))["user"] is None


def test_groups_mfa(totp_time):
    a = start()
    g = ok(a.post("/api/admin/groups", json={"name": "Lokal", "rights": ["office", "personal"]}))["id"]
    h = ok(
        a.post(
            "/api/admin/groups", json={"name": "Recherche", "parents": [g], "rights": ["research", "web"]}
        )
    )["id"]
    assert a.post("/api/admin/groups", json={"name": "Lokal", "id": g, "parents": [h]}).status_code == 422
    uid, b = account(a, groups=[h])
    assert {"office", "personal", "web", "research"} <= set(ok(b.get("/api/boot"))["user"]["rights"])
    secret = ok(b.post("/api/security/prepare", json={}))["secret"]
    codes = ok(b.post("/api/security/enable", json={"otp": pyotp.TOTP(secret).at(totp_time)}))["codes"]
    ok(b.post("/api/logout"))
    creds = {"email": "Lena@example.test", "password": PASS}
    assert b.post("/api/login", json=creds).status_code == 428
    ok(b.post("/api/login", json={**creds, "otp": codes[0]}))
    ok(a.patch("/api/admin/accounts/" + uid, json={"state": "blocked"}))
    assert b.get("/api/catalog").status_code == 401


def test_T02_T25():
    a = start()
    uid, b = account(a)
    k = "synthetic-key-5534"
    co, m = provider(a, "http://127.0.0.1:18581/team/v1/", key=k, users=[uid])
    co2, m2 = provider(a, "http://127.0.0.1:18582", name="Gateway")
    assert co != co2 and m != m2
    assert k not in a.get("/api/connections").text
    assert k not in a.get("/api/admin/health").text
    assert len(ok(a.get("/api/catalog"))["models"]) == 2
    assert [x["id"] for x in ok(b.get("/api/catalog"))["models"]] == [m]
    assert a.delete("/api/connections/" + co2).status_code == 409
    ok(a.delete("/api/models/" + m2))
    ok(a.delete("/api/connections/" + co2))
    from server.db import migrate

    migrate()
    assert (
        ok(a.get("/api/connections"))["items"][0]["effective"]["chat"]
        == "http://127.0.0.1:18581/team/v1/chat/completions"
    )
    assert ok(b.get("/api/catalog"))["models"][0]["id"] == m
    assert b.get("/api/connections").status_code == 403


def test_T21_network():
    assert not permitted("127.0.0.1", False)
    assert not permitted("::ffff:169.254.169.254", True)
    assert not permitted("168.63.129.16", False)
    assert (
        route({"url": "https://example.test/team/v1", "protocol": "responses"}, "chat")
        == "https://example.test/team/v1/responses"
    )
    assert route({"url": "http://127.0.0.1:11434", "protocol": "ollama"}, "models").endswith("/api/tags")
