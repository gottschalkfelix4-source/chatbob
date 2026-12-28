from __future__ import annotations

import re

from fastapi import APIRouter

from .auth import User
from .db import check, db, ident, now, valid
from .policy import current, require
from .tasks import Rule as Rule
from .tasks import next_dates as next_dates
from .tasks import router as tasks_router
from .tasks import tick as tick

router = APIRouter(prefix="/api")
SECRET = re.compile(
    r"(?i)(pass(w[oö]rt|word)|api[- _]?key|token|geheim|schlüssel|einmalcode|one.time|pin[\s:]|sk-[a-zA-Z0-9_-]{8}|[\w.-]+@[\w-]+\.|(?:\d[\s-]?){8,})"
)


@router.get("/memory")
def memory(p: User):
    p.need("memory")
    with db() as c:
        return [
            {
                **m,
                "status": "automatic"
                if c.one(
                    """SELECT 1 FROM messages WHERE chat=? AND owner=?
            AND json_extract(meta,'$.memorySaved')=?""",
                    m["source"],
                    p.id,
                    m["id"],
                )
                and m["updated"] == m["created"]
                else "confirmed",
            }
            for m in c.all(
                "SELECT * FROM memories WHERE owner=? AND (expires IS NULL OR expires>?) ORDER BY updated DESC",
                p.id,
                now(),
            )
        ]


def topic(text):
    lower = text.casefold()
    for key, words in {
        "currency": ["euro", "dollar", "währung", "currency", "beträge", "amounts", "usd", "eur "],
        "language": ["sprache", "englisch", "deutsch", "language", "english", "german"],
        "style": ["stil", "ansprache", "kurz", "ausführlich", "knapp", "style", "concise"],
        "format": ["tabelle", "format", "datum", "bullet", "punkte"],
    }.items():
        if any(w in lower for w in words):
            return key
    return "preference"


# Deliberately finite grammar. Never derive a preference from a model completion,
# a quotation, an attachment, a transcript of an assistant or an arbitrary suffix.
PREFERENCE = re.compile(
    r"(?i)(?:ich bevorzuge (?:kurze|knappe|ausführliche|strukturierte) antworten|"
    r"(?:bitte )?antworte (?:immer |künftig |mir )?(?:auf (?:deutsch|englisch)|kurz|ausführlich)|"
    r"(?:ich möchte |bitte zeige |zeige )?(?:preise|beträge|kosten) (?:immer |künftig )?in (?:euro|us-dollar|schweizer franken)(?: sehen)?|"
    r"i prefer (?:short|concise|detailed|structured) (?:answers|replies)|"
    r"(?:please )?(?:always )?(?:reply|answer) in (?:english|german)|"
    r"(?:please )?(?:always )?show (?:amounts|prices) in (?:euros|dollars))[.!]?"
)


def notice(c, p, ctx, body, cid):
    mode = p.prefs.get("memoryMode", "off")
    if (
        p.scope is not None
        or mode not in ("auto", "ask")
        or "memory" not in p.rights
        or ctx["project"]
        or ctx["temporary"]
        or ctx["files"]
        or ctx.get("search")
        or body.assistant
        or body.collection
        or body.noPersonal
        or body.edit
        or body.regenerate
    ):
        return {}
    text = body.text.strip()
    if not PREFERENCE.fullmatch(text) or SECRET.search(text):
        return {}
    chat = require(c, p, cid, "chat")
    if chat["owner"] != p.id or chat["meta"].get("exclude"):
        return {}
    kind = topic(text)
    previous = c.one(
        "SELECT * FROM memories WHERE topic=? AND owner=? AND (expires IS NULL OR expires>?)",
        kind,
        p.id,
        now(),
    )
    if previous and previous["text"].casefold() == text.casefold():
        return {}
    if mode == "ask" or previous:
        return {"memoryOffer": previous["id"] if previous else "new"}
    key = ident()
    stamp = now()
    c.run(
        "INSERT INTO memories(id,owner,text,source,topic,created,updated) VALUES(?,?,?,?,?,?,?)",
        key,
        p.id,
        text,
        cid,
        kind,
        stamp,
        stamp,
    )
    c.audit(p.id, "memory.automatic", key)
    return {"memorySaved": key, "memorySavedBase": stamp}


def retire(c, record):
    """Keep the original transcript visible while excluding derived text from future prompts."""
    uid, oid, src = record["owner"], record["id"], record["source"]
    if src:
        c.run(
            "UPDATE resources SET meta=json_set(meta,'$.exclude',1) WHERE owner=? AND id=? AND kind='chat'",
            uid,
            src,
        )
    c.run(
        """WITH RECURSIVE blocked(id) AS (
        SELECT m.id FROM messages m
        WHERE m.owner=? AND (json_extract(m.meta,'$.memorySaved')=?
            OR json_extract(m.meta,'$.memorySource')=?
            OR EXISTS (SELECT 1 FROM json_each(m.meta,'$.context') k WHERE
               (json_extract(k.value,'$.kind')='memory' AND json_extract(k.value,'$.id')=?)
               OR (json_extract(k.value,'$.kind')='history' AND json_extract(k.value,'$.id')=?)))
        UNION SELECT m.id FROM messages m JOIN blocked b ON m.parent=b.id WHERE m.owner=?
    ) UPDATE messages SET meta=json_set(json_remove(meta,'$.memorySaved','$.memorySavedBase','$.memorySource'),
            '$.omitFromContext',1)
       WHERE id IN (SELECT id FROM blocked) AND (role='assistant'
            OR json_extract(meta,'$.memorySaved')=? OR json_extract(meta,'$.memorySource')=?)""",
        uid,
        oid,
        oid,
        oid,
        src,
        uid,
        oid,
        oid,
    )


