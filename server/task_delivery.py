"""Opt-in task notifications. Transport success is distinct from confirmed device display."""

from __future__ import annotations

import asyncio
import base64
import hmac
import json
import logging
import re
import secrets
from datetime import datetime
from typing import Literal
from zoneinfo import ZoneInfo

import http_ece
import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from .auth import User, notification_scope
from .db import check, db, decode, digest, encode, ident, now, seal, unseal
from .network import bounded, parts, request
from .policy import current, make, policy_local, principal, require, resource
from .providers import can_connect, secret
from .quotas import record, reserve

router = APIRouter()
logger = logging.getLogger("chatbob")
MAIL = re.compile(r"^[A-Za-z0-9._%+-]{1,120}@[A-Za-z0-9.-]{1,180}\.[A-Za-z]{2,63}$")
PUSH_HOSTS = ("fcm.googleapis.com", "push.services.mozilla.com", "web.push.apple.com", "notify.windows.com")
VALID_FOR = 10 * 60_000
UNKNOWN = "Übergabe unklar. Keine automatische Wiederholung."
FAILURE = "Zustellung nicht möglich. Berechtigung, Verbindung, Kontingent oder Gerät prüfen."


class Configuration(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str | None = None
    emailRev: int | None = None
    sender: str = ""
    emailPrice: float | None = Field(default=None, ge=0, le=500, allow_inf_nan=False)
    push: bool = False
    contact: str = ""
    pushPrice: float | None = Field(default=None, ge=0, le=500, allow_inf_nan=False)
    revision: int = 0
    confirm: bool = False


class Challenge(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["push", "email"]
    consent: bool = False
    subscription: dict | None = None
    revision: int


class Proof(BaseModel):
    id: str = Field(max_length=64)
    proof: str = Field(min_length=1, max_length=128)


def encoded(raw):
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def decoded(text, length):
    check(
        isinstance(text, str) and re.fullmatch(r"[\w-]{3,140}", text, re.ASCII),
        "Browser-Schlüssel prüfen",
        422,
    )
    try:
        raw = base64.b64decode(text + "=" * (-len(text) % 4), altchars=b"-_", validate=True)
        check(len(raw) == length, "Browser-Schlüssel prüfen", 422)
        return raw
    except ValueError:
        raise HTTPException(422, "Browser-Schlüssel prüfen") from None


def subscription(raw):
    check(isinstance(raw, dict) and isinstance(raw.get("keys"), dict), "Browser-Abonnement fehlt", 422)
    url = raw.get("endpoint")
    u, host, port = parts(url)
    check(
        u.scheme == "https"
        and port == 443
        and u.path
        and any(host == base or host.endswith("." + base) for base in PUSH_HOSTS),
        "Push-Anbieter nicht freigegeben",
        422,
    )
    public = decoded(raw["keys"].get("p256dh"), 65)
    decoded(raw["keys"].get("auth"), 16)
    try:
        ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), public)
    except ValueError:
        raise HTTPException(422, "Push-Abonnement prüfen") from None
    return {"endpoint": url, "p256dh": raw["keys"]["p256dh"], "auth": raw["keys"]["auth"]}


def vapid_key(c, p):
    key = ec.generate_private_key(ec.SECP256R1())
    private = key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
    ).decode()
    public = encoded(
        key.public_key().public_bytes(
            serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
        )
    )
    item = make(c, p, "task_vapid", "Browser Push", {"public": public})
    c.run("INSERT INTO vault VALUES(?,?)", item["id"], seal(private))
    return item["id"]


def email_connection(c, p, cfg):
    co = resource(c, cfg.get("email"), "connection")
    check(
        co["rev"] == cfg.get("emailRev") and not co["meta"]["personal"] and can_connect(c, p, co),
        "E-Mail-Dienst nicht freigegeben oder geändert",
        409,
    )
    return co


def actor(c, p, owner=None, *, tasks=True):
    """Resolve the current cookie and optional UI account binding under this transaction."""
    user = current(c, p.session)
    check(
        user.scope is None and user.id == p.id and (owner is None or owner == user.id),
        "Anmeldung geändert · Ansicht neu öffnen",
        403,
    )
    if tasks:
        user.need("tasks")
    return user


def configuration(c):
    return c.setting("task_delivery", {})


@router.get("/task-channels/config")
def config(p: User, owner: str | None = None):
    with db() as c:
        actor(c, p, owner, tasks=False).require_admin()
        return {k: v for k, v in configuration(c).items() if k != "vapid"}


