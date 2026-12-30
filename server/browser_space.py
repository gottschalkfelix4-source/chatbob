"""Temporary, session-bound reading room. Each external read consumes one preview."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from . import browser_transport as transport
from .auth import User
from .browser_reader import allowed_url, parse
from .db import check, db, encode, ident, now
from .network import bounded, request, resolve
from .policy import current, policy_local, require
from .quotas import record, reserve
from .research import PUBLIC_CONFIG, domain

router = APIRouter(prefix="/api/browser")
TTL = 20 * 60_000
MAX_PAGES = 12
MAX_BYTES = 4 * 1024 * 1024
PER_PAGE = 512 * 1024
TIME = 15
EXPIRED = "Browsersitzung beendet. Bitte neu öffnen."
STALE = "Vorschau nicht mehr gültig. Ziel erneut prüfen."


class Payload(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Targets(Payload):
    rev: str = Field(max_length=32)
    hosts: list[str] = Field(max_length=24)
    interactive: list[str] = Field(default_factory=list, max_length=24)


class Scope(Payload):
    project: str | None = Field(default=None, max_length=64)
    chat: str | None = Field(default=None, max_length=64)
    local: bool = False
    temporary: bool = False


class Plan(Payload):
    url: str = Field(min_length=1, max_length=2048)
    action: Literal["read", "handoff"] = "read"


class Visit(Plan):
    ticket: str = Field(min_length=32, max_length=32)


@dataclass
class Session:
    user: str
    login: str
    revision: str
    scope: Scope
    id: str = field(default_factory=ident)
    expires: int = field(default_factory=lambda: now() + TTL)
    steps: int = 0
    size: int = 0
    paused: bool = False
    pending: dict | None = None
    task: asyncio.Task | None = None
    live: transport.Live | None = None

    def summary(self):
        return {
            "id": self.id,
            "expires": self.expires,
            "steps": self.steps,
            "limit": transport.STEPS if self.live else MAX_PAGES,
            "bytes": self.size,
            "maxBytes": transport.BUDGET if self.live else MAX_BYTES,
            "busy": self.task is not None,
            "paused": self.paused,
        }


# Only the server event loop touches these values. No page, form value, password or
# cookie is stored in this registry. Restarting invalidates all previews.
_sessions: dict[str, Session] = {}


def access(p):
    p.need("web")
    p.need("research")
    check(p.scope is None, "Browsersitzung erforderlich")


def settings(c):
    return c.setting("browser.targets", {"hosts": [], "rev": ""})


def context(c, p, scope):
    access(p)
    local = scope.local
    if scope.chat:
        obj = require(c, p, scope.chat)
        check(
            obj["kind"] in ("chat", "snapshot") and obj["project"] == scope.project, "Kontext geändert", 409
        )
        local = local or policy_local(c, obj)
        check(not obj["expires"], "Im temporären Chat ist der Browser deaktiviert")
    if scope.project:
        project = require(c, p, scope.project, "project")
        check(not project["meta"].get("isolated"), "Nur Projektwissen · Browserabruf gesperrt")
        local = local or policy_local(c, project)
    check(not scope.temporary, "Im temporären Chat ist der Browser deaktiviert")
    check(not local, "Nur lokal · Browserabruf gesperrt")


def stop(s):
    s.pending = None
    if s.task and not s.task.done():
        s.task.cancel()


def remove(s):
    stop(s)
    if s.live:
        s.live.close()
    _sessions.pop(s.id, None)


def owned(p, sid):
    s = _sessions.get(sid)
    check(s and s.user == p.id and s.login == p.session, EXPIRED, 404)
    return s


def validate(c, s):
    check(s.expires > now() and _sessions.get(s.id) is s, EXPIRED, 410)
    p = current(c, s.login)
    check(p.id == s.user, EXPIRED, 403)
    context(c, p, s.scope)
    policy = settings(c)
    check(policy["rev"] == s.revision, "Erlaubte Ziele wurden geändert", 409)
    if s.live:
        check(s.live.idle > now(), EXPIRED, 410)
        check(s.live.host in policy.get("interactive", []) and s.live.host in policy["hosts"], EXPIRED)
    return p, policy["hosts"]


def collect():
    if not _sessions:
        return
    with db() as c:
        for s in list(_sessions.values()):
            try:
                validate(c, s)
            except HTTPException:
                remove(s)


def shutdown():
    for s in list(_sessions.values()):
        remove(s)


@router.get("/targets")
async def targets(p: User):
    access(p)
    with db() as c:
        return settings(c)


@router.put("/targets")
async def update_targets(body: Targets, p: User):
    # This setting only authorizes public HTTPS hostnames. Internal provider
    # approvals and the caller's client credentials are never reused here.
    hosts = []
    for value in body.hosts:
        host = domain(value)
        allowed_url("https://" + host + "/", [host])
        if host not in hosts:
            hosts.append(host)
    with db(True) as c:
        user = current(c, p.session)
        user.require_admin()
        user.recent()
        old = settings(c)
        check(old["rev"] == body.rev, "Zielliste wurde geändert. Bitte neu laden.", 409)
        enabled = list(dict.fromkeys(domain(value) for value in body.interactive))
        check(set(enabled) <= set(hosts), "Interaktive Ziele zuerst zum Lesen freigeben", 422)
        data = {"hosts": hosts, "interactive": enabled, "rev": ident()}
        c.set("browser.targets", data)
        c.audit(user.id, "browser.targets", data["rev"])
    collect()
    return data


def begin(scope, p, live=None):
    collect()
    with db(True) as c:
        user = current(c, p.session)
        context(c, user, scope)
        policy = settings(c)
        check(policy["hosts"], "Noch keine Ziele für den Browser freigegeben", 409)
        if live:
            check(
                live.host in policy.get("interactive", []) and live.host in policy["hosts"],
                "Diese Domain ist nur zum Lesen freigegeben",
            )
            check(
                sum(s.live is not None for s in _sessions.values()) < 3,
                "Alle drei Browserplätze sind belegt. Eine Sitzung beenden.",
                429,
            )
            reserve(c, user, {"toolSeconds": TIME, "cost": None})
        check(
            len(_sessions) < 128 and sum(s.user == p.id for s in _sessions.values()) < 3,
            "Andere Browsersitzung zuerst beenden",
            429,
        )
        s = Session(user.id, p.session, policy["rev"], scope, live=live)
        c.audit(user.id, "browser.interactive" if live else "browser.open", s.id)
    _sessions[s.id] = s
    return s, policy


@router.post("/sessions")
async def create(scope: Scope, p: User):
    s, policy = begin(scope, p)
    return {**s.summary(), "hosts": policy["hosts"]}


@router.get("/sessions/{sid}")
async def status(sid: str, p: User):
    s = owned(p, sid)
    with db() as c:
        validate(c, s)
    return s.summary()


@router.post("/sessions/{sid}/plan")
async def preview(sid: str, body: Plan, p: User):
    s = owned(p, sid)
    check(not s.live, STALE, 409)
    check(s.task is None, "Ein Abruf läuft bereits", 409)
    s.pending = None
    with db() as c:
        user, hosts = validate(c, s)
        check(not s.paused, "Sitzung pausiert · zuerst Lesen fortsetzen", 409)
        url = allowed_url(body.url, hosts)
        check(s.steps < MAX_PAGES and s.size < MAX_BYTES, "Sitzungslimit erreicht", 429)
        _, warnings = reserve(c, user, {"toolSeconds": TIME, "cost": None})
    s.pending = {
        "url": url,
        "ticket": ident(),
        "action": body.action,
        "expires": min(now() + 90_000, s.expires),
        "warnings": warnings,
        "limit": min(PER_PAGE, MAX_BYTES - s.size),
    }
    return s.pending


async def retrieve(s, url, hosts, action, limit):
    def guard():
        with db() as c:
            validate(c, s)
        task = asyncio.current_task()
        check(not task or not task.cancelling(), "Abruf beendet", 409)

    guard()
    if action == "handoff":
        # Explicit user control. No server login and no forwarding of form data.
        await resolve(url, False)
        guard()
        return {"handoff": url}, 0
    async with request(PUBLIC_CONFIG, "", url, "GET", guard=guard) as resp:
        check(
            resp.content_type in ("text/html", "application/xhtml+xml", "text/plain"),
            "Format nicht lesbar",
            502,
        )
        data = await bounded(resp, limit)
        mime, encoding = resp.content_type, resp.charset
    guard()
    page = await asyncio.to_thread(parse, data, mime, encoding, url, hosts)
    guard()
    return {"page": {**page, "url": url, "fetched": now()}}, len(data)


@router.post("/sessions/{sid}/visit")
async def visit(sid: str, body: Visit, p: User):
    s = owned(p, sid)
    check(not s.live, STALE, 409)
    check(s.task is None, "Ein Abruf läuft bereits", 409)
    check(not s.paused, "Sitzung pausiert · zuerst Lesen fortsetzen", 409)
    plan, s.pending = s.pending, None
    check(
        plan
        and plan["expires"] > now()
        and body.ticket == plan["ticket"]
        and body.url == plan["url"]
        and body.action == plan["action"],
        STALE,
        409,
    )
    job, started = ident(), now()
    with db(True) as c:
        user, hosts = validate(c, s)
        check(allowed_url(body.url, hosts) == body.url, STALE, 409)
        charge, _ = reserve(c, user, {"toolSeconds": TIME, "cost": None})
        charge["_held"] = 1
        record(c, job, {"owner": p.id, "model": "browser", "reservation": charge}, False, 0, None)
        c.audit(user.id, "browser." + body.action, job, "started")
    s.steps += 1
    task = asyncio.create_task(retrieve(s, body.url, hosts, body.action, plan["limit"]))
    s.task = task
    state = "error"
    try:
        async with asyncio.timeout(TIME):
            packet, size = await task
        with db() as c:
            validate(c, s)
        s.size += size
        s.paused = body.action == "handoff"
        state = "ok"
    except TimeoutError:
        raise HTTPException(504, "Zeitlimit beim Seitenabruf") from None
    except asyncio.CancelledError:
        state = "cancelled"
        if asyncio.current_task().cancelling():
            raise
        raise HTTPException(409, "Abruf beendet") from None
    finally:
        s.task = None
        if state != "ok":
            # Bound traffic even when a server sends a partial or oversized response.
            s.size += plan["limit"]
        duration = max(0, now() - started)
        charge.pop("_held")
        charge["toolSeconds"] = min(TIME, duration / 1000)
        with db(True) as c:
            c.run("UPDATE usage SET counters=?,duration=? WHERE id=?", encode(charge), duration, job)
            c.audit(p.id, "browser.finish", job, state)
    return {**packet, "session": s.summary()}


@router.post("/sessions/{sid}/resume")
async def resume(sid: str, body: Payload, p: User):
    """Re-enable planning only. No external actions, browser secrets or drafts are accepted."""
    s = owned(p, sid)
    check(not s.live, STALE, 409)
    with db(True) as c:
        user, _ = validate(c, s)
        check(s.task is None and s.paused, "Keine pausierte Sitzung", 409)
        c.audit(user.id, "browser.resume", s.id)
    s.pending = None
    s.paused = False
    return s.summary()


@router.post("/sessions/{sid}/cancel")
async def cancel(sid: str, p: User):
    s = owned(p, sid)
    if s.live:
        remove(s)
    else:
        stop(s)
    return {"cancelled": True}


@router.delete("/sessions/{sid}")
async def close(sid: str, p: User):
    s = owned(p, sid)
    remove(s)
    with db(True) as c:
        c.audit(p.id, "browser.close", sid)
    return {"closed": True}
