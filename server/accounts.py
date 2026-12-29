"""Administrative lifecycle. Previews disclose counts, never private content."""

from __future__ import annotations

import csv
import hmac
import io
import secrets
from collections import Counter
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from .auth import User, add_account, normalize_email
from .db import check, db, decode, digest, encode, now, valid
from .policy import allowed, current, principal, unpack
from .quotas import ceilings, storage_bytes

router = APIRouter(prefix="/api/admin/accounts")
TICKET_MS = 5 * 60_000
SETUP_MS = 15 * 60_000
STALE = "Vorschau fehlt oder ist veraltet. Erneut prüfen."
TEAM = {
    "file": "upload",
    "collection": "knowledge",
    "project": "chat",
    "assistant": "chat",
    "template": "chat",
}


def is_removed(account):
    return account["email"] == "removed-" + account["id"] + "@removed.invalid"


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Bulk(Input):
    csv: str = Field(min_length=1, max_length=262144, repr=False)


class Import(Bulk):
    ticket: str = Field(min_length=40, max_length=80, repr=False)
    confirm: bool


class Decision(Input):
    action: Literal["transfer", "delete", "decline"]
    target: str = Field(default="", max_length=64)


class Execute(Decision):
    ticket: str = Field(min_length=40, max_length=80, repr=False)
    email: str = Field(min_length=1, max_length=250)
    confirm: bool


def admin(c, person):
    actor = current(c, person.session)
    check(person.id == actor.id, "Sitzung geändert", 401)
    actor.require_admin()
    actor.recent()
    return actor


def preview_key(c, actor, purpose, payload):
    """The database holds neither the raw ticket nor personal import rows."""
    raw = secrets.token_urlsafe(32)
    expires = now() + TICKET_MS
    kind = "accounts." + purpose
    stamp = digest(encode([actor.id, actor.session, purpose, payload]))
    c.run(
        "DELETE FROM tickets WHERE kind=? AND email=? AND expires<=?", kind, actor.account["email"], now()
    )
    c.run(
        "INSERT INTO tickets VALUES(?,?,?,?,?)", digest(raw), kind, actor.account["email"], expires, stamp
    )
    return {"ticket": raw, "expires": expires}


def consume(c, actor, purpose, payload, body):
    check(body.confirm, "Auswirkungen bestätigen", 422)
    token = digest(body.ticket)
    row = c.one(
        "SELECT data FROM tickets WHERE token=? AND kind=? AND email=? AND expires>?",
        token,
        "accounts." + purpose,
        actor.account["email"],
        now(),
    )
    stamp = digest(encode([actor.id, actor.session, purpose, payload]))
    check(row and hmac.compare_digest(stamp, row["data"]), STALE, 409)
    c.run("DELETE FROM tickets WHERE token=?", token)


def parse_csv(raw):
    check(len(raw.encode()) <= 262144 and "\x00" not in raw, "Maximal 256 KiB UTF-8", 413)
    raw = raw.lstrip("\ufeff")
    separator = ";" if ";" in raw.split("\n", 1)[0] else ","
    reader = csv.reader(io.StringIO(raw, newline=""), delimiter=separator, strict=True)
    try:
        columns = [v.strip().lower() for v in next(reader, [])]
        check(
            columns in (["email", "name"], ["email", "name", "groups"]),
            "Kopfzeile email,name oder email,name,groups erforderlich",
            422,
        )
        records = []
        for row in reader:
            if not row:
                continue
            check(len(records) < 200, "Höchstens 200 Konten pro Import", 413)
            values = [v.strip() for v in row]
            check(
                len(values) == len(columns) and not any("\r" in s or "\n" in s for s in values),
                f"Spalten in Zeile {reader.line_num} prüfen",
                422,
            )
            records.append((reader.line_num, dict(zip(columns, values, strict=True))))
        check(records, "Keine Datenzeilen", 422)
        return records
    except csv.Error:
        raise HTTPException(422, "CSV-Format prüfen") from None


