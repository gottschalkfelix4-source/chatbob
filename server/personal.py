from __future__ import annotations

from types import SimpleNamespace

from fastapi import APIRouter

from . import memory as mem
from . import provenance
from .auth import User
from .db import check, db, digest, encode, ident, now, valid
from .memory import SECRET
from .policy import current, policy_local, require
from .tasks import Rule, next_dates, tick
from .tasks import router as tasks_router

__all__ = ["SECRET", "Rule", "next_dates", "notice", "retire", "router", "tick"]

router = APIRouter(prefix="/api")


def personal(c, p, *, save=False):
    p = current(c, p.session)
    p.need("memory")
    check(p.scope is None)
    if save:
        check(p.prefs.get("memoryMode", "off") != "off", "Gedächtnis ist ausgeschaltet", 409)
    return p


def checked_text(body):
    text = valid(body.get("text"), 800)
    check(not SECRET.search(text), "Geheimnisse und Kontaktdaten werden nicht gespeichert", 422)
    return text


@router.get("/memory")
def memory(p: User):
    with db() as c:
        p = personal(c, p)
        return [mem.public_entry(m) for m in mem.entries(c, p.id)]


@router.post("/memory/reindex")
def rebuild(p: User):
    with db(True) as c:
        return mem.rebuild(c, personal(c, p))


def memory_source(c, p, src):
    chat = require(c, p, valid(src), "chat")
    check(
        chat["owner"] == p.id
        and not chat["project"]
        and not chat["expires"]
        and not chat["meta"].get("assistantTest")
        and not chat["meta"].get("sourceRestricted")
    )
    return chat


@router.post("/memory/intent")
def intent(body: dict, p: User):
    """Resolve a typed command for review only. Never write the command to the transcript."""
    with db() as c:
        p = personal(c, p)
        if body.get("source"):
            memory_source(c, p, body["source"])
        text = valid(body.get("text"), 1000)
        check(not SECRET.search(text), "Geheimnisse und Kontaktdaten werden nicht gespeichert", 422)
        result = mem.interpret(c, p.id, text)
        if result["action"] in ("remember", "change"):
            check(p.prefs.get("memoryMode", "off") != "off", "Gedächtnis ist ausgeschaltet", 409)
        return result


@router.post("/memory/check")
def review(body: dict, p: User):
    text = checked_text(body)
    with db() as c:
        p = personal(c, p, save=True)
        return {
            "matches": [
                {**mem.public_entry(m), "duplicate": mem.equivalent(text, m["text"])}
                for m in mem.conflicts(c, p.id, text)
            ]
        }


def decision(c, p, text):
    """Same decision for personal messages and the read-only settings preview."""
    mode = p.prefs.get("memoryMode", "off")
    if mode not in ("auto", "ask") or "memory" not in p.rights:
        return "off", []
    matches = mem.conflicts(c, p.id, text)
    if existing := next((m for m in matches if mem.equivalent(text, m["text"])), None):
        return "existing", [existing]
    return ("ask" if mode == "ask" or matches else "save"), matches


@router.post("/memory/preview")
def preview(body: dict, p: User):
    """Simulate a plain first turn. Don't store the example or touch usage times."""
    text = valid(body.get("text"), 1600)
    check(not SECRET.search(text), "Bitte ohne Geheimnisse und Kontaktdaten testen", 422)
    local = body.get("local", False)
    check(type(local) is bool, "Lokale Verarbeitung prüfen", 422)
    with db() as c:
        p = personal(c, p)
        p.need("chat")
        check(p.id == body.get("actor"), "Konto gewechselt", 409)
        data = SimpleNamespace(text=text, exclude=[], noPersonal=False)
        visible = []
        records = mem.eligible(c, p, data, local)
        mem.personalize(c, p, data, None, local, [], [], visible, {}, records)
        proposal = mem.capture(text)
        action, _ = decision(c, p, proposal[1]) if proposal else ("none", [])
        return {
            "used": [item for item in visible if item["kind"] == "memory"],
            "history": sum(item["kind"] == "history" for item in visible),
            "action": action,
            "proposal": proposal[1] if proposal and action != "off" else None,
        }


