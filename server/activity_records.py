"""Confirmed personal activity export. No group transcript, source body or service data."""

from fastapi import HTTPException, Response

from . import memory, monitor
from .auth import live_browser
from .db import check, db, encode, now
from .policy import require
from .task_delivery import task_project
from .tasks import visible_notifications


def approved(c, p, body):
    person = live_browser(c, p)
    person.need("export")
    person.recent()
    check(set(body) == {"owner", "confirm"} and body["confirm"] is True, "Datenexport bestätigen", 422)
    check(person.id == body["owner"], "Konto gewechselt", 409)
    return person


def task_records(c, p):
    access = {}

    def allowed(project, file):
        if any(k is not None and (not isinstance(k, str) or not k) for k in (project, file)):
            return False
        key = (project, file)
        if key not in access:
            try:
                task_project(c, p, project, file)
                if file:
                    doc = require(c, p, file, "file", "download")
                    check(not doc["expires"])
            except HTTPException:
                access[key] = False
            else:
                access[key] = True
        return access[key]

    rows = []
    eligible_notices = set()
    for task in c.execute(
        "SELECT id,title,rev,schedule,source FROM tasks WHERE owner=? ORDER BY created", (p.id,)
    ):
        schedule = monitor.properties(task["schedule"])
        project = schedule.get("project")
        if not schedule or not allowed(project, task["source"]):
            continue
        row = {"title": task["title"], "revision": task["rev"], "runs": []}
        rows.append(row)
        for run in c.execute(
            """SELECT r.due,r.executed,r.rev,r.state,r.detail,v.snapshot
                FROM runs r LEFT JOIN task_versions v ON v.task=r.task AND v.rev=r.rev
                WHERE r.task=? ORDER BY r.due""",
            (task["id"],),
        ):
            previous = run.pop("snapshot")
            if previous is not None:
                snapshot = monitor.properties(previous)
                rule = snapshot.get("schedule")
                if (
                    not isinstance(rule, dict)
                    or not rule
                    or rule.get("project") != project
                    or "source" not in snapshot
                    or not allowed(project, snapshot["source"])
                ):
                    continue
            elif run["rev"] != task["rev"]:
                # An old run without its historical scope cannot be safely attributed.
                continue
            if run["state"] not in ("done", "skipped", "failed", "baseline", "unchanged"):
                continue
            notification = monitor.properties(run.pop("detail")).get("notification")
            if isinstance(notification, str):
                eligible_notices.add((task["id"], run["executed"], notification))
            row["runs"].append(run)
    notices = []
    for note in visible_notifications(c, p):
        if note["task"] is not None and (note["task"], note["created"], note["id"]) not in eligible_notices:
            continue
        if allowed((note.get("project") or {}).get("id"), note["source"]):
            notices.append({"created": note["created"], "read": note["read"]})
    return {"tasks": rows, "notifications": notices}


def download(body, p):
    with db() as c:
        person = approved(c, p, body)
        stamp = now()
        _, entries, _, _ = monitor.usage(c, 0, {}, {}, by="day", until=stamp, owner=person.id)
    data = {
        "format": "chatbob-activity/1",
        "created": stamp,
        "usage": [
            {"dayUTC": row["key"], **{k: v for k, v in row.items() if k not in ("model", "key")}}
            for row in entries
        ],
    }
    # Re-check after computing account totals. Keep the final authority and data
    # snapshot together. No reusable download link or credentials reach the file.
    with db(True) as c:
        person = approved(c, p, body)
        if "memory" in person.rights:
            fields = ("created", "updated", "used", "expires", "local", "paused", "status")
            data["memory"] = [
                {k: item[k] for k in fields}
                for item in map(memory.public_entry, memory.entries(c, person.id))
                if not item["source"] or item["sourceAvailable"]
            ]
        if "tasks" in person.rights:
            data.update(task_records(c, person))
        payload = encode(data).encode()
        check(len(payload) <= 32 * 1024**2, "Aktivitätsexport zu groß", 413)
        approved(c, p, body)
        c.audit(person.id, "profile.activity")
    return Response(
        payload,
        media_type="application/json",
        headers={"Content-Disposition": "attachment; filename=Chatbob-activity.json"},
    )