def classify(c, raw):
    records = parse_csv(raw)
    known = c.all("SELECT id,name,parents,rights,defaults,limits,priority FROM groups ORDER BY id")
    groups = {}
    for group in known:
        groups.setdefault(group["name"].casefold(), []).append(group)
    frequency = Counter(r["email"].lower() for _, r in records)
    report = []
    for number, record in records:
        issue = None
        email = record["email"].lower()
        name = record["name"]
        selected = {}
        try:
            email = normalize_email(email)
            valid(name, 100)
        except HTTPException:
            issue = "invalid"
        for label in record.get("groups", "").split("|"):
            key = label.strip().casefold()
            if key:
                found = groups.get(key, [])
                if len(found) != 1:
                    issue = "group"
                elif found[0]["id"] != "all":
                    selected[found[0]["id"]] = found[0]["name"]
        if not issue:
            if frequency[email] > 1:
                issue = "duplicate"
            elif c.one("SELECT 1 FROM accounts WHERE email=?", email):
                issue = "exists"
            elif c.one("SELECT 1 FROM tickets WHERE kind='invite' AND email=? AND expires>?", email, now()):
                issue = "invited"
        report.append(
            {
                "line": number,
                "email": email[:250],
                "name": name[:100],
                "groups": selected,
                "state": issue or "ready",
            }
        )
    return report, [digest(raw), report, known]


@router.post("/import/preview")
def preview_import(body: Bulk, p: User):
    with db(True) as c:
        actor = admin(c, p)
        rows, evidence = classify(c, body.csv)
        count = sum(row["state"] == "ready" for row in rows)
        proof = preview_key(c, actor, "import", evidence) if count else {}
        return {"rows": rows, "ready": count, "skipped": len(rows) - count, **proof}


@router.post("/import/apply")
def apply_import(body: Import, p: User):
    with db(True) as c:
        actor = admin(c, p)
        rows, evidence = classify(c, body.csv)
        consume(c, actor, "import", evidence, body)
        created = []
        expires = now() + SETUP_MS
        for row in rows:
            if row["state"] != "ready":
                continue
            # A local account with no password cannot sign in until a one-use reset is completed.
            uid = add_account(c, row["email"], row["name"], "", groups=list(row["groups"]))
            code = secrets.token_urlsafe(27)
            c.run("INSERT INTO tickets VALUES(?,'reset',?,?,?)", digest(code), row["email"], expires, "{}")
            c.audit(actor.id, "account.import", uid)
            created.append({"email": row["email"], "code": code})
        return {"created": created, "expires": expires, "skipped": len(rows) - len(created)}


@router.post("/export")
def metadata(p: User):
    with db(True) as c:
        actor = admin(c, p)
        users = []
        for user in c.all("""SELECT id,name,email,role,state,created,seen,identity IS NOT NULL AS sso
                            FROM accounts ORDER BY email"""):
            if is_removed(user):
                continue
            members = c.all(
                """SELECT g.name FROM groups g JOIN members m ON g.id=m.gid
                      WHERE m.owner=? ORDER BY g.name""",
                user["id"],
            )
            users.append({**user, "groups": [g["name"] for g in members], "sso": bool(user["sso"])})
        c.audit(actor.id, "account.export")
        return {"format": "chatbob-accounts-v1", "exported": now(), "accounts": users}


def durable_group(c, obj, user):
    """Require an existing named team with indefinite edit and download rights."""
    grants = c.all(
        "SELECT target,actions FROM grants WHERE object=? AND audience='group' AND expires IS NULL",
        obj["id"],
    )
    return any(
        g["target"] != "all"
        and g["target"] in user.gids
        and {"edit", "download"}.issubset(decode(g["actions"]))
        for g in grants
    )


def eligible(c, obj, user):
    # Only an explicitly shared room travels with its project. Ordinary project
    # chats, personal continuations and snapshots still block the handoff.
    room = obj["kind"] == "chat" and obj["meta"].get("team") is True and bool(obj["project"])
    feature = TEAM["project"] if room else TEAM.get(obj["kind"])
    if (
        not feature
        or obj["deleted"] is not None
        or obj["expires"] is not None
        or feature not in user.rights
        or obj["kind"] == "file"
        and "export" not in user.rights
    ):
        return False
    if not all(allowed(c, user, obj, a) for a in ("edit", "download")):
        return False
    if obj["project"]:
        parent = c.one("SELECT * FROM resources WHERE id=?", obj["project"])
        if room and (not parent or parent["owner"] != obj["owner"]):
            return False
        return bool(parent and durable_group(c, unpack(parent), user))
    return durable_group(c, obj, user)


