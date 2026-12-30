"""Interactive workspaces. No sites are contacted here. Real rendering is tested in ops_interactive."""

import asyncio
import base64
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from threading import Event
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from server import browser_live as live
from server import browser_space as room
from server import browser_transport as bridge
from server.db import db, now

from . import helpers
from .helpers import PASS, account, ok, start

TARGETS = "/api/browser/targets"
CREATE = "/api/browser/interactive"
SITE = "museum.example"
ROOT = "https://" + SITE + "/"
BODY = {"url": ROOT, "scope": {}, "width": 940, "height": 620}
POST = {
    "url": ROOT + "login",
    "method": "POST",
    "kind": "Document",
    "headers": {
        "cookie": "check=synthetic",
        "origin": ROOT[:-1],
        "content-type": "application/x-www-form-urlencoded",
    },
    "body": base64.b64encode(b"user=test&password=not-a-real-password").decode(),
}
GET = {"url": ROOT, "headers": {}, "method": "GET", "body": "", "kind": "Document"}


class Mock:
    def __init__(self):
        self.packets = {"rq": deepcopy(POST)}
        self.closed = False
        self.actions = []
        self.submitted = []

    async def command(self, action, **kw):
        assert not self.closed
        self.actions.append(action)
        if action == "inspect":
            return {"packet": self.packets[kw["id"]]}
        if action in ("reply", "reject"):
            self.packets.pop(kw["id"])
            return {}
        if action == "pause":
            self.packets = {}
        return {
            "requests": [{"id": key, "packet": value} for key, value in self.packets.items()],
            "url": ROOT,
            "generation": 1,
            "blocked": 0,
            "image": "/9j/AAAA",
            "view": {
                "secret": False,
                "editable": True,
                "visible": [],
                "focus": "x",
                "other": "must-not-leak",
            },
        }

    async def send(self, packet, host, limit, guard):
        guard()
        self.submitted.append(deepcopy(packet))
        return {"status": 200}, 310

    def close(self):
        self.closed = True


@pytest.fixture()
def renderer(monkeypatch):
    mock = Mock()
    monkeypatch.setattr(bridge, "forward", mock.send)
    monkeypatch.setattr(
        live.transport.Bridge, "command", lambda self, action, **kw: mock.command(action, **kw)
    )
    monkeypatch.setattr(live.transport.Bridge, "close", lambda self: mock.close())
    monkeypatch.setattr(
        helpers,
        "client",
        lambda: TestClient(helpers.app, headers=helpers.HEAD, base_url="https://ui.example"),
    )
    monkeypatch.setenv("CHATBOB_ORIGIN", "https://ui.example")
    monkeypatch.setenv("CHATBOB_HTTPS", "1")
    yield mock
    room.shutdown()


def enable(a):
    old = ok(a.get(TARGETS))
    return ok(a.put(TARGETS, json={"hosts": [SITE], "interactive": [SITE], "rev": old["rev"]}))


def begin(a):
    result = ok(a.post(CREATE, json=BODY))
    path = "/api/browser/sessions/" + result["session"]["id"]
    return path, result


def decision(frame, approve=True):
    return {"tickets": [r["ticket"] for r in frame["requests"]], "approve": approve}


def test_new_session_uses_explicit_hosts_and_authentication(renderer, monkeypatch):
    with start() as a:
        _, peer = account(a)
        assert peer.post(CREATE, json=BODY).status_code == 403
        assert a.post(CREATE, json=BODY).status_code == 409
        old = ok(a.get(TARGETS))
        assert (
            a.put(
                TARGETS, json={"rev": old["rev"], "hosts": [SITE], "interactive": ["two.example"]}
            ).status_code
            == 422
        )
        ok(a.put(TARGETS, json={"rev": old["rev"], "hosts": [SITE]}))
        assert a.post(CREATE, json=BODY).status_code == 403
        enable(a)
        for obj in (
            {"scope": {"temporary": True}},
            {"scope": {"local": True}},
            {"url": "https://two.example/"},
        ):
            assert a.post(CREATE, json={**BODY, **obj}).status_code == 403
        monkeypatch.setenv("CHATBOB_HTTPS", "0")
        monkeypatch.setenv("CHATBOB_ORIGIN", "http://192.168.11.40:8177")
        assert a.post(CREATE, json=BODY).status_code == 403
        assert not renderer.actions
        for host in ("127.0.0.1", "localhost", "[::1]"):
            url = "http://" + host + ":8177"
            monkeypatch.setenv("CHATBOB_ORIGIN", url)
            assert live.secure(SimpleNamespace(url=live.urlsplit(url)))
            assert not live.secure(SimpleNamespace(url=live.urlsplit("http://server.local/")))


