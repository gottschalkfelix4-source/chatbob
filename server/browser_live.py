"""Human-controlled interactive browser. No endpoint here is a model or API-key tool."""

from __future__ import annotations

import asyncio
import os
import re
from typing import Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Request
from pydantic import Field

from . import browser_space as room
from . import browser_transport as transport
from .auth import User
from .browser_reader import allowed_url
from .db import check, db, encode, ident, now
from .quotas import record, reserve
from .research import domain

router = APIRouter(prefix="/api/browser")
CONTROL_BUSY = "Eine Bedienung läuft bereits. Kurz warten."
SECURE = "Interaktive Anmeldung erfordert HTTPS oder einen lokalen Zugang über localhost."
IDLE = 5 * 60_000
KEYS = (
    "Tab",
    "Shift+Tab",
    "Enter",
    "Space",
    "Escape",
    "Backspace",
    "Delete",
    "ArrowDown",
    "ArrowUp",
    "ArrowLeft",
    "ArrowRight",
    "Home",
    "End",
    "PageUp",
    "PageDown",
    "Control+a",
)


class Start(room.Payload):
    scope: room.Scope
    url: str = Field(min_length=1, max_length=2048)
    width: int = Field(ge=320, le=1280)
    height: int = Field(ge=360, le=900)


class Control(room.Payload):
    action: Literal[
        "screen",
        "go",
        "back",
        "forward",
        "reload",
        "click",
        "hover",
        "scroll",
        "key",
        "insert",
        "pause",
        "resume",
    ]
    generation: int = Field(default=0, ge=0)
    url: str | None = Field(default=None, max_length=2048)
    x: int | None = Field(default=None, ge=0, lt=1280)
    y: int | None = Field(default=None, ge=0, lt=900)
    key: str | None = Field(default=None, max_length=24)
    dy: int | None = Field(default=None, ge=-1200, le=1200)
    value: str | None = Field(default=None, min_length=1, max_length=4096, repr=False)
    focus: str | None = Field(default=None, max_length=64)
    secret: bool = False
    fresh: bool = False


class Decision(room.Payload):
    tickets: list[str] = Field(min_length=1, max_length=24)
    approve: bool


def secure(req):
    # The origin setting is also used by the CSRF boundary. A loopback SSH tunnel
    # works without TLS. A plaintext LAN deployment cannot collect login data.
    configured = os.getenv("CHATBOB_ORIGIN", "")
    u = urlsplit(configured) if configured else req.url
    if u.scheme == "https" and (req.url.scheme == "https" or os.getenv("CHATBOB_HTTPS") == "1"):
        return True
    loopback = {"127.0.0.1", "::1", "localhost"}
    return u.hostname in loopback and req.url.hostname in loopback


@router.get("/engine")
async def engine(req: Request, p: User):
    room.access(p)
    return {"ready": await transport.available(), "secure": secure(req)}


def guard(s):
    with db() as c:
        room.validate(c, s)
    task = asyncio.current_task()
    check(not task or not task.cancelling(), room.EXPIRED, 409)


def public_view(raw, live):
    """Allowlist the data passed from the disposable display to the web client."""
    if not raw:
        return None
    elements = []
    for item in raw["visible"][:48]:
        if (
            isinstance(item["x"], int)
            and 0 <= item["x"] < live.width
            and isinstance(item["y"], int)
            and 0 <= item["y"] < live.height
        ):
            elements.append({k: item[k] for k in ("x", "y", "action", "tag", "label")})
    return {
        "editable": bool(raw["editable"]),
        "secret": bool(raw["secret"]),
        "focus": raw["focus"],
        "visible": elements,
    }