def handoff(c, owned, user):
    accepted = set()
    blocked_projects = set()
    for obj in owned:
        if obj["kind"] != "project":
            continue
        # A new owner would also acquire inherited rights to every project child.
        children = [unpack(r) for r in c.all("SELECT * FROM resources WHERE project=?", obj["id"])]
        if eligible(c, obj, user) and all(eligible(c, child, user) for child in children):
            accepted.add(obj["id"])
        else:
            blocked_projects.add(obj["id"])
    for obj in owned:
        if obj["kind"] != "project" and obj["project"] not in blocked_projects and eligible(c, obj, user):
            accepted.add(obj["id"])
    return accepted


def budgets(c, user, items, owner_id):
    """Count all moved revisions once. Never bypass file or aggregate limits during transfer."""
    previous_groups = principal(c, owner_id, allow_inactive=True).gids
    total = largest = 0
    for oid in items:
        stats = c.one(
            "SELECT sum(length(data)) bytes,max(length(data)) largest FROM versions WHERE object=?", oid
        )
        total += stats["bytes"] or 0
        largest = max(largest, stats["largest"] or 0)
    for _, limits, selector in ceilings(user):
        if "fileMB" in limits and largest > limits["fileMB"] * 1048576:
            return total, True
        # A move within one group does not increase that group's aggregate.
        if (
            "storageMB" in limits
            and selector.get("gid") not in previous_groups
            and storage_bytes(c, selector) + total > limits["storageMB"] * 1048576
        ):
            return total, True
    return total, False