def notice(c, p, ctx, body, cid):
    """Only a live, unambiguous user turn may create a new suggestion."""
    if p.scope is not None or ctx["project"] or ctx["temporary"]:
        return {}
    if (
        ctx["files"]
        or ctx.get("teamPost")
        or body.files
        or ctx.get("search")
        or body.assistant
        or body.collection
        or body.noPersonal
        or body.edit
        or body.regenerate
        or body.mode == "research"
        # The default "auto" only issues a search if ctx["search"] is set.
        or body.web == "always"
        or ctx.get("generate")
    ):
        return {"noHistory": 1}
    candidate = mem.capture(body.text)
    if not candidate:
        return {}
    _, text = candidate
    action, matches = decision(c, p, text)
    if action == "off":
        return {"noHistory": 1}
    chat = require(c, p, cid, "chat")
    if chat["owner"] != p.id or any(
        chat["meta"].get(k) for k in ("exclude", "noPersonal", "assistantTest", "sourceRestricted")
    ):
        return {"noHistory": 1}
    # The first response can itself repeat the preference. Keep both sides private.
    ctx["inherited"].append(provenance.source("chat", cid, personal=True))
    private = {"noHistory": 1, "accountOnly": 1}
    if action == "existing":
        return {**private, "memorySource": matches[0]["id"]}
    if action == "ask":
        if len(matches) == 1:
            return {**private, "memoryOffer": matches[0]["id"], "memoryOfferBase": matches[0]["updated"]}
        return {**private, "memoryOffer": "new"}
    key = ident()
    stamp = now()
    c.run(
        """INSERT INTO memories(id,owner,text,source,topic,created,updated)
             VALUES(?,?,?,?,?,?,?)""",
        key,
        p.id,
        text,
        cid,
        mem.topic(text),
        stamp,
        stamp,
    )
    mem.set_flags(c, key, automatic=True, local=bool(ctx["local"] or policy_local(c, chat)))
    c.audit(p.id, "memory.automatic", key)
    ctx["refs"].append({"feature": "memory", "memorySource": key, "updated": stamp})
    return {**private, "memorySaved": key, "memorySavedBase": stamp}


def retire(c, record, *, keep_message=None):
    """Leave transcripts readable while retiring exact sources and derived answers.

    The same code runs at expiry and during recovery. The recovery connection may
    not use the application's dict row factory.
    """
    uid, oid, src = record["owner"], record["id"], record["source"]
    row = c.one("SELECT text FROM memories WHERE id=? AND owner=?", oid, uid)
    original = (row["text"] if isinstance(row, dict) else row[0]) if row else None
    if src:
        c.run(
            """UPDATE resources SET meta=json_set(meta,'$.exclude',1)
                WHERE owner=? AND id=? AND kind='chat' AND project IS NULL""",
            uid,
            src,
        )

    distinctive = original and (
        mem.preference_key(original) or len(mem.keywords(original)) >= 2 or len(original) >= 24
    )

    def matches(value, chat):
        # A short free-form entry like "Ja" must not hide unrelated exchanges.
        return int(
            bool(
                original
                and (distinctive or chat == src)
                and value
                and len(value) <= 800
                and mem.equivalent(value, original)
            )
        )

    # In v0.1.1 repeated preferences could have no source marker. Match only
    # whole statements in this person's permanent private conversations.
    c.create_function("matches_retired_memory", 2, matches, deterministic=True)
    try:
        c.run(
            """WITH RECURSIVE direct(id) AS MATERIALIZED (
            SELECT m.id FROM messages m
            WHERE m.owner=? AND m.id IS NOT ? AND (
                json_extract(m.meta,'$.memorySaved')=?
                OR json_extract(m.meta,'$.memorySource')=?
                OR json_extract(m.meta,'$.memoryOffer')=?
                OR (m.role='user' AND length(m.text)<=800
                    AND EXISTS (SELECT 1 FROM resources r WHERE r.id=m.chat AND r.owner=m.owner
                                AND r.kind='chat' AND r.project IS NULL AND r.expires IS NULL)
                    AND matches_retired_memory(m.text,m.chat))
                OR EXISTS (SELECT 1 FROM json_each(m.meta,'$.context') k WHERE
                    (json_extract(k.value,'$.kind')='memory' AND json_extract(k.value,'$.id')=?)
                    OR (json_extract(k.value,'$.kind')='history' AND json_extract(k.value,'$.id')=?))
                OR EXISTS (SELECT 1 FROM json_each(m.meta,'$.inherited') k WHERE
                    json_extract(k.value,'$.history') AND json_extract(k.value,'$.id')=?))
            ), blocked(id) AS (
                SELECT id FROM direct UNION
                SELECT m.id FROM messages m JOIN blocked b ON m.parent=b.id WHERE m.owner=?
            ) UPDATE messages SET meta=json_set(json_remove(meta,'$.memorySaved','$.memorySavedBase',
                    '$.memorySource','$.memoryOffer','$.memoryOfferBase'),
                    '$.omitFromContext',1,'$.accountOnly',1,'$.noHistory',1)
            WHERE id IN (SELECT id FROM blocked) AND (role='assistant' OR id IN (SELECT id FROM direct))""",
            uid,
            keep_message,
            oid,
            oid,
            oid,
            oid,
            src,
            src,
            uid,
        )
    finally:
        c.create_function("matches_retired_memory", 2, None)


