"""Explicit code execution, never called by the language model or a document renderer."""

import asyncio
import json
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from .auth import User
from .db import check, db, encode, ident, now
from .documents import read
from .fileguard import TEXT
from .policy import current, require
from .quotas import record, reserve
from .services import cancellable

router = APIRouter(prefix="/api/code")
SOCKET = Path("/code-bridge/runner.sock")
busy = asyncio.Lock()


class Selection(BaseModel):
    id: str = Field(max_length=32)
    rev: int = Field(ge=1)


class Program(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: str = Field(min_length=1, max_length=65536)
    lang: Literal["py", "js"]
    reviewed: bool
    project: str | None = None
    files: list[Selection] = Field(default=[], max_length=5)


@router.get("/status")
def status(p: User):
    p.need("code")
    with db() as c:
        return {"available": SOCKET.is_socket(), "enabled": bool(c.setting("allowCode", False))}


def authorize(c, p, body, load=False):
    user = current(c, p.session)
    user.need("code")
    check(c.setting("allowCode", False), "Codeausführung in den Richtlinien deaktiviert")
    check(SOCKET.is_socket(), "Isolierter Dienst ist nicht gestartet", 503)
    if body.project:
        require(c, user, body.project, "project", "use")
    result = {}
    for selected in body.files:
        file = require(c, user, selected.id, "file", "use")
        check(not file["expires"] and file["project"] == body.project, "Dateibereich prüfen")
        check(file["meta"]["ext"] in TEXT and file["rev"] == selected.rev, "Datei oder Version prüfen", 409)
        check(file["name"] not in result, "Doppelte Dateinamen", 422)
        if load:
            _, row = read(c, user, file["id"], file["rev"], "use")
            check(len(row["data"]) <= 256 * 1024, "Nur Textdateien bis 256 KiB", 413)
            enc = file["meta"].get("options", {}).get("encoding", "utf-8-sig")
            check(enc in ("utf-8", "utf-8-sig", "cp1252", "latin1", "utf-16"), "Dateikodierung prüfen", 422)
            result[file["name"]] = row["data"].decode(enc)
    return user, result


async def run_worker(data):
    writer = None
    try:
        async with asyncio.timeout(6):
            reader, writer = await asyncio.open_unix_connection(str(SOCKET), limit=512 * 1024)
            writer.write(str(len(data)).encode() + b"\n" + data)
            await writer.drain()
            out = json.loads(await reader.readline())
            check(
                out.get("state") in ("done", "failed", "limit", "output", "cancelled"),
                "Code-Dienst meldet einen Fehler",
                503,
            )
            return out
    except (OSError, ValueError, TimeoutError):
        raise HTTPException(503, "Code-Dienst nicht erreichbar oder Zeitlimit überschritten") from None
    finally:
        if writer:
            writer.close()


@router.post("/run")
async def execute(body: Program, p: User, request: Request):
    check(body.reviewed, "Code und Quellen zuerst prüfen", 428)
    check(not busy.locked(), "Code-Dienst belegt · später erneut versuchen", 429)
    async with busy:
        jid = ident()
        with db(True) as c:
            user, files = authorize(c, p, body, True)
            data = encode({"files": files, "lang": body.lang, "code": body.code}).encode()
            check(len(data) <= 1024 * 1024, "Auswahl zu groß", 413)
            budget, _ = reserve(c, user, {"toolSeconds": 4, "cost": 0})
            record(
                c, jid, {"owner": p.id, "model": "wasi-" + body.lang, "reservation": budget}, False, 0, None
            )
            c.audit(p.id, "code." + body.lang, jid)

        def guard():
            with db() as c:
                authorize(c, p, body)

        start = now()
        state = "cancelled"
        try:
            result = await cancellable(request, run_worker(data), guard)
            guard()
            state = result["state"]
            return result
        finally:
            elapsed = max(0, now() - start)
            with db(True) as c:
                c.run(
                    """UPDATE usage SET counters=json_set(counters,'$.toolSeconds',?),measured=1,duration=? WHERE id=?""",
                    min(4, elapsed / 1000),
                    elapsed,
                    jid,
                )
                c.audit(p.id, "code.finished", jid, state)