@router.put("/task-channels/config")
def update_config(body: Configuration, p: User, owner: str | None = None):
    with db(True) as c:
        user = actor(c, p, owner, tasks=False)
        user.require_admin()
        user.recent()
        old = configuration(c)
        check(body.revision == old.get("revision", 0), "Verwaltungseinstellungen geändert", 409)
        cfg = body.model_dump(exclude={"confirm"})
        cfg["revision"] += 1
        if body.email:
            email_connection(c, user, cfg)
            check(MAIL.fullmatch(body.sender), "Verifizierte Absenderadresse prüfen", 422)
        else:
            cfg.update(sender="", emailRev=None, emailPrice=None)
        if body.push:
            check(MAIL.fullmatch(body.contact), "Kontaktadresse für Web Push erforderlich", 422)
            cfg["vapid"] = old.get("vapid") or vapid_key(c, user)
        else:
            cfg.update(contact="", pushPrice=None)
        for kind, names in (
            ("email", ("email", "emailRev", "sender", "emailPrice")),
            ("push", ("push", "contact", "pushPrice")),
        ):
            if old.get(kind) and any(cfg.get(k) != old.get(k) for k in names):
                check(body.confirm, "Änderung trennt bestehende Kanalbindungen. Bitte bestätigen.", 428)
                c.run("DELETE FROM task_channels WHERE kind=?", kind)
        if not body.push and old.get("vapid"):
            c.run("DELETE FROM resources WHERE id=? AND kind='task_vapid'", old["vapid"])
        c.set("task_delivery", cfg)
        c.audit(user.id, "task.channels.configure")
    return {"ok": True}


def transport(c, p, kind):
    p.need("tasks")
    cfg = configuration(c)
    check(cfg.get(kind), "Zustellkanal nicht eingerichtet", 409)
    if kind == "email":
        co = email_connection(c, p, cfg)
        fingerprint = [co["id"], co["rev"], cfg["sender"], p.account["email"], cfg["emailPrice"]]
        return cfg, co, digest(encode(fingerprint))
    item = resource(c, cfg["vapid"], "task_vapid")
    return cfg, None, digest(encode([item["id"], cfg["contact"], cfg["pushPrice"]]))


def get_channel(c, p, oid, verified=True):
    row = c.one("SELECT * FROM task_channels WHERE id=? AND owner=?", oid, p.id)
    check(row and (not verified or row["verified"]), "Kanal nicht verbunden oder unbestätigt", 409)
    if row["kind"] == "push":
        check(
            row["session"] and (not p.session or p.session == row["session"]),
            "Dieses Gerät ist nicht mehr angemeldet",
            409,
        )
        check(current(c, row["session"]).id == p.id)
    cfg, co, binding = transport(c, p, row["kind"])
    check(binding == row["binding"], "Kanal geändert. Bitte erneut einrichten.", 409)
    return row, cfg, co


def describe_target(c, p, kind, oid, preview=False):
    row, cfg, co = get_channel(c, p, oid)
    check(kind == row["kind"], "Zustellkanal prüfen", 422)
    price = cfg[kind + "Price"]
    if preview:
        reserve(c, p, {"cost": price}, conn=co)
    return {
        "channel": "E-Mail" if kind == "email" else "Browser-Push",
        "target": p.account["email"] if kind == "email" else "Aktuelles Gerät",
        "cost": price,
        "binding": row["binding"],
    }


@router.get("/task-channels")
def channels(p: User, owner: str | None = None):
    with db() as c:
        p = actor(c, p, owner)
        cfg = configuration(c)
        result = {"email": False, "push": False, "revision": cfg.get("revision", 0), "items": []}
        for kind in ("email", "push"):
            try:
                _, co, _ = transport(c, p, kind)
                result[kind] = True
                result[kind + "Price"] = cfg[kind + "Price"]
                if kind == "push":
                    result["publicKey"] = resource(c, cfg["vapid"], "task_vapid")["meta"]["public"]
                elif co:
                    result["emailTarget"] = co["meta"]["url"]
            except HTTPException:
                continue
        for row in c.all(
            "SELECT * FROM task_channels WHERE owner=? AND (session IS NULL OR session=?)", p.id, p.session
        ):
            try:
                get_channel(c, p, row["id"], False)
                usable = True
            except HTTPException:
                usable = False
            result["items"].append(
                {
                    "id": row["id"],
                    "kind": row["kind"],
                    "verified": row["verified"],
                    "usable": usable,
                    "expires": None if row["verified"] else row["created"] + VALID_FOR,
                }
            )
        return result