@router.get("/memory-offers/{mid}/preview")
def preview_offer(mid: str, p: User):
    """Reconstruct only the proposed preference. Never copy a mixed turn to memory."""
    with db() as c:
        p = personal(c, p, save=True)
        row = c.one(
            """SELECT chat,text,json_extract(meta,'$.memoryOffer') offer FROM messages
                WHERE id=? AND owner=? AND role='user' AND state='done'
                AND json_extract(meta,'$.memoryOffer') IS NOT NULL""",
            mid,
            p.id,
        )
        check(row, "Vorschlag nicht verfügbar", 404)
        chat = memory_source(c, p, row["chat"])
        check(not chat["meta"].get("exclude") and not chat["meta"].get("noPersonal"))
        old = mem.entry(c, p.id, row["offer"])
        offer_message(c, p.id, row["chat"], mid, row["offer"], old)
        candidate = mem.capture(row["text"])
        check(candidate, "Vorschlag nicht mehr eindeutig", 409)
        return {"text": candidate[1]}


@router.post("/memory-offers/{mid}/dismiss")
def dismiss(mid: str, p: User):
    with db(True) as c:
        p = personal(c, p)
        changed = c.run(
            """UPDATE messages SET meta=json_set(json_remove(meta,'$.memoryOffer',
                         '$.memoryOfferBase'),'$.noHistory',1,'$.accountOnly',1)
                         WHERE id=? AND owner=? AND role='user' AND json_extract(meta,'$.memoryOffer') IS NOT NULL""",
            mid,
            p.id,
        )
        check(changed, "Vorschlag nicht mehr verfügbar", 409)
    return {"ok": True}


@router.patch("/memory/{oid}")
def pause(oid: str, body: dict, p: User):
    check(
        type(body.get("paused")) is bool and type(body.get("base")) is int, "Status und Version prüfen", 422
    )
    with db(True) as c:
        p = personal(c, p)
        old = mem.entry(c, p.id, oid)
        check(old, "Eintrag fehlt", 404)
        check(old["updated"] == body["base"], "Diese Erinnerung wurde bereits geändert", 409)
        mem.set_flags(c, oid, local=old["local"], automatic=old["automatic"], paused=body["paused"])
        c.audit(p.id, "memory.pause" if body["paused"] else "memory.resume", oid)
        return mem.public_entry(mem.entry(c, p.id, oid))


