"""T06, T19, T20. Local SQLite, synthetic channels, no messages leave the process."""

import asyncio
from datetime import datetime
from zoneinfo import ZoneInfo

from server import task_delivery, tasks
from server.db import db, decode, encode, migrate
from server.policy import grant, resource
from server.quotas import consumption

from .helpers import account, ok, start
from .test_tasks import action, draft, mail_config, notes, save, source, state, verify_mail
from .test_tasks import transport as transport  # noqa: PLC0414

ZONE = "Europe/Berlin"


def local(wall):
    return int(datetime.fromisoformat(wall).replace(tzinfo=ZoneInfo(ZONE)).timestamp() * 1000)


def clock(a, **rule):
    return a.post("/api/tasks/preview", json=draft(start="2027-01-02T02:30", zone=ZONE, **rule))


def test_T19_preview_resolves_only_relevant_time_changes_before_saving(monkeypatch):
    a = start()
    monkeypatch.setattr(tasks, "now", lambda: local("2027-01-01T10:00"))
    # Well beyond the five displayed days, the first gap still needs a decision.
    missing = clock(a)
    assert missing.status_code == 422 and "2027-03-28 02:30" in missing.text
    repeated = clock(a, gap="skip")
    assert repeated.status_code == 422 and "2027-10-31 02:30" in repeated.text
    assert len(ok(clock(a, exceptDates=["2027-03-28", "2027-10-31"]))["next"]) == 5
    assert len(ok(clock(a, repeat="weekly", weekdays=[0]))["next"]) == 5
    assert ok(clock(a, until="2027-03-20T23:59"))["next"]
    schedule = draft(start="2027-03-27T02:30", zone=ZONE, gap="next", fold="first")
    result = ok(a.post("/api/tasks/preview", json=schedule))
    assert result["clock"] == [
        {"wall": "2027-03-28T02:30", "policy": "next", "at": local("2027-03-28T03:30")}
    ]
    assert result["next"][1] == local("2027-03-28T03:30")
    schedule["schedule"]["gap"] = "skip"
    result = ok(a.post("/api/tasks/preview", json=schedule))
    assert result["clock"][0]["policy"] == "skip"
    assert result["next"][1] == local("2027-03-29T02:30")
    schedule["schedule"].update(start="2027-10-30T02:30", fold="first")
    first = ok(a.post("/api/tasks/preview", json=schedule))
    schedule["schedule"]["fold"] = "second"
    second = ok(a.post("/api/tasks/preview", json=schedule))
    assert second["next"][1] - first["next"][1] == 3600000
    assert second["clock"][0]["policy"] == "second"


def test_T19_shifted_slots_remain_in_real_order_with_single_next_queries():
    rule = tasks.Rule(start="2027-03-28T02:50", zone=ZONE, repeat="minutes", interval=40, gap="next")
    after = local("2027-03-28T01:00")
    ordered = tasks.next_dates(rule, after)
    assert ordered[:3] == [local("2027-03-28T03:30"), local("2027-03-28T03:50"), local("2027-03-28T04:10")]
    actual = []
    for _ in ordered:
        after = tasks.next_dates(rule, after, 1)[0]
        actual.append(after)
    assert ordered == actual
    rule.interval = 20
    first = tasks.next_dates(rule, local("2027-03-28T01:00"))
    assert first == sorted(set(first)) and len(first) == 5


def test_T19_legacy_unresolved_clock_does_not_cancel_current_run_or_retry_after_restart(monkeypatch):
    a = start()
    monkeypatch.setattr(tasks, "now", lambda: local("2027-02-01T10:00"))
    item = save(a, draft(zone=ZONE, start="2027-03-27T02:30", gap="next", fold="first"))
    with db(True) as c:
        c.run("UPDATE tasks SET schedule=json_set(schedule,'$.gap','ask') WHERE id=?", item["id"])
    tasks.tick(item["next"])
    migrate()
    tasks.tick(item["next"] + 1)
    result = state(a)
    assert result["state"] == "paused" and result["next"] is None
    (run,) = result["runs"]
    assert run["state"] == "done" and "2027-03-28" in run["detail"]["timeChoice"]
    (notice,) = notes(a)
    assert "Privater Termin" in notice["text"] and "Pausiert" in notice["text"]