@router.post("/memory-offers/{mid}/dismiss")
def dismiss(mid: str, p: User):
    with db(True) as c:
        c.run(
            "UPDATE messages SET meta=json_remove(meta,'$.memoryOffer') WHERE id=? AND owner=?", mid, p.id
        )
    return {"ok": True}


@router.put("/memory/{oid}")
def remember(oid: str, body: dict, p: User):
    p.need("memory")
    check(p.prefs.get("memoryMode", "off") != "off", "Gedächtnis ist ausgeschaltet", 409)
    text = valid(body.get("text"), 800)
    check(not SECRET.search(text), "Geheimnisse und Kontaktdaten werden nicht gespeichert", 422)
    kind = topic(text)
    expires = body.get("expires") or None
    check(
        expires is None or type(expires) is int and now() < expires < now() + 3650 * 86400000,
        "Ablaufdatum prüfen",
        422,
    )
    with db(True) as c:
        p = current(c, p.session)
        p.need("memory")
        check(p.prefs.get("memoryMode", "off") != "off", "Gedächtnis ist ausgeschaltet", 409)
        src = body.get("source") or None
        if src:
            obj = require(c, p, src, "chat")
            check(obj["owner"] == p.id and not obj["project"] and not obj["expires"])
        created = False
        if oid == "new":
            prev = c.one(
                "SELECT * FROM memories WHERE owner=? AND (expires IS NULL OR expires>?) AND (lower(text)=lower(?) OR (topic=? AND topic!='preference'))",
                p.id,
                now(),
                text,
                kind,
            )
            if prev:
                check(
                    prev["text"] == text or body.get("replace") == prev["id"],
                    "Ähnliche Erinnerung vorhanden · gezielt bearbeiten",
                    409,
                )
                oid = prev["id"]
            else:
                oid = ident()
                created = True
                c.run(
                    "INSERT INTO memories(id,owner,text,source,topic,created,updated,expires) VALUES(?,?,?,?,?,?,?,?)",
                    oid,
                    p.id,
                    text,
                    src,
                    kind,
                    now(),
                    now(),
                    expires,
                )
        old = c.one("SELECT * FROM memories WHERE id=? AND owner=?", oid, p.id)
        check(old, "Eintrag fehlt", 404)
        if "base" in body:
            check(old["updated"] == body["base"], "Diese Erinnerung wurde bereits geändert", 409)
        if not created and old["text"] != text:
            retire(c, old)
        elif not created:
            c.run(
                """UPDATE messages SET meta=json_remove(json_set(meta,'$.memorySource',?),'$.memorySaved','$.memorySavedBase')
                     WHERE owner=? AND json_extract(meta,'$.memorySaved')=?""",
                oid,
                p.id,
                oid,
            )
        if body.get("message"):
            offer = c.one(
                """SELECT json_extract(meta,'$.memoryOffer') AS offer FROM messages
                WHERE id=? AND owner=? AND chat=? AND role='user'""",
                body["message"],
                p.id,
                src,
            )
            check(offer and offer["offer"] in ("new", oid), "Vorschlag nicht mehr verfügbar", 409)
            c.run(
                """UPDATE messages SET meta=json_set(json_remove(meta,'$.memoryOffer'),'$.memorySource',?)
                     WHERE id=? AND owner=?""",
                oid,
                body["message"],
                p.id,
            )
        c.run(
            "UPDATE memories SET text=?,topic=?,updated=?,expires=?,source=coalesce(?,source) WHERE id=? AND owner=?",
            text,
            kind,
            max(now(), old["updated"] + 1),
            expires,
            src,
            oid,
            p.id,
        )
        c.audit(p.id, "memory.save", oid)
        return {**c.one("SELECT * FROM memories WHERE id=?", oid), "added": created}


@router.delete("/memory/{oid}")
def forget(oid: str, p: User, source: bool = False, base: int | None = None):
    with db(True) as c:
        p = current(c, p.session)
        records = c.all(
            "SELECT id,source,owner,updated FROM memories WHERE owner=? AND (id=? OR ?='all')",
            p.id,
            oid,
            oid,
        )
        for rec in records:
            check(base is None or rec["updated"] == base, "Eintrag wurde bereits geändert", 409)
            retire(c, rec)
            if rec["source"]:
                if source:
                    p.need("delete")
                    c.run(
                        "UPDATE resources SET deleted=?,meta=json_set(meta,'$.exclude',1) WHERE owner=? AND id=? AND kind='chat' AND project IS NULL",
                        now(),
                        p.id,
                        rec["source"],
                    )
                    c.run(
                        "DELETE FROM grants WHERE object IN (SELECT id FROM resources WHERE id=? AND owner=? AND deleted IS NOT NULL)",
                        rec["source"],
                        p.id,
                    )
            c.run("DELETE FROM memories WHERE id=? AND owner=?", rec["id"], p.id)
            c.audit(p.id, "memory.forget", rec["id"])
        return {"deleted": len(records)}


router.include_router(tasks_router)
