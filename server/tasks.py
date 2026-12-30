from __future__ import annotations

from datetime import date, datetime, timedelta
from itertools import islice
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from cryptography.fernet import InvalidToken
from dateutil import rrule
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .auth import User
from .db import check, cipher, db, decode, digest, encode, ident, now, valid
from .item_pages import window
from .policy import allowed, policy_local, principal, require
from .task_delivery import actor, task_project, within_window
from .task_delivery import router as delivery_router
from .task_selection import check_selection, compare_selection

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
    anchor: str | None = Field(default=None, min_length=1, max_length=220, strict=True)
    channel: Literal["internal", "email", "push"] = "internal"
    destination: str | None = Field(default=None, max_length=64)
    project: str | None = Field(default=None, min_length=1, max_length=64, strict=True)
    local: bool = False


class ClockChoice(HTTPException):
    """The wall time requires an explicit daylight-saving policy."""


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
        if gap == "ask":
            raise ClockChoice(
                422,
                f"{value:%Y-%m-%d %H:%M} · Zeit existiert nicht · für Sommerzeit Überspringen oder Verschieben wählen",
            )
        if gap == "skip":
            return None
        return datetime.fromtimestamp(value.replace(tzinfo=zone, fold=0).timestamp(), zone)
    if len(fits) > 1 and fold == "ask":
        raise ClockChoice(
            422, f"{value:%Y-%m-%d %H:%M} · Zeit ist doppeldeutig · erste oder zweite Uhrzeit wählen"
        )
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


def next_dates(rule, after, count=5, *, decisions=None):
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
    result = set()
    # A shifted wall time can jump over a normal slot later that morning.
    # Resolve all candidates up to that local time before sorting and deduplicating.
    shifted_until = None
    for dt in it:
        if len(result) >= count and (not shifted_until or dt > shifted_until):
            break
        if dt.date().isoformat() in exceptions or all(
            dt.replace(tzinfo=zone, fold=fold).timestamp() * 1000 <= after for fold in (0, 1)
        ):
            continue
        aware = localized(dt, zone, rule.fold, rule.gap)
        if aware is not None:
            # A gap may cross the end or move into an excluded day. In both
            # cases the preview must also label the occurrence as skipped.
            if (end and aware.replace(tzinfo=None) > end) or aware.date().isoformat() in exceptions:
                aware = None
            elif int(aware.timestamp() * 1000) <= after:
                continue
        if (
            decisions is not None
            and len(decisions) < 6
            and dt.replace(tzinfo=zone, fold=0).utcoffset() != dt.replace(tzinfo=zone, fold=1).utcoffset()
        ):
            shifted = aware is not None and aware.replace(tzinfo=None) != dt
            decisions.append(
                {
                    "wall": dt.isoformat(timespec="minutes"),
                    "policy": "skip" if aware is None else "next" if shifted else rule.fold,
                    "at": int(aware.timestamp() * 1000) if aware else None,
                }
            )
        if aware is not None:
            value = int(aware.timestamp() * 1000)
            result.add(value)
            wall = aware.replace(tzinfo=None)
            if wall > dt:
                shifted_until = max(shifted_until or wall, wall)
    return sorted(result)[:count]


def check_upcoming_clock(rule, stamp):
    """Check a year of clock transitions, not a year of every minute."""
    if rule.repeat in ("once", "event") or (rule.gap != "ask" and rule.fold != "ask"):
        return
    zone = ZoneInfo(rule.zone)
    start = datetime.fromisoformat(rule.start)
    local = max(datetime.fromtimestamp(stamp / 1000, zone).replace(tzinfo=None), start)
    end = datetime.fromisoformat(rule.until) if rule.until else datetime(2200, 12, 31, 23, 59, 59)
    day = local.replace(hour=0, minute=0, second=0, microsecond=0)
    for _ in range(370):
        if day > end:
            break
        tomorrow = day + timedelta(days=1)
        if day.replace(tzinfo=zone).utcoffset() != tomorrow.replace(tzinfo=zone).utcoffset():
            boundary = min(end, tomorrow - timedelta(microseconds=1))
            window = rule.model_copy(update={"until": boundary.isoformat()})
            before = max(stamp, int(day.replace(tzinfo=zone).timestamp() * 1000) - 1)
            next_dates(window, before, 1501)
        day = tomorrow