def offer_message(c, uid, src, mid, oid, old):
    check(src and isinstance(mid, str), "Quelle für diesen Vorschlag fehlt", 422)
    row = c.one(
        """SELECT json_extract(meta,'$.memoryOffer') offer,
               json_extract(meta,'$.memoryOfferBase') base FROM messages
               WHERE id=? AND owner=? AND chat=? AND role='user' AND state='done'
               AND NOT coalesce(json_extract(meta,'$.omitFromContext'),0)""",
        mid,
        uid,
        src,
    )
    check(
        row
        and row["offer"] in ("new", oid)
        and (row["base"] is None or old and old["updated"] == row["base"]),
        "Vorschlag nicht mehr verfügbar. Aktuelle Erinnerung prüfen.",
        409,
    )


@router.put("/memory/{oid}")
def remember(oid: str, body: dict, p: User):
    text = checked_text(body)
    expires = body.get("expires")
    check(
        expires is None or type(expires) is int and now() < expires < now() + 3650 * 86400000,
        "Ablaufdatum prüfen",
        422,
    )
    check(type(body.get("local", False)) is bool, "Lokale Verarbeitung prüfen", 422)
    with db(True) as c:
        p = personal(c, p, save=True)
        src = body.get("source") or None
        local = body.get("local", False)
        if src:
            chat = memory_source(c, p, src)
            local = local or policy_local(c, chat)
        old = None
        create = oid == "new"
        if create:
            conflicts = mem.conflicts(c, p.id, text)
            old = next((x for x in conflicts if mem.equivalent(x["text"], text)), None)
            if not old and body.get("replace"):
                old = next((x for x in conflicts if x["id"] == body["replace"]), None)
                check(
                    old and body.get("base") == old["updated"],
                    "Diese Erinnerung wurde bereits geändert",
                    409,
                )
            check(old or not conflicts, "Ähnliche Erinnerung vorhanden · gezielt bearbeiten", 409)
            oid = old["id"] if old else ident()
        else:
            old = mem.entry(c, p.id, oid)
            check(old, "Eintrag fehlt", 404)
            check(
                not mem.conflicts(c, p.id, text, oid) or old["text"] == text,
                "Weitere ähnliche Erinnerung vorhanden · bitte einzeln prüfen",
                409,
            )
        if "base" in body:
            check(old and old["updated"] == body["base"], "Diese Erinnerung wurde bereits geändert", 409)
        mid = body.get("message")
        if mid:
            offer_message(c, p.id, src, mid, oid, old)
        added = old is None
        duplicate = bool(create and old and mem.equivalent(text, old["text"]))
        if added:
            stamp = now()
            c.run(
                """INSERT INTO memories(id,owner,text,source,topic,created,updated,expires)
                VALUES(?,?,?,?,?,?,?,?)""",
                oid,
                p.id,
                text,
                src,
                mem.topic(text),
                stamp,
                stamp,
                expires,
            )
            mem.set_flags(c, oid, local=local)
        elif not duplicate:
            if old["text"] != text:
                retire(c, old, keep_message=mid)
            else:
                c.run(
                    """UPDATE messages SET meta=json_remove(json_set(meta,'$.memorySource',?),
                       '$.memorySaved','$.memorySavedBase') WHERE owner=? AND json_extract(meta,'$.memorySaved')=?""",
                    oid,
                    p.id,
                    oid,
                )
            c.run(
                """UPDATE memories SET text=?,topic=?,updated=?,expires=?,source=coalesce(?,source)
                  WHERE id=? AND owner=?""",
                text,
                mem.topic(text),
                max(now(), old["updated"] + 1),
                expires if "expires" in body else old["expires"],
                src,
                oid,
                p.id,
            )
            mem.set_flags(c, oid, local=local or old["local"], paused=old["paused"])
        if mid:
            c.run(
                """UPDATE messages SET meta=json_set(json_remove(meta,'$.memoryOffer','$.memoryOfferBase'),
                     '$.memorySource',?,'$.accountOnly',1,'$.noHistory',1) WHERE id=? AND owner=?""",
                oid,
                mid,
                p.id,
            )
        if not duplicate:
            c.audit(p.id, "memory.save", oid)
        return {**mem.public_entry(mem.entry(c, p.id, oid)), "added": added, "duplicate": duplicate}


