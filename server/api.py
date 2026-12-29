"""Scoped platform API. Keys cannot operate on browser conversations, files or tools."""

from fastapi import APIRouter, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from . import chat, exports, providers
from .auth import User
from .db import check, db, digest
from .policy import current, require

router = APIRouter(prefix="/api/v1")


class TextRequest(chat.Send):
    """Reject unsupported fields rather than silently dropping a requested constraint."""

    model_config = ConfigDict(extra="forbid", strict=True)


class Lookup(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    request: str = Field(min_length=8, max_length=128)


def request_id(p, request):
    check(request.strip() and "\x00" not in request, "Anfragekennung prüfen", 422)
    return digest(p.session + ":" + request)


def authorize(c, p, cid=None, mid=None):
    p = current(c, p.session)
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
            """SELECT m.role,m.id,m.parent,m.owner,j.session,j.model FROM messages m
          LEFT JOIN jobs j ON m.id=j.id WHERE m.chat=?""",
            cid,
        )
        answers = [r for r in rows if r["role"] == "assistant"]
        questions = {r["parent"] for r in answers}
        check(
            answers
            and all(r["owner"] == p.id and r["role"] in ("user", "assistant") for r in rows)
            and all(r["session"] == p.session and r["model"] in p.scope["models"] for r in answers)
            and all(r["id"] in questions for r in rows if r["role"] == "user"),
            "Chat nicht verfügbar",
            404,
        )
        for model in {r["model"] for r in answers}:
            providers.get_model(c, p, model, p.scope.get("localOnly", False))
    return p


def prepare(body, p):
    check(
        not any(
            (
                body.files,
                body.project,
                body.assistant,
                body.assistantRelease is not None,
                body.assistantRevision is not None,
                body.collection,
                body.collectionRevision is not None,
                body.teamRevision is not None,
                body.teamReply is not None,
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
    check(p.scope is not None, "API-Schlüssel fehlt", 401)
    return body.model_copy(
        update={
            "noPersonal": True,
            "continueFiles": False,
            "local": body.local or p.scope.get("localOnly", False),
            "request": request_id(p, body.request),
        }
    )


def usable_models(p):
    return [m for m in providers.catalog(p)["models"] if not (p.scope.get("localOnly") and m["external"])]


@router.get("/models")
def models(p: User):
    with db() as c:
        p = authorize(c, p)
    return {"models": usable_models(p)}


@router.get("/scope")
def scope(p: User):
    with db() as c:
        p = authorize(c, p)
        row = c.one("SELECT expires FROM sessions WHERE id=?", p.session)
    return {
        "actions": sorted(p.rights & {"chat", "export"}),
        "expires": row["expires"],
        "localOnly": p.scope.get("localOnly", False),
        "models": [m["id"] for m in usable_models(p)],
    }


@router.post("/plan")
def plan(body: TextRequest, p: User):
    with db() as c:
        p = authorize(c, p)
    return chat.plan(prepare(body, p), p)


def receipt(c, p, key):
    records = c.all(
        """SELECT a.id,a.chat,a.parent,j.model FROM jobs j JOIN messages a ON a.id=j.id
        WHERE j.owner=? AND j.session=? AND j.request=? ORDER BY j.rowid""",
        p.id,
        p.session,
        key,
    )
    if not records:
        return None
    head = records[0]
    authorize(c, p, head["chat"])
    check(
        all(r["chat"] == head["chat"] and r["parent"] == head["parent"] for r in records),
        "Auftrag nicht verfügbar",
        404,
    )
    return {"chat": head["chat"], "question": head["parent"], "answers": [r["id"] for r in records]}


@router.post("/requests/status")
def lookup(body: Lookup, p: User):
    """Look up a disconnected submission without opening a new job or replaying content."""
    with db() as c:
        p = authorize(c, p)
        existing = receipt(c, p, request_id(p, body.request))
    return {"received": existing is not None, **(existing or {})}


@router.post("/send")
async def send(body: TextRequest, p: User):
    with db() as c:
        p = authorize(c, p)
        prepared = prepare(body, p)
        existing = receipt(c, p, prepared.request)
        if existing:
            question = c.one("SELECT text,parent FROM messages WHERE id=?", existing["question"])
            model_ids = [
                r["model"]
                for r in c.all(
                    "SELECT model FROM jobs WHERE owner=? AND session=? AND request=? ORDER BY rowid",
                    p.id,
                    p.session,
                    prepared.request,
                )
            ]
            check(
                question
                and (not body.chat or body.chat == existing["chat"])
                and question["text"] == body.text
                and question["parent"] == body.parent
                and (not body.regenerate or body.regenerate == existing["question"])
                and model_ids == body.models,
                "Anfragekennung bereits für einen anderen Auftrag verwendet",
                409,
            )
            return existing
    result = await chat.send(prepared, p)
    with db(True) as c:
        c.audit(p.id, "api.send", result["question"])
    return result


@router.get("/chats/{cid}")
def read(cid: str, p: User):
    with db() as c:
        p = authorize(c, p, cid)
        rows = c.all("SELECT * FROM messages WHERE chat=? ORDER BY rowid", cid)
        return {"chat": cid, "messages": [chat.accessible(c, p, m) for m in rows]}


@router.get("/chats/{cid}/export")
def export(cid: str, p: User, format: str = "json", leaf: str = ""):
    with db() as c:
        p = authorize(c, p, cid)
    result = exports.export_chat(cid, p, format, leaf)
    with db(True) as c:
        c.audit(p.id, "api.export", cid)
    return result


@router.get("/messages/{mid}")
def message(mid: str, p: User):
    with db() as c:
        p = authorize(c, p, mid=mid)
        row = c.one("SELECT * FROM messages WHERE id=? AND role='assistant' AND owner=?", mid, p.id)
        check(row, "Auftrag nicht verfügbar", 404)
        return chat.accessible(c, p, row)


@router.get("/messages/{mid}/events")
async def stream(
    mid: str, request: Request, p: User, after: int = Query(default=-1, ge=-1), delta: bool = False
):
    with db() as c:
        p = authorize(c, p, mid=mid)
    return await chat.events(mid, request, p, after, delta)


@router.post("/messages/{mid}/stop")
def stop(mid: str, p: User):
    with db() as c:
        p = authorize(c, p, mid=mid)
    result = chat.stop(mid, p)
    with db(True) as c:
        c.audit(p.id, "api.stop", mid)
    return result