class Task(BaseModel):
    model_config = ConfigDict(extra="forbid")
    owner: str | None = Field(default=None, max_length=64)
    id: str | None = Field(default=None, max_length=64)
    title: str = Field(max_length=350, min_length=1)
    schedule: Rule
    source: str | None = Field(default=None, max_length=64)
    sourceRev: int | None = Field(default=None, ge=1, strict=True)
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
    project = task_project(c, p, rule.project, source["id"] if source else None)
    if rule.channel == "internal":
        check(not rule.destination, "Zustellziel prüfen", 422)
        return {"channel": "Chatbob", "target": p.account["name"], "cost": 0}
    from .task_delivery import describe_target

    check(
        not rule.local and not (source and source["local"]) and not (project and project["local"]),
        "Nur lokal · externe Zustellung gesperrt",
    )
    return describe_target(c, p, rule.channel, rule.destination, preview)


def reservation(c, row):
    """Keep the next occurrence when a task is paused or just renamed.

    Once an early replacement has actually run, tasks.next is the next
    regular slot. Recomputing from "now" would resurrect the old slot.
    """
    if row["state"] not in ("active", "paused"):
        return None, None
    version = c.one("SELECT snapshot FROM task_versions WHERE task=? AND rev=?", row["id"], row["rev"])
    snapshot = decode(version["snapshot"]) if version else {}
    start = snapshot.get("resumeAt") if row["state"] == "paused" else row["next"]
    override = snapshot.get("move")
    return start, override if override and start == override["at"] else None


def remaining_dates(rule, stamp, reserved, moved, count=5, decisions=None):
    if moved:
        # A moved and subsequently missed occurrence still replaces its
        # original slot. Resuming must never revive the original date.
        if moved["at"] > stamp:
            ahead = (
                next_dates(rule, max(moved["at"], moved["slot"]), count - 1, decisions=decisions)
                if count > 1
                else []
            )
            return [moved["at"], *ahead], moved
        stamp = max(stamp, moved["slot"])
    elif reserved:
        stamp = max(stamp, reserved - 1)
    return next_dates(rule, stamp, count, decisions=decisions), None


def cadence(rule):
    """Changing the title, delivery or source does not discard an agreed time."""
    return rule.model_dump(
        exclude={"changesOnly", "anchor", "channel", "destination", "project", "local", "missed"}
    )


def task_plan(c, p, task):
    p.need("tasks")
    valid(task.title, 350)
    f = source_info(c, p, task.source)
    cfg = task.schedule
    project = task_project(c, p, cfg.project, task.source)
    if cfg.anchor:
        check(f and task.sourceRev, "Markierung mit Dateiversion auswählen.", 422)
        check(f["rev"] == task.sourceRev, "Die Datei wurde geändert. Markierung erneut prüfen.", 409)
        check_selection(c, p, f, cfg)
    else:
        check(task.sourceRev is None, "Markierung mit Dateiversion auswählen.", 422)
    old = None
    reserved = None
    moved = None
    if task.id:
        old = c.one("SELECT * FROM tasks WHERE id=? AND rev=? AND owner=?", task.id, task.rev, p.id)
        check(old, "Aufgabe zwischenzeitlich geändert", 409)
        check(
            decode(old["schedule"]).get("project") == cfg.project,
            "Die Projektzuordnung ist fest. Eine neue Aufgabe anlegen.",
            409,
        )
        task_project(c, p, cfg.project, old["source"])
        cfg.local = bool(cfg.local or decode(old["schedule"]).get("local"))
        if cadence(cfg) == cadence(Rule(**decode(old["schedule"]))):
            reserved, moved = reservation(c, old)
    else:
        check(task.rev is None, "Aufgabenkennung fehlt", 422)
    if task.origin:
        chat = require(c, p, task.origin, "chat")
        check(
            chat["owner"] == p.id and not chat["expires"] and not chat["project"] and not cfg.project,
            "Nur aus einem privaten, dauerhaften Gespräch",
        )
        cfg.local = cfg.local or policy_local(c, chat)
    cfg.local = bool(cfg.local or f and f["local"] or project and project["local"])
    event = cfg.repeat == "event"
    check(not (event or cfg.changesOnly) or f, "Für eine Änderungsprüfung eine Datei wählen", 422)
    decisions = []
    stamp = now() - 1000
    dates, moved = remaining_dates(cfg, stamp, reserved, moved, decisions=decisions)
    check_upcoming_clock(cfg, stamp)
    check(dates or event, "Keine zukünftige Ausführung · Uhrzeit prüfen", 422)
    dest = target(c, p, cfg, f, True)
    result = {
        "next": dates,
        "clock": decisions,
        "event": event,
        "state": "paused" if old and old["state"] == "paused" else "active",
        "move": moved,
        "owner": p.account["name"],
        "source": f,
        "local": cfg.local,
        "schedule": cfg.model_dump(exclude={k for k in ("project", "anchor") if not getattr(cfg, k)}),
        "title": task.title,
        **dest,
    }
    if project:
        result["project"] = project
    # A worker may run between preview and save without changing the editable revision.
    cursor = [old["state"], old["next"], old["last"]] if old else None
    signature = digest(encode([p.id, p.session, task.model_dump(exclude={"preview"}), result, cursor]))
    return result, signature


