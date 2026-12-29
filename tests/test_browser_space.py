import asyncio
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from threading import Event

import pytest

from server import browser_space as room
from server.browser_reader import parse
from server.db import db, decode
from server.policy import make, principal

from . import browser_fixture as site
from .helpers import account, ok, start

TARGETS = "/api/browser/targets"
SESSIONS = "/api/browser/sessions"


@pytest.fixture
def offline(monkeypatch):
    visits = []

    @asynccontextmanager
    async def read(*args, **kwargs):
        visits.append(args[2])
        async with site.read(*args, **kwargs) as result:
            yield result

    monkeypatch.setattr(room, "request", read)
    monkeypatch.setattr(room, "resolve", site.resolve)
    yield visits
    room.shutdown()


def allow(a):
    prev = ok(a.get(TARGETS))
    return ok(a.put(TARGETS, json={"rev": prev["rev"], "hosts": [site.HOST]}))


def create(a, **scope):
    return SESSIONS + "/" + ok(a.post(SESSIONS, json=scope))["id"]


def plan(a, path, url=site.ROOT, action="read"):
    result = ok(a.post(path + "/plan", json={"url": url, "action": action}))
    return {k: result[k] for k in ("url", "action", "ticket")}


def test_only_individually_approved_pages_and_no_persistence(offline):
    with start() as a:
        assert a.post(SESSIONS, json={}).status_code == 409
        allow(a)
        path = create(a)
        preview = plan(a, path, site.ROOT + "?utm_medium=tracking")
        assert preview["url"] == site.ROOT and not offline
        result = ok(a.post(path + "/visit", json=preview))
        assert a.post(path + "/visit", json=preview).status_code == 409
        page = result["page"]
        assert page["title"] == "Museum am See" and "1921" in str(page["blocks"])
        assert [x["url"] for x in page["links"]] == [site.ROOT + "archiv", site.ROOT + "weiterleitung"]
        assert page["blocked"] == 2
        assert [[x["label"] for x in f] for f in page["forms"]] == [
            ["Besuchstag", "Meine Frage", "Bereich"]
        ]
        for text in (
            "Vorausgefülltes",
            "Internes Feld",
            "Nie lesen",
            "privaterwert",
            "document.cookie",
            "iframe",
            "Unsichtbarer Text",
            "Verborgen",
            "Buchen",
            "absenden",
            "tracking",
            "other.example",
        ):
            assert text not in str(page)
        second = plan(a, path, page["links"][0]["url"])
        assert offline == [site.ROOT]
        assert ok(a.post(path + "/visit", json=second))["page"]["title"] == "Archiv 1921"
        handoff = plan(a, path, site.ROOT, "handoff")
        assert ok(a.post(path + "/visit", json=handoff))["handoff"] == site.ROOT
        assert offline == [site.ROOT, site.ROOT + "archiv"]
        assert ok(a.get(path))["steps"] == 3
        ok(a.delete(path))
        assert a.get(path).status_code == 404
        with db() as c:
            usage = c.all("SELECT * FROM usage WHERE model='browser'")
            audit = c.all("SELECT * FROM audit WHERE action LIKE 'browser.%'")
            assert len(usage) == 3 and all("_held" not in decode(row["counters"]) for row in usage)
            assert all(
                x not in str(usage + audit)
                for x in (site.HOST, "Anleger", "Meine Frage", preview["ticket"])
            )
            assert not c.all("SELECT * FROM resources WHERE kind='chat'")


def test_handoff_requires_explicit_same_session_resume_and_fresh_plan(offline):
    with start() as a:
        _, other = account(a)
        policy = allow(a)
        path = create(a)
        assert a.post(path + "/resume", json={}).status_code == 409
        read = plan(a, path)
        hand = plan(a, path, site.ROOT, "handoff")
        packet = ok(a.post(path + "/visit", json=hand))
        assert packet["session"]["paused"] and packet["session"]["steps"] == 1
        assert ok(a.get(path))["paused"]
        assert other.post(path + "/resume", json={}).status_code == 404
        assert a.post(path + "/resume", json={"cookies": "synthetisch"}).status_code == 422
        assert a.post(path + "/plan", json={"url": site.ROOT}).status_code == 409
        assert a.post(path + "/visit", json=read).status_code == 409
        ok(a.post(path + "/cancel", json={}))
        assert ok(a.get(path))["paused"]
        resumed = ok(a.post(path + "/resume", json={}))
        assert not resumed["paused"] and resumed["steps"] == 1
        assert a.post(path + "/visit", json=read).status_code == 409
        assert not offline
        ok(a.post(path + "/visit", json=plan(a, path)))
        assert offline == [site.ROOT]
        ok(a.post(path + "/visit", json=plan(a, path, site.ROOT, "handoff")))
        ok(a.put(TARGETS, json={"rev": policy["rev"], "hosts": []}))
        assert a.post(path + "/resume", json={}).status_code == 404
        assert offline == [site.ROOT]


def test_inert_text_is_bounded_and_sensitive_lines_are_omitted():
    raw = ("Seite 1\nPasswort: Beispielwert\nSeite 2\n" + "A" * 40000).encode()
    parsed = parse(raw, "text/plain", "utf-8", site.ROOT, [site.HOST])
    assert parsed["limited"] and "Beispielwert" not in str(parsed)
    assert [b["text"] for b in parsed["blocks"][:2]] == ["Seite 1", "Seite 2"]
    assert max(len(b["text"]) for b in parsed["blocks"]) == 4000


