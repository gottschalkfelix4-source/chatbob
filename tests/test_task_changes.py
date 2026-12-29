"""Appointment replacements and version watches. Synthetic accounts and an offline clock."""

from concurrent.futures import ThreadPoolExecutor

import pytest

from server import tasks
from server.db import db, migrate
from server.policy import grant, resource

from .helpers import account, ok, start
from .test_task_recovery import ZONE, local
from .test_tasks import action, draft, edit, notes, save, source, state


@pytest.fixture
def owner(monkeypatch):
    client = start()
    monkeypatch.setattr(tasks, "now", lambda: local("2027-01-03T08:30"))
    return client


def appointment(a, row, wall, **opts):
    uid = ok(a.get("/api/boot"))["user"]["id"]
    path = "/api/tasks/" + row["id"] + "/move/"
    body = {"owner": uid, "rev": row["rev"], "start": wall, **opts}
    return path, body


def reschedule(a, row, wall, **opts):
    path, body = appointment(a, row, wall, **opts)
    result = ok(a.post(path + "preview", json=body))
    assert state(a)["next"] == row["next"]
    ok(a.post(path + "confirm", json={**body, "preview": result["preview"]}))
    return result


def revise(a, row, **updates):
    return save(a, {**{k: row[k] for k in ("title", "source", "id", "rev", "schedule")}, **updates})


def test_T19_earlier_replacement_skips_original_slot_even_after_edit_pause_and_restart(owner):
    a = owner
    row = save(a, draft(zone=ZONE, start="2027-01-08T09:00", repeat="weekly", weekdays=[4]))
    first = reschedule(a, row, "2027-01-07T17:00")
    second = reschedule(a, state(a), "2027-01-06T15:00")
    assert first["following"] == second["following"] == local("2027-01-15T09:00")
    assert second["move"]["slot"] == row["next"]
    assert second["move"]["from"] == first["move"]["at"]
    ok(action(a, state(a), "pause"))
    changed = revise(a, state(a), title="Neuer Titel")
    assert changed["state"] == "paused" and changed["next"] is None
    ok(action(a, state(a), "resume"))
    changed = revise(a, state(a), title="Abschluss")
    assert changed["next"] == local("2027-01-06T15:00")
    migrate()
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(tasks.tick, [changed["next"]] * 4))
    tasks.tick(row["next"])
    assert [n["text"] for n in notes(a)] == ["Abschluss"]
    assert state(a)["next"] == first["following"]
    tasks.tick(first["following"])
    assert len(notes(a)) == 2


def test_T19_single_replacement_updates_calendar_and_one_off_snooze_never_runs_twice(owner):
    a = owner
    row = save(a, draft(zone=ZONE, start="2027-01-08T09:00", repeat="once"))
    result = reschedule(a, row, "2027-01-05T16:30")
    assert result["following"] is None
    assert state(a)["schedule"]["start"] == "2027-01-05T16:30"
    ok(action(a, state(a), "snooze", minutes=10))
    tasks.tick(local("2027-01-03T08:40"))
    tasks.tick(row["next"])
    assert len(notes(a)) == 1
    assert state(a)["state"] == "done"


@pytest.mark.parametrize("ran", [True, False])
def test_T19_paused_earlier_replacement_never_revives_old_slot(owner, monkeypatch, ran):
    a = owner
    row = save(a, draft(zone=ZONE, start="2027-01-08T09:00", repeat="weekly", weekdays=[4]))
    plan = reschedule(a, row, "2027-01-06T15:00")
    if ran:
        tasks.tick(plan["move"]["at"])
    ok(action(a, state(a), "pause"))
    monkeypatch.setattr(tasks, "now", lambda: local("2027-01-07T08:30"))
    revise(a, state(a), title="Namenskorrektur")
    ok(action(a, state(a), "resume"))
    assert state(a)["next"] == plan["following"]
    tasks.tick(row["next"])
    assert len(notes(a)) == int(ran)


def test_T19_moving_past_consecutive_slot_exceptions_and_time_changes(owner):
    a = owner
    row = save(a, draft(zone=ZONE, start="2027-01-05T09:00", exceptDates=["2027-01-04"]))
    for date in ("2027-01-03T08:30", "2027-01-04T13:00", "2027-01-06T09:00", "2027-01-35T09:00"):
        path, body = appointment(a, row, date)
        assert a.post(path + "preview", json=body).status_code == 422
    assert state(a)["rev"] == 1
    revise(a, state(a), schedule={**state(a)["schedule"], "repeat": "once"})
    row = state(a)
    for date, error in (("2027-03-28T02:30", "existiert nicht"), ("2027-10-31T02:30", "doppeldeutig")):
        path, body = appointment(a, row, date)
        invalid = a.post(path + "preview", json=body)
        assert invalid.status_code == 422 and error in invalid.text
    result = reschedule(a, row, "2027-10-31T02:30", fold="second")
    assert result["move"]["at"] == local("2027-10-31T02:30") + 3600000


def test_T19_oneoff_can_move_later_twice_without_creating_a_second_appointment(owner):
    a = owner
    row = save(a, draft(zone=ZONE, start="2027-01-05T09:00", repeat="once"))
    first = reschedule(a, row, "2027-01-06T09:00")
    second = reschedule(a, state(a), "2027-01-06T15:00")
    assert first["following"] is second["following"] is None
    tasks.tick(row["next"])
    tasks.tick(first["move"]["at"])
    assert not notes(a)
    tasks.tick(second["move"]["at"])
    assert len(notes(a)) == 1
    assert state(a)["state"] == "done"