def save_version(c, oid, action, move=None, resume_at=None):
    row = c.one("SELECT * FROM tasks WHERE id=?", oid)
    snapshot = {k: row[k] for k in ("title", "next", "state", "source")}
    snapshot["schedule"] = decode(row["schedule"])
    if move:
        snapshot["move"] = move
    if resume_at and row["state"] == "paused":
        snapshot["resumeAt"] = resume_at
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
        data, signature = task_plan(c, actor(c, p, task.owner), task)
    return {**data, "preview": cipher().encrypt(signature.encode()).decode()}


def event_marker(source):
    return "file:" + source["id"] + ":" + str(source["rev"])


class Move(BaseModel):
    model_config = ConfigDict(extra="forbid")
    owner: str = Field(min_length=1, max_length=64)
    rev: int = Field(strict=True, ge=1)
    start: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$")
    fold: Literal["first", "second", "ask"] = "ask"
    preview: str | None = Field(default=None, max_length=1024)


def check_move_window(rule, wall):
    check(wall.date().isoformat() not in rule.exceptDates, "Der Zieltag ist als Ausnahme gesperrt", 422)
    check(
        not rule.until or wall <= datetime.fromisoformat(rule.until),
        "Dieser Termin liegt nach dem Ende",
        422,
    )


def check_preview(token, signature):
    try:
        check(
            token and cipher().decrypt(token.encode(), ttl=300).decode() == signature,
            "Termin, Ziel oder Quelle geändert · neue Vorschau erforderlich",
            428,
        )
    except InvalidToken:
        raise HTTPException(428, "Vorschau abgelaufen") from None


