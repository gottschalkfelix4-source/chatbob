"""Explicit code execution, never called by the language model or a document renderer."""

import asyncio
import json
from base64 import urlsafe_b64decode
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from .auth import User
from .db import check, db, digest, encode, now, seal
from .documents import read
from .fileguard import TEXT
from .policy import allowed, current, policy_local, require
from .quotas import record, reserve
from .services import cancellable

router = APIRouter(prefix="/api/code")
SOCKET = Path("/code-bridge/runner.sock")
busy = asyncio.Lock()


class Selection(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: str = Field(pattern=r"^[a-f0-9]{32}$")
    rev: int = Field(ge=1, lt=2**53)
    name: str = Field(min_length=1, max_length=200)


class Plan(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    code: str = Field(min_length=1, max_length=65536)
    lang: Literal["py", "js"]
    project: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")
    files: list[Selection] = Field(default=[], max_length=5)
    origin: Selection | None = None


class Program(Plan):
    reviewed: bool
    approval: str = Field(default="", max_length=512, pattern=r"^[A-Za-z0-9_=-]*$")


@router.get("/status")
def status(p: User):
    p.need("code")
    with db() as c:
        return {
            "available": SOCKET.is_socket(),
            "enabled": c.setting("allowCode", False) is True,
            "extensions": sorted(TEXT),
        }


def authorize(c, p, body, load=False):
    user = current(c, p.session)
    user.need("code")
    check(user.scope is None, "Codeausführung nur im angemeldeten Browser")
    check(c.setting("allowCode", False) is True, "Codeausführung in den Richtlinien deaktiviert")
    check(SOCKET.is_socket(), "Isolierter Dienst ist nicht gestartet", 503)
    check(body.code.strip(), "Zuerst Code eingeben", 422)
    manifest = []
    if body.project:
        project = require(c, user, body.project, "project", "use")
        manifest.append(
            (project["id"], project["rev"], project["local"], bool(project["meta"].get("isolated")))
        )
    if body.files or body.origin:
        # A program can print its entire input. Read-only previews are insufficient.
        user.need("export")
    result = {}
    for selected in ([body.origin] if body.origin else []) + body.files:
        file = require(c, user, selected.id, "file", "use")
        check(allowed(c, user, file, "download"), "Datei nicht verfügbar", 404)
        check(not file["expires"] and file["project"] == body.project, "Dateibereich prüfen")
        meta = file["meta"]
        check(
            meta["ext"] in TEXT and file["rev"] == selected.rev and selected.name == file["name"],
            "Datei oder Version prüfen",
            409,
        )
        is_origin = selected is body.origin
        if not is_origin:
            check(file["name"] not in result, "Doppelte Dateinamen", 422)
            result[file["name"]] = ""
        enc = meta.get("options", {}).get("encoding", "utf-8-sig")
        check(enc in ("utf-8", "utf-8-sig", "cp1252", "latin1", "utf-16"), "Dateikodierung prüfen", 422)
        check(meta.get("size", 0) <= 256 * 1024, "Nur Textdateien bis 256 KiB", 413)
        manifest.append(
            (file["id"], file["owner"], meta.get("hash"), meta["ext"], enc, policy_local(c, file))
        )
        if load and not is_origin:
            _, row = read(c, user, file["id"], file["rev"], "use")
            check(len(row["data"]) <= 256 * 1024, "Nur Textdateien bis 256 KiB", 413)
            check(digest(row["data"]) == row["hash"] == meta.get("hash"), "Dateistand nicht verfügbar", 409)
            try:
                result[file["name"]] = row["data"].decode(enc)
            except UnicodeError:
                raise HTTPException(422, "Dateikodierung prüfen") from None
    return user, result, manifest


def prepare(c, p, body):
    user, files, manifest = authorize(c, p, body, True)
    data = encode({"files": files, "lang": body.lang, "code": body.code}).encode()
    check(len(data) <= 1024 * 1024, "Auswahl zu groß", 413)
    binding = [
        "wasi-v1",
        p.session,
        body.project,
        body.origin.model_dump() if body.origin else None,
        [f.model_dump() for f in body.files],
        manifest,
        digest(data),
    ]
    return user, data, manifest, digest(encode(binding))


@router.post("/plan")
def plan(body: Plan, p: User):
    with db() as c:
        _, data, _, signature = prepare(c, p, body)
    return {"approval": seal(signature), "bytes": len(data), "ttl": 300}


def worker_result(out):
    valid = (
        isinstance(out, dict)
        and out.get("state") in ("done", "failed", "limit", "output", "cancelled")
        and isinstance(out.get("stdout"), str)
        and isinstance(out.get("stderr"), str)
        and type(out.get("ms")) is int
        and 0 <= out["ms"] <= 60000
    )
    check(valid, "Code-Dienst meldet einen Fehler", 503)
    # Enforce the combined byte limit again even for a malformed worker response.
    remaining = 65536
    result = {"state": out["state"], "ms": out["ms"]}
    for k in ("stdout", "stderr"):
        raw = out[k].encode("utf-8", "replace")
        if len(raw) > remaining:
            result["state"] = "output"
        result[k] = raw[:remaining].decode("utf-8", "ignore")
        remaining = max(0, remaining - len(raw))
    return result


async def run_worker(data):
    writer = None
    try:
        async with asyncio.timeout(6):
            reader, writer = await asyncio.open_unix_connection(str(SOCKET), limit=512 * 1024)
            writer.write(str(len(data)).encode() + b"\n" + data)
            await writer.drain()
            return json.loads(await reader.readline())
    except (OSError, ValueError, TimeoutError, RecursionError):
        raise HTTPException(503, "Code-Dienst nicht erreichbar oder Zeitlimit überschritten") from None
    finally:
        if writer:
            writer.close()


@router.post("/run")
async def execute(body: Program, p: User, request: Request):
    from .chat import confirm

    check(body.reviewed, "Code und Quellen zuerst prüfen", 428)
    check(body.approval, "Prüfung für diesen Lauf fehlt", 428)
    check(not busy.locked(), "Code-Dienst belegt · später erneut versuchen", 429)
    async with busy:
        with db(True) as c:
            user, data, manifest, signature = prepare(c, p, body)
            confirm(signature, body.approval)
            # The usage ID is a one-time marker, independent of base64 padding.
            jid = digest(urlsafe_b64decode(body.approval))[:32]
            check(
                not c.one("SELECT 1 FROM usage WHERE id=?", jid), "Bereits ausgeführt · erneut prüfen", 409
            )
            budget, _ = reserve(c, user, {"toolSeconds": 4, "cost": 0})
            budget["_held"] = True
            record(
                c, jid, {"owner": p.id, "model": "wasi-" + body.lang, "reservation": budget}, False, 0, None
            )
            c.audit(p.id, "code." + body.lang, jid)

        def guard():
            with db() as c:
                _, _, live = authorize(c, p, body)
                check(live == manifest, "Dateiauswahl geändert · erneut prüfen", 409)

        start = now()
        state = "cancelled"
        try:
            result = worker_result(await cancellable(request, run_worker(data), guard))
            guard()
            state = result["state"]
            return result
        finally:
            elapsed = max(0, now() - start)
            with db(True) as c:
                c.run(
                    """UPDATE usage SET counters=json_set(json_remove(counters,'$._held'),'$.toolSeconds',?),measured=1,duration=? WHERE id=?""",
                    min(4, elapsed / 1000),
                    elapsed,
                    jid,
                )
                c.audit(p.id, "code.finished", jid, state)
