"""Signed, ordered input for private in-app reminders. No model or action dispatch."""

import hashlib
import hmac
import re
import secrets
from typing import Literal

from cryptography.fernet import InvalidToken
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from .auth import User
from .db import check, db, ident, now, seal, unseal
from .policy import current, principal

router = APIRouter(prefix="/api/task-events")
DAY = 86_400_000
CLOCK_SKEW = 300
MAX_SEQUENCE = 9_007_199_254_740_991
ACCOUNT_LIMIT = 200
SOURCE_LIMIT = 100
SOURCE_COUNT = 32
DENIED = "Ereignis nicht angenommen"
SOURCE_MISSING = "Ereignisquelle nicht verfügbar"
MALFORMED = "Ereignisformat prüfen"
IDENTIFIER = re.compile(r"[a-f0-9]{32}")
EVENT = re.compile(
    rb'[\t\n\r ]*\{[\t\n\r ]*"id"[\t\n\r ]*:[\t\n\r ]*([1-9][0-9]{0,15})[\t\n\r ]*\}[\t\n\r ]*'
)
PUBLIC = """id,owner,name,message,dayLimit,state,rev,created,updated,
            sequence,lastEvent,lastState,lastSuccess,keyVersion"""


def install(c):
    """Use individual statements so the caller's migration transaction stays open."""
    for statement in (
        """CREATE TABLE IF NOT EXISTS task_event_sources(
             id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE,
             name TEXT NOT NULL, message TEXT NOT NULL, dayLimit INTEGER NOT NULL,
             state TEXT NOT NULL CHECK(state IN ('active','paused','revoked')),
             rev INTEGER NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL,
             sequence INTEGER NOT NULL DEFAULT 0, lastEvent INTEGER, lastState TEXT,
             lastSuccess INTEGER, keyVersion INTEGER NOT NULL, secret TEXT,
             CHECK((state='revoked')=(secret IS NULL)))""",
        """CREATE INDEX IF NOT EXISTS task_event_owner ON task_event_sources(owner,updated DESC)""",
        """CREATE UNIQUE INDEX IF NOT EXISTS task_event_name ON task_event_sources(owner, name COLLATE NOCASE)
             WHERE state!='revoked'""",
        """CREATE TABLE IF NOT EXISTS task_event_history(
             source TEXT NOT NULL REFERENCES task_event_sources ON DELETE CASCADE,
             rev INTEGER NOT NULL, changed INTEGER NOT NULL, action TEXT NOT NULL,
             state TEXT NOT NULL, name TEXT NOT NULL, message TEXT NOT NULL, dayLimit INTEGER NOT NULL,
             keyVersion INTEGER NOT NULL, PRIMARY KEY(source,rev))""",
        """CREATE TABLE IF NOT EXISTS task_event_log(
             source TEXT NOT NULL REFERENCES task_event_sources ON DELETE CASCADE,
             sequence INTEGER NOT NULL, rev INTEGER NOT NULL, signed INTEGER NOT NULL,
             received INTEGER NOT NULL, result TEXT NOT NULL,
             notification TEXT UNIQUE REFERENCES notifications ON DELETE SET NULL,
             PRIMARY KEY(source,sequence))""",
        """CREATE INDEX IF NOT EXISTS task_event_recent ON task_event_log(source,result,received DESC)""",
    ):
        c.execute(statement)


def scrub(c):
    """Backup sanitization. Never restore an incoming secret or resurrect an old sequence."""
    present = {
        row[0] if not isinstance(row, dict) else row["name"]
        for row in c.execute(
            """SELECT name FROM sqlite_schema WHERE type='table' AND name IN (
            'task_event_log','task_event_history','task_event_sources','notifications')"""
        )
    }
    if {"task_event_log", "notifications"} <= present:
        c.execute(
            """DELETE FROM notifications WHERE task IS NULL AND source IS NULL AND
                id IN (SELECT notification FROM task_event_log WHERE notification IS NOT NULL)"""
        )
    for table in ("task_event_log", "task_event_history", "task_event_sources"):
        if table in present:
            c.execute("DELETE FROM " + table)


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    owner: str = Field(min_length=1, max_length=80)