@router.post("/tasks/{oid}/move/{step}")
def move_task(oid: str, step: Literal["preview", "confirm"], body: Move, p: User):
    """Replace one occurrence without silently skipping or duplicating the next slot."""
    with db(step == "confirm") as c:
        user = actor(c, p, body.owner)
        row = c.one("SELECT * FROM tasks WHERE id=? AND owner=? AND rev=?", oid, user.id, body.rev)
        check(row, "Aufgabe nicht verfügbar oder geändert", 409)
        check(row["state"] == "active" and row["next"], "Kein aktiver Termin zum Verschieben", 422)
        rule = Rule(**decode(row["schedule"]))
        source = source_info(c, user, row["source"])
        project = task_project(c, user, rule.project, row["source"])
        check_selection(c, user, source, rule)
        delivery = target(c, user, rule, source, True)
        try:
            wall = datetime.fromisoformat(body.start)
            check(2000 <= wall.year <= 2200, "Datum prüfen", 422)
            instant = localized(wall, ZoneInfo(rule.zone), body.fold, "skip")
            check(instant, "Diese Uhrzeit existiert nicht · andere Uhrzeit wählen", 422)
        except (ValueError, ZoneInfoNotFoundError, OverflowError, OSError):
            raise HTTPException(422, "Datum oder Zeitzone prüfen") from None
        at = int(instant.timestamp() * 1000)
        check(at > now(), "Ein zukünftiges Datum mit Uhrzeit wählen", 422)
        check(at != row["next"], "Der Termin ist bereits so geplant", 422)
        check_move_window(rule, wall)
        _, previous = reservation(c, row)
        slot = previous["slot"] if previous else row["next"]
        # A previous move rewrites the start of a one-off. That replacement
        # is the current appointment, never a second slot limiting a new move.
        subsequent = [] if rule.repeat == "once" else next_dates(rule, slot, 1)
        check(
            not subsequent or at < subsequent[0],
            "Der nächste reguläre Termin wäre bereits erreicht. Für die ganze Serie „Bearbeiten“ wählen.",
            422,
        )
        move = {"from": row["next"], "slot": slot, "at": at}
        result = {
            "title": row["title"],
            "owner": user.account["name"],
            "zone": rule.zone,
            "source": source,
            **({"anchor": rule.anchor} if rule.anchor else {}),
            "project": project,
            "move": move,
            "following": subsequent[0] if subsequent else None,
            **delivery,
        }
        signature = digest(
            encode(["move", oid, user.id, user.session, body.model_dump(exclude={"preview"}), result])
        )
        if step == "preview":
            return {**result, "preview": cipher().encrypt(signature.encode()).decode()}
        check_preview(body.preview, signature)
        if rule.repeat == "once":
            rule.start = body.start
            rule.fold = body.fold
        save_version(c, oid, "prior")
        c.run(
            "UPDATE tasks SET next=?,schedule=?,rev=rev+1 WHERE id=? AND owner=? AND rev=?",
            at,
            encode(rule.model_dump(exclude={"project"} if not rule.project else set())),
            oid,
            user.id,
            body.rev,
        )
        save_version(c, oid, "move", move)
        c.audit(user.id, "task.move", oid)
        return {"id": oid, "next": at, "rev": body.rev + 1}


@router.put("/tasks/{oid}")
def save(oid: str, task: Task, p: User):
    with db(True) as c:
        p = actor(c, p, task.owner)
        check((task.id or "new") == oid, "Andere Aufgabe gewählt · neue Vorschau erforderlich", 428)
        data, signature = task_plan(c, p, task)
        check_preview(task.preview, signature)
        schedule = encode(data["schedule"])
        next_at = data["next"][0] if data["next"] and data["state"] == "active" else None
        detail = event_marker(data["source"]) if data["event"] else None
        if not data["event"] and task.schedule.changesOnly:
            # Compare the first scheduled check to the version the owner approved.
            detail = "initial:" + (
                str(data["source"]["rev"]) if task.schedule.anchor else data["source"]["hash"]
            )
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
            previous = Rule(**decode(before["schedule"]))
            if (
                before["source"] == task.source
                and previous.anchor == task.schedule.anchor
                and before["detail"]
                and (
                    previous.repeat == task.schedule.repeat == "event"
                    or previous.changesOnly
                    and task.schedule.changesOnly
                    and previous.repeat != "event"
                    and not data["event"]
                )
            ):
                detail = before["detail"]
            save_version(c, oid, "prior")
            c.run(
                """UPDATE tasks SET title=?,schedule=?,source=?,next=?,state=?,detail=?,rev=rev+1
                 WHERE id=? AND owner=? AND rev=?""",
                valid(task.title, 350),
                schedule,
                task.source,
                next_at,
                data["state"],
                detail,
                oid,
                p.id,
                task.rev,
            )
            save_version(c, oid, "edit", data["move"], data["next"][0] if data["next"] else None)
        c.audit(p.id, "task.save", oid)
        return {
            "id": oid,
            "next": next_at,
            "state": data["state"],
            "rev": c.one("SELECT rev FROM tasks WHERE id=?", oid)["rev"],
        }


