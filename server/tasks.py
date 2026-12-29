from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from cryptography.fernet import InvalidToken
from dateutil import rrule
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .auth import User
from .db import check, cipher, db, decode, digest, encode, ident, now, valid
from .policy import current, policy_local, principal, require
from .task_delivery import router as delivery_router

router = APIRouter(prefix="")
router.include_router(delivery_router)


class Rule(BaseModel):
    model_config = ConfigDict(extra="forbid")
    start: str = Field(max_length=45)
    zone: str = Field(max_length=100)
    repeat: Literal["once", "daily", "weekly", "monthly", "hourly", "minutes", "event"] = "once"
    interval: int = Field(default=1, ge=1, le=5000)
    weekdays: list[int] = Field(default=[], max_length=7)
    # None preserves the start day for previously stored monthly rules.
    monthDay: int | None = Field(default=None, ge=-1, le=31, strict=True)
    until: str | None = Field(default=None, max_length=45)
    exceptDates: list[str] = Field(default=[], max_length=150)
    fold: Literal["first", "second", "ask"] = "ask"
    gap: Literal["skip", "next", "ask"] = "ask"
    missed: Literal["once", "skip"] = "once"
    changesOnly: bool = False
    channel: Literal["internal", "email", "push"] = "internal"
    destination: str | None = Field(default=None, max_length=64)
    local: bool = False


def localized(value, zone, fold, gap):
    """Validate wall clock, including repeated or nonexistent DST times."""
    fits = []
    for f in (0, 1):
        option = value.replace(tzinfo=zone, fold=f)
        if datetime.fromtimestamp(option.timestamp(), zone).replace(tzinfo=None) == value and (
            not fits or option.timestamp() != fits[0].timestamp()
        ):
            fits.append(option)
    if not fits:
        check(
            gap != "ask", "Zeit existiert nicht · für Sommerzeit Überspringen oder Verschieben wählen", 422
        )
        if gap == "skip":
            return None
        return datetime.fromtimestamp(value.replace(tzinfo=zone, fold=0).timestamp(), zone)
    if len(fits) > 1:
        check(fold != "ask", "Zeit ist doppeldeutig · erste oder zweite Uhrzeit wählen", 422)
    return fits[-1] if fold == "second" else fits[0]


