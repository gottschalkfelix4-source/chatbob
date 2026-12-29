from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

from server.db import db, migrate
from server.personal import Rule, next_dates, tick
from server.policy import grant, resource

from .helpers import account, ok, provider, start
from .test_chat import finish, question
from .test_chat import stream as stream  # noqa: PLC0414 - re-export the shared pytest fixture
from .test_documents import upload


def task(a, source=None):
    value = datetime.now(UTC) + timedelta(minutes=30)
    body = {
        "title": "Nur für Konto A",
        "schedule": {
            "start": value.replace(tzinfo=None).isoformat(timespec="minutes"),
            "zone": "UTC",
            "repeat": "daily",
        },
        "source": source,
    }
    plan = ok(a.post("/api/tasks/preview", json=body))
    assert len(plan["next"]) == 5
    assert a.put("/api/tasks/new", json=body).status_code == 428
    return ok(a.put("/api/tasks/new", json={**body, "preview": plan["preview"]}))


def test_T19():
    rule = Rule(start="2026-03-28T08:00", zone="Europe/Berlin", repeat="daily")
    results = next_dates(rule, 0, 3)
    assert results[1] - results[0] == 23 * 3600000
    assert all(datetime.fromtimestamp(v / 1000, ZoneInfo(rule.zone)).hour == 8 for v in results)
    rule.start = "2026-10-25T02:30"
    rule.fold = "first"
    first = next_dates(rule, 0, 1)[0]
    rule.fold = "second"
    assert next_dates(rule, 0, 1)[0] - first == 3600000
    rule.start = "2026-03-29T02:30"
    rule.gap = "next"
    assert datetime.fromtimestamp(next_dates(rule, 0, 1)[0] / 1000, ZoneInfo(rule.zone)).hour == 3
    a = start()
    _, b = account(a)
    uid, c = account(a, "Cleo")
    r = task(b)
    ok(b.post("/api/logout"))
    migrate()
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(tick, [r["next"] + 1] * 4))
    migrate()
    tick(r["next"] + 200)
    assert not ok(c.get("/api/notifications")) and not ok(a.get("/api/notifications"))
    with db() as cur:
        assert len(cur.all("SELECT * FROM runs")) == 1
        assert len(cur.all("SELECT * FROM notifications")) == 1
        assert cur.one("SELECT * FROM notifications")["owner"] != uid


def test_T20():
    a = start()
    uid, b = account(a)
    f = upload(a, "Kosten.xlsx")
    with db(True) as c:
        grant(c, resource(c, f["id"]), "user", uid, ["use"])
    r = task(b, f["id"])
    with db(True) as c:
        grant(c, resource(c, f["id"]), "user", uid, [])
    tick(r["next"] + 1)
    n = ok(b.get("/api/notifications"))
    assert len(n) == 1 and "Konto A" not in str(n) and not n[0]["source"]
    assert ok(b.get("/api/tasks"))[0]["state"] == "failed"


def test_T17_T18(stream):
    with start() as a:
        _, m = provider(a, "http://127.0.0.1:18581")
        _, b = account(a)
        ok(a.patch("/api/profile", json={"memoryMode": "explicit", "useMemory": True}))
        mem = ok(a.put("/api/memory/new", json={"text": "Beträge in Euro"}))
        assert not ok(b.get("/api/memory"))
        assert a.put("/api/memory/new", json={"text": "Mein Passwort ist 123"}).status_code == 422

        def ask(text="Was kostet ein Server?", **opts):
            r = ok(a.post("/api/send", json=question(m, text, **opts)))
            assert finish(a, r)[0]["state"] == "done"
            return stream[-1][0]["content"]

        assert "Euro" in ask()
        assert "Euro" not in ask(temporary=True)
        assert len(ok(a.get("/api/items?kind=chat"))["items"]) == 1
        pr = ok(a.post("/api/items", json={"kind": "project", "name": "Beta"}))
        assert "Euro" not in ask(project=pr["id"])
        ok(a.put("/api/memory/" + mem["id"], json={"text": "Beträge in Dollar"}))
        updated = ask()
        assert "Dollar" in updated and "Euro" not in updated
        assert "Dollar" not in ask("Test")
        ok(a.delete("/api/memory/" + mem["id"]))
        forgotten = ask()
        assert not ok(a.get("/api/memory")) and "Dollar" not in forgotten and "Euro" not in forgotten