class Source(Input):
    name: str = Field(min_length=1, max_length=96)
    message: str = Field(min_length=1, max_length=350)
    dayLimit: int = Field(ge=1, le=SOURCE_LIMIT)


class Revision(Input):
    rev: int = Field(ge=1, le=MAX_SEQUENCE)


class Change(Source, Revision):
    pass


def actor(c, p, owner=None, recent=False):
    user = current(c, p.session)
    check(user.scope is None and user.id == p.id and (owner is None or owner == user.id))
    user.need("tasks")
    if recent:
        user.recent()
    return user


def quota(c, owner, stamp):
    rows = c.all(
        """SELECT l.source,count(*) n,min(l.received) oldest FROM task_event_log l
          JOIN task_event_sources s ON s.id=l.source
          WHERE s.owner=? AND l.result='delivered' AND l.received>? GROUP BY l.source""",
        owner,
        stamp - DAY,
    )
    return {r["source"]: {"used": r["n"], "nextFree": r["oldest"] + DAY} for r in rows}


def public(c, uid, oid):
    row = c.one(f"SELECT {PUBLIC} FROM task_event_sources WHERE owner=? AND id=?", uid, oid)
    check(row, SOURCE_MISSING, 404)
    return row


def active_revision(c, p, oid, body, recent=False):
    user = actor(c, p, body.owner, recent)
    row = public(c, user.id, oid)
    check(row["rev"] == body.rev, "Ereignisquelle wurde zwischenzeitlich geändert", 409)
    check(row["state"] != "revoked", "Ereignisquelle wurde widerrufen", 409)
    return row


def validate(c, body, previous=""):
    for text in (body.name, body.message):
        check(text.isprintable(), "Nur sichtbaren Text verwenden", 422)
    check(
        not c.one(
            """SELECT 1 FROM task_event_sources WHERE owner=? AND id!=? AND
               state!='revoked' AND name=? COLLATE NOCASE""",
            body.owner,
            previous,
            body.name,
        ),
        "Der Quellenname wird bereits verwendet",
        409,
    )


def changed(c, row, action):
    c.run(
        """INSERT INTO task_event_history(source,rev,changed,action,state,name,message,dayLimit,keyVersion)
        SELECT id,rev,updated,?,state,name,message,dayLimit,keyVersion FROM task_event_sources WHERE id=?""",
        action,
        row["id"],
    )
    c.audit(row["owner"], "task.event." + action, row["id"])
    return {"source": row}


@router.get("")
def sources(p: User):
    with db() as c:
        user = actor(c, p)
        rows = c.all(
            f"""SELECT {PUBLIC} FROM task_event_sources WHERE owner=?
                ORDER BY (state='revoked'),updated DESC,id""",
            user.id,
        )
        counters = quota(c, user.id, now())
        for row in rows:
            row.update(counters.get(row["id"], {"used": 0, "nextFree": None}))
        return {
            "items": rows,
            "limit": ACCOUNT_LIMIT,
            "sourceLimit": SOURCE_LIMIT,
            "used": sum(entry["used"] for entry in counters.values()),
            "nextFree": min((entry["nextFree"] for entry in counters.values()), default=None),
        }


@router.post("")
def create(body: Source, p: User):
    with db(True) as c:
        user = actor(c, p, body.owner, True)
        validate(c, body)
        stamp = now()
        count = c.one(
            """SELECT count(*) n FROM task_event_sources WHERE owner=?
                AND (state!='revoked' OR created>?)""",
            user.id,
            stamp - DAY,
        )
        check(
            count["n"] < SOURCE_COUNT,
            "Zu viele Ereignisquellen · frühestens nach 24 Stunden erneut versuchen",
            429,
        )
        oid, key = ident(), secrets.token_urlsafe(32)
        c.run(
            """INSERT INTO task_event_sources
               (id,owner,name,message,dayLimit,state,rev,created,updated,keyVersion,secret)
               VALUES(?,?,?,?,?,'active',1,?,?,1,?)""",
            oid,
            user.id,
            body.name,
            body.message,
            body.dayLimit,
            stamp,
            stamp,
            seal(key),
        )
        return {**changed(c, public(c, user.id, oid), "create"), "key": key}