def task_visible(c, p, row):
    """Rows are owner-filtered by the caller. Old private schedules remain private."""
    if row.get("owner", p.id) != p.id:
        return False
    try:
        task_project(c, p, decode(row["schedule"]).get("project"), row["source"])
        return True
    except HTTPException:
        return False


def visible_source(c, p, source, project=None):
    try:
        task_project(c, p, project, source)
        f = source_info(c, p, source)
        return {k: f[k] for k in ("id", "name", "rev")} if f else None
    except HTTPException:
        return None


def run_selection(c, p, task, rev, project, source=None):
    """Resolve the selection that was in force at execution, not today's task."""
    row = c.one(
        "SELECT snapshot FROM task_versions WHERE task=? AND rev=?",
        task,
        rev,
    )
    if not row:
        return None
    snapshot = decode(row["snapshot"])
    schedule = snapshot.get("schedule", {})
    if (
        not schedule.get("anchor")
        or schedule.get("project") != project
        or source
        and source != snapshot.get("source")
    ):
        return None
    info = visible_source(c, p, snapshot.get("source"), project)
    return {**info, "anchor": schedule["anchor"]} if info else None


def run_info(c, p, row, project=None):
    detail = decode(row["detail"])
    location = None
    if detail.get("sourceRev"):
        note = c.one(
            "SELECT source FROM notifications WHERE id=? AND owner=? AND task=?",
            detail.get("notification"),
            p.id,
            row["task"],
        )
        if detail.pop("scoped", False):
            location = run_selection(c, p, row["task"], row["rev"], project, note and note["source"])
        if not location and (not note or not visible_source(c, p, note["source"], project)):
            detail.pop("sourceRev", None)
            detail.pop("comparedRev", None)
    delivery = c.one(
        "SELECT state,reason,updated FROM task_outbox WHERE task=? AND due=?", row["task"], row["due"]
    )
    if detail.get("channel", "internal") != "internal" and not delivery and row["state"] == "done":
        delivery = {"state": "removed"}
    if location:
        row["file"] = {**location, "rev": detail["sourceRev"]}
    return {**row, "detail": detail, "delivery": delivery}


@router.get("/tasks/{oid}/runs/{due}")
def historical_run(oid: str, due: int, p: User, owner: str | None = None):
    with db() as c:
        p = actor(c, p, owner)
        check(-(2**53) <= due <= 2**53, "Termin prüfen", 422)
        row = c.one(
            """SELECT r.*,t.schedule,t.source FROM runs r JOIN tasks t ON t.id=r.task
                     WHERE t.owner=? AND r.task=? AND r.due=?""",
            p.id,
            oid,
            due,
        )
        check(row and task_visible(c, p, row), "Lauf nicht verfügbar", 404)
        project = decode(row.pop("schedule")).get("project")
        row.pop("source")
        return run_info(c, p, row, project)


@router.get("/tasks/{oid}/file")
def task_file(oid: str, rev: int, p: User, owner: str | None = None):
    with db() as c:
        p = actor(c, p, owner)
        row = c.one("SELECT schedule,source FROM tasks WHERE owner=? AND id=? AND rev=?", p.id, oid, rev)
        check(row and row["source"] and task_visible(c, p, row), "Bezugsdatei nicht verfügbar", 404)
        rule = Rule(**decode(row["schedule"]))
        file = visible_source(c, p, row["source"], rule.project)
        check(file, "Bezugsdatei nicht verfügbar", 404)
        check_selection(c, p, file, rule)
        if rule.anchor:
            file["anchor"] = rule.anchor
        return file