def test_decision_is_private_one_shot_and_only_visible_to_own_login(renderer):
    with start() as a:
        enable(a)
        _, peer = account(a)
        path, frame = begin(a)
        assert not renderer.submitted
        assert frame["requests"][0]["fields"] == ["user", "password"]
        assert frame["requests"][0]["cookies"]
        assert "must-not-leak" not in str(frame)
        request = decision(frame)
        assert a.post(path + "/plan", json={"url": ROOT}).status_code == 409
        for other in (peer, helpers.client()):
            if other is not peer:
                ok(other.post("/api/login", json={"email": "admin@example.test", "password": PASS}))
            assert other.get(path).status_code == 404
            assert other.post(path + "/control", json={"action": "screen"}).status_code == 404
            assert other.post(path + "/decision", json=request).status_code == 404
        assert not renderer.submitted
        sent = ok(a.post(path + "/decision", json=request))
        assert sent["status"] == [200] and sent["session"]["steps"] == 1 and sent["session"]["bytes"] == 310
        assert a.post(path + "/decision", json=request).status_code == 409
        assert renderer.submitted == [POST]
        with db() as c:
            records = str(c.all("select * from usage")) + str(c.all("select * from audit"))
        for raw in ("check=synthetic", "not-a-real-password", POST["body"]):
            assert raw not in str(frame) + str(sent) + records
        assert all(w not in records for w in (SITE, request["tickets"][0], "_held"))


@pytest.mark.parametrize(
    "change",
    [
        "redirect",
        "method",
        "cookie",
        "body",
        "ticket",
        "expiry",
        "reject",
        "pause",
        "duplicate",
        "api",
        "revoke",
        "limit",
    ],
)
def test_freeze_submission_and_stop_on_change(renderer, change):
    with start() as a:
        policy = enable(a)
        path, frame = begin(a)
        req = decision(frame)
        session = room._sessions[frame["session"]["id"]]
        if change == "redirect":
            renderer.packets["rq"]["url"] = ROOT + "other"
        if change == "method":
            renderer.packets["rq"]["method"] = "GET"
        if change == "cookie":
            renderer.packets["rq"]["headers"]["cookie"] = "other=value"
        if change == "body":
            renderer.packets["rq"]["body"] = base64.b64encode(b"x=2").decode()
        if change == "ticket":
            req["tickets"] = ["0" * 32]
        if change == "expiry":
            session.live.offers["rq"].public["expires"] = now() - 1
        if change == "reject":
            assert not ok(a.post(path + "/decision", json=decision(frame, False)))["requests"]
        if change == "pause":
            new = ok(a.post(path + "/control", json={"action": "pause"}))
            assert new["session"]["paused"] and not (new["image"] or new["view"])
            assert a.post(path + "/control", json={"action": "key", "key": "Tab"}).status_code == 409
            assert a.post(path + "/resume", json={}).status_code == 409
            assert not ok(a.post(path + "/control", json={"action": "screen"}))["image"]
            ok(a.post(path + "/control", json={"action": "resume"}))
        if change == "duplicate":
            req["tickets"] *= 2
        if change == "api":
            req["headers"] = {"cookie": "manual"}
        if change == "revoke":
            ok(a.put(TARGETS, json={"hosts": [SITE], "rev": policy["rev"]}))
        if change == "limit":
            with db(True) as c:
                c.run("UPDATE accounts SET limits=? WHERE id=?", ('{"cost":0}'), session.user)
        assert a.post(path + "/decision", json=req).status_code in (404, 409, 422, 429)
        assert not renderer.submitted
        if change not in ("api",):
            assert renderer.closed