def test_T19_postpone_follows_end_and_exception_dates_in_schedule_zone(monkeypatch):
    a = start()
    monkeypatch.setattr(tasks, "now", lambda: local("2027-09-11T23:56"))
    item = save(
        a, draft(zone=ZONE, start="2027-09-11T23:59", until="2027-09-13T23:59", exceptDates=["2027-09-12"])
    )
    denied = action(a, item, "snooze", minutes=10)
    assert denied.status_code == 422 and "Ausnahme" in denied.text
    denied = action(a, item, "snooze", minutes=3000)
    assert denied.status_code == 422 and "Ende" in denied.text
    assert state(a)["next"] == item["next"] and state(a)["rev"] == 1
    ok(action(a, item, "snooze", minutes=1446))
    assert state(a)["next"] == local("2027-09-13T00:02")


def test_T06_session_switch_stale_ui_cannot_read_or_change_second_account():
    a = start()
    aid = ok(a.get("/api/boot"))["user"]["id"]
    bid, b = account(a)
    first = save(a, draft())
    second = save(b, draft(title="Nur B"))
    tasks.tick(max(first["next"], second["next"]))
    assert len(notes(a)) == len(notes(b)) == 1
    stale = "?owner=" + aid
    for route in ["tasks", "notifications", "notifications/feed", "notifications/count", "task-channels"]:
        assert b.get("/api/" + route + stale).status_code == 403
    assert b.post("/api/notifications/read" + stale, json={"id": "all"}).status_code == 403
    assert b.post("/api/tasks/preview", json={**draft(), "owner": aid}).status_code == 403
    assert b.delete("/api/tasks/" + second["id"] + stale).status_code == 403
    assert b.post("/api/tasks/" + second["id"] + "/pause" + stale, json={"rev": 1}).status_code == 403
    assert (
        b.post(
            "/api/task-channels/challenge" + stale, json={"kind": "email", "revision": 0, "consent": True}
        ).status_code
        == 403
    )
    assert ok(b.get("/api/notifications/count?owner=" + bid))["unread"] == 1
    assert ok(b.get("/api/notifications/feed"))["items"][0]["text"] == "Nur B"
    assert b.post("/api/notifications/read", json={"id": notes(a)[0]["id"]}).status_code == 404
    assert state(b)["state"] == "active"
    assert notes(a)[0]["read"] is None


def test_T06_pages_have_stable_cursors_even_with_same_timestamp_and_old_runs():
    a = start()
    _, b = account(a)
    item = save(a, draft())
    with db(True) as c:
        uid = c.one("SELECT owner FROM tasks WHERE id=?", item["id"])["owner"]
        for index in range(107):
            stamp = item["next"] + index // 3
            nid = f"notice-{index:03d}"
            c.run(
                "INSERT INTO notifications VALUES(?,?,?,?,?,NULL,NULL)",
                nid,
                uid,
                item["id"],
                "Privat",
                stamp,
            )
            c.run(
                "INSERT INTO runs VALUES(?,?,?,?,?,?)",
                item["id"],
                index + 10,
                1,
                stamp,
                "done",
                encode({"notification": nid}),
            )
    root = "/api/notifications/"
    assert len(notes(a)) == 100 and ok(a.get(root + "count"))["unread"] == 107
    found = []
    path = root + "feed"
    while True:
        response = ok(a.get(path))
        found.extend(x["id"] for x in response["items"])
        if not response["older"]:
            break
        path = root + "feed?before=" + response["older"]
        assert b.get(path).status_code == 409
    assert len(found) == len(set(found)) == 107
    assert all(r["due"] != 10 for r in state(a)["runs"])
    path = "/api/tasks/" + item["id"] + "/runs/10"
    assert ok(a.get(path))["detail"]["notification"] == "notice-000"
    assert b.get(path).status_code == 404
    ok(a.post(root + "read", json={"id": "all"}))
    assert ok(a.get(root + "count"))["unread"] == 0
    ok(a.post(root + "read", json={"id": "notice-000", "read": False}))
    (notice,) = ok(a.get(root + "feed?unread=true"))["items"]
    assert notice["id"] == "notice-000" and notice["due"] == 10


