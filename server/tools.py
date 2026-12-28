"""Versioned tool registry and one-use, session-bound user approvals."""

from __future__ import annotations

import asyncio
import hmac
import json
import re
from contextlib import contextmanager
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from .auth import User
from .db import FEATURES, check, db, decode, digest, encode, ident, now, seal, unseal, valid
from .network import request, route
from .policy import current, grant, grants, listing, make, policy_local, require, resource
from .providers import can_connect, external, secret
from .quotas import record, reserve
from .tools_protocols import (
    OPERATION,
    VARIABLE,
    bounded_data,
    destination,
    invoke,
    mcp,
    openapi,
    schema,
    validate,
)

router = APIRouter(prefix="/api")
_running: dict[str, asyncio.Task] = {}
DAY = 86_400_000
APPROVAL_TTL = 5 * 60_000
STALE = "Parameter oder Ziel geändert · neue Vorschau erforderlich"
UNKNOWN = "Wirkung unklar. Vor einem erneuten Aufruf beim Ziel prüfen."


class Tool(BaseModel):
    name: str = Field(max_length=160)
    description: str = Field(max_length=2000)
    connection: str
    protocol: Literal["openapi", "mcp"] = "openapi"
    method: Literal["GET", "POST", "PUT", "PATCH", "DELETE"] = "GET"
    path: str = ""
    operation: str = Field(default="", max_length=160)
    source: Literal["api", "files", "knowledge", "email", "calendar", "repository"] = "api"
    risk: Literal["read", "draft", "write"] = "read"
    auth: Literal["personal", "service"] = "personal"
    timeout: int = Field(default=15, ge=1, le=90)
    maxKB: int = Field(default=64, ge=1, le=512)
    price: float | None = Field(default=None, ge=0, le=1000000, allow_inf_nan=False)
    currency: str = Field(default="EUR", pattern=r"^[A-Z]{3}$")
    active: bool = True
    groups: list[str] = Field(default=[], max_length=500)
    users: list[str] = Field(default=[], max_length=500)
    rights: list[str] = Field(default=[], max_length=len(FEATURES))
    consequence: str = Field(max_length=800)
    recipient: str = Field(default="", max_length=120)
    input: dict
    output: dict
    rev: int | None = None
    connectionRev: int | None = None