@router.put("/{oid}")
def edit(oid: str, body: Change, p: User):
    with db(True) as c:
        row = active_revision(c, p, oid, body)
        validate(c, body, oid)
        c.run(
            """UPDATE task_event_sources SET name=?,message=?,dayLimit=?,updated=?,rev=rev+1
                 WHERE id=? AND owner=?""",
            body.name,
            body.message,
            body.dayLimit,
            now(),
            oid,
            row["owner"],
        )
        return changed(c, public(c, row["owner"], oid), "edit")


def history(c, uid, oid, focus=None):
    row = public(c, uid, oid)
    runs = c.all(
        """SELECT sequence,rev,signed,received,result,notification FROM task_event_log
        WHERE source=? ORDER BY sequence DESC LIMIT 50""",
        oid,
    )
    if focus and not any(r["notification"] == focus for r in runs):
        match = c.one(
            """SELECT sequence,rev,signed,received,result,notification FROM task_event_log
               WHERE source=? AND notification=?""",
            oid,
            focus,
        )
        if match:
            runs.append(match)
    versions = c.all(
        """SELECT rev,changed,action,state,name,message,dayLimit,keyVersion
             FROM task_event_history WHERE source=? ORDER BY rev DESC LIMIT 50""",
        oid,
    )
    return {"source": row, "runs": runs, "versions": versions}


@router.get("/by-notification/{nid}")
def by_notification(nid: str, p: User):
    with db() as c:
        user = actor(c, p)
        link = c.one(
            """SELECT e.source FROM task_event_log e JOIN notifications n ON n.id=e.notification
                JOIN task_event_sources s ON s.id=e.source
                WHERE n.id=? AND n.owner=? AND n.owner=s.owner""",
            nid,
            user.id,
        )
        check(link, SOURCE_MISSING, 404)
        return history(c, user.id, link["source"], nid)


@router.get("/{oid}")
def detail(oid: str, p: User):
    with db() as c:
        user = actor(c, p)
        return history(c, user.id, oid)


def valid_signature(row, signed, signature, raw):
    if not row or not row["secret"]:
        return False
    try:
        key = unseal(row["secret"]).encode("ascii")
    except (InvalidToken, UnicodeError):
        return False
    value = f"chatbob.task-events.v1\n{row['id']}\n{signed}\n".encode("ascii") + raw
    mac = hmac.new(key, value, hashlib.sha256).hexdigest()
    return hmac.compare_digest(signature, "v1=" + mac)


def gate(c, row, stamp):
    try:
        user = principal(c, row["owner"])
        user.need("tasks")
    except HTTPException:
        return "denied", 403
    if row["state"] != "active":
        return "paused", 409
    counts = quota(c, user.id, stamp)
    if counts.get(row["id"], {}).get("used", 0) >= row["dayLimit"]:
        return "source_limit", 429
    if sum(r["used"] for r in counts.values()) >= ACCOUNT_LIMIT:
        return "account_limit", 429
    return "delivered", 200


