from fastapi.testclient import TestClient

from server.auth import attempts
from server.db import setup_code
from server.main import app

PASS = "Test only! local 390"
HEAD = {"X-Chatbob": "1"}


def ok(r):
    assert 200 <= r.status_code < 300, (r.status_code, r.text[:250])
    return r.json()


def client():
    return TestClient(app, headers=HEAD)


def start():
    attempts.clear()
    a = client()
    ok(
        a.post(
            "/api/setup",
            json={
                "email": "admin@example.test",
                "password": PASS,
                "name": "Ada",
                "code": setup_code(),
                "registration": "pending",
            },
        )
    )
    return a


def account(a, name="Lena", groups=None):
    email = name + "@example.test"
    uid = ok(
        a.post(
            "/api/admin/accounts",
            json={"email": email, "name": name, "password": PASS, "groups": groups or []},
        )
    )["id"]
    b = client()
    ok(b.post("/api/login", json={"email": email, "password": PASS}))
    return uid, b


def provider(
    a,
    url,
    protocol="chat",
    name="Werkstatt",
    exact="team/chat-35b",
    groups=None,
    internal=True,
    key=None,
    manual=None,
    users=None,
    **config,
):
    if internal:
        ok(a.patch("/api/admin/settings", json={"allowInternal": True}))
    co = ok(
        a.put(
            "/api/connections/new",
            json={
                "name": name,
                "url": url,
                "protocol": protocol,
                "internal": internal,
                "forwarding": not internal,
                "approved": True,
                "key": key,
                **config,
            },
        )
    )["id"]
    m = ok(
        a.put(
            "/api/models/new",
            json=dict(
                name=name,
                connection=co,
                exact=exact,
                allowedGroups=groups or [],
                allowedUsers=users or [],
                **(manual or {}),
            ),
        )
    )["id"]
    return co, m