class Scope(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    project: str | None = None
    chat: str | None = None
    local: bool = False
    temporary: bool = False
    rev: int
    connectionRev: int


class Preview(Scope):
    args: dict
    release: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")


class Confirmation(Preview):
    token: str = Field(min_length=12, max_length=512)
    remember: bool = False


class Credential(BaseModel):
    key: str = Field(min_length=1, max_length=4096)
    rev: int
    connectionRev: int


class Discovery(BaseModel):
    protocol: Literal["openapi", "mcp"]
    auth: Literal["service", "personal"] = "personal"
    connection: str
    rev: int | None = None
    tool: str | None = None
    document: dict | None = None
    local: bool = False
    chat: str | None = None
    project: str | None = None


def connection(c, p, cid):
    co = resource(c, cid, "connection")
    check(not co["meta"]["personal"] and can_connect(c, p, co), "Dienst nicht freigegeben")
    return co


def scope(c, p, body, co):
    project = body.project
    local = body.local
    if body.chat:
        chat = require(c, p, body.chat, "chat", "edit")
        check(chat["project"] == project, "Projektzuordnung geändert", 409)
        if isinstance(body, Scope):
            check(bool(chat["expires"]) == body.temporary, "Gesprächsart geändert", 409)
        local = local or policy_local(c, chat)
    if project:
        pr = require(c, p, project, "project", "edit")
        local = local or policy_local(c, pr)
    check(not (local and external(co)), "Nur lokal · dieses Werkzeug kann Daten weiterleiten")
    return bool(local)


def credential_row(c, p, obj, co):
    return c.one(
        """SELECT r.id,v.secret FROM resources r JOIN vault v ON r.id=v.id
        WHERE owner=? AND kind='toolkey' AND json_extract(meta,'$.tool')=?
        AND json_extract(meta,'$.rev')=? AND json_extract(meta,'$.connectionRev')=?""",
        p.id,
        obj["id"],
        obj["rev"],
        co["rev"],
    )


def get_tool(c, p, oid):
    p.need("tools")
    obj = require(c, p, oid, "tool", "use")
    check(p.admin or any("use" in decode(g["actions"]) for g in grants(c, p, obj)))
    spec = obj["meta"]
    check(spec["active"], "Werkzeug deaktiviert", 409)
    for feature in spec["rights"]:
        p.need(feature)
    co = connection(c, p, spec["connection"])
    check(
        spec["connectionRev"] == co["rev"],
        "Verbindung geändert · Verwaltung muss Werkzeug neu freigeben",
        409,
    )
    return obj, co


def identity(c, p, obj, co):
    if obj["meta"]["auth"] == "service":
        return co["id"], secret(c, co)
    row = credential_row(c, p, obj, co)
    check(row, "Persönlichen Zugang erneut verbinden", 428)
    return row["id"], unseal(row["secret"])


def describe(c, p, obj, co):
    spec = obj["meta"]
    active = spec["active"] and spec["connectionRev"] == co["rev"] and can_connect(c, p, co)
    return {
        **{k: v for k, v in spec.items() if p.admin or k not in ("groups", "users")},
        "id": obj["id"],
        "rev": obj["rev"],
        "name": obj["name"],
        "target": destination(co["meta"], spec)[0],
        "active": bool(active),
        "external": bool(external(co)),
        "connectionRev": co["rev"],
        "connected": spec["auth"] == "service" or bool(credential_row(c, p, obj, co)),
        "needsReview": spec["connectionRev"] != co["rev"],
        "hasRule": bool(
            c.one(
                "SELECT 1 FROM resources WHERE kind='toolrule' AND owner=? AND expires>? AND json_extract(meta,'$.tool')=?",
                p.id,
                now(),
                obj["id"],
            )
        ),
    }


@router.get("/tools")
def tools(p: User):
    p.need("tools")
    with db() as c:
        result = []
        for obj in listing(c, p, "tool", "use"):
            try:
                co = (
                    resource(c, obj["meta"]["connection"], "connection")
                    if p.admin
                    else get_tool(c, p, obj["id"])[1]
                )
                result.append(describe(c, p, obj, co))
            except HTTPException:
                continue
        return result


def purge(c, oid, uid=None):
    """Remove personal results and all derived read rules. No external index is created."""
    suffix = " AND owner=?" if uid else ""
    params = (oid, uid) if uid else (oid,)
    c.run(
        "DELETE FROM resources WHERE kind IN ('toolkey','toolrule') AND json_extract(meta,'$.tool')=?"
        + suffix,
        *params,
    )
    c.run("DELETE FROM approvals WHERE object=?" + suffix, *params)


@router.put("/tools/{oid}")
def save(oid: str, body: Tool, p: User):
    p.require_admin()
    spec = body.model_dump(exclude={"rev", "name", "connectionRev"})
    name = valid(body.name)
    valid(body.description, 2000)
    valid(body.consequence, 800)
    check(set(body.rights) <= set(FEATURES), "Zusätzliche Rechte prüfen", 422)
    check(body.source == "api" or body.auth == "personal", "Konnektoren benötigen persönliche Zugänge", 422)
    spec["input"] = schema(body.input, True)
    spec["output"] = schema(body.output)
    if body.protocol == "openapi":
        check(
            body.method == "GET" or body.risk != "read", "Nur GET kann als Lesezugriff markiert werden", 422
        )
        for key in VARIABLE.findall(body.path):
            check(key in spec["input"].get("required", []), "Pfadparameter als Pflichtfeld angeben", 422)
    else:
        check(OPERATION.fullmatch(body.operation), "MCP-Funktionsname prüfen", 422)
        spec["method"] = "POST"
        spec["path"] = ""
    if body.source == "email" and body.risk != "read":
        check(body.recipient, "Für E-Mail den Empfänger angeben", 422)
    if body.recipient:
        check(
            body.recipient in spec["input"].get("required", []),
            "Empfängerfeld muss ein Pflichtfeld sein",
            422,
        )
    with db(True) as c:
        p = current(c, p.session)
        p.require_admin()
        co = connection(c, p, body.connection)
        check(body.connectionRev is None or body.connectionRev == co["rev"], STALE, 409)
        destination(co["meta"], spec)
        spec["connectionRev"] = co["rev"]
        if oid == "new":
            obj = make(c, p, "tool", name, spec)
            oid = obj["id"]
        else:
            obj = resource(c, oid, "tool")
            check(obj["rev"] == body.rev, "Version geändert", 409)
            check(
                not c.one("SELECT 1 FROM approvals WHERE object=? AND state='running'", oid),
                "Werkzeug wird gerade ausgeführt",
                409,
            )
            c.run(
                "UPDATE resources SET rev=rev+1,name=?,updated=?,meta=? WHERE id=?",
                name,
                now(),
                encode(spec),
                oid,
            )
            c.run("DELETE FROM grants WHERE object=?", oid)
            purge(c, oid)
            obj = resource(c, oid, "tool")
        for group in body.groups:
            grant(c, obj, "group", group, ["use"])
        for uid in body.users:
            grant(c, obj, "user", uid, ["use"])
        data = encode({"name": name, "settings": spec}).encode()
        c.run(
            "INSERT INTO versions(object,rev,author,created,note,data,hash) VALUES(?,?,?,?,?,?,?)",
            oid,
            obj["rev"],
            p.id,
            now(),
            "tool",
            data,
            digest(data),
        )
        c.audit(p.id, "tool.save", oid)
        return describe(c, p, obj, co)


@router.get("/tools/{oid}/history")
def history(oid: str, p: User):
    p.require_admin()
    with db() as c:
        resource(c, oid, "tool")
        return [
            {"rev": r["rev"], "created": r["created"], **decode(r["data"])}
            for r in c.all("SELECT * FROM versions WHERE object=? ORDER BY rev DESC", oid)
        ]


@router.put("/tools/{oid}/credential")
def connect(oid: str, body: Credential, p: User):
    check(re.fullmatch(r"[!-~]{1,4096}", body.key), "Zugangsdaten prüfen", 422)
    with db(True) as c:
        p = current(c, p.session)
        obj, co = get_tool(c, p, oid)
        check(obj["meta"]["auth"] == "personal", "Dienstkonto konfiguriert", 422)
        check((obj["rev"], co["rev"]) == (body.rev, body.connectionRev), STALE, 409)
        check(
            not c.one("SELECT 1 FROM approvals WHERE object=? AND owner=? AND state='running'", oid, p.id),
            "Aufruf noch aktiv",
            409,
        )
        purge(c, oid, p.id)
        key = make(
            c, p, "toolkey", obj["name"], {"tool": oid, "rev": obj["rev"], "connectionRev": co["rev"]}
        )
        c.run("INSERT INTO vault VALUES(?,?)", key["id"], seal(body.key))
        c.audit(p.id, "tool.connect", oid)
    return {"ok": True}


@router.delete("/tools/{oid}/credential")
def disconnect(oid: str, p: User):
    with db(True) as c:
        check(
            not c.one("SELECT 1 FROM approvals WHERE object=? AND owner=? AND state='running'", oid, p.id),
            "Aktive Aufrufe zuerst abbrechen",
            409,
        )
        purge(c, oid, p.id)
        c.audit(p.id, "tool.disconnect", oid)
    return {"ok": True}


@router.post("/tools/discover")
async def discover(body: Discovery, p: User):
    p.require_admin()
    if body.protocol == "openapi":
        return openapi(body.document)

    def guard():
        with db() as c:
            user = current(c, p.session)
            user.require_admin()
            co = connection(c, user, body.connection)
            check(co["rev"] == body.rev, STALE, 409)
            scope(c, user, body, co)
            if body.auth == "service":
                return co["meta"], secret(c, co)
            if not body.tool:
                return co["meta"], ""
            obj, bound = get_tool(c, user, body.tool)
            check(
                co["id"] == bound["id"]
                and obj["meta"]["auth"] == "personal"
                and obj["meta"]["protocol"] == "mcp"
            )
            return co["meta"], identity(c, user, obj, co)[1]

    cfg, key = guard()
    try:
        async with asyncio.timeout(25):
            return await mcp(cfg, key, route(cfg, "tool"), guard, 256 * 1024)
    except TimeoutError:
        raise HTTPException(504, "MCP-Server antwortet zu langsam") from None


@router.post("/tools/{oid}/test")
async def test_connection(oid: str, body: Scope, p: User):
    bound = None

    def guard():
        nonlocal bound
        with db() as c:
            user = current(c, p.session)
            obj, co = get_tool(c, user, oid)
            check((obj["rev"], co["rev"]) == (body.rev, body.connectionRev), STALE, 409)
            scope(c, user, body, co)
            credential, key = identity(c, user, obj, co)
            check(bound is None or bound == credential, STALE, 409)
            bound = credential
            return obj["meta"], co["meta"], key

    start = now()
    spec, cfg, key = guard()
    target = destination(cfg, spec)[0]
    try:
        async with asyncio.timeout(spec["timeout"]):
            if spec["protocol"] == "mcp":
                operations = await mcp(cfg, key, target, guard, 256 * 1024)
                check(
                    any(o["operation"] == spec["operation"] for o in operations),
                    "Funktion nicht gefunden",
                    502,
                )
            else:
                check(
                    not VARIABLE.search(target), "Dynamischen Pfad mit einer geprüften Eingabe testen", 422
                )
                async with request(cfg, key, target, "OPTIONS", guard=guard) as resp:
                    allow = resp.headers.get("Allow")
                    check(
                        not allow or spec["method"] in [v.strip() for v in allow.split(",")],
                        "Methode nicht verfügbar",
                        502,
                    )
        guard()
        return {"ms": now() - start, "protocol": spec["protocol"]}
    except TimeoutError:
        raise HTTPException(504, "Ziel antwortet zu langsam") from None


def rule(c, p, oid, fingerprint):
    return bool(
        c.one(
            """SELECT id FROM resources WHERE kind='toolrule' AND owner=? AND expires>?
             AND json_extract(meta,'$.tool')=? AND json_extract(meta,'$.fingerprint')=?""",
            p.id,
            now(),
            oid,
            fingerprint,
        )
    )


@router.delete("/tools/{oid}/rule")
def revoke(oid: str, p: User):
    with db(True) as c:
        c.run(
            "DELETE FROM resources WHERE owner=? AND kind='toolrule' AND json_extract(meta,'$.tool')=?",
            p.id,
            oid,
        )
        c.audit(p.id, "tool.rule.delete", oid)
    return {"ok": True}


def snapshot(c, p, oid, body):
    obj, co = get_tool(c, p, oid)
    if body.release is not None:
        from .extension_directory import check_release

        check_release(c, p, body.release, oid, "tool")
    spec = obj["meta"]
    check((obj["rev"], co["rev"]) == (body.rev, body.connectionRev), STALE, 409)
    local = scope(c, p, body, co)
    bounded_data(body.args)
    validate(spec["input"], body.args)
    target, rest = destination(co["meta"], spec, body.args)
    if spec["method"] == "GET":
        check(
            all(type(v) in (str, int, float, bool) for v in rest.values()),
            "GET erwartet einfache Parameter",
            422,
        )
    identity_id, key = identity(c, p, obj, co)
    recipient = body.args.get(spec["recipient"]) if spec["recipient"] else target
    check(
        isinstance(recipient, str) and recipient.strip() and len(recipient) <= 2048,
        "Empfänger fehlt oder ungültig",
        422,
    )
    data = {
        "tool": oid,
        "name": obj["name"],
        "target": target,
        "recipient": recipient,
        "price": spec["price"],
        "currency": spec["currency"],
        "risk": spec["risk"],
        "consequence": spec["consequence"],
        "keyId": identity_id,
        "localPolicy": local,
        **body.model_dump(exclude={"token", "remember"} | ({"release"} if body.release is None else set())),
    }
    data["fingerprint"] = digest(json.dumps(data, sort_keys=True, ensure_ascii=False))
    return data, obj, co, key


@router.post("/tools/{oid}/preview")
def preview(oid: str, body: Preview, p: User):
    with db(True) as c:
        p = current(c, p.session)
        data, obj, co, _ = snapshot(c, p, oid, body)
        spec = obj["meta"]
        reserve(c, p, {"cost": spec["price"], "toolSeconds": spec["timeout"]}, conn=co)
        check(
            c.one(
                "SELECT count(*) n FROM approvals WHERE owner=? AND state IN ('pending','approved','running') AND expires>?",
                p.id,
                now(),
            )["n"]
            < 40,
            "Zu viele offene Aufrufe",
            429,
        )
        can = (
            not body.temporary and spec["risk"] == "read" and spec["method"] == "GET" and spec["price"] == 0
        )
        applies = can and rule(c, p, oid, data["fingerprint"])
        aid, token = ident(), ident() + ident()
        payload = {
            **data,
            "created": now(),
            "session": p.session,
            "canRemember": can,
            "rule": applies,
            "digest": digest(token),
            "sent": False,
        }
        c.run(
            "INSERT INTO approvals(id,owner,object,rev,payload,state,expires) VALUES(?,?,?,?,?,'pending',?)",
            aid,
            p.id,
            oid,
            body.rev,
            seal(encode(payload)),
            now() + APPROVAL_TTL,
        )
        c.audit(p.id, "tool.preview", aid)
        return {
            "id": aid,
            "token": token,
            "canRemember": can,
            "rule": applies,
            **{k: data[k] for k in ("args", "target", "recipient", "consequence", "price", "currency")},
        }


def owned(c, p, aid):
    row = c.one("SELECT * FROM approvals WHERE owner=? AND id=? AND expires>?", p.id, aid, now())
    check(row, "Freigabe fehlt oder ist abgelaufen", 404)
    return row, decode(unseal(row["payload"]))


def recheck(c, p, row, payload, body):
    check(
        hmac.compare_digest(payload["digest"], digest(body.token)) and p.session == payload["session"],
        "Freigabe ungültig",
        403,
    )
    data, obj, co, key = snapshot(c, p, row["object"], body)
    check(data["fingerprint"] == payload["fingerprint"], STALE, 409)
    if payload["rule"]:
        check(rule(c, p, obj["id"], data["fingerprint"]), "Leseregel widerrufen", 409)
    return obj, co, key


@contextmanager
def transaction(p, aid, body, state):
    error = None
    with db(True) as c:
        user = current(c, p.session)
        row, payload = owned(c, user, aid)
        check(row["state"] == state, "Freigabe bereits verwendet oder verworfen", 409)
        try:
            obj, co, key = recheck(c, user, row, payload, body)
        except HTTPException as exc:
            # Commit invalidation even if the caller restores old arguments and tries again.
            c.run("UPDATE approvals SET state='rejected' WHERE id=?", aid)
            c.audit(p.id, "tool.invalid", aid, "blocked")
            error = exc
        else:
            yield c, user, payload, obj, co, key
    if error:
        raise error


@router.post("/tool-actions/{aid}/approve")
def approve(aid: str, body: Confirmation, p: User):
    with transaction(p, aid, body, "pending") as (c, user, payload, obj, _co, _key):
        if body.remember:
            check(
                payload["canRemember"], "Dauerregel nur für kostenfreie, identische GET-Lesezugriffe", 422
            )
            if not payload["rule"]:
                item = make(
                    c,
                    user,
                    "toolrule",
                    obj["name"],
                    {"tool": obj["id"], "fingerprint": payload["fingerprint"]},
                )
                c.run("UPDATE resources SET expires=? WHERE id=?", now() + 7 * DAY, item["id"])
                c.audit(p.id, "tool.rule.create", aid)
                payload["rule"] = True
        payload["remember"] = body.remember
        c.run("UPDATE approvals SET state='approved',payload=? WHERE id=?", seal(encode(payload)), aid)
        c.audit(p.id, "tool.approve", aid)
    return {"ok": True}


@router.post("/tool-actions/{aid}/execute")
async def execute(aid: str, body: Confirmation, p: User):
    with transaction(p, aid, body, "approved") as (c, user, payload, obj, co, key):
        check(payload["remember"] == body.remember, STALE, 409)
        spec = obj["meta"]
        charge, _ = reserve(c, user, {"toolSeconds": spec["timeout"], "cost": spec["price"]}, conn=co)
        started = now()
        # Reserve the administrative ceiling atomically before queueing any packet.
        record(c, aid, {"owner": p.id, "model": obj["id"], "reservation": charge}, False, 0, None)
        c.run(
            "UPDATE approvals SET state='running',expires=? WHERE id=?",
            started + (3600000 if body.temporary else DAY),
            aid,
        )
        c.audit(p.id, "tool.start", aid)
    sent = False

    def guard(submit=False):
        nonlocal sent
        with db(submit) as c:
            user = current(c, p.session)
            row, stored = owned(c, user, aid)
            check(row["state"] == "running", "Abgebrochen", 409)
            recheck(c, user, row, stored, body)
            if submit:
                check(not sent and not stored.get("sent"), "Doppelter Versand blockiert", 409)
                stored["sent"] = True
                c.run("UPDATE approvals SET payload=? WHERE id=?", seal(encode(stored)), aid)
                sent = True

    def submit():
        guard(True)

    outcome = {"state": "failed"}
    _running[aid] = asyncio.current_task()
    try:
        async with asyncio.timeout(spec["timeout"]):
            result = await invoke(co["meta"], key, payload["target"], spec, body.args, guard, submit)
        outcome = {"state": "done", "result": result}
    except asyncio.CancelledError:
        outcome = {"state": "cancelled", "detail": "Abgebrochen"}
    except TimeoutError:
        outcome = {"state": "failed", "detail": "Zeitlimit erreicht"}
    except HTTPException as exc:
        outcome = {"state": "failed", "detail": exc.detail}
    except Exception as exc:  # noqa: BLE001 - mark a possibly submitted write unknown on adapter failure
        # A transport plugin may fail after dispatch. Preserve uncertainty without logging request data.
        with db(True) as c:
            c.audit(p.id, "tool.error", aid, type(exc).__name__)
        outcome = {"state": "failed", "detail": "Ungültige Werkzeugantwort"}
    finally:
        _running.pop(aid, None)
    with db(True) as c:
        row = c.one("SELECT * FROM approvals WHERE id=?", aid)
        if outcome["state"] == "done":
            try:
                check(row and row["state"] == "running")
                recheck(c, current(c, p.session), row, decode(unseal(row["payload"])), body)
            except HTTPException:
                outcome = {"state": "cancelled", "detail": "Zugang oder Freigabe nicht mehr gültig"}
        if sent and spec["risk"] != "read" and outcome["state"] != "done":
            outcome = {"state": "unknown", "detail": UNKNOWN}
        duration = now() - started
        outcome.update(duration=duration, sent=sent)
        if row and row["state"] == "running":
            c.run(
                "UPDATE approvals SET state=?,result=? WHERE id=?",
                outcome["state"],
                seal(encode(outcome)),
                aid,
            )
        charge["toolSeconds"] = min(spec["timeout"], duration / 1000)
        if not sent:
            charge["cost"] = 0
        c.run("UPDATE usage SET counters=?,duration=? WHERE id=?", encode(charge), duration, aid)
        c.audit(p.id, "tool.finish", aid, outcome["state"])
    return outcome


@router.post("/tool-actions/{aid}/reject")
@router.post("/tool-actions/{aid}/cancel")
def cancel(aid: str, p: User, request_info: Request):
    rejecting = request_info.url.path.endswith("/reject")
    with db(True) as c:
        row, payload = owned(c, p, aid)
        check(
            row["state"] in (("pending", "approved") if rejecting else ("pending", "approved", "running")),
            "Aufruf bereits beendet",
            409,
        )
        sent = payload.get("sent", False)
        state = (
            "unknown" if sent and payload["risk"] != "read" else "rejected" if rejecting else "cancelled"
        )
        result = {
            "state": state,
            "sent": sent,
            "detail": UNKNOWN if state == "unknown" else "Vorgang beendet",
        }
        c.run("UPDATE approvals SET state=?,result=? WHERE id=?", state, seal(encode(result)), aid)
        c.audit(p.id, "tool.cancel", aid, state)
    task = _running.get(aid)
    if task and not task.done():
        task.get_loop().call_soon_threadsafe(task.cancel)
    return result


def action(c, p, row):
    data = decode(unseal(row["payload"]))
    values = {k: data[k] for k in Scope.model_fields}
    proposal = Preview(**values, args=data["args"], release=data.get("release"))
    live, obj, _co, _ = snapshot(c, p, row["object"], proposal)
    check(live["fingerprint"] == data["fingerprint"], STALE, 409)
    result = decode(unseal(row["result"])) if row.get("result") else {}
    source = (
        row["state"] == "done"
        and data["risk"] == "read"
        and not data["temporary"]
        and not data["localPolicy"]
        and obj["meta"]["source"] != "api"
        and result.get("result") is not None
    )
    if row["state"] == "unknown":
        result["detail"] = UNKNOWN
    return {
        "id": row["id"],
        "tool": row["object"],
        "rev": row["rev"],
        "state": row["state"],
        "name": data["name"],
        "target": data["target"],
        "created": data["created"],
        "project": data["project"],
        "chat": data["chat"],
        "rule": rule(c, p, obj["id"], data["fingerprint"]),
        "source": source,
        "sent": data.get("sent", False),
        **result,
    }


@router.get("/tool-actions")
def actions(p: User):
    p.need("tools")
    with db() as c:
        results = []
        for row in c.all(
            "SELECT * FROM approvals WHERE owner=? AND expires>? ORDER BY rowid DESC LIMIT 50", p.id, now()
        ):
            try:
                results.append(action(c, p, row))
            except HTTPException:
                continue
        return results


def connector_result(c, p, aid, project, chat):
    row, payload = owned(c, p, aid)
    info = action(c, p, row)
    check(
        info["source"]
        and info["project"] == project
        and (not info["chat"] or info["chat"] == chat)
        and not payload["localPolicy"],
        "Konnektorergebnis gehört zu einem anderen Kontext",
    )
    obj, _co = get_tool(c, p, info["tool"])
    refs = [
        {"id": obj["id"], "kind": "tool", "rev": obj["rev"], "action": "use", "feature": "tools"},
        {"id": payload["keyId"], "kind": "toolkey"},
    ]
    refs.extend({"feature": f} for f in obj["meta"]["rights"])
    return info, refs