def test_targets_session_context_scope_and_exact_confirmation(offline):
    with start() as a:
        _, other = account(a)
        assert other.get(TARGETS).status_code == 403
        assert other.put(TARGETS, json={"rev": "", "hosts": [site.HOST]}).status_code == 403
        data = allow(a)
        assert a.put(TARGETS, json={"rev": "", "hosts": []}).status_code == 409
        assert a.post(SESSIONS, json={"local": True}).status_code == 403
        assert a.post(SESSIONS, json={"temporary": True}).status_code == 403
        user = ok(a.get("/api/boot"))["user"]
        with db(True) as c:
            me = principal(c, user["id"])
            pr = make(c, me, "project", "Lokal", local=True)
            chat = make(c, me, "chat", "Chat", project=pr["id"])
        assert a.post(SESSIONS, json={"chat": chat["id"], "project": pr["id"]}).status_code == 403
        path = create(a)
        ticket = plan(a, path)
        assert other.get(path).status_code == 404
        assert other.post(path + "/visit", json=ticket).status_code == 404
        assert a.post(path + "/visit", json={**ticket, "url": site.ROOT + "archiv"}).status_code == 409
        assert a.post(path + "/visit", json=ticket).status_code == 409
        for url in (
            "https://sub." + site.HOST,
            "http://" + site.HOST,
            "https://" + site.HOST + ":8443",
            "https://127.0.0.1/",
            "https://intranet.local/",
            "https://" + site.HOST + "/?password=wert",
            "https://" + site.HOST + "@other.example/",
            site.ROOT + "?token=beispiel",
        ):
            assert a.post(path + "/plan", json={"url": url}).status_code in (403, 422)
        ticket = plan(a, path)
        ok(a.post(path + "/cancel", json={}))
        assert a.post(path + "/visit", json=ticket).status_code == 409
        ticket = plan(a, path)
        ok(a.put(TARGETS, json={"rev": data["rev"], "hosts": []}))
        assert a.post(path + "/visit", json=ticket).status_code == 404
        assert not offline


def test_isolated_projects_refuse_external_sessions_and_cancel_pending_reads(offline):
    with start() as a:
        allow(a)
        uid = ok(a.get("/api/boot"))["user"]["id"]
        with db(True) as c:
            project = make(c, principal(c, uid), "project", "Intern")
        path = create(a, project=project["id"])
        pending = plan(a, path)
        with db(True) as c:
            c.run("UPDATE resources SET meta=? WHERE id=?", '{"isolated":true}', project["id"])
        response = a.post(path + "/visit", json=pending)
        assert response.status_code == 403 and "Nur Projektwissen" in response.text
        assert a.post(SESSIONS, json={"project": project["id"]}).status_code == 403
        assert not offline


def test_browser_errors_expiry_budget_and_temporary_data(offline):
    with start() as a:
        allow(a)
        path = create(a)
        sid = path.rsplit("/", 1)[1]
        user = ok(a.get("/api/boot"))["user"]
        ticket = plan(a, path, site.ROOT + "weiterleitung")
        assert a.post(path + "/visit", json=ticket).status_code == 502
        assert len(offline) == 1
        assert ok(a.get(path))["bytes"] == room.PER_PAGE
        ticket = plan(a, path)
        with db(True) as c:
            c.run("UPDATE accounts SET limits=? WHERE id=?", '{"toolSeconds":0}', user["id"])
        assert a.post(path + "/visit", json=ticket).status_code == 429
        with db(True) as c:
            c.run("UPDATE accounts SET limits='{}' WHERE id=?", user["id"])
        room._sessions[sid].steps = room.MAX_PAGES
        assert a.post(path + "/plan", json={"url": site.ROOT}).status_code == 429
        room._sessions[sid].expires = 0
        assert a.get(path).status_code == 410
        room.collect()
        assert sid not in room._sessions
        assert len(offline) == 1
        assert (
            parse(b"<script>literal</script>", "text/plain", "utf8", site.ROOT, [site.HOST])["blocks"][0][
                "kind"
            ]
            == "text"
        )


@pytest.mark.parametrize("event", ["cancel", "withdraw", "logout"])
def test_one_active_step_abort_and_revocation(offline, monkeypatch, event):
    entered, finish = Event(), Event()

    @asynccontextmanager
    async def delayed(*args, guard, **kwargs):
        guard()
        entered.set()
        for _ in range(500):
            if finish.is_set():
                break
            await asyncio.sleep(0.01)
        yield site.reply(site.PAGE)

    monkeypatch.setattr(room, "request", delayed)
    with start() as a, ThreadPoolExecutor(1) as pool:
        data = allow(a)
        path = create(a)
        ticket = plan(a, path)
        future = pool.submit(a.post, path + "/visit", json=ticket)
        try:
            assert entered.wait(4)
            assert a.post(path + "/visit", json=ticket).status_code == 409
            assert a.post(path + "/plan", json={"url": site.ROOT}).status_code == 409
            if event == "withdraw":
                ok(a.put(TARGETS, json={"rev": data["rev"], "hosts": []}))
            elif event == "logout":
                ok(a.post("/api/logout"))
            else:
                ok(a.post(path + "/cancel"))
        finally:
            finish.set()
        response = future.result(timeout=8)
        assert response.status_code in (401, 403, 409, 410) and "Anleger" not in response.text
        with db() as c:
            assert "_held" not in c.one("SELECT counters FROM usage WHERE model='browser'")["counters"]