async def frame(s, raw):
    live = s.live
    guard(s)
    present = {r["id"] for r in raw["requests"]}
    offers = {key: value for key, value in live.offers.items() if key in present}
    disabled = s.paused or s.steps >= transport.STEPS or s.size >= transport.BUDGET
    for request in raw["requests"]:
        key = request["id"]
        try:
            check(not disabled, transport.STALE, 409)
            if key not in offers:
                offers[key] = transport.prepare(request["packet"], live.host, s.expires)
            check(offers[key].public["expires"] > now(), transport.STALE, 409)
        except (HTTPException, ValueError, TypeError):
            offers.pop(key, None)
            await live.wire.command("reject", id=key)
            live.blocked += 1
    live.offers = offers
    url = ""
    if raw.get("url"):
        try:
            url = transport.target_url(raw["url"], live.host)
        except (HTTPException, ValueError):
            # history.replaceState may set an opaque path or token. Only show the origin.
            url = "https://" + live.host
    warnings = []
    with db() as c:
        user, _ = room.validate(c, s)
        if offers:
            _, warnings = reserve(c, user, {"toolSeconds": room.TIME, "cost": None})
    image = raw.get("image")
    if image:
        check(
            len(image) < 2600000 and image.startswith("/9j/") and re.fullmatch(r"[a-zA-Z0-9+/=]+", image),
            transport.BROKEN,
            502,
        )
    return {
        "session": {
            **s.summary(),
            "busy": False,
            "idle": live.idle,
            "host": live.host,
            "width": live.width,
            "height": live.height,
        },
        "generation": int(raw["generation"]),
        "url": url,
        "stale": raw.get("stale") is True,
        "image": image if url and not s.paused else None,
        "view": public_view(raw.get("view"), live) if url and not s.paused else None,
        "blocked": int(raw["blocked"]) + live.blocked,
        "warnings": warnings,
        "requests": [item.public for item in offers.values()],
    }


async def start(s, url):
    live = s.live
    raw = await live.wire.command("start", url=url, width=live.width, height=live.height)
    return await frame(s, raw)


async def update(s, body):
    live = s.live
    action = body.action
    if action == "resume":
        check(s.paused, transport.STALE, 409)
        s.paused = False
    elif action != "screen":
        check(not s.paused, "Sitzung pausiert", 409)
    if action == "pause":
        live.offers.clear()
        s.paused = True
    elif action != "screen":
        check(not live.offers, "Zuerst die offenen Anfragen prüfen oder ablehnen", 409)
    if action == "go":
        check(body.url, "Adresse fehlt", 422)
        body.url = allowed_url(body.url, [live.host])
    elif action in ("click", "hover", "scroll"):
        check(
            body.x is not None and body.x < live.width and body.y is not None and body.y < live.height,
            "Position außerhalb der Seite",
            422,
        )
        check(action != "scroll" or body.dy, "Bewegung fehlt", 422)
    elif action == "key":
        check(body.key in KEYS, "Taste nicht verfügbar", 422)
    elif action == "insert":
        check(body.focus and body.value and "\x00" not in body.value, "Eingabefeld prüfen", 422)
    check(action == "insert" or body.value is None, "Eingabe nicht erwartet", 422)
    if action != "screen":
        live.idle = now() + IDLE
    raw = await live.wire.command(known=list(live.offers), **body.model_dump(exclude_none=True))
    return await frame(s, raw)