@router.get("/tasks/sources")
def task_sources(
    p: User, owner: str, project: str | None = None, offset: int = 0, selected: str | None = None
):
    """Return only the current owner's usable files and display metadata for the picker."""
    with db() as c:
        p = actor(c, p, owner)
        task_project(c, p, project)
        check(offset >= 0, "Ungültige Seite", 422)
        rows, total = window(c, p, "file", project, False, 250, offset)
        more = offset + len(rows)
        # A selection can point to an older file far beyond the first page.
        # Check its live permissions on the first fetch and every refresh,
        # without counting it towards pagination or exposing missing ids.
        if selected and offset == 0 and not any(f["id"] == selected for f in rows):
            try:
                rows.append(require(c, p, selected, "file"))
            except HTTPException as exc:
                if exc.status_code != 404:
                    raise
        entries = [
            {
                "id": f["id"],
                "name": f["name"],
                "rev": f["rev"],
                "updated": f["updated"],
                "local": policy_local(c, f),
                "project": f["project"],
            }
            for f in rows
            if not f["expires"] and (not project or f["project"] == project) and allowed(c, p, f, "use")
        ]
        return {"items": entries, "offset": more if more < total else None}


def public_snapshot(c, p, snapshot):
    source = snapshot.pop("source", None)
    cfg = snapshot["schedule"]
    if cfg.get("anchor") and not visible_source(c, p, source, cfg.get("project")):
        cfg.pop("anchor")
    return snapshot


