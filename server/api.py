"""Scoped platform API. Keys cannot operate on browser conversations, files or tools."""

from fastapi import APIRouter, Request

from . import chat, exports, providers
from .auth import User
from .db import check, db, digest
from .policy import require

router = APIRouter(prefix="/api/v1")


def authorize(c, p, cid=None, mid=None):
    check(p.scope is not None, "API-Schlüssel fehlt", 401)
    p.need("chat")
    if mid:
        row = c.one(
            "SELECT chat FROM jobs j JOIN messages m ON m.id=j.id WHERE j.id=? AND j.session=?",
            mid,
            p.session,
        )
        check(row, "Auftrag nicht verfügbar", 404)
        cid = row["chat"]
    if cid:
        obj = require(c, p, cid, "chat")
        check(
            not obj["project"] and obj["owner"] == p.id and not obj["expires"], "Chat nicht verfügbar", 404
        )
        rows = c.all(
            """SELECT m.role,m.id,m.parent,j.session,j.model FROM messages m
          LEFT JOIN jobs j ON m.id=j.id WHERE m.chat=?""",
            cid,
        )
        answers = [r for r in rows if r["role"] == "assistant"]
        questions = {r["parent"] for r in answers}
        check(
            answers
            and all(r["session"] == p.session and r["model"] in p.scope["models"] for r in answers)
            and all(r["id"] in questions for r in rows if r["role"] == "user"),
            "Chat nicht verfügbar",
            404,
        )
        for model in {r["model"] for r in answers}:
            providers.get_model(c, p, model)


def prepare(body, p):
    check(
        not any(
            (
                body.files,
                body.project,
                body.assistant,
                body.collection,
                body.temporary,
                body.edit,
                body.vision,
                body.web != "off",
                body.mode == "research",
                body.questions,
                body.search,
                body.exclude,
            )
        ),
        "API unterstützt nur Textchats",
        422,
    )
    return body.model_copy(update={"noPersonal": True, "request": digest(p.session + ":" + body.request)})


@router.get("/models")
def models(p: User):
    with db() as c:
        authorize(c, p)
    return {"models": providers.catalog(p)["models"]}


@router.post("/plan")
def plan(body: chat.Send, p: User):
    return chat.plan(prepare(body, p), p)


@router.post("/send")
async def send(body: chat.Send, p: User):
    return await chat.send(prepare(body, p), p)


@router.get("/chats/{cid}")
def read(cid: str, p: User):
    with db() as c:
        authorize(c, p, cid)
        rows = c.all("SELECT * FROM messages WHERE chat=? ORDER BY rowid", cid)
        return {"chat": cid, "messages": [chat.accessible(c, p, m) for m in rows]}


@router.get("/chats/{cid}/export")
def export(cid: str, p: User, format: str = "json", leaf: str = ""):
    with db() as c:
        authorize(c, p, cid)
    return exports.export_chat(cid, p, format, leaf)


@router.get("/messages/{mid}/events")
async def stream(mid: str, request: Request, p: User, after: int = -1):
    with db() as c:
        authorize(c, p, mid=mid)
    return await chat.events(mid, request, p, after)


@router.post("/messages/{mid}/stop")
def stop(mid: str, p: User):
    with db() as c:
        authorize(c, p, mid=mid)
    return chat.stop(mid, p)