@router.delete("/task-channels/{oid}")
def remove(oid: str, p: User, owner: str | None = None):
    with db(True) as c:
        p = actor(c, p, owner)
        check(
            c.run(
                "DELETE FROM task_channels WHERE id=? AND owner=? AND (session IS NULL OR session=?)",
                oid,
                p.id,
                p.session,
            ),
            "Kanal nicht vorhanden",
            404,
        )
        c.audit(p.id, "task.channels.remove", oid)
    return {"ok": True}


def push_message(c, cfg, payload, message):
    item = resource(c, cfg["vapid"], "task_vapid")
    signing_key = serialization.load_pem_private_key(secret(c, item).encode(), password=None)
    target = payload["endpoint"]
    u, _, _ = parts(target)
    token = jwt.encode(
        {"aud": "https://" + u.netloc, "exp": now() // 1000 + 3600, "sub": "mailto:" + cfg["contact"]},
        signing_key,
        algorithm="ES256",
    )
    body = http_ece.encrypt(
        encode(message).encode(),
        private_key=ec.generate_private_key(ec.SECP256R1()),
        dh=decoded(payload["p256dh"], 65),
        auth_secret=decoded(payload["auth"], 16),
        version="aes128gcm",
    )
    headers = {
        "Authorization": "vapid t=" + token + ", k=" + item["meta"]["public"],
        "TTL": "300",
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
    }
    return ({"internal": False, "queue": 8, "timeout": 15}, "", target, {"headers": headers, "data": body})


def prepare(c, row, cfg, co, pid, message):
    payload = decode(unseal(row["payload"]))
    if row["kind"] == "push":
        return push_message(c, cfg, payload, message)
    text = "Es gibt eine neue Benachrichtigung in Chatbob. Öffne dein Konto, um sie zu lesen."
    if message["purpose"] == "verify":
        text = (
            "Dein Bestätigungscode für Chatbob lautet "
            + message["proof"]
            + ". Er gilt zehn Minuten. Falls du die Anfrage nicht gestellt hast, ignoriere die Nachricht."
        )
    return (
        co["meta"],
        secret(c, co),
        co["meta"]["url"],
        {
            "headers": {"Idempotency-Key": pid},
            "json": {
                "from": cfg["sender"],
                "to": [payload["email"]],
                "text": text,
                "subject": "Chatbob · Benachrichtigung",
            },
        },
    )


async def deliver(prepared, kind, guard):
    cfg, key, url, kwargs = prepared
    async with asyncio.timeout(25):
        async with request(cfg, key, url, guard=guard, **kwargs) as resp:
            body = await bounded(resp, 32 * 1024)
            if kind == "email":
                try:
                    data = json.loads(body)
                except (ValueError, TypeError, RecursionError):
                    raise HTTPException(502, UNKNOWN) from None
                check(
                    isinstance(data, dict) and isinstance(data.get("id"), str) and data["id"], UNKNOWN, 502
                )
            else:
                check(resp.status in (201, 202), UNKNOWN, 502)


def charge(c, p, kind, cfg, co, key):
    bill, _ = reserve(c, p, {"cost": cfg[kind + "Price"]}, conn=co)
    record(
        c,
        key,
        {"owner": p.id, "model": "task-" + kind, "reservation": {**bill, "_held": True}},
        False,
        0,
        None,
    )


def settle(key):
    # The request may have been accepted even when the acknowledgement is
    # missing. Keep its estimated cost but free the concurrent slot on exit.
    with db(True) as c:
        c.run(
            "UPDATE usage SET counters=json_remove(counters,'$._held'), duration=max(0,?-at) WHERE id=? AND json_extract(counters,'$._held')=1",
            now(),
            key,
        )


@router.post("/task-channels/challenge")
async def challenge(body: Challenge, p: User, owner: str | None = None):
    check(body.consent, "Testzustellung ausdrücklich anfordern", 428)
    with db(True) as c:
        user = actor(c, p, owner)
        user.recent()
        cfg, co, binding = transport(c, user, body.kind)
        check(cfg["revision"] == body.revision, "Einstellungen geändert · Ziel erneut prüfen", 409)
        action = "task.channel.test." + body.kind
        check(
            not c.one(
                "SELECT 1 FROM audit WHERE actor=? AND action=? AND at>?", p.id, action, now() - 60000
            ),
            "Vor einer erneuten Testzustellung eine Minute warten",
            429,
        )
        if body.kind == "email":
            address = user.account["email"]
            check(MAIL.fullmatch(address), "Konto hat keine geeignete E-Mail-Adresse", 422)
            payload = {"email": address}
            target = digest(address)
            proof = f"{secrets.randbelow(100_000_000):08d}"
            session = None
        else:
            payload = subscription(body.subscription)
            target = digest(payload["endpoint"])
            proof = secrets.token_urlsafe(32)
            session = user.session
        c.run("DELETE FROM task_channels WHERE verified IS NULL AND created<=?", now() - VALID_FOR)
        check(
            not c.one(
                "SELECT 1 FROM task_channels WHERE kind=? AND (identity=? OR (owner=? AND session IS ?))",
                body.kind,
                target,
                p.id,
                session,
            ),
            "Verbindung bereits vorhanden. Vor erneuter Einrichtung trennen.",
            409,
        )
        oid = ident()
        c.run(
            """INSERT INTO task_channels(id,owner,session,kind,identity,binding,payload,challenge,created)
                 VALUES(?,?,?,?,?,?,?,?,?)""",
            oid,
            p.id,
            session,
            body.kind,
            target,
            binding,
            seal(encode(payload)),
            digest(oid + proof),
            now(),
        )
        row, cfg, co = get_channel(c, user, oid, False)
        prepared = prepare(c, row, cfg, co, oid, {"purpose": "verify", "id": oid, "proof": proof})
        c.audit(p.id, action, oid)

    def authorize():
        with db(True) as c:
            user = actor(c, p, owner)
            row, cfg, co = get_channel(c, user, oid, False)
            check(not row["verified"] and row["created"] > now() - VALID_FOR, "Code abgelaufen", 409)
            charge(c, user, row["kind"], cfg, co, oid)

    try:
        await deliver(prepared, body.kind, authorize)
    except (TimeoutError, HTTPException) as exc:
        with db(True) as c:
            c.run("DELETE FROM task_channels WHERE id=? AND verified IS NULL", oid)
            c.audit(p.id, "task.channel.test.failed", oid, "failed")
        if isinstance(exc, HTTPException):
            raise
        raise HTTPException(504, UNKNOWN) from None
    finally:
        settle(oid)
    return {"id": oid, "state": "submitted"}


@router.post("/task-channels/verify")
def verify(body: Proof, p: User, owner: str | None = None):
    with db(True) as c:
        user = actor(c, p, owner)
        row, _, _ = get_channel(c, user, body.id, False)
        check(
            not row["verified"] and row["created"] > now() - VALID_FOR and row["attempts"] < 5,
            "Testcode abgelaufen oder verbraucht",
            409,
        )
        accepted = hmac.compare_digest(row["challenge"], digest(body.id + body.proof))
        if accepted:
            c.run("UPDATE task_channels SET verified=?,challenge=NULL WHERE id=?", now(), body.id)
            c.audit(p.id, "task.channel.verified", body.id)
        else:
            c.run("UPDATE task_channels SET attempts=attempts+1 WHERE id=?", body.id)
    check(accepted, "Bestätigungscode nicht gültig", 422)
    if row["kind"] == "push":
        return {"ok": True, "display": notification_scope(p.session), "channel": row["id"]}
    return {"ok": True}


def within_window(schedule, due, stamp):
    """No catch-up or late channel handoff on an explicitly excluded local day."""
    if due < 0 or stamp <= due:
        return True
    wall = datetime.fromtimestamp(stamp / 1000, ZoneInfo(schedule["zone"])).replace(tzinfo=None)
    if wall.date().isoformat() in schedule.get("exceptDates", []):
        return False
    return not (
        stamp - due > 60_000 and schedule.get("until") and wall > datetime.fromisoformat(schedule["until"])
    )


def task_project(c, user, project, source=None):
    """Resolve the current project boundary without ever inheriting its audience."""
    if project is None:
        return None
    user.need("tasks")
    check(isinstance(project, str) and project and user.scope is None, "Projekt nicht verfügbar", 404)
    item = require(c, user, project, "project", "use")
    check(not item["expires"] and not item["meta"].get("archive"), "Projekt nicht verfügbar", 404)
    if source:
        f = require(c, user, source, "file", "use")
        check(not f["expires"] and f["project"] == project, "Datei gehört nicht zum Projekt", 404)
    return {"id": project, "name": item["name"], "rev": item["rev"], "local": policy_local(c, item)}


def eligibility(c, oid):
    job = c.one(
        """SELECT d.*,t.schedule,t.source,t.rev,t.state AS task_state,r.rev AS run_rev,
        (t.last=r.executed AND json_extract(r.detail,'$.timeChoice') IS NOT NULL) AS clock_paused
        FROM task_outbox d JOIN tasks t ON t.id=d.task AND d.owner=t.owner
        JOIN runs r ON r.task=d.task AND r.due=d.due
        JOIN notifications n ON n.id=d.notification AND n.owner=d.owner AND n.task=d.task
        WHERE d.id=?""",
        oid,
    )
    check(
        job
        and job["rev"] == job["run_rev"]
        and (
            job["task_state"] in ("active", "done")
            or (job["task_state"] == "paused" and (job["due"] < 0 or job["clock_paused"]))
        ),
        "Aufgabe geändert",
        409,
    )
    user = principal(c, job["owner"])
    user.need("tasks")
    schedule = decode(job["schedule"])
    project = task_project(c, user, schedule.get("project"), job["source"])
    check(not project or not project["local"], "Nur lokal · externe Zustellung gesperrt")
    check(within_window(schedule, job["due"], now()), "Zustellfenster abgelaufen", 409)
    check(
        not schedule.get("local") and job["channel"] == schedule.get("destination"), "Zustellung gesperrt"
    )
    if job["source"]:
        f = require(c, user, job["source"], "file", "use")
        check(not f["expires"] and not policy_local(c, f), "Dateizugriff geändert")
    row, cfg, co = get_channel(c, user, job["channel"])
    check(row["kind"] == schedule["channel"])
    return job, user, row, cfg, co


@router.post("/task-channels/push/{action}")
def push_status(action: Literal["permit", "shown"], body: Proof, p: User):
    """The service worker checks the currently signed-in account before displaying anything."""
    with db(True) as c:
        job, user, channel, _, _ = eligibility(c, body.id)
        check(p.id == user.id and channel["kind"] == "push" and channel["session"] == p.session)
        proof = digest(body.id + body.proof)
        expected = proof if action == "permit" else "shown:" + proof
        check(
            job["state"] in ("sending", "submitted", "unknown")
            and job["proof"]
            and job["updated"] > now() - VALID_FOR
            and hmac.compare_digest(job["proof"], expected)
        )
        if action == "shown":
            c.run(
                "UPDATE task_outbox SET state='delivered',proof=NULL,updated=?,reason=NULL WHERE id=?",
                now(),
                body.id,
            )
        else:
            c.run("UPDATE task_outbox SET proof=? WHERE id=?", "shown:" + proof, body.id)
            return {"ok": True, "display": notification_scope(p.session), "channel": channel["id"]}
    return {"ok": True}


async def dispatch_once():
    """Never replay an uncertain write. Single-process worker, atomic cross-process claim."""
    with db(True) as c:
        c.run(
            "UPDATE task_outbox SET state='unknown',reason=? WHERE state='sending' AND updated<?",
            UNKNOWN,
            now() - 120000,
        )
        c.run("DELETE FROM task_channels WHERE verified IS NULL AND created<=?", now() - VALID_FOR)
        item = c.one("SELECT * FROM task_outbox WHERE state='queued' ORDER BY created LIMIT 1")
        if not item:
            return False
        oid = item["id"]
        proof = secrets.token_urlsafe(32)
        c.run(
            "UPDATE task_outbox SET state='sending',updated=?,proof=? WHERE id=?",
            now(),
            digest(oid + proof),
            oid,
        )
    sent = False

    def authorize():
        nonlocal sent
        with db(True) as c:
            job, user, row, cfg, co = eligibility(c, oid)
            check(job["state"] == "sending" and not sent)
            charge(c, user, row["kind"], cfg, co, oid)
        sent = True

    try:
        with db() as c:
            _job, _user, row, cfg, co = eligibility(c, oid)
            prepared = prepare(c, row, cfg, co, oid, {"purpose": "notify", "id": oid, "proof": proof})
        await deliver(prepared, row["kind"], authorize)
        status, reason = "submitted", None
    except HTTPException as exc:
        rejected = bool(re.match(r"HTTP (400|401|403|404|405|410|413|422|429)\b", str(exc.detail)))
        status = "unknown" if sent and not rejected else "failed"
        reason = UNKNOWN if status == "unknown" else FAILURE
    except Exception as exc:  # noqa: BLE001 - malformed upstream replies must not trigger a retry
        logger.warning("task delivery failed (%s)", type(exc).__name__)
        status = "unknown" if sent else "failed"
        reason = UNKNOWN if sent else FAILURE
    finally:
        if sent:
            settle(oid)
    with db(True) as c:
        c.run(
            "UPDATE task_outbox SET state=?,updated=?,reason=? WHERE id=? AND state='sending'",
            status,
            now(),
            reason,
            oid,
        )
        c.audit(item["owner"], "task.channel.send", oid, status)
    return True


async def worker():
    while True:
        try:
            if await dispatch_once():
                continue
        except Exception as exc:  # noqa: BLE001 - isolate transport health from the local scheduler
            logger.warning("task delivery worker (%s)", type(exc).__name__)
        await asyncio.sleep(2)