def affected(c, p, oid):
    entries = c.all(
        """SELECT m.id,m.source,m.owner,m.updated,f.paused,f.local FROM memories m
                    LEFT JOIN memory_flags f ON f.memory=m.id
                    WHERE m.owner=? AND (m.id=? OR ?='all') ORDER BY m.id""",
        p.id,
        oid,
        oid,
    )
    sources = c.all(
        """SELECT r.id,r.name,r.rev,r.updated,
                    (SELECT count(*) FROM grants g WHERE g.object=r.id) grants,
                    (SELECT count(*) FROM messages m WHERE m.chat=r.id) messages,
                    EXISTS(SELECT 1 FROM messages m WHERE m.chat=r.id AND m.state IN ('waiting','running')) busy,
                    (SELECT count(*) FROM memories z WHERE z.source=r.id AND z.owner=r.owner
                          AND z.id!=? AND ?!='all') remaining
                  FROM resources r WHERE r.kind='chat' AND r.project IS NULL AND r.deleted IS NULL
                    AND r.expires IS NULL AND r.owner=? AND EXISTS(
                     SELECT 1 FROM memories m WHERE m.source=r.id AND m.owner=r.owner
                         AND (m.id=? OR ?='all')) ORDER BY r.id""",
        oid,
        oid,
        p.id,
        oid,
        oid,
    )
    grants = c.all(
        """SELECT g.object,g.audience,g.target,g.actions,g.expires FROM grants g
        JOIN resources r ON r.id=g.object
        WHERE r.owner=? AND r.kind='chat' AND EXISTS (
            SELECT 1 FROM memories m WHERE m.source=r.id AND m.owner=r.owner AND (m.id=? OR ?='all'))
        ORDER BY g.object,g.audience,g.target""",
        p.id,
        oid,
        oid,
    )
    version = digest(encode([p.session, oid, entries, sources, grants]))
    return entries, {
        "version": version,
        "count": len(entries),
        "sources": sources,
        "canTrash": bool(sources and "delete" in p.rights and not any(r["busy"] for r in sources)),
    }


@router.get("/memory/{oid}/impact")
def impact(oid: str, p: User):
    with db() as c:
        p = personal(c, p)
        return affected(c, p, oid)[1]


@router.delete("/memory/{oid}")
def forget(oid: str, p: User, source: bool = False, base: int | None = None, impact: str | None = None):
    with db(True) as c:
        p = current(c, p.session)
        check(p.scope is None)
        records, preview = affected(c, p, oid)
        if source:
            p.need("delete")
            check(impact, "Vor dem Entfernen der Chats zuerst die Folgen prüfen", 428)
            check(preview["canTrash"], "Ursprungschat fehlt oder Antwort läuft", 409)
        if impact:
            check(impact == preview["version"], "Daten wurden geändert · Folgen erneut prüfen", 409)
        for rec in records:
            check(base is None or rec["updated"] == base, "Eintrag wurde bereits geändert", 409)
            retire(c, rec)
            c.run("DELETE FROM memories WHERE id=? AND owner=?", rec["id"], p.id)
            c.audit(p.id, "memory.forget", rec["id"])
        if source:
            for chat in preview["sources"]:
                c.run(
                    """UPDATE resources SET deleted=?,meta=json_set(meta,'$.exclude',1)
                         WHERE owner=? AND id=? AND kind='chat' AND project IS NULL""",
                    now(),
                    p.id,
                    chat["id"],
                )
                c.run("DELETE FROM grants WHERE object=?", chat["id"])
                c.audit(p.id, "chat.trash", chat["id"])
        return {"deleted": len(records), "trashed": len(preview["sources"]) if source else 0}


router.include_router(tasks_router)
