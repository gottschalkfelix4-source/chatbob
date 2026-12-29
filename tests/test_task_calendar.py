"""Calendar edge cases with a temporary workspace. No remote services."""

from datetime import datetime
from zoneinfo import ZoneInfo

import pytest
from fastapi import HTTPException

from server import tasks
from server.tasks import Rule, next_dates

from .helpers import ok, start


def wall(values):
    return [
        datetime.fromtimestamp(v / 1000, ZoneInfo("Europe/Berlin")).isoformat(timespec="minutes")
        for v in values
    ]


def test_month_end_including_leap_day_exceptions_and_interval():
    rule = Rule(
        start="2028-01-15T08:30",
        zone="Europe/Berlin",
        repeat="monthly",
        monthDay=-1,
        until="2028-05-31T23:59",
        exceptDates=["2028-04-30"],
    )
    assert wall(next_dates(rule, 0)) == [
        "2028-01-31T08:30+01:00",
        "2028-02-29T08:30+01:00",
        "2028-03-31T08:30+02:00",
        "2028-05-31T08:30+02:00",
    ]
    rule.interval = 2
    assert len(next_dates(rule, 0)) == 3
    rule.interval = 1
    rule.monthDay = 31
    assert len(next_dates(rule, 0)) == 3
    rule.monthDay = 15
    assert len(next_dates(rule, 0)) == 5


def test_spring_gap_cannot_move_a_run_past_the_end():
    rule = Rule(
        start="2026-03-29T02:30",
        zone="Europe/Berlin",
        gap="next",
        until="2026-03-29T03:00",
    )
    assert next_dates(rule, 0) == []
    rule.until = "2026-03-29T03:30"
    assert wall(next_dates(rule, 0)) == ["2026-03-29T03:30+02:00"]


def test_weekday_range_matches_preview_across_exceptions_and_end():
    rule = Rule(
        start="2026-04-01T08:00",
        zone="Europe/Berlin",
        repeat="weekly",
        weekdays=list(range(5)),
        until="2026-04-08T08:00",
        exceptDates=["2026-04-03", "2026-04-06"],
    )
    assert wall(next_dates(rule, 0)) == [
        "2026-04-01T08:00+02:00",
        "2026-04-02T08:00+02:00",
        "2026-04-07T08:00+02:00",
        "2026-04-08T08:00+02:00",
    ]


@pytest.mark.parametrize(
    ("repeat", "day"), [("event", -1), ("once", 1), ("weekly", 31), ("monthly", 0), ("monthly", 32)]
)
def test_invalid_monthly_combinations_are_rejected(repeat, day):
    with pytest.raises((HTTPException, ValueError)):
        next_dates(Rule(start="2028-01-01T08:30", zone="UTC", repeat=repeat, monthDay=day), 0)


def test_preview_is_bound_to_monthly_rule_and_first_real_run(monkeypatch):
    client = start()
    monkeypatch.setattr(
        tasks, "now", lambda: int(datetime(2036, 1, 1, tzinfo=ZoneInfo("UTC")).timestamp() * 1000)
    )
    rule = {"start": "2036-01-22T09:00", "zone": "Europe/Berlin", "repeat": "monthly", "monthDay": -1}
    body = {"title": "Monatsabschluss", "schedule": rule}
    plan = ok(client.post("/api/tasks/preview", json=body))
    assert wall(plan["next"][:2]) == ["2036-01-31T09:00+01:00", "2036-02-29T09:00+01:00"]
    body["preview"] = plan["preview"]
    changed = {**body, "schedule": {**rule, "monthDay": 31}}
    assert client.put("/api/tasks/new", json=changed).status_code in (403, 409, 428)
    saved = ok(client.put("/api/tasks/new", json=body))
    assert saved["next"] == plan["next"][0]
    monkeypatch.setattr(tasks, "now", lambda: plan["next"][0] + 1000)
    tasks.tick()
    assert ok(client.get("/api/tasks"))[0]["next"] == plan["next"][1]