def interval_dates(start, step, end, exceptions):
    """Skip each excluded calendar day in one step even for minutely schedules."""
    dt = start
    limit = end or datetime(2200, 12, 31, 23, 59, 59)
    while dt <= limit:
        if dt.date().isoformat() in exceptions:
            midnight = (dt + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
            dt += ((midnight - dt + step - timedelta(microseconds=1)) // step) * step
            continue
        yield dt
        dt += step


def next_dates(rule, after, count=5):
    try:
        zone = ZoneInfo(rule.zone)
        start = datetime.fromisoformat(rule.start)
        end = datetime.fromisoformat(rule.until) if rule.until else None
        check(
            not start.tzinfo
            and 2000 <= start.year <= 2200
            and (not end or not end.tzinfo and end >= start and end.year <= 2200),
            "Lokale Start- und Endzeit prüfen",
            422,
        )
        check(
            all(date.fromisoformat(x).isoformat() == x for x in rule.exceptDates),
            "Ausnahmen als JJJJ-MM-TT angeben",
            422,
        )
    except (ValueError, ZoneInfoNotFoundError, OverflowError, OSError):
        raise HTTPException(422, "Datum oder Zeitzone prüfen") from None
    check(
        len(rule.exceptDates) <= 150
        and len(rule.weekdays) <= 7
        and all(0 <= w <= 6 for w in rule.weekdays),
        "Wochentage oder Ausnahmen prüfen",
        422,
    )
    check(
        rule.monthDay is None or rule.repeat == "monthly" and rule.monthDay != 0,
        "Monatstag zwischen 1 und 31 oder Monatsende wählen",
        422,
    )
    if rule.repeat == "event":
        check(localized(start, zone, rule.fold, rule.gap) is not None, "Gültigen Beginn wählen", 422)
        if end:
            fin = localized(end, zone, rule.fold, rule.gap)
            check(fin and fin.timestamp() * 1000 > after, "Ende liegt in der Vergangenheit", 422)
        return []
    exceptions = set(rule.exceptDates)
    if rule.repeat == "once":
        it = [start]
    else:
        freq = {
            "daily": rrule.DAILY,
            "weekly": rrule.WEEKLY,
            "monthly": rrule.MONTHLY,
            "hourly": rrule.HOURLY,
            "minutes": rrule.MINUTELY,
        }[rule.repeat]
        local_after = datetime.fromtimestamp(after / 1000, zone).replace(tzinfo=None)
        if freq in (rrule.HOURLY, rrule.MINUTELY):
            step = timedelta(minutes=rule.interval * (60 if freq == rrule.HOURLY else 1))
            start += max(0, (local_after - start - timedelta(hours=3)) // step) * step
        elif freq == rrule.DAILY:
            start += timedelta(days=max(0, (local_after - start).days // rule.interval - 1) * rule.interval)
        elif freq == rrule.WEEKLY:
            start += timedelta(
                weeks=max(0, (local_after - start).days // (7 * rule.interval) - 1) * rule.interval
            )
        if freq in (rrule.HOURLY, rrule.MINUTELY):
            it = interval_dates(start, step, end, exceptions)
        else:
            it = rrule.rrule(
                freq,
                interval=rule.interval,
                dtstart=start,
                byweekday=rule.weekdays or None if rule.repeat == "weekly" else None,
                bymonthday=rule.monthDay,
                wkst=rrule.MO,
                until=end or datetime(2200, 12, 31, 23, 59, 59),
            )
    result = []
    for dt in it:
        if dt.date().isoformat() in exceptions or all(
            dt.replace(tzinfo=zone, fold=fold).timestamp() * 1000 <= after for fold in (0, 1)
        ):
            continue
        aware = localized(dt, zone, rule.fold, rule.gap)
        if aware is not None:
            # A gap can move the actual execution beyond the end or even
            # into an excluded day when a zone skips an entire local date.
            if (end and aware.replace(tzinfo=None) > end) or aware.date().isoformat() in exceptions:
                continue
            value = int(aware.timestamp() * 1000)
            if value > after and (not result or result[-1] < value):
                result.append(value)
                if len(result) == count:
                    break
    return result


class Task(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str | None = Field(default=None, max_length=64)
    title: str = Field(max_length=350, min_length=1)
    schedule: Rule
    source: str | None = Field(default=None, max_length=64)
    origin: str | None = Field(default=None, max_length=64)
    rev: int | None = None
    preview: str | None = Field(default=None, max_length=1024)


def source_info(c, p, source):
    if not source:
        return None
    f = require(c, p, source, "file", "use")
    check(not f["expires"], "Temporäre Datei zuerst übernehmen", 422)
    return {
        "id": source,
        "rev": f["rev"],
        "name": f["name"],
        "local": policy_local(c, f),
        "hash": f["meta"]["hash"],
    }


def target(c, p, rule, source, preview=False):
    if rule.channel == "internal":
        check(not rule.destination, "Zustellziel prüfen", 422)
        return {"channel": "Chatbob", "target": p.account["name"], "cost": 0}
    from .task_delivery import describe_target

    check(not rule.local and not (source and source["local"]), "Nur lokal · externe Zustellung gesperrt")
    return describe_target(c, p, rule.channel, rule.destination, preview)


def task_plan(c, p, task):
    p.need("tasks")
    valid(task.title, 350)
    f = source_info(c, p, task.source)
    cfg = task.schedule
    if task.id:
        old = c.one("SELECT schedule FROM tasks WHERE id=? AND rev=? AND owner=?", task.id, task.rev, p.id)
        check(old, "Aufgabe zwischenzeitlich geändert", 409)
        cfg.local = bool(cfg.local or decode(old["schedule"]).get("local"))
    else:
        check(task.rev is None, "Aufgabenkennung fehlt", 422)
    if task.origin:
        chat = require(c, p, task.origin, "chat")
        check(
            chat["owner"] == p.id and not chat["expires"] and not chat["project"],
            "Nur aus einem privaten, dauerhaften Gespräch",
        )
        cfg.local = cfg.local or policy_local(c, chat)
    cfg.local = bool(cfg.local or f and f["local"])
    event = cfg.repeat == "event"
    check(not (event or cfg.changesOnly) or f, "Für eine Änderungsprüfung eine Datei wählen", 422)
    check(
        not (cfg.changesOnly and cfg.repeat == "once"),
        "Änderungsprüfung benötigt Wiederholung oder Dateiereignis",
        422,
    )
    dates = next_dates(cfg, now() - 1000)
    check(dates or event, "Keine zukünftige Ausführung · Uhrzeit prüfen", 422)
    dest = target(c, p, cfg, f, True)
    result = {
        "next": dates,
        "event": event,
        "owner": p.account["name"],
        "source": f,
        "local": cfg.local,
        "schedule": cfg.model_dump(),
        "title": task.title,
        **dest,
    }
    signature = digest(encode([p.id, p.session, task.model_dump(exclude={"preview"}), result]))
    return result, signature


def save_version(c, oid, action):
    row = c.one("SELECT * FROM tasks WHERE id=?", oid)
    snapshot = {k: row[k] for k in ("title", "next", "state", "source")}
    snapshot["schedule"] = decode(row["schedule"])
    c.run(
        "INSERT OR IGNORE INTO task_versions VALUES(?,?,?,?,?)",
        oid,
        row["rev"],
        now(),
        action,
        encode(snapshot),
    )


@router.post("/tasks/preview")
def preview(task: Task, p: User):
    with db() as c:
        data, signature = task_plan(c, current(c, p.session), task)
    return {**data, "preview": cipher().encrypt(signature.encode()).decode()}


def event_marker(source):
    return "file:" + source["id"] + ":" + str(source["rev"])


@router.put("/tasks/{oid}")
def save(oid: str, task: Task, p: User):
    with db(True) as c:
        p = current(c, p.session)
        check((task.id or "new") == oid, "Andere Aufgabe gewählt · neue Vorschau erforderlich", 428)
        data, signature = task_plan(c, p, task)
        try:
            check(
                task.preview and cipher().decrypt(task.preview.encode(), ttl=300).decode() == signature,
                "Termin, Ziel oder Quelle geändert · neue Vorschau erforderlich",
                428,
            )
        except InvalidToken:
            raise HTTPException(428, "Vorschau abgelaufen") from None
        schedule = encode(task.schedule.model_dump())
        next_at = data["next"][0] if data["next"] else None
        detail = event_marker(data["source"]) if data["event"] else None
        if oid == "new":
            oid = digest("task:" + p.id + ":" + task.preview)[:32]
            check(
                not c.one("SELECT 1 FROM tasks WHERE id=?", oid),
                "Diese Vorschau wurde bereits gespeichert",
                409,
            )
            c.run(
                "INSERT INTO tasks VALUES(?,?,?,?,?,'active',?,NULL,1,?,?)",
                oid,
                p.id,
                valid(task.title, 350),
                schedule,
                task.source,
                next_at,
                now(),
                detail,
            )
            save_version(c, oid, "create")
        else:
            before = c.one("SELECT * FROM tasks WHERE id=? AND owner=? AND rev=?", oid, p.id, task.rev)
            check(before, "Aufgabe zwischenzeitlich geändert", 409)
            save_version(c, oid, "prior")
            c.run(
                """UPDATE tasks SET title=?,schedule=?,source=?,next=?,state='active',detail=?,rev=rev+1
                 WHERE id=? AND owner=? AND rev=?""",
                valid(task.title, 350),
                schedule,
                task.source,
                next_at,
                detail,
                oid,
                p.id,
                task.rev,
            )
            save_version(c, oid, "edit")
        c.audit(p.id, "task.save", oid)
        return {
            "id": oid,
            "next": next_at,
            "state": "active",
            "rev": c.one("SELECT rev FROM tasks WHERE id=?", oid)["rev"],
        }


def visible_source(c, p, source):
    try:
        f = source_info(c, p, source)
        return {k: f[k] for k in ("id", "name", "rev")} if f else None
    except HTTPException:
        return None


def run_info(c, row):
    detail = decode(row["detail"])
    delivery = c.one(
        "SELECT state,reason,updated FROM task_outbox WHERE task=? AND due=?", row["task"], row["due"]
    )
    if detail.get("channel", "internal") != "internal" and not delivery and row["state"] == "done":
        delivery = {"state": "removed"}
    return {**row, "detail": detail, "delivery": delivery}


@router.get("/tasks")
def tasks(p: User):
    p.need("tasks")
    with db() as c:
        out = []
        for r in c.all("SELECT * FROM tasks WHERE owner=? ORDER BY next IS NULL,next ASC", p.id):
            info = visible_source(c, p, r["source"])
            rows = c.all("SELECT * FROM runs WHERE task=? ORDER BY executed DESC LIMIT 50", r["id"])
            versions = c.all("SELECT * FROM task_versions WHERE task=? ORDER BY rev DESC LIMIT 25", r["id"])
            out.append(
                {
                    **r,
                    "detail": None,
                    "file": info,
                    "source": info["id"] if info else None,
                    "unavailable": bool(r["source"] and not info),
                    "schedule": decode(r["schedule"]),
                    "runs": [run_info(c, x) for x in rows],
                    "versions": [
                        {
                            "action": v["action"],
                            "rev": v["rev"],
                            "changed": v["changed"],
                            **{k: x for k, x in decode(v["snapshot"]).items() if k != "source"},
                        }
                        for v in versions
                    ],
                }
            )
        return out


def event_active(rule, stamp):
    zone = ZoneInfo(rule.zone)
    now_local = datetime.fromtimestamp(stamp / 1000, zone)
    start = localized(datetime.fromisoformat(rule.start), zone, rule.fold, rule.gap)
    end = localized(datetime.fromisoformat(rule.until), zone, rule.fold, rule.gap) if rule.until else None
    if end and stamp > int(end.timestamp() * 1000):
        return "done"
    if (
        not start
        or stamp < int(start.timestamp() * 1000)
        or now_local.date().isoformat() in rule.exceptDates
    ):
        return "waiting"
    return "active"


def execute(c, r, due, stamp, manual=False):
    state = "done"
    cfg = Rule(**decode(r["schedule"]))
    event = cfg.repeat == "event"
    next_time = None
    detail = r["detail"]
    evidence = {"manual": manual, "channel": cfg.channel, "event": event}
    user = None
    try:
        user = principal(c, r["owner"])
        user.need("tasks")
        f = source_info(c, user, r["source"])
        target(c, user, cfg, f)
        if f:
            evidence["sourceRev"] = f["rev"]
            if event:
                detail = event_marker(f)
                if not manual and detail == r["detail"]:
                    return
            else:
                detail = f["hash"]
                if cfg.changesOnly and (not r["detail"] or detail == r["detail"]):
                    state = "baseline" if not r["detail"] else "unchanged"
        if not manual and not event:
            upcoming = next_dates(cfg, max(due, stamp), 1)
            next_time = upcoming[0] if upcoming else None
        if not manual and cfg.missed == "skip" and stamp - due > 60000:
            state = "skipped"
    except HTTPException:
        state = "failed"
        evidence["reason"] = "Berechtigung, Bezugsdatei, Ziel, Kontingent oder Zeitplan prüfen."
        detail = None
    if state in ("done", "failed"):
        evidence["notification"] = ident()
    if not c.run(
        "INSERT OR IGNORE INTO runs VALUES(?,?,?,?,?,?)",
        r["id"],
        due,
        r["rev"],
        stamp,
        state,
        encode(evidence),
    ):
        return
    if state in ("done", "failed"):
        nid = evidence["notification"]
        message = r["title"] if state == "done" else "Aufgabe gestoppt · " + evidence["reason"]
        c.run(
            "INSERT INTO notifications VALUES(?,?,?,?,?,NULL,?)",
            nid,
            r["owner"],
            r["id"],
            message,
            stamp,
            r["source"] if state == "done" else None,
        )
        if state == "done" and cfg.channel != "internal":
            c.run(
                """INSERT INTO task_outbox(id,owner,channel,notification,task,due,state,created,updated)
                  VALUES(?,?,?,?,?,?,'queued',?,?)""",
                ident(),
                r["owner"],
                cfg.destination,
                nid,
                r["id"],
                due,
                stamp,
                stamp,
            )
    if not manual or state == "failed":
        status = "failed" if state == "failed" else "active" if next_time or event else "done"
        c.run(
            "UPDATE tasks SET state=?,next=?,last=?,detail=? WHERE id=? AND rev=?",
            status,
            next_time,
            stamp,
            detail,
            r["id"],
            r["rev"],
        )
    else:
        c.run("UPDATE tasks SET last=?,detail=? WHERE id=?", stamp, detail, r["id"])


def tick(stamp=None):
    """Claim each logical occurrence under one short transaction without network access."""
    stamp = stamp or now()
    with db(True) as c:
        due = c.all("SELECT * FROM tasks WHERE state='active' AND next<=? ORDER BY next LIMIT 40", stamp)
        for row in due:
            try:
                execute(c, row, row["next"], stamp)
            except (HTTPException, ValidationError, ValueError, ZoneInfoNotFoundError):
                c.run("UPDATE tasks SET state='failed',next=NULL WHERE id=?", row["id"])
        # Authenticated writes to the file-version store are the event source. A source
        # revision is immutable and doubles as its replay key, even across restarts.
        events = c.all("""SELECT t.*,f.rev AS sourceRev,f.deleted AS sourceDeleted,v.created AS occurred FROM tasks t
            LEFT JOIN resources f ON f.id=t.source LEFT JOIN versions v ON v.object=f.id AND v.rev=f.rev
            WHERE t.state='active' AND json_extract(t.schedule,'$.repeat')='event'
            AND (f.id IS NULL OR f.deleted IS NOT NULL OR t.detail IS NOT ('file:'||t.source||':'||f.rev)
                 OR json_extract(t.schedule,'$.until') IS NOT NULL)
            ORDER BY t.last""")
        for r in events:
            try:
                rule = Rule(**decode(r["schedule"]))
                active = event_active(rule, stamp)
                if active == "done":
                    c.run("UPDATE tasks SET state='done',next=NULL WHERE id=?", r["id"])
                elif (
                    not r["sourceDeleted"]
                    and r["occurred"]
                    and event_active(rule, r["occurred"]) == "waiting"
                ):
                    # Remember versions created before the start or on an excluded
                    # date. They must not be sent as new events the following day.
                    marker = "file:" + r["source"] + ":" + str(r["sourceRev"])
                    if marker != r["detail"]:
                        c.run("UPDATE tasks SET detail=? WHERE id=?", marker, r["id"])
                elif active == "active":
                    due = r["occurred"] or stamp
                    if c.one("SELECT 1 FROM runs WHERE task=? AND due=?", r["id"], due):
                        due = max(stamp, (r.get("last") or 0) + 1)
                    execute(c, r, due, stamp)
            except (HTTPException, ValidationError, ValueError, ZoneInfoNotFoundError):
                c.run("UPDATE tasks SET state='failed',next=NULL WHERE id=?", r["id"])


@router.post("/tasks/{oid}/{action}")
def task_action(oid: str, action: Literal["now", "snooze", "pause", "resume", "done"], body: dict, p: User):
    with db(True) as c:
        p = current(c, p.session)
        p.need("tasks")
        row = c.one("SELECT * FROM tasks WHERE id=? AND owner=?", oid, p.id)
        check(row and row["rev"] == body.get("rev"), "Aufgabe nicht verfügbar oder geändert", 409)
        stamp = now()
        rule = Rule(**decode(row["schedule"]))
        if action == "now":
            check(
                rule.channel == "internal" or body.get("confirm") is True,
                "Externe Testzustellung bestätigen",
                428,
            )
            if rule.channel != "internal":
                target(c, p, rule, source_info(c, p, row["source"]), True)
            execute(c, row, -stamp, stamp, True)
        else:
            save_version(c, oid, "prior")
            if action in ("pause", "done"):
                c.run(
                    "UPDATE tasks SET state=?,rev=rev+1,next=NULL WHERE id=?",
                    "paused" if action == "pause" else "done",
                    oid,
                )
            else:
                f = source_info(c, p, row["source"])
                target(c, p, rule, f, True)
                if action == "resume":
                    dates = next_dates(rule, stamp, 1)
                    check(dates or rule.repeat == "event", "Neuen Termin festlegen", 422)
                    next_at = dates[0] if dates else None
                    if rule.repeat == "event":
                        c.run("UPDATE tasks SET detail=? WHERE id=?", event_marker(f), oid)
                else:
                    check(rule.repeat != "event", "Dateiereignisse können nur pausiert werden", 422)
                    minutes = body.get("minutes", 10)
                    check(type(minutes) is int and 1 <= minutes <= 525600, "Minuten prüfen", 422)
                    next_at = stamp + minutes * 60000
                c.run("UPDATE tasks SET state='active',rev=rev+1,next=? WHERE id=?", next_at, oid)
            save_version(c, oid, action)
        c.audit(p.id, "task." + action, oid)
    return {"ok": True}


@router.delete("/tasks/{oid}")
def remove_task(oid: str, p: User, rev: int | None = None):
    p.need("tasks")
    with db(True) as c:
        check(
            c.run("DELETE FROM tasks WHERE id=? AND owner=? AND (? IS NULL OR rev=?)", oid, p.id, rev, rev),
            "Aufgabe fehlt oder wurde geändert",
            404,
        )
        c.audit(p.id, "task.delete", oid)
    return {"ok": True}


@router.get("/notifications")
def notifications(p: User):
    if "tasks" not in p.rights:
        return []
    with db() as c:
        items = c.all("SELECT * FROM notifications WHERE owner=? ORDER BY created DESC LIMIT 100", p.id)
        for item in items:
            run = c.one(
                """SELECT due,detail FROM runs WHERE task=? AND executed=?
                         AND json_extract(detail,'$.notification')=?""",
                item["task"],
                item["created"],
                item["id"],
            )
            if run:
                item["due"] = run["due"]
            if item["source"]:
                info = visible_source(c, p, item["source"])
                if info:
                    item["file"] = info
                    if run:
                        item["sourceRev"] = decode(run["detail"]).get("sourceRev")
                else:
                    item.update(text="Datei nicht mehr verfügbar", source=None)
        return items


@router.post("/notifications/read")
def mark(body: dict, p: User):
    p.need("tasks")
    with db(True) as c:
        c.run(
            "UPDATE notifications SET read=? WHERE owner=? AND (id=? OR ?='all')",
            now(),
            p.id,
            body["id"],
            body["id"],
        )
    return {"ok": True}