async def send(s, key, offer):
    live = s.live
    packet = (await live.wire.command("inspect", id=key)).get("packet")
    check(packet and transport.fingerprint(packet) == offer.digest, transport.STALE, 409)
    transport.unpack(packet, live.host)
    check(s.steps < transport.STEPS and s.size < transport.BUDGET, "Sitzungslimit erreicht", 429)
    limit = min(transport.RESPONSE_LIMIT, transport.BUDGET - s.size)
    host = live.host

    def before():
        guard(s)
        check(
            not s.paused and s.live.host == host and offer.public["expires"] > now(), transport.STALE, 409
        )

    before()
    job, started = ident(), now()
    with db(True) as c:
        user, _ = room.validate(c, s)
        charge, _ = reserve(c, user, {"toolSeconds": room.TIME, "cost": None})
        charge["_held"] = 1
        record(c, job, {"owner": s.user, "model": "browser", "reservation": charge}, False, 0, None)
        c.audit(s.user, "browser." + packet["method"].lower(), job, "started")
    s.steps += 1
    result = "error"
    size = limit
    try:
        async with asyncio.timeout(room.TIME):
            reply, size = await transport.forward(packet, host, limit, before)
            guard(s)
            await live.wire.command("reply", id=key, reply=reply)
            result = "ok"
            return reply["status"]
    except asyncio.CancelledError:
        result = "cancelled"
        raise
    except (TimeoutError, HTTPException, OSError):
        # A POST might already have arrived. Neither replay it nor reuse a stale approval.
        raise HTTPException(502, transport.BROKEN) from None
    finally:
        s.size += size
        duration = max(0, now() - started)
        charge.pop("_held")
        charge["toolSeconds"] = min(room.TIME, duration / 1000)
        with db(True) as c:
            c.run("UPDATE usage SET counters=?,duration=? WHERE id=?", encode(charge), duration, job)
            c.audit(s.user, "browser.finish", job, result)


async def decide(s, body):
    live = s.live
    check(not s.paused, transport.STALE, 409)
    matching = [(key, v) for key, v in live.offers.items() if v.public["ticket"] in body.tickets]
    check(len(matching) == len(body.tickets) == len(set(body.tickets)), transport.STALE, 409)
    if body.approve:
        check(
            len(matching) == 1 or (len(matching) <= 8 and all(v.public["asset"] for _, v in matching)),
            "Formulare und Navigation einzeln freigeben",
            409,
        )
        check(all(v.public["expires"] > now() for _, v in matching), transport.STALE, 409)
    live.idle = now() + IDLE
    for key, _ in matching:
        del live.offers[key]
    codes = []
    for key, offer in matching:
        if body.approve:
            codes.append(await send(s, key, offer))
        else:
            await live.wire.command("reject", id=key)
    if not body.approve:
        with db(True) as c:
            c.audit(s.user, "browser.reject", s.id)
    await asyncio.sleep(0.11)
    raw = await live.wire.command("screen", known=list(live.offers))
    return {**await frame(s, raw), "status": codes}


async def execute(req, s, fn, body):
    check(s.live is not None, room.EXPIRED, 404)
    check(secure(req), SECURE)
    check(s.task is None, CONTROL_BUSY, 409)
    try:
        guard(s)
    except HTTPException:
        room.remove(s)
        raise
    task = asyncio.create_task(fn(s, body))
    s.task = task
    try:
        value = await task
        guard(s)
        return value
    except asyncio.CancelledError:
        room.remove(s)
        if asyncio.current_task().cancelling():
            raise
        raise HTTPException(409, room.EXPIRED) from None
    except HTTPException as error:
        if fn is start or error.status_code not in (409, 422) or fn is decide:
            room.remove(s)
        raise
    except Exception:  # noqa: BLE001 - always dispose the isolated profile and conceal worker data
        room.remove(s)
        raise HTTPException(502, transport.BROKEN) from None
    finally:
        s.task = None


@router.post("/interactive")
async def create(req: Request, body: Start, p: User):
    check(secure(req), SECURE)
    try:
        host = domain(urlsplit(body.url).hostname or "")
    except ValueError:
        raise HTTPException(422, "Adresse prüfen") from None
    url = allowed_url(body.url, [host])
    s, _ = room.begin(body.scope, p, transport.Live(host, body.width, body.height))
    return await execute(req, s, start, url)


@router.post("/sessions/{sid}/control")
async def control(sid: str, body: Control, req: Request, p: User):
    return await execute(req, room.owned(p, sid), update, body)


@router.post("/sessions/{sid}/decision")
async def decision(sid: str, body: Decision, req: Request, p: User):
    return await execute(req, room.owned(p, sid), decide, body)