def accept(oid, sequence, signed, signature, raw):
    # Reject unauthenticated traffic without taking the database write lock.
    with db() as c:
        initial = c.one("SELECT id,secret FROM task_event_sources WHERE id=?", oid)
        check(valid_signature(initial, signed, signature, raw), DENIED, 401)
    with db(True) as c:
        stamp = now()
        row = c.one("SELECT * FROM task_event_sources WHERE id=?", oid)
        check(
            row
            and row["secret"]
            and row["secret"] == initial["secret"]
            and abs(stamp // 1000 - signed) <= CLOCK_SKEW,
            DENIED,
            401,
        )
        check(sequence > row["sequence"], "Ereignisnummer bereits verbraucht", 409)
        result, status = gate(c, row, stamp)
        nid = None
        if status == 200:
            nid = ident()
            c.run(
                """INSERT INTO notifications(id,owner,task,text,created,read,source)
                   VALUES(?,?,NULL,?,?,NULL,NULL)""",
                nid,
                row["owner"],
                row["message"],
                stamp,
            )
        # Consume authenticated, fresh numbers even if paused, disabled or out
        # of budget. An old rejected packet cannot run after a later unblock.
        c.run(
            """UPDATE task_event_sources SET sequence=?, lastEvent=?, lastState=?,
               lastSuccess=CASE WHEN ?='delivered' THEN ? ELSE lastSuccess END WHERE id=?""",
            sequence,
            stamp,
            result,
            result,
            stamp,
            oid,
        )
        c.run(
            """INSERT INTO task_event_log(source,sequence,rev,signed,received,result,notification)
                VALUES(?,?,?,?,?,?,?)""",
            oid,
            sequence,
            row["rev"],
            signed * 1000,
            stamp,
            result,
            nid,
        )
        if status != 200:
            # Keep diagnostics bounded even when a sender continues during a pause.
            c.run(
                """DELETE FROM task_event_log WHERE source=? AND result!='delivered'
                     AND sequence NOT IN (SELECT sequence FROM task_event_log
                     WHERE source=? AND result!='delivered' ORDER BY sequence DESC LIMIT 50)""",
                oid,
                oid,
            )
    # Raise outside the transaction so the denied sequence stays consumed.
    check(status == 200, DENIED, status)
    return {"ok": True, "id": sequence}


def header(req, name):
    values = req.headers.getlist(name)
    check(len(values) == 1, MALFORMED, 400)
    return values[0]


@router.post("/incoming/{oid}")
async def incoming(oid: str, req: Request):
    check(
        IDENTIFIER.fullmatch(oid)
        and not req.url.query
        and not any(
            k in req.headers
            for k in (
                "authorization",
                "cookie",
                "origin",
                "sec-fetch-site",
                "content-encoding",
                "transfer-encoding",
            )
        ),
        DENIED,
        403,
    )
    check(header(req, "x-chatbob") == "1", DENIED, 403)
    check(header(req, "content-type").strip().lower() == "application/json", MALFORMED, 415)
    size = header(req, "content-length")
    check(re.fullmatch(r"[1-9][0-9]{0,2}", size) and int(size) <= 128, "Ereignis zu groß", 413)
    ts = header(req, "x-chatbob-time")
    signature = header(req, "x-chatbob-signature")
    check(
        re.fullmatch(r"[1-9][0-9]{9,10}", ts)
        and abs(now() // 1000 - int(ts)) <= CLOCK_SKEW
        and re.fullmatch(r"v1=[a-f0-9]{64}", signature),
        DENIED,
        401,
    )
    raw = b""
    async for chunk in req.stream():
        check(len(raw) + len(chunk) <= int(size), MALFORMED, 400)
        raw += chunk
    event = EVENT.fullmatch(raw)
    check(len(raw) == int(size) and event and int(event[1]) <= MAX_SEQUENCE, MALFORMED, 422)
    return await run_in_threadpool(accept, oid, int(event[1]), int(ts), signature, raw)


@router.post("/{oid}/{action}")
def manage(oid: str, action: Literal["pause", "resume", "rotate", "revoke"], body: Revision, p: User):
    with db(True) as c:
        row = active_revision(c, p, oid, body, action == "rotate")
        state = row["state"]
        key = None
        if action == "pause":
            check(state == "active", "Quelle ist nicht aktiv", 409)
            state = "paused"
        elif action == "resume":
            check(state == "paused", "Quelle ist nicht pausiert", 409)
            state = "active"
        elif action == "revoke":
            state = "revoked"
            c.run("UPDATE task_event_sources SET secret=NULL,state='revoked' WHERE id=?", oid)
        elif action == "rotate":
            key = secrets.token_urlsafe(32)
            c.run(
                "UPDATE task_event_sources SET secret=?,keyVersion=keyVersion+1 WHERE id=?", seal(key), oid
            )
        c.run(
            "UPDATE task_event_sources SET state=?,updated=?,rev=rev+1 WHERE id=?",
            state,
            now(),
            oid,
        )
        result = changed(c, public(c, row["owner"], oid), action)
        if key:
            result["key"] = key
        return result