def evidence(c, source, body):
    """Rebuild the decision under the writer lock. Expose only aggregate effects to the operator."""
    uid = source["id"]
    transfer = body.action == "transfer"
    check(transfer == bool(body.target) and body.target != uid, "Empfängerkonto prüfen", 422)
    original = c.all(
        """SELECT id,owner,kind,rev,updated,deleted,expires,project,local,meta
                      FROM resources WHERE owner=? ORDER BY id""",
        uid,
    )
    owned = [unpack(row) for row in original]
    recipients = []
    reasons = []
    skipped = 0
    size = 0
    if transfer:
        person = principal(c, body.target)
        check(not is_removed(person.account), "Empfängerkonto prüfen", 422)
        moving = handoff(c, owned, person)
        selected = [item for item in owned if item["id"] in moving]
        skipped = len(owned) - len(selected)
        if not selected:
            reasons.append("noTeam")
        size, blocked = budgets(c, person, sorted(moving), uid)
        if blocked:
            reasons.append("quota")
        recipients = [
            person.id,
            person.account["email"],
            person.account["state"],
            person.groups,
            sorted(person.rights),
        ]
    else:
        selected = owned
        if body.action == "decline":
            if source["state"] != "pending" or source["role"] != "user" or owned:
                reasons.append("notPending")
        elif source["state"] != "archived":
            reasons.append("archive")
        if any(o["kind"] == "oidc" for o in owned):
            reasons.append("oidc")
        if any(o["kind"] == "task_vapid" for o in owned):
            reasons.append("push")
        if any(
            o["id"] == c.setting("task_delivery", {}).get("email")
            for o in owned
            if o["kind"] == "connection"
        ):
            reasons.append("email")
        if c.one(
            """SELECT 1 FROM resources r JOIN resources p ON r.project=p.id
                     WHERE p.owner=? AND r.owner<>? LIMIT 1""",
            uid,
            uid,
        ):
            reasons.append("otherOwners")
        if not c.one(
            "SELECT 1 FROM accounts WHERE id<>? AND role='admin' AND state='active' AND password<>''", uid
        ):
            reasons.append("lastAdmin")
        if (
            c.one("SELECT 1 FROM jobs WHERE owner=? AND state IN ('waiting','running')", uid)
            or c.one("SELECT 1 FROM media_jobs WHERE owner=? AND state IN ('queued','running')", uid)
            or c.one("SELECT 1 FROM approvals WHERE owner=? AND state='running'", uid)
            or c.one("SELECT 1 FROM task_outbox WHERE owner=? AND state='sending'", uid)
        ):
            reasons.append("active")
        size = c.one(
            """SELECT COALESCE(sum(length(v.data)),0) bytes FROM versions v
                      JOIN resources r ON v.object=r.id WHERE r.owner=?""",
            uid,
        )["bytes"]
    affected = {o["id"] for o in selected}
    providers = {o["id"] for o in selected if o["kind"] == "connection"}
    grants = c.all(
        """SELECT g.* FROM grants g JOIN resources r ON g.object=r.id
          WHERE r.owner=? OR (g.audience='user' AND g.target=?) ORDER BY g.object,g.audience,g.target""",
        uid,
        uid,
    )
    services = c.setting("services", {})
    counts = {
        "objects": len(selected),
        "versionsBytes": size,
        "excluded": skipped,
        "shares": sum(g["object"] in affected for g in grants),
        "services": sum(s.get("connection") in providers for s in services.values()),
    }
    if transfer:
        counts.update(Counter(o["kind"] for o in selected))
    else:
        for table in ("sessions", "memories", "tasks", "notifications", "approvals"):
            counts[table] = c.one(f"SELECT count(*) n FROM {table} WHERE owner=?", uid)["n"]
        counts["credentials"] = c.one(
            """SELECT count(*) AS n FROM vault v
             JOIN resources r ON r.id=v.id WHERE r.owner=?""",
            uid,
        )["n"]
        counts["linked"] = c.one(
            """SELECT count(*) n FROM resources WHERE owner<>? AND
           json_extract(meta,'$.connection') IN (SELECT id FROM resources WHERE owner=? AND kind='connection')""",
            uid,
            uid,
        )["n"]
        counts["externalTasks"] = c.one(
            """SELECT count(*) n FROM tasks WHERE owner<>? AND (source IN
                 (SELECT id FROM resources WHERE owner=?) OR json_extract(schedule,'$.project')
                 IN (SELECT id FROM resources WHERE kind='project' AND owner=?))""",
            uid,
            uid,
            uid,
        )["n"]
        counts["otherVersions"] = c.one(
            """SELECT
            (SELECT count(*) FROM versions v JOIN resources r ON r.id=v.object
             WHERE v.author=? AND r.owner<>?) +
            (SELECT count(*) FROM team_notes n JOIN resources r ON r.id=n.project
             WHERE n.author=? AND r.owner<>?) AS n""",
            uid,
            uid,
            uid,
            uid,
        )["n"]
    impact = {"action": body.action, "target": body.target, "counts": counts, "blocked": reasons}
    fingerprint = [
        uid,
        source["email"],
        source["role"],
        source["state"],
        recipients,
        impact,
        original,
        sorted(affected),
        grants,
        services,
    ]
    return impact, fingerprint, sorted(affected)


def source_account(c, uid, actor):
    account = c.one("SELECT * FROM accounts WHERE id=?", uid)
    check(account and not is_removed(account), "Konto nicht verfügbar", 404)
    check(account["id"] != actor.id, "Eigene Anmeldung darf nicht entfernt oder übertragen werden", 409)
    return account


@router.post("/{uid}/preview")
def preview_action(uid: str, body: Decision, p: User):
    with db(True) as c:
        actor = admin(c, p)
        source = source_account(c, uid, actor)
        info, proof, _ = evidence(c, source, body)
        ticket = preview_key(c, actor, body.action, proof) if not info["blocked"] else {}
        return {**info, **ticket}