@pytest.mark.parametrize("event", ["close", "cancel", "logout", "withdraw"])
def test_cancel_in_flight_interactive_request_and_release_meter(renderer, event, monkeypatch):
    entered, finished = Event(), Event()

    async def delayed(*args):
        guard = args[-1]
        guard()
        entered.set()
        for _ in range(500):
            if finished.is_set():
                break
            await asyncio.sleep(0.01)
        guard()
        return {"status": 200}, 4

    monkeypatch.setattr(bridge, "forward", delayed)
    with start() as a, ThreadPoolExecutor(1) as pool:
        policy = enable(a)
        path, frame = begin(a)
        req = decision(frame)
        future = pool.submit(a.post, path + "/decision", json=req)
        try:
            assert entered.wait(4)
            assert a.post(path + "/decision", json=req).status_code == 409
            if event == "close":
                ok(a.delete(path))
            elif event == "logout":
                ok(a.post("/api/logout"))
            elif event == "cancel":
                ok(a.post(path + "/cancel"))
            else:
                ok(a.put(TARGETS, json={"hosts": [], "rev": policy["rev"]}))
        finally:
            finished.set()
        reply = future.result(timeout=6)
        assert reply.status_code in (401, 403, 409, 410, 502)
        assert renderer.closed and "reply" not in renderer.actions
        with db() as c:
            assert "_held" not in c.one("select counters from usage where model='browser'")["counters"]


@pytest.mark.parametrize(
    ("command", "status"),
    [
        ({"action": "go", "url": "https://other.example/"}, 403),
        ({"action": "javascript", "source": "1+2"}, 422),
        ({"action": "click", "x": 1000, "y": 1}, 422),
        ({"action": "insert", "value": "hello"}, 422),
        ({"action": "key", "key": "F12"}, 422),
        ({"action": "scroll", "x": 1, "y": 1, "dy": 0}, 422),
        ({"action": "screen", "value": "hidden"}, 422),
    ],
)
def test_invalid_activity_never_reaches_renderer(renderer, command, status):
    renderer.packets = {"bad": {**GET, "url": "https://other.example/"}}
    with start() as a:
        enable(a)
        path, frame = begin(a)
        assert frame["blocked"] == 1 and not frame["requests"]
        before = renderer.actions.copy()
        assert a.post(path + "/control", json=command).status_code == status
        assert renderer.actions == before and not renderer.submitted


@pytest.mark.parametrize("clock", ["idle", "absolute"])
def test_idle_and_expiry_dispose_an_active_profile_without_user_activity(renderer, clock):
    with start() as a:
        enable(a)
        path, frame = begin(a)
        session = room._sessions[frame["session"]["id"]]
        session.live.idle -= 1000
        deadline = session.live.idle
        ok(a.post(path + "/control", json={"action": "screen"}))
        assert not renderer.closed and session.live.offers and session.live.idle == deadline
        if clock == "idle":
            session.live.idle = now() - 1
        else:
            session.expires = now() - 1
        room.collect()
        assert renderer.closed and not session.live.offers and a.get(path).status_code == 404
        assert a.post(path + "/decision", json=decision(frame)).status_code == 404
        assert not renderer.submitted


@pytest.mark.parametrize(
    "url",
    [
        "https://127.0.0.1/",
        "http://museum.example/",
        "https://admin@museum.example/",
        ROOT + "?sid=123",
        ROOT + "?password=example",
        ROOT + "?token=key",
        ROOT + "?utm_source=x",
        "https://guest.museum.example/",
        "https://museum.example:8443/",
        ROOT + "a%0db",
        ROOT + "#id",
    ],
)
def test_url_and_redirect_stay_on_exact_approved_host(url):
    with pytest.raises(HTTPException):
        bridge.target_url(url, SITE)
    response = SimpleNamespace(status=303, headers={"Location": url})
    if url == ROOT + "#id":
        assert {"name": "location", "value": ROOT} in bridge.response_headers(response, ROOT, SITE)
    else:
        with pytest.raises(HTTPException):
            bridge.response_headers(response, ROOT, SITE)


@pytest.mark.parametrize(
    "mod",
    [
        {"method": "PUT"},
        {"kind": "Media"},
        {"headers": {"authorization": "wrong\nvalue"}},
        {"headers": {"host": "elsewhere"}},
        {"headers": {"x-chatbob": "1"}},
        {"headers": {"origin": "https://other.example"}},
        {"headers": {"content-type": "multipart/form-data"}},
        {"body": "-?"},
        {"body": base64.b64encode(b"a" * (48 * 1024 + 1)).decode()},
    ],
)
def test_transport_rejects_unexpected_envelopes(mod):
    with pytest.raises(HTTPException):
        bridge.unpack({**POST, **mod}, SITE)