@pytest.mark.parametrize("changed", [False, True])
def test_T20_oneoff_checks_saved_source_even_if_the_date_was_moved(owner, changed):
    a = owner
    file = source(a)
    schedule = {"zone": ZONE, "start": "2027-01-05T09:00", "repeat": "once", "changesOnly": True}
    assert a.post("/api/tasks/preview", json=draft(**schedule)).status_code == 422
    row = save(a, draft(file["id"], **schedule))
    if changed:
        edit(a, file, "Vor der einmaligen Prüfung")
    plan = reschedule(a, row, "2027-01-05T10:00")
    tasks.tick(row["next"])
    assert not notes(a)
    migrate()
    tasks.tick(plan["move"]["at"])
    tasks.tick(plan["move"]["at"] + 60000)
    task = state(a)
    assert task["state"] == "done" and task["next"] is None
    assert [r["state"] for r in task["runs"]] == ["done" if changed else "unchanged"]
    assert [n["sourceRev"] for n in notes(a)] == ([2] if changed else [])


def test_T20_preview_checks_owner_file_revision_new_content_and_revocation(owner):
    a = owner
    uid, b = account(a)
    file = source(a)
    with db(True) as c:
        grant(c, resource(c, file["id"]), "user", uid, ["use"])
    row = save(b, draft(file["id"], zone=ZONE, start="2027-01-08T09:00", changesOnly=True))
    path, body = appointment(b, row, "2027-01-08T14:00")
    preview = ok(b.post(path + "preview", json=body))
    payload = {**body, "preview": preview["preview"]}
    assert a.post(path + "confirm", json=payload).status_code == 403
    assert b.post(path + "confirm", json={**payload, "start": "2027-01-08T15:00"}).status_code == 428
    edit(a, file, "Noch vor dem ersten Termin geändert")
    assert b.post(path + "confirm", json=payload).status_code == 428
    fresh = ok(b.post(path + "preview", json=body))
    revised = {**payload, "preview": fresh["preview"]}
    ok(b.post(path + "confirm", json=revised))
    assert b.post(path + "confirm", json=revised).status_code == 409
    revise(b, state(b), title="Beobachtung umbenannt")
    tasks.tick(fresh["move"]["at"])
    assert [n["sourceRev"] for n in notes(b)] == [2]
    path, body = appointment(b, state(b), "2027-01-09T14:00")
    changed = ok(b.post(path + "preview", json=body))
    with db(True) as c:
        grant(c, resource(c, file["id"]), "user", uid, [])
    assert b.post(path + "confirm", json={**body, "preview": changed["preview"]}).status_code in (403, 404)
    tasks.tick(state(b)["next"])
    assert state(b)["state"] == "failed"
    assert all(not n.get("file") and not n.get("source") for n in notes(b))
    assert not notes(a)


def test_T19_preview_expires_when_worker_claims_handed_off_slot_without_edit(owner):
    a = owner
    row = save(a, draft(zone=ZONE, start="2027-01-08T09:00"))
    path, body = appointment(a, row, "2027-01-08T14:00")
    token = ok(a.post(path + "preview", json=body))["preview"]
    tasks.tick(row["next"])
    assert state(a)["rev"] == row["rev"]
    assert a.post(path + "confirm", json={**body, "preview": token}).status_code == 428
    assert state(a)["next"] == local("2027-01-09T09:00")


def test_T20_picker_is_bound_to_owner_and_refuses_view_only_or_expired_files(owner):
    a = owner
    aid = ok(a.get("/api/boot"))["user"]["id"]
    uid, b = account(a)
    visible = source(a)
    view_only = ok(a.post("/api/files", files={"file": ("NurLesen.txt", b"Lesen")}))
    with db(True) as c:
        grant(c, resource(c, visible["id"]), "user", uid, ["use"])
        grant(c, resource(c, view_only["id"]), "user", uid, ["view"])
    assert b.get("/api/tasks/sources?owner=" + aid).status_code == 403
    url = "/api/tasks/sources?owner=" + uid
    allowed = ok(b.get(url))
    assert [f["id"] for f in allowed["items"]] == [visible["id"]]
    assert set(allowed["items"][0]) == {"id", "name", "rev", "updated", "local", "project"}
    assert b.get(url + "&offset=-1").status_code == 422
    with db(True) as c:
        grant(c, resource(c, visible["id"]), "user", uid, [])
    assert ok(b.get(url)) == {"items": [], "offset": None}


def test_T19_paused_edit_preserves_watch_pending_content_and_exceptions(owner):
    a = owner
    file = source(a)
    saved = save(a, draft(file["id"], zone=ZONE, start="2027-01-08T09:00", changesOnly=True))
    edit(a, file, "Vor erster Bearbeitung")
    ok(action(a, saved, "pause"))
    changed = revise(a, state(a), title="Namensänderung")
    assert changed["state"] == "paused"
    tasks.tick(saved["next"])
    assert not notes(a)
    ok(action(a, changed, "resume"))
    tasks.tick(saved["next"])
    assert [n["sourceRev"] for n in notes(a)] == [2]
    tasks.tick(state(a)["next"])
    assert state(a)["runs"][0]["state"] == "unchanged" and len(notes(a)) == 1