def test_T20_click_on_an_old_file_notice_rechecks_current_grant():
    a = start()
    uid, b = account(a)
    f = source(a)
    with db(True) as c:
        grant(c, resource(c, f["id"]), "user", uid, ["use"])
    item = save(b, draft(f["id"]))
    tasks.tick(item["next"])
    n = ok(b.get("/api/notifications/feed"))["items"][0]
    assert n["file"]["rev"] == 1 and n["sourceRev"] == 1
    with db(True) as c:
        grant(c, resource(c, f["id"]), "user", uid, [])
    result = ok(b.post("/api/notifications/read", json={"id": n["id"]}))["item"]
    assert result["text"] == "Datei nicht mehr verfügbar" and result["source"] is None
    assert "file" not in result and "sourceRev" not in result
    assert "sourceRev" not in state(b)["runs"][0]["detail"]


def test_T19_channel_slot_survives_until_handoff_and_releases_without_retry(transport, monkeypatch):
    a = start()
    mail_config(a)
    destination = verify_mail(a, transport)
    item = save(a, draft(channel="email", destination=destination))
    tasks.tick(item["next"])
    uid = ok(a.get("/api/boot"))["user"]["id"]
    calls = []

    async def stalled(prepared, kind, guard):
        guard()
        with db() as c:
            calls.append(consumption(c, {"owner": uid}, {})["reserved"]["concurrent"])
        raise TimeoutError

    monkeypatch.setattr(task_delivery, "deliver", stalled)
    assert asyncio.run(task_delivery.dispatch_once())
    assert calls == [1]
    with db() as c:
        assert consumption(c, {"owner": uid}, {})["reserved"] == {}
        assert all("_held" not in decode(row["counters"]) for row in c.all("SELECT counters FROM usage"))
    migrate()
    assert not asyncio.run(task_delivery.dispatch_once())
    assert state(a)["runs"][0]["delivery"]["state"] == "unknown"


def test_T19_no_catchup_or_queued_handoff_on_explicitly_excluded_day(monkeypatch, transport):
    a = start()
    monkeypatch.setattr(tasks, "now", lambda: local("2027-02-01T10:00"))
    mail_config(a)
    destination = verify_mail(a, transport)
    rule = {"zone": ZONE, "start": "2027-03-26T08:30", "exceptDates": ["2027-03-27"]}
    mail = save(a, draft(**rule, channel="email", destination=destination))
    tasks.tick(mail["next"])
    missed = save(a, draft(**rule))
    excluded = local("2027-03-27T01:00")
    tasks.tick(excluded)
    monkeypatch.setattr(task_delivery, "now", lambda: excluded)
    assert asyncio.run(task_delivery.dispatch_once())
    assert len(transport.sent) == 1  # only the simulated verification code
    result = {r["id"]: r for r in ok(a.get("/api/tasks"))}
    assert result[mail["id"]]["runs"][0]["delivery"]["state"] == "failed"
    assert result[missed["id"]]["runs"][0]["state"] == "skipped"
    assert all(r["next"] == local("2027-03-28T08:30") for r in result.values())
    assert len(notes(a)) == 1


def test_T19_skipped_late_check_does_not_consume_a_content_change():
    from .test_tasks import edit

    a = start()
    f = source(a)
    item = save(a, draft(f["id"], changesOnly=True, missed="skip"))
    tasks.tick(item["next"])
    assert state(a)["runs"][0]["state"] == "baseline"
    edit(a, f, "Eine spätere Änderung")
    tasks.tick(state(a)["next"] + 121000)
    assert state(a)["runs"][0]["state"] == "skipped" and not notes(a)
    tasks.tick(state(a)["next"])
    assert notes(a)[0]["sourceRev"] == 2


def test_T19_shift_beyond_end_is_explained_as_skipped():
    rule = tasks.Rule(
        start="2027-03-27T02:30", zone=ZONE, repeat="daily", gap="next", until="2027-03-28T03:00"
    )
    clock = []
    assert tasks.next_dates(rule, local("2027-03-26T23:59"), decisions=clock) == [local("2027-03-27T02:30")]
    assert clock == [{"wall": "2027-03-28T02:30", "policy": "skip", "at": None}]