@router.get("/tasks")
def tasks(p: User, owner: str | None = None, project: str | None = None):
    with db() as c:
        p = actor(c, p, owner)
        task_project(c, p, project)
        out = []
        for r in c.all(
            """SELECT * FROM tasks WHERE owner=?
                         AND (? IS NULL OR json_extract(schedule,'$.project')=?)
                         ORDER BY next IS NULL,next ASC""",
            p.id,
            project,
            project,
        ):
            cfg = decode(r["schedule"])
            try:
                scope = task_project(c, p, cfg.get("project"), r["source"])
            except HTTPException:
                continue
            info = visible_source(c, p, r["source"])
            if not info:
                cfg.pop("anchor", None)
            rows = c.all("SELECT * FROM runs WHERE task=? ORDER BY executed DESC LIMIT 50", r["id"])
            versions = c.all("SELECT * FROM task_versions WHERE task=? ORDER BY rev DESC LIMIT 25", r["id"])
            out.append(
                {
                    **r,
                    "detail": None,
                    "file": info,
                    "source": info["id"] if info else None,
                    "unavailable": bool(r["source"] and not info),
                    "schedule": cfg,
                    **({"project": scope} if scope else {}),
                    "runs": [run_info(c, p, x, cfg.get("project")) for x in rows],
                    "versions": [
                        {
                            "action": v["action"],
                            "rev": v["rev"],
                            "changed": v["changed"],
                            **public_snapshot(c, p, decode(v["snapshot"])),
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
        task_project(c, user, cfg.project, r["source"])
        if not manual and (
            (cfg.missed == "skip" and stamp - due > 60_000)
            or not within_window(cfg.model_dump(), due, stamp)
        ):
            # A skipped run must not consume a change-only baseline.
            state = "skipped"
            f = None
        else:
            f = source_info(c, user, r["source"])
            target(c, user, cfg, f)
        if f:
            evidence["sourceRev"] = f["rev"]
            if cfg.anchor:
                if event and not manual and event_marker(f) == r["detail"]:
                    return
                state, detail = compare_selection(c, user, f, cfg, r["detail"], evidence)
                evidence["scoped"] = True
            elif event:
                detail = event_marker(f)
                if not manual and detail == r["detail"]:
                    return
            else:
                detail = f["hash"]
                if cfg.changesOnly:
                    if not r["detail"]:
                        state = "baseline"
                    elif r["detail"] == "initial:" + detail:
                        state = "unchanged" if cfg.repeat == "once" else "baseline"
                    elif detail == r["detail"]:
                        state = "unchanged"
        if not manual and not event:
            try:
                _, moved = reservation(c, r)
                after = max(due, stamp, moved["slot"] if moved else 0)
                upcoming = [] if cfg.repeat == "once" else next_dates(cfg, after, 1)
                next_time = upcoming[0] if upcoming else None
            except ClockChoice as exc:
                # The current, already confirmed occurrence remains valid.
                evidence["timeChoice"] = exc.detail
        if event and state == "skipped":
            # The version is the replay key even when dispatch was skipped.
            detail = event_marker(source_info(c, user, r["source"]))
    except HTTPException:
        state = "failed"
        for key in ("sourceRev", "comparedRev", "scoped"):
            evidence.pop(key, None)
        evidence["reason"] = (
            "Berechtigung, Bezugsdatei, Markierung, Ziel oder Zeitplan prüfen."
            if cfg.anchor
            else "Berechtigung, Bezugsdatei, Ziel, Kontingent oder Zeitplan prüfen."
        )
        detail = None
    if (state in ("done", "failed") or "timeChoice" in evidence) and not (
        cfg.project and state == "failed"
    ):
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
    if "notification" in evidence:
        nid = evidence["notification"]
        message = (
            r["title"]
            if state == "done"
            else "Aufgabe gestoppt · " + evidence["reason"]
            if state == "failed"
            else ""
        )
        if "timeChoice" in evidence:
            message += (" · " if message else "") + "Pausiert · " + evidence["timeChoice"]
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
        status = (
            "failed"
            if state == "failed"
            else "paused"
            if "timeChoice" in evidence
            else "active"
            if next_time or event
            else "done"
        )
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
def task_action(
    oid: str,
    action: Literal["now", "snooze", "pause", "resume", "done"],
    body: dict,
    p: User,
    owner: str | None = None,
):
    with db(True) as c:
        p = actor(c, p, owner)
        row = c.one("SELECT * FROM tasks WHERE id=? AND owner=?", oid, p.id)
        check(row and row["rev"] == body.get("rev"), "Aufgabe nicht verfügbar oder geändert", 409)
        stamp = now()
        rule = Rule(**decode(row["schedule"]))
        task_project(c, p, rule.project, row["source"])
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
            reserved, moved = reservation(c, row)
            if action in ("pause", "done"):
                c.run(
                    "UPDATE tasks SET state=?,rev=rev+1,next=NULL WHERE id=?",
                    "paused" if action == "pause" else "done",
                    oid,
                )
            else:
                f = source_info(c, p, row["source"])
                check_selection(c, p, f, rule)
                target(c, p, rule, f, True)
                if action == "resume":
                    dates, moved = remaining_dates(rule, stamp, reserved, moved, count=1)
                    check_upcoming_clock(rule, stamp)
                    check(dates or rule.repeat == "event", "Neuen Termin festlegen", 422)
                    next_at = dates[0] if dates else None
                    if rule.repeat == "event":
                        c.run("UPDATE tasks SET detail=? WHERE id=?", event_marker(f), oid)
                    elif rule.anchor and rule.changesOnly and not row["detail"]:
                        c.run("UPDATE tasks SET detail=? WHERE id=?", "initial:" + str(f["rev"]), oid)
                else:
                    check(rule.repeat != "event", "Dateiereignisse können nur pausiert werden", 422)
                    minutes = body.get("minutes", 10)
                    check(type(minutes) is int and 1 <= minutes <= 525600, "Minuten prüfen", 422)
                    next_at = stamp + minutes * 60000
                    wall = datetime.fromtimestamp(next_at / 1000, ZoneInfo(rule.zone)).replace(tzinfo=None)
                    check_move_window(rule, wall)
                    moved = {
                        "from": row["next"],
                        "slot": moved["slot"] if moved else row["next"] or next_at,
                        "at": next_at,
                    }
                c.run("UPDATE tasks SET state='active',rev=rev+1,next=? WHERE id=?", next_at, oid)
            save_version(c, oid, action, moved if action != "done" else None, reserved)
        c.audit(p.id, "task." + action, oid)
    return {"ok": True}


@router.delete("/tasks/{oid}")
def remove_task(oid: str, p: User, rev: int | None = None, owner: str | None = None):
    with db(True) as c:
        p = actor(c, p, owner)
        check(
            c.run("DELETE FROM tasks WHERE id=? AND owner=? AND (? IS NULL OR rev=?)", oid, p.id, rev, rev),
            "Aufgabe fehlt oder wurde geändert",
            404,
        )
        c.audit(p.id, "task.delete", oid)
    return {"ok": True}


def notification_item(c, p, item):
    run = c.one(
        """SELECT due,rev,detail FROM runs WHERE task=? AND executed=?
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
                detail = decode(run["detail"])
                item["sourceRev"] = detail.get("sourceRev")
                if detail.get("scoped"):
                    project = (item.get("project") or {}).get("id")
                    location = run_selection(c, p, item["task"], run["rev"], project, item["source"])
                    if location:
                        item["file"] = location
                        if detail.get("comparedRev"):
                            item["comparedRev"] = detail["comparedRev"]
        else:
            item.update(text="Datei nicht mehr verfügbar", source=None)
    return item


def visible_notifications(c, p, *, before=None, unread=False, nid=None, ids_only=False):
    """Recheck the original source at read time, including after a task edit."""
    args = [p.id]
    where = "n.owner=?"
    if unread:
        where += " AND n.read IS NULL"
    if nid:
        where += " AND n.id=?"
        args.append(nid)
    if before:
        anchor = c.one("SELECT created FROM notifications WHERE id=? AND owner=?", before, p.id)
        check(anchor, "Hinweis nicht mehr verfügbar. Liste neu öffnen.", 409)
        where += " AND (n.created,n.id)<(?,?)"
        args.extend([anchor["created"], before])
    fields = "n.id,n.task,n.source" if ids_only else "n.*"
    sql = f"""SELECT {fields}, t.id AS currentTask, json_extract(t.schedule,'$.project') AS scope
              FROM notifications n LEFT JOIN tasks t ON n.task=t.id AND n.owner=t.owner WHERE {where}"""
    if not ids_only:
        sql += " ORDER BY n.created DESC,n.id DESC"
    observed = {}
    for row in c.execute(sql, args):
        if not row.pop("currentTask") and row["task"]:
            continue
        project = row.pop("scope")
        if project is not None:
            key = (project, row["source"])
            if key not in observed:
                try:
                    observed[key] = task_project(c, p, project, row["source"])
                except HTTPException:
                    observed[key] = None
            if not observed[key]:
                continue
            row["project"] = observed[key]
        yield row


def notification_page(c, p, *, before=None, unread=False, limit=100):
    rows = list(islice(visible_notifications(c, p, before=before, unread=unread), limit + 1))
    return {
        "items": [notification_item(c, p, item) for item in rows[:limit]],
        "older": rows[limit - 1]["id"] if len(rows) > limit else None,
    }


@router.get("/notifications")
def notifications(p: User, owner: str | None = None):
    with db() as c:
        p = actor(c, p, owner, tasks=False)
        return notification_page(c, p)["items"] if "tasks" in p.rights else []


@router.get("/notifications/count")
def unread_count(p: User, owner: str | None = None):
    with db() as c:
        p = actor(c, p, owner, tasks=False)
        n = (
            sum(1 for _ in visible_notifications(c, p, unread=True, ids_only=True))
            if "tasks" in p.rights
            else 0
        )
        return {"unread": n}


@router.get("/notifications/feed")
def notification_feed(p: User, owner: str | None = None, before: str | None = None, unread: bool = False):
    with db() as c:
        p = actor(c, p, owner)
        return notification_page(c, p, before=before, unread=unread, limit=25)


@router.post("/notifications/read")
def mark(body: dict, p: User, owner: str | None = None):
    with db(True) as c:
        p = actor(c, p, owner)
        nid = valid(body.get("id"), 64)
        read = body.get("read", True)
        check(type(read) is bool and (read or nid != "all"), "Lesestatus prüfen", 422)
        if nid == "all":
            ids = [r["id"] for r in visible_notifications(c, p, unread=True, ids_only=True)]
            c.run(
                "UPDATE notifications SET read=? WHERE owner=? AND id IN (SELECT value FROM json_each(?))",
                now(),
                p.id,
                encode(ids),
            )
            return {"ok": True}
        item = next(visible_notifications(c, p, nid=nid), None)
        check(item, "Hinweis nicht verfügbar", 404)
        item["read"] = now() if read else None
        check(
            c.run("UPDATE notifications SET read=? WHERE owner=? AND id=?", item["read"], p.id, nid),
            "Hinweis nicht verfügbar",
            404,
        )
        return {"ok": True, "item": notification_item(c, p, item)}
