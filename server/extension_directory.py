"""Internal review of existing versioned workspace items. Listing never grants access."""

from __future__ import annotations

import json
from typing import Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from .auth import User
from .db import check, db, decode, digest, encode, ident, now
from .policy import allowed, current, info, listing, policy_local, principal, require, resource
from .providers import external, get_model

router = APIRouter(prefix="/directory")
KINDS = ("assistant", "template", "tool")
STALE = "Stand oder Berechtigungen geändert · erneut prüfen"
MISSING = "Verzeichniseintrag nicht verfügbar"


class Locked(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    stamp: str = Field(pattern=r"^[a-f0-9]{64}$")


class Decision(Locked):
    confirmed: bool


class ReviewDecision(Decision):
    scope: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")


class Recipient(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    type: Literal["user", "group"]
    id: str = Field(min_length=1, max_length=128)


class Proposal(Decision):
    audience: list[Recipient] = Field(min_length=1, max_length=100)


class Exclusion(Proposal):
    scope: str = Field(pattern=r"^[a-f0-9]{64}$")


def _stamp(*parts):
    return digest(
        json.dumps(parts, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    )


def _browser(p):
    check(p.scope is None, "Nur im angemeldeten Arbeitsbereich")


def _source(c, p, oid):
    _browser(p)
    obj = require(c, p, oid, action="use")
    check(obj["kind"] in KINDS and not obj["expires"] and allowed(c, p, obj), MISSING, 404)
    p.need("tools" if obj["kind"] == "tool" else "chat")
    return obj


def _can_submit(c, p, oid):
    obj = _source(c, p, oid)
    p.need("share")
    if obj["kind"] == "tool":
        p.require_admin()
    else:
        check(p.id == obj["owner"], "Nur die Eigentümerin oder der Eigentümer kann einreichen")
    return obj


def _version(c, obj):
    row = c.one("SELECT data,hash FROM versions WHERE object=? AND rev=?", obj["id"], obj["rev"])
    # Match the version row as well as today's live copy. Both are required by the native workflows.
    saved = {"name": obj["name"], "settings" if obj["kind"] == "tool" else "meta": obj["meta"]}
    check(
        row and digest(row["data"]) == row["hash"] and _stamp(decode(row["data"])) == _stamp(saved),
        STALE,
        409,
    )
    return row["hash"]


def _tool_plan(c, p, obj):
    from .tools import get_tool
    from .tools_protocols import destination

    item, co = get_tool(c, p, obj["id"])
    spec = item["meta"]
    check(not co["meta"]["personal"], "Persönliche Verbindung nicht teilbar")
    plan = {
        key: spec[key]
        for key in (
            "auth",
            "risk",
            "protocol",
            "method",
            "operation",
            "description",
            "consequence",
            "recipient",
            "source",
            "input",
            "output",
            "price",
            "currency",
            "maxKB",
            "timeout",
            "rights",
        )
    }
    return {
        **plan,
        "id": item["id"],
        "name": item["name"],
        "rev": item["rev"],
        "connectionRev": co["rev"],
        "external": external(co),
        "target": destination(co["meta"], spec)[0],
    }


def _manifest(c, p, obj, *, activating=False):
    """No trial, credentials, membership lists or file contents in the review plan."""
    from .assistants import _dependencies, _private_content, _verified

    kind, meta = obj["kind"], obj["meta"]
    check(not meta.get("archive"), "Archivierte Einträge zuerst wiederherstellen", 409)
    check(kind != "assistant" or _verified(obj), "Assistent zuerst privat testen und veröffentlichen", 409)
    _private_content(obj["name"], meta)
    hashed = _version(c, obj)
    local = policy_local(c, obj)
    rights = {"tools" if kind == "tool" else "chat"}
    if kind == "template" and meta.get("fields", {}).get("mode") == "copy":
        rights.update(("office", "upload", "export"))
    files, tools, model, content, fingerprints = [], [], None, {}, []
    if kind == "tool":
        tools = [_tool_plan(c, p, obj)]
    else:
        deps = _dependencies(c, p, meta, local, publication=True, saving=not activating)
        local, files = deps["local"], deps["files"]
        for file in files:
            row = c.one("SELECT hash FROM versions WHERE object=? AND rev=?", file["id"], file["rev"])
            check(row, STALE, 409)
            fingerprints.append(row["hash"])
        if deps["model"]:
            check(all(meta.get(k) == v for k, v in deps["model"].items()), STALE, 409)
            m, co = get_model(c, p, meta["model"], local)
            model = {
                **deps["model"],
                "name": m["name"],
                "target": co["meta"]["url"],
                "external": external(co),
            }
        for ref in deps["tools"]:
            tool = resource(c, ref["id"], "tool")
            fingerprints.append(_version(c, tool))
            tools.append(_tool_plan(c, p, tool))
        keys = (
            ("instructions", "format", "style", "starters", "memory")
            if kind == "assistant"
            else ("text", "format", "fields")
        )
        content = {key: meta.get(key) for key in keys}
    for tool in tools:
        rights.update(["tools", *tool["rights"]])
    plan = {
        "kind": kind,
        "name": obj["name"],
        "rev": obj["rev"],
        "local": bool(local),
        "description": meta.get("description", ""),
        "files": files,
        "tools": tools,
        "model": model,
        "rights": sorted(rights),
        "content": content,
    }
    _private_content(obj["name"], plan)
    return plan, _stamp(obj["id"], obj["owner"], hashed, fingerprints, plan)


def _eligible(c, obj):
    rows = c.all(
        """SELECT g.audience AS type,g.target AS id,g.actions,g.expires,
         CASE WHEN g.audience='user' THEN a.name ELSE t.name END AS name
         FROM grants g LEFT JOIN accounts a ON g.audience='user' AND g.target=a.id AND a.state='active'
         LEFT JOIN groups t ON g.audience='group' AND g.target=t.id
         WHERE g.object=? AND (g.expires IS NULL OR g.expires>?) AND (a.id IS NOT NULL OR t.id IS NOT NULL)
         ORDER BY g.audience,g.target""",
        obj["id"],
        now(),
    )
    return [
        {k: r[k] for k in ("type", "id", "expires", "name")} for r in rows if "use" in decode(r["actions"])
    ]


def _pinned(grants):
    return [{k: r[k] for k in ("type", "id", "expires")} for r in grants]


def _selected(c, obj, identities):
    audience = [g for g in _eligible(c, obj) if (g["type"], g["id"]) in identities]
    check(len(audience) == len(identities) and audience, STALE, 409)
    return audience


def _entry(c, eid):
    check(isinstance(eid, str) and len(eid) == 32, MISSING, 404)
    row = c.one("SELECT * FROM extension_releases WHERE id=?", eid)
    check(row, MISSING, 404)
    return row


def _member(p, row):
    return any(
        g["id"] == p.id if g["type"] == "user" else g["id"] in p.gids
        for g in decode(row["audience"])
        if "withdrawn" not in g
    )


def _scope(row, audience):
    # Bind an exclusion to the selection as displayed, including renamed targets.
    return _stamp(row["id"], row["stamp"], row["state"], row["audience"], audience)


def _validate(c, p, row, obj, *, activating=False):
    """Verify immutable subject, dependencies, selected grants and the current reviewer."""
    check(row["ended"] is None and obj["id"] == row["object"] and obj["rev"] == row["rev"], STALE, 409)
    pins = decode(row["audience"])
    remaining = [g for g in pins if "withdrawn" not in g]
    selected = _selected(c, obj, {(g["type"], g["id"]) for g in remaining})
    check(_pinned(selected) == remaining, STALE, 409)
    plan, basis = _manifest(c, p, obj, activating=activating)
    # Validate the immutable original approval. A later exclusion can only reduce its reach.
    check(row["stamp"] == _stamp(basis, _pinned(pins)), STALE, 409)
    try:
        # Membership, account state and feature rights can change without a revision bump.
        applicant = principal(c, row["submitted_by"])
        _can_submit(c, applicant, obj["id"])
        responsible = {applicant.id: applicant}
        if row["reviewer"]:
            reviewer = principal(c, row["reviewer"])
            reviewer.require_admin()
            _source(c, reviewer, obj["id"])
            responsible[reviewer.id] = reviewer
        else:
            check(row["state"] == "pending")
        # A visitor's access cannot replace either signatory's dependency rights. These
        # checks require no personal credentials and never use a signatory's connection.
        for actor in responsible.values():
            if actor.id != p.id and (plan["files"] or plan["tools"] or plan["model"]):
                _, reviewed_basis = _manifest(c, actor, obj)
                check(reviewed_basis == basis, STALE, 409)
    except HTTPException:
        raise HTTPException(409, STALE) from None
    return plan, selected


def check_release(c, p, eid, oid, kind, *, activating=True):
    """Also called before assistant delivery, template insertion and tool approval transitions."""
    _browser(p)
    row = _entry(c, eid)
    check(row["state"] == "published" and row["object"] == oid and _member(p, row), MISSING, 404)
    obj = _source(c, p, oid)
    check(obj["kind"] == kind, MISSING, 404)
    _validate(c, p, row, obj, activating=activating)
    return obj


@router.get("/sources")
def sources(p: User):
    with db() as c:
        user = current(c, p.session)
        _browser(user)
        user.need("share")
        result = []
        for kind in KINDS:
            if (kind == "tool" and not user.admin) or (kind != "tool" and "chat" not in user.rights):
                continue
            for obj in listing(c, user, kind, "use"):
                if kind != "tool" and obj["owner"] != user.id:
                    continue
                if obj["meta"].get("archive"):
                    continue
                if c.one("SELECT 1 FROM extension_releases WHERE object=? AND ended IS NULL", obj["id"]):
                    continue
                result.append({k: obj[k] for k in ("id", "kind", "rev", "name")})
        return result


@router.get("/options/{oid}")
def options(oid: str, p: User):
    with db() as c:
        user = current(c, p.session)
        obj = _can_submit(c, user, oid)
        plan, basis = _manifest(c, user, obj)
        grants = _eligible(c, obj)
        return {"plan": plan, "audience": grants, "stamp": _stamp(basis, grants)}


@router.post("/submit/{oid}")
def submit(oid: str, body: Proposal, p: User):
    with db(True) as c:
        user = current(c, p.session)
        obj = _can_submit(c, user, oid)
        check(body.confirmed, "Rechte und Zielgruppe bestätigen", 428)
        _, basis = _manifest(c, user, obj)
        grants = _eligible(c, obj)
        check(body.stamp == _stamp(basis, grants), STALE, 409)
        wanted = {(g.type, g.id) for g in body.audience}
        check(len(wanted) == len(body.audience), "Zielgruppe mehrfach gewählt", 422)
        pinned = _pinned(_selected(c, obj, wanted))
        check(
            not c.one("SELECT 1 FROM extension_releases WHERE object=? AND ended IS NULL", oid),
            "Bereits eingereicht · erst zurückziehen",
            409,
        )
        check(
            c.one(
                "SELECT count(*) n FROM extension_releases WHERE submitted_by=? AND created>?",
                user.id,
                now() - 3600000,
            )["n"]
            < 100,
            "Zu viele Einreichungen",
            429,
        )
        eid = ident()
        c.run(
            """INSERT INTO extension_releases(id,object,rev,submitted_by,state,stamp,audience,created)
                 VALUES(?,?,?,?,'pending',?,?,?)""",
            eid,
            oid,
            obj["rev"],
            user.id,
            _stamp(basis, pinned),
            encode(pinned),
            now(),
        )
        c.audit(user.id, "extension.submit", eid)
        return {"id": eid, "state": "pending"}


def _summary(row, obj):
    return {
        "id": row["id"],
        "object": obj["id"],
        "name": obj["name"],
        "kind": obj["kind"],
        **{k: row[k] for k in ("rev", "state", "created", "reviewed", "published", "ended", "stamp")},
    }


def _management(p, row):
    return p.admin or p.id == row["submitted_by"]


def _visible(c, user, row, *, manage=False, detail=False):
    _browser(user)
    if manage:
        check(_management(user, row), MISSING, 404)
    else:
        check(row["state"] == "published" and _member(user, row), MISSING, 404)
    # Administration does not bypass the source object's use permission.
    try:
        obj = _source(c, user, row["object"])
    except HTTPException:
        # A signatory who lost source access must still be able to withdraw. Never
        # reveal current or previous source identifiers, titles, permissions or users.
        if not manage or row["ended"] or user.id not in (row["submitted_by"], row["reviewer"]):
            raise
        return {
            **{k: row[k] for k in ("id", "rev", "state", "stamp", "created", "reviewed", "published")},
            "kind": "hidden",
            "name": "",
            "withdraw": True,
            "problem": STALE,
        }
    result = _summary(row, obj)
    if row["ended"]:
        return result
    result.update(
        withdraw=manage,
        approve=manage and user.admin and row["state"] == "pending",
        publish=manage and user.admin and row["state"] == "approved" and row["reviewer"] == user.id,
    )
    try:
        plan, audience = _validate(c, user, row, obj)
    except HTTPException:
        if not manage:
            raise
        return {**result, "problem": STALE, "approve": False, "publish": False}
    result.update(description=plan["description"], rights=plan["rights"], local=plan["local"])
    if detail:
        result["plan"] = plan
        if manage:
            result["audience"] = audience
            result["scope"] = _scope(row, audience)
            result["removed"] = len(decode(row["audience"])) - len(audience)
            result["exclude"] = row["state"] == "published" and len(audience) > 1
    return result


@router.get("")
def entries(
    p: User,
    view: Literal["catalog", "manage"] = "catalog",
    q: str = Query("", max_length=140),
    limit: int = Query(60, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    with db() as c:
        user = current(c, p.session)
        _browser(user)
        manage = view == "manage"
        conditions = "state='published'" if not manage else ("1" if user.admin else "submitted_by=?")
        args = [] if not manage or user.admin else [user.id]
        rows = c.execute(
            "SELECT * FROM extension_releases WHERE "
            + conditions
            + " ORDER BY ended IS NOT NULL,created DESC,id",
            args,
        )
        result = []
        needle = q.strip().casefold()
        for row in rows:
            try:
                entry = _visible(c, user, row, manage=manage)
            except HTTPException:
                continue
            if needle not in (entry["name"] + " " + entry.get("description", "")).casefold():
                continue
            if offset:
                offset -= 1
                continue
            result.append(entry)
            if len(result) > limit:
                break
        return {"items": result[:limit], "more": len(result) > limit}


@router.get("/entry/{eid}")
def detail(eid: str, p: User, view: Literal["catalog", "manage"] = "catalog"):
    with db() as c:
        user = current(c, p.session)
        return _visible(c, user, _entry(c, eid), manage=view == "manage", detail=True)


@router.post("/entry/{eid}/open")
def launch(eid: str, body: Locked, p: User):
    from .tools import describe, get_tool

    with db(True) as c:
        user = current(c, p.session)
        row = _entry(c, eid)
        obj = resource(c, row["object"])
        check_release(c, user, eid, obj["id"], obj["kind"])
        check(body.stamp == row["stamp"], STALE, 409)
        if obj["kind"] == "tool":
            item = describe(c, user, *get_tool(c, user, obj["id"]))
            check(item["connected"], "Eigenen Zugang im Bereich Werkzeuge verbinden", 409)
        else:
            item = info(c, user, obj)
            item["ownerName"] = c.one("SELECT name FROM accounts WHERE id=?", obj["owner"])["name"]
            item["local"] = policy_local(c, obj)
        c.audit(user.id, "extension.open", eid)
        return {**item, "releaseId": eid}


@router.post("/entry/{eid}/exclude")
def exclude(eid: str, body: Exclusion, p: User):
    """Revoke one or more gallery routes, without changing direct resource grants."""
    with db(True) as c:
        user = current(c, p.session)
        _browser(user)
        row = _entry(c, eid)
        check(_management(user, row), MISSING, 404)
        check(body.confirmed, "Rücknahme ausdrücklich bestätigen", 428)
        check(row["state"] == "published" and body.stamp == row["stamp"], STALE, 409)
        obj = _source(c, user, row["object"])
        _, audience = _validate(c, user, row, obj)
        check(body.scope == _scope(row, audience), STALE, 409)
        wanted = {(g.type, g.id) for g in body.audience}
        check(len(wanted) == len(body.audience), "Zielgruppe mehrfach gewählt", 422)
        active = {(g["type"], g["id"]) for g in audience}
        check(wanted <= active, STALE, 409)
        check(wanted < active, "Für alle Empfänger den gesamten Eintrag zurückziehen", 422)
        pins = decode(row["audience"])
        stamp = now()
        for g in pins:
            if (g["type"], g["id"]) in wanted:
                g["withdrawn"] = stamp
        c.run("UPDATE extension_releases SET audience=? WHERE id=?", encode(pins), eid)
        c.audit(user.id, "extension.exclude", eid)
        return {"id": eid, "state": "published", "remaining": len(active - wanted)}


@router.post("/entry/{eid}/{decision}")
def decide(
    eid: str, decision: Literal["approve", "publish", "reject", "withdraw"], body: ReviewDecision, p: User
):
    with db(True) as c:
        user = current(c, p.session)
        _browser(user)
        row = _entry(c, eid)
        check(_management(user, row), MISSING, 404)
        check(body.confirmed, "Entscheidung ausdrücklich bestätigen", 428)
        check(not row["ended"] and body.stamp == row["stamp"], STALE, 409)
        stamp = now()
        if decision == "withdraw":
            state = "withdrawn"
        else:
            user.require_admin()
            obj = _source(c, user, row["object"])
            if decision == "reject":
                check(row["state"] in ("pending", "approved"), STALE, 409)
                state = "rejected"
            else:
                _, audience = _validate(c, user, row, obj)
                if body.scope is not None:
                    check(body.scope == _scope(row, audience), STALE, 409)
                if decision == "approve":
                    check(row["state"] == "pending", STALE, 409)
                    state = "approved"
                    c.run(
                        "UPDATE extension_releases SET reviewer=?,reviewed=? WHERE id=?",
                        user.id,
                        stamp,
                        eid,
                    )
                else:
                    check(row["state"] == "approved" and row["reviewer"] == user.id, STALE, 409)
                    state = "published"
                    c.run("UPDATE extension_releases SET published=? WHERE id=?", stamp, eid)
        if state in ("rejected", "withdrawn"):
            c.run("UPDATE extension_releases SET ended=?,audience='[]' WHERE id=?", stamp, eid)
        c.run("UPDATE extension_releases SET state=? WHERE id=?", state, eid)
        c.audit(user.id, "extension." + decision, eid)
        return {"id": eid, "state": state}