def remove_account(c, source):
    """Erase credentials and personal content, preserve independent team history and usage accounting."""
    uid = source["id"]
    # Stop access first. Database changes commit atomically under BEGIN IMMEDIATE.
    c.run("DELETE FROM sessions WHERE owner=?", uid)
    c.run("DELETE FROM tickets WHERE email=?", source["email"])
    c.run("DELETE FROM tickets WHERE kind IN ('oidc.start','oidc.finish') AND email=?", "oidc:" + uid)
    c.run("DELETE FROM grants WHERE audience='user' AND target=?", uid)
    # Model grants are authoritative. Clear their stale editor selections too.
    # Retain an inert connection restriction: removing the final ID would give
    # every account access to this destination. Owners may replace it explicitly.
    for row in c.all(
        """SELECT id,meta FROM resources WHERE kind='model'
                        AND EXISTS (SELECT 1 FROM json_each(resources.meta,'$.allowedUsers') WHERE value=?)""",
        uid,
    ):
        meta = decode(row["meta"])
        meta["allowedUsers"] = [user for user in meta["allowedUsers"] if user != uid]
        c.run("UPDATE resources SET rev=rev+1,updated=?,meta=? WHERE id=?", now(), encode(meta), row["id"])
    c.run("DELETE FROM members WHERE owner=?", uid)
    for table in ("task_outbox", "task_channels", "task_event_sources", "library_visits"):
        if c.one("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?", table):
            c.run(f"DELETE FROM {table} WHERE owner=?", uid)
    for table in (
        "approvals",
        "edits",
        "drafts",
        "notifications",
        "tasks",
        "memories",
        "media_jobs",
        "jobs",
    ):
        c.run(f"DELETE FROM {table} WHERE owner=?", uid)
    c.run("""DELETE FROM notifications WHERE source IN (SELECT id FROM resources WHERE owner=?)""", uid)
    c.run(
        """DELETE FROM notifications WHERE task IN (
             SELECT id FROM tasks WHERE json_extract(schedule,'$.project') IN
             (SELECT id FROM resources WHERE kind='project' AND owner=?))""",
        uid,
    )
    c.run(
        """UPDATE tasks SET state='failed', next=NULL,detail=NULL
             WHERE source IN (SELECT id FROM resources WHERE owner=?)
             OR json_extract(schedule,'$.project') IN
                (SELECT id FROM resources WHERE kind='project' AND owner=?)""",
        uid,
        uid,
    )
    # A connection secret can only be deleted. No assignment to a successor or another administrator.
    connections = {
        r["id"] for r in c.all("SELECT id FROM resources WHERE owner=? AND kind='connection'", uid)
    }
    services = c.setting("services", {})
    c.set(
        "services",
        {kind: value for kind, value in services.items() if value.get("connection") not in connections},
    )
    c.run("DELETE FROM resources WHERE owner=?", uid)
    c.run("UPDATE team_notes SET author=NULL WHERE author=?", uid)
    # Other people's version authors and historical quota counters have non-null foreign keys.
    # This unreadable marker has no sign-in, verifiable address, MFA, SSO or privilege assignment.
    c.run(
        """UPDATE accounts SET email='removed-' || id || '@removed.invalid',name='Entfernt',password='',
          role='user',state='archived',created=0,seen=NULL,prefs='{}',limits='{}',totp=NULL,
          recovery='[]',identity=NULL,last_otp=NULL WHERE id=?""",
        uid,
    )
    # Accounts without retained third-party contributions or accounting need no marker at all.
    c.run(
        """DELETE FROM accounts WHERE id=? AND NOT EXISTS(SELECT 1 FROM versions WHERE author=?)
          AND NOT EXISTS(SELECT 1 FROM messages WHERE owner=?)
          AND NOT EXISTS(SELECT 1 FROM usage WHERE owner=?)""",
        uid,
        uid,
        uid,
        uid,
    )


@router.post("/{uid}/apply")
def apply_action(uid: str, body: Execute, p: User):
    with db(True) as c:
        actor = admin(c, p)
        source = source_account(c, uid, actor)
        check(normalize_email(body.email) == source["email"], "E-Mail-Adresse zur Bestätigung prüfen", 422)
        info, proof, items = evidence(c, source, body)
        check(not info["blocked"], STALE, 409)
        consume(c, actor, body.action, proof, body)
        if body.action == "transfer":
            for oid in items:
                check(
                    c.run(
                        "UPDATE resources SET owner=?,updated=? WHERE id=? AND owner=?",
                        body.target,
                        now(),
                        oid,
                        uid,
                    )
                    == 1,
                    STALE,
                    409,
                )
                c.audit(actor.id, "account.transfer.item", oid)
            c.audit(actor.id, "account.transfer.recipient", body.target)
        else:
            remove_account(c, source)
        c.audit(actor.id, "account." + body.action, uid)
        return {"ok": True, "counts": info["counts"]}
