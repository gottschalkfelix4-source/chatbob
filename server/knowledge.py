"""Private collection search, guarded optional ranking and per-account caches."""

from __future__ import annotations

import asyncio
import base64
import math
import re
import struct
from typing import Literal

from cryptography.fernet import InvalidToken
from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from .auth import User
from .db import check, cipher, db, decode, digest, encode, ident, now, valid
from .document_sources import selected_text
from .knowledge_index import (
    build_index,
    collection_refs,
    compressed,
    content,
    excerpt,
    fingerprint,
    load_cache,
    local_index,
    members,
    passage_stamp,
    passages,
    ranked,
    store_cache,
)
from .network import get_json, route
from .policy import current, policy_local, require
from .providers import external, service_for
from .quotas import estimate, record, reserve

__all__ = ["collection_refs", "passages", "router"]

router = APIRouter()
BATCH = 16
MAX_REBUILD = 1024
MAX_DYNAMIC = 127
MAX_RESULTS = 10
MAX_RERANK = 20


class FileRef(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    rev: int | None = Field(default=None, ge=1, le=2**53, strict=True)
    current: int | None = Field(default=None, ge=1, le=2**53, strict=True)
    binding: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")


class Lookup(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    collection: str | None = Field(default=None, max_length=64)
    collectionRev: int | None = Field(default=None, ge=1)
    project: str | None = Field(default=None, max_length=64)
    chat: str | None = Field(default=None, max_length=64)
    local: bool = False
    files: list[FileRef] = Field(default=[], max_length=50)
    query: str = Field(default="", max_length=500)
    match: Literal["any", "all", "phrase"] = "any"
    semantic: bool = False
    rerank: bool = False
    consent: bool = False
    targets: dict = {}
    approval: str | None = Field(default=None, max_length=1024)


def descriptor(c, user, name, local):
    co, sv, key = service_for(c, user, name, local, True)
    check(
        co["meta"].get("protocol") in ("chat", "responses") or co["meta"].get("routes", {}).get(name),
        "OpenAI-kompatiblen Suchdienst auswählen",
        409,
    )
    profile = {
        "connection": co["id"],
        "rev": co["rev"],
        "model": sv["model"],
        "unitPrice": sv.get("unitPrice"),
        "target": co["meta"]["url"],
        "endpoint": route(co["meta"], name, sv["model"]),
        "provider": co["name"],
        "external": external(co),
    }
    return profile, co, key


def validate_target(target, desc):
    check(
        isinstance(target, dict)
        and all(target.get(k) == desc[k] for k in ("connection", "rev", "model", "unitPrice"))
        and ("target" not in target or target["target"] == desc["target"]),
        "Suchdienst, Tarif oder Modell geändert · Auswahl aktualisieren",
        409,
    )


def model_profile(desc):
    return encode({k: desc[k] for k in ("connection", "rev", "model", "endpoint")})


def source_binding(c, user, f, rev, token):
    # Also invalidate a displayed source after OCR changes without a new file revision.
    return digest(
        encode(
            [
                user.session,
                f["id"],
                rev,
                f["rev"],
                f["owner"],
                f["project"],
                f["name"],
                policy_local(c, f),
                token,
            ]
        )
    )


def context(c, user, body):
    user.need("knowledge")
    local = body.local
    project = body.project
    if body.chat:
        chat = require(c, user, body.chat, "chat", "edit")
        check(not chat["expires"], "Temporäres Gespräch beenden, bevor du den Index verwendest")
        check(project is None or chat["project"] == project, "Projektzuordnung des Gesprächs geändert", 409)
        project = chat["project"]
        local = local or policy_local(c, chat)
    selected = body.files
    check(selected or "files" not in body.model_fields_set, "Mindestens eine Quelle auswählen", 422)
    collection = None
    available = {}
    if body.collection:
        col = require(c, user, body.collection, "collection", "use")
        if project or body.chat:
            check(col["project"] == project, "Nur Sammlungen desselben Bereichs verwenden")
        else:
            project = col["project"]
        if body.collectionRev is not None:
            check(col["rev"] == body.collectionRev, "Sammlung zwischenzeitlich geändert", 409)
        collection = [col["id"], col["rev"]]
        local = local or policy_local(c, col)
        available = {obj["id"]: obj for obj, _ in members(c, user, col)}
        if not selected:
            selected = [FileRef(id=key) for key in available]
    project_revision = None
    if project:
        workspace = require(c, user, project, "project", "view")
        local = local or policy_local(c, workspace)
        project_revision = workspace["rev"]
    documents = []
    seen = set()
    for ref in selected:
        f = available.get(ref.id) if collection else require(c, user, ref.id, "file", "use")
        if not f:
            check(not ref.binding, "Quellenauswahl geändert · erneut prüfen", 409)
            continue
        if project:
            check(f["project"] == project, "Nur Dateien desselben Projekts verwenden")
        check(not f["expires"], "Temporäre Datei ausgeschlossen")
        check(ref.current in (None, f["rev"]), "Datei inzwischen geändert · Auswahl aktualisieren", 409)
        rev = ref.rev or f["rev"]
        if (f["id"], rev) in seen:
            continue
        seen.add((f["id"], rev))
        row = c.one("SELECT anchors,hash FROM versions WHERE object=? AND rev=?", f["id"], rev)
        check(row, "Dateiversion nicht verfügbar", 404)
        token = fingerprint(row)
        binding = source_binding(c, user, f, rev, token)
        check(ref.binding in (None, binding), "Quelle oder Texterkennung geändert · neu prüfen", 409)
        item = {
            "id": f["id"],
            "name": f["name"],
            "rev": rev,
            "current": f["rev"],
            "local": policy_local(c, f),
            "fingerprint": token,
            "binding": binding,
            "project": f["project"],
            "historical": rev != f["rev"],
        }
        local = bool(local or item["local"])
        documents.append((item, f, row))
    check(documents, "Keine nutzbaren Quellen gewählt", 422)
    services = {}
    for use, kind in ((body.semantic, "embedding"), (body.rerank, "rerank")):
        if use:
            desc, _, _ = descriptor(c, user, kind, local)
            validate_target(body.targets.get(kind), desc)
            services[kind] = desc
    spec = {
        "session": user.session,
        "chat": body.chat,
        "collection": collection,
        "project": project,
        "projectRevision": project_revision,
        "local": local,
        "documents": [entry[0] for entry in documents],
        "services": services,
    }
    return spec, documents


def scope(c, p, obj):
    if obj["project"]:
        return "project"
    if obj["owner"] != p.id or c.one(
        "SELECT 1 FROM grants WHERE object=? AND (expires IS NULL OR expires>?)", obj["id"], now()
    ):
        return "shared"
    return "private"


def index_state(c, p, f, kind, token, profile, rev):
    item = c.one(
        """SELECT rev,created,profile,fingerprint,count FROM knowledge_index
        WHERE owner=? AND file=? AND kind=? ORDER BY rev=? DESC,created DESC LIMIT 1""",
        p.id,
        f["id"],
        kind,
        rev,
    )
    if not item:
        return {"state": "missing"}
    same = item["rev"] == rev and item["fingerprint"] == token
    state = "historical" if not same else "stale" if item["profile"] != profile else "ready"
    return {"state": state, "rev": item["rev"], "count": item["count"], "created": item["created"]}


@router.get("/knowledge/collections/{oid}")
def status(oid: str, p: User, versions: str = Query("", max_length=2400), project: str | None = None):
    selected = {}
    if versions:
        for item in versions.split(","):
            pair = re.fullmatch(r"([a-zA-Z0-9_-]{1,64}):([1-9]\d{0,15})", item)
            check(pair and int(pair[2]) <= 2**53 and pair[1] not in selected, "Versionsfilter prüfen", 422)
            selected[pair[1]] = int(pair[2])
    with db() as c:
        user = current(c, p.session)
        user.need("knowledge")
        col = require(c, user, oid, "collection", "use")
        if project:
            check(col["project"] == project, "Nur Sammlungen desselben Projekts verwenden")
        try:
            profile = model_profile(descriptor(c, user, "embedding", False)[0])
        except HTTPException:
            profile = None
        items = []
        for f, ref in members(c, user, col):
            rev = selected.get(f["id"], f["rev"])
            current_row = c.one("SELECT anchors FROM versions WHERE object=? AND rev=?", f["id"], rev)
            if not current_row:
                continue
            token = fingerprint(current_row)
            history = c.all(
                """SELECT rev,created FROM versions WHERE object=? AND (
                    rev IN (SELECT rev FROM versions WHERE object=? ORDER BY rev DESC LIMIT 50)
                    OR rev IN (?,?)) ORDER BY rev DESC""",
                f["id"],
                f["id"],
                rev,
                ref.get("rev"),
            )
            items.append(
                {
                    "id": f["id"],
                    "name": f["name"],
                    "rev": f["rev"],
                    "selected": rev,
                    "binding": source_binding(c, user, f, rev, token),
                    "pinned": ref.get("rev"),
                    "project": f["project"],
                    "format": f["meta"].get("ext", ""),
                    "history": history,
                    "scope": scope(c, user, f),
                    "local": policy_local(c, f),
                    "readable": bool(decode(current_row["anchors"])),
                    "lexical": index_state(c, user, f, "lexical", token, "", rev),
                    "semantic": index_state(c, user, f, "semantic", token, profile, rev),
                }
            )
        return {
            "id": oid,
            "name": col["name"],
            "rev": col["rev"],
            "scope": scope(c, user, col),
            "project": col["project"],
            "local": policy_local(c, col),
            "items": items,
        }


def pack_vector(vector):
    return base64.b64encode(struct.pack("!" + str(len(vector)) + "f", *vector)).decode()


def unpack_vector(text):
    raw = base64.b64decode(text, validate=True)
    check(0 < len(raw) <= 4096 * 4 and not len(raw) % 4, "Ungültiger Index · neu aufbauen", 409)
    return struct.unpack("!" + str(len(raw) // 4) + "f", raw)


def cosine(a, b):
    check(len(a) == len(b) and len(a) > 0, "Vektorlängen stimmen nicht überein · Index neu aufbauen", 502)
    denom = math.hypot(*a) * math.hypot(*b)
    check(denom > 0 and math.isfinite(denom), "Ungültige Embeddings", 502)
    return sum(x * y for x, y in zip(a, b, strict=True)) / denom


def candidates(c, user, body, operation, spec, documents):
    rebuild = operation == "rebuild"
    out = []
    indexes = []
    count = 0
    semantic = spec["services"].get("embedding")
    for item, f, row in documents:
        rev = item["rev"]
        anchors = decode(row["anchors"])
        token = item["fingerprint"]
        if rebuild:
            index = build_index(f, anchors)
        else:
            index = local_index(c, user, f, rev, anchors, token)
        parts = index["parts"]
        count += len(parts)
        check(count <= 120000, "Weniger Quellen wählen · höchstens 120.000 Textabschnitte je Abfrage", 413)
        vectors = None
        if semantic and not rebuild:
            vectors = load_cache(c, user, f["id"], rev, "semantic", token, model_profile(semantic))
            if vectors is not None:
                check(len(vectors) == len(parts), "Veralteter Index · neu aufbauen", 409)
        if rebuild:
            indexes.append((item, compressed(index), len(parts)))
            pairs = enumerate(parts) if semantic else ()
            for i, part in pairs:
                out.append({"file": item, "part": part, "score": 0, "i": i})
        else:
            pairs = ranked(index, body.query, include_all=bool(semantic or body.rerank), mode=body.match)
            for position, (score, i) in enumerate(pairs):
                out.append(
                    {
                        "file": item,
                        "part": parts[i],
                        "score": score,
                        "lexical": score,
                        "position": position,
                        "i": i,
                        "vector": vectors[i] if vectors else None,
                    }
                )
    if rebuild:
        check(count > 0, "Keine lesbaren Quellen. Texterkennung prüfen.", 422)
        check(
            not semantic or count <= MAX_REBUILD,
            "Höchstens 1.024 Abschnitte je semantischem Neuaufbau. Weniger Dateien wählen.",
            413,
        )
    else:
        # On ties, interleave sources instead of exhausting the first long document.
        out.sort(key=lambda i: (-i["score"], i["position"]))
    return out, indexes, count


def prepare(c, p, body, operation):
    rebuilding = operation == "rebuild"
    if not rebuilding:
        body.query = valid(body.query, 500)
    else:
        check(
            not body.rerank and not body.query, "Keine Suchfrage oder Neusortierung für den Neuaufbau", 422
        )
    user = current(c, p.session)
    spec, documents = context(c, user, body)
    out, indexes, total = candidates(c, user, body, operation, spec, documents)
    targets = spec["services"]
    texts = []
    dynamic = []
    if body.semantic and out:
        if rebuilding:
            dynamic = out
        else:
            dynamic = [item for item in out if not item["vector"]][:MAX_DYNAMIC]
            texts.append(body.query)
        texts.extend(content(item["part"]) for item in dynamic)
    planned = []
    costs = []
    warnings = []
    estimated_bytes = 0
    limits = {}
    for kind, desc in targets.items():
        uncertain = False
        if kind == "embedding":
            calls = (len(texts) + BATCH - 1) // BATCH
            length = sum(estimate(s) for s in texts)
            pieces = len(dynamic)
            passages_sent = dynamic
        else:
            calls = int(bool(out))
            pieces = min(len(out), MAX_RERANK)
            uncertain = bool(body.semantic and len(out) > MAX_RERANK)
            passages_sent = out if uncertain else out[:MAX_RERANK]
            length = estimate(body.query) + sum(
                sorted((estimate(content(r["part"])) for r in out), reverse=True)[:pieces]
            )
        sources = {}
        for selected in passages_sent:
            doc = selected["file"]
            detail = sources.setdefault(
                (doc["id"], doc["rev"]), {"name": doc["name"], "rev": doc["rev"], "count": 0}
            )
            detail["count"] += 1
        price = desc["unitPrice"]
        cost = calls * price if price is not None else None
        if calls:
            estimated_bytes += length
            costs.append(cost)
            _, co, _ = descriptor(c, user, kind, spec["local"])
            entry = limits.setdefault(co["id"], {"co": co, "cost": 0, "input": 0})
            entry["input"] += length
            entry["cost"] = None if entry["cost"] is None or cost is None else entry["cost"] + cost
        planned.append(
            {
                "kind": kind,
                **desc,
                "calls": calls,
                "pieces": pieces,
                "cost": cost,
                "selectionPending": uncertain,
                "sources": list(sources.values()),
            }
        )
    for entry in limits.values():
        _, warnings_for = reserve(
            c, user, {"cost": entry["cost"], "input": entry["input"]}, conn=entry["co"]
        )
        warnings.extend(warnings_for)
    combined = None if None in costs else sum(costs)
    if costs:
        reserve(c, user, {"cost": combined, "input": estimated_bytes})
    files = [
        {k: v for k, v in item.items() if k not in ("fingerprint", "binding")} for item in spec["documents"]
    ]
    description = {
        "operation": operation,
        "query": body.query,
        "match": body.match,
        "files": files,
        "local": spec["local"],
        "targets": planned,
        "cost": combined,
        "sections": total,
        "candidates": len(out) if not rebuilding else total,
        "warnings": warnings,
        "limited": bool(
            body.semantic and not rebuilding and sum(int(not r["vector"]) for r in out) > MAX_DYNAMIC
        ),
    }
    token = digest(encode([spec, description, digest(encode(texts))]))
    return {
        "spec": spec,
        "items": out,
        "dynamic": dynamic,
        "texts": texts,
        "indexes": indexes,
        "plan": description,
        "signature": token,
    }


@router.post("/knowledge/preview/{operation}")
def preview(operation: Literal["query", "rebuild"], body: Lookup, p: User):
    with db() as c:
        prepared = prepare(c, p, body, operation)
    with db() as c:
        verify(c, p, body, prepared["spec"])
    return {**prepared["plan"], "approval": cipher().encrypt(prepared["signature"].encode()).decode()}


def approval(body, prepared, operation):
    if prepared["plan"]["targets"]:
        check(body.consent, "Datenübermittlung ausdrücklich bestätigen", 428)
    # Preserve the direct file-query API. Collections and index operations always use
    # a signed preview when calling optional services.
    if body.approval or ((body.collection or operation == "rebuild") and prepared["plan"]["targets"]):
        try:
            check(
                body.approval
                and cipher().decrypt(body.approval.encode(), ttl=300).decode() == prepared["signature"],
                "Quelle, Frage oder Index geändert · neu bestätigen",
                428,
            )
        except InvalidToken:
            raise HTTPException(428, "Freigabe abgelaufen · Vorschau aktualisieren") from None


def verify(c, p, body, spec):
    user = current(c, p.session)
    actual, _ = context(c, user, body)
    check(actual == spec, "Quelle oder Dienst geändert · Suche erneut starten", 409)
    return user


async def invoke(p, body, spec, kind, payload, req):
    """Reserve one actual batch and revalidate all sources at the network boundary."""
    from .services import cancellable

    check(not await req.is_disconnected(), "Abgebrochen", 499)
    oid = ident()
    started = now()
    sent = False
    with db(True) as c:
        user = verify(c, p, body, spec)
        target, co, key = descriptor(c, user, kind, spec["local"])
        values = payload.get("input") or [payload["query"], *payload["documents"]]
        bill, _ = reserve(
            c, user, {"cost": target["unitPrice"], "input": sum(estimate(s) for s in values)}, conn=co
        )
        bill["_held"] = True
        record(c, oid, {"owner": p.id, "model": "knowledge-" + kind, "reservation": bill}, False, 0, None)

    def guard():
        nonlocal sent
        with db() as c:
            verify(c, p, body, spec)
        sent = True

    try:
        data = await cancellable(
            req,
            get_json(
                co["meta"], key, target["endpoint"], guard=guard, json={"model": target["model"], **payload}
            ),
        )
        with db() as c:
            verify(c, p, body, spec)
        return data
    finally:
        with db(True) as c:
            if sent:
                c.run(
                    "UPDATE usage SET counters=json_remove(counters,'$._held'),duration=? WHERE id=?",
                    now() - started,
                    oid,
                )
            else:
                c.run("DELETE FROM usage WHERE id=?", oid)


def finite(v):
    return type(v) in (float, int) and abs(v) <= 1e16 and math.isfinite(v)


def ordered(data, key, size):
    records = data.get(key) if isinstance(data, dict) else None
    check(
        isinstance(records, list)
        and len(records) == size
        and all(isinstance(obj, dict) and type(obj.get("index")) is int for obj in records)
        and {obj["index"] for obj in records} == set(range(size)),
        "Antwort des Suchdienstes unvollständig oder ungültig",
        502,
    )
    return sorted(records, key=lambda item: item["index"])


async def embeddings(p, body, spec, texts, req):
    out = []
    dimensions = 0
    for offset in range(0, len(texts), BATCH):
        batch = texts[offset : offset + BATCH]
        response = await invoke(p, body, spec, "embedding", {"input": batch}, req)
        for item in ordered(response, "data", len(batch)):
            v = item.get("embedding")
            check(
                isinstance(v, list)
                and 1 <= len(v) <= 4096
                and (not dimensions or len(v) == dimensions)
                and all(finite(x) for x in v)
                and math.hypot(*v) > 1e-18,
                "Ungültige Embeddings",
                502,
            )
            dimensions = len(v)
            out.append(v)
    return out


def begin(p, body, operation):
    with db() as c:
        prepared = prepare(c, p, body, operation)
    approval(body, prepared, operation)
    return prepared


def commit_index(p, body, prepared, vectors):
    payload = []
    start = 0
    spec = prepared["spec"]
    for info, lexical, count in prepared["indexes"]:
        data = None
        if body.semantic and count:
            data = compressed([pack_vector(v) for v in vectors[start : start + count]])
            start += count
        payload.append((info, lexical, count, data))
    with db(True) as c:
        user = verify(c, p, body, spec)
        for info, lexical, count, data in payload:
            fid, rev, token = info["id"], info["rev"], info["fingerprint"]
            store_cache(c, user, fid, rev, "lexical", token, "", count, lexical)
            if data:
                store_cache(
                    c,
                    user,
                    fid,
                    rev,
                    "semantic",
                    token,
                    model_profile(spec["services"]["embedding"]),
                    count,
                    data,
                )
        c.audit(user.id, "knowledge.rebuild", body.collection)
    return {"ok": True, "files": len(payload), "sections": prepared["plan"]["sections"]}


@router.post("/knowledge/rebuild")
async def rebuild(p: User, body: Lookup, req: Request):
    prepared = await asyncio.to_thread(begin, p, body, "rebuild")
    vectors = await embeddings(p, body, prepared["spec"], prepared["texts"], req) if body.semantic else []
    check(not await req.is_disconnected(), "Abgebrochen", 499)
    return await asyncio.to_thread(commit_index, p, body, prepared, vectors)


@router.delete("/knowledge/index/{fid}")
def drop_index(p: User, fid: str):
    with db(True) as c:
        user = current(c, p.session)
        user.need("knowledge")
        c.run("DELETE FROM knowledge_index WHERE owner=? AND file=?", user.id, fid)
    return {"ok": True}


def combine(items, dynamic, vectors):
    for entry, vec in zip(dynamic, vectors[1:], strict=True):
        entry["vector"] = pack_vector(vec)
    for entry in items:
        score = 0.35 * entry["score"]
        if entry.get("vector"):
            similarity = cosine(vectors[0], unpack_vector(entry["vector"]))
            entry["similarity"] = similarity
            score += 0.65 * max(0, similarity)
        entry["score"] = score
    items.sort(key=lambda i: -i["score"])


def proof(spec, item):
    """Short-lived capability to revalidate exactly the rendered hit, never an access grant."""
    doc = item["file"]
    return (
        cipher()
        .encrypt(
            encode(
                {
                    "purpose": "knowledge-hit-v1",
                    "session": spec["session"],
                    "collection": spec["collection"],
                    "chat": spec["chat"],
                    "local": spec["local"],
                    "project": spec["project"],
                    "projectRevision": spec["projectRevision"],
                    "file": {k: doc[k] for k in ("id", "rev", "current", "binding")},
                    "anchor": item["part"].get("location") or item["part"]["anchor"],
                }
            ).encode()
        )
        .decode()
    )


class Reference(BaseModel, strict=True, extra="forbid"):
    proof: str = Field(min_length=1, max_length=4096)


@router.post("/knowledge/reference")
def reference(body: Reference, p: User):
    """A stale hit cannot reopen or attach a revoked source, even if the file itself still exists."""
    try:
        data = decode(cipher().decrypt(body.proof.encode(), ttl=900))
    except (InvalidToken, ValueError, UnicodeError):
        raise HTTPException(409, "Fundstelle abgelaufen · Suche erneut starten") from None
    check(
        isinstance(data, dict)
        and data.get("purpose") == "knowledge-hit-v1"
        and data.get("session") == p.session,
        "Fundstelle nicht verfügbar",
        404,
    )
    collection, revision = data["collection"] or (None, None)
    lookup = Lookup(
        collection=collection,
        collectionRev=revision,
        chat=data["chat"],
        local=data["local"],
        project=data["project"],
        files=[data["file"]],
    )
    with db() as c:
        user = current(c, p.session)
        spec, _ = context(c, user, lookup)
        check(spec["projectRevision"] == data["projectRevision"], "Projekt geändert · neu suchen", 409)
        obj = spec["documents"][0]
        require(c, user, obj["id"], "file", "view")
        return {
            **{k: obj[k] for k in ("id", "rev", "name", "project")},
            "local": spec["local"],
            "anchor": data["anchor"],
        }


def _answer_source(c, user, mid, fid):
    from .chat import accessible

    check(user.scope is None, "Nur in der angemeldeten Sitzung verfügbar")
    msg = c.one(
        "SELECT * FROM messages WHERE id=? AND owner=? AND role='assistant' AND state='done'",
        mid,
        user.id,
    )
    check(msg, "Antwort nicht verfügbar", 404)
    chat = require(c, user, msg["chat"], "chat")
    meta = accessible(c, user, msg)["meta"]
    context = meta.get("context", [])
    ref = next((r for r in context if r.get("kind") == "file" and r["id"] == fid), None)
    check(ref and ref.get("passages"), "Ausschnitte nicht verfügbar", 404)
    f = require(c, user, fid, "file", "use")
    require(c, user, fid, "file", "view")
    if chat["project"]:
        require(c, user, chat["project"], "project")
        check(f["project"] == chat["project"], "Projektzuordnung geändert", 409)
    if ref.get("projectSearch"):
        user.need("knowledge")
        check(chat["project"], "Projektzuordnung geändert", 409)
    if cid := ref["passages"].get("collection"):
        col = require(c, user, cid, "collection", "use")
        check(
            any(obj["id"] == fid for obj, _ in members(c, user, col))
            and (not chat["project"] or col["project"] == chat["project"]),
            "Quelle nicht mehr in der Sammlung",
            404,
        )
    row = c.one("SELECT anchors FROM versions WHERE object=? AND rev=?", fid, ref["rev"])
    check(row, "Dateiversion nicht verfügbar", 404)
    return ref, f, row


@router.get("/knowledge/answers/{mid}/{fid}")
def used_passages(mid: str, fid: str, p: User):
    """Read only the exact, bounded parts used in this answer. No remote lookup or new index."""
    changed = "Texterkennung oder Ausschnitt geändert · Quelle erneut abfragen"
    with db() as c:
        user = current(c, p.session)
        ref, f, row = _answer_source(c, user, mid, fid)
        receipt = ref["passages"]
        chosen = []
        if positions := receipt.get("positions"):
            check(len(positions) <= 8, changed, 409)
            index = local_index(c, user, f, ref["rev"], decode(row["anchors"]), fingerprint(row))
            for i, offset, size in positions:
                check(0 <= i < len(index["parts"]), changed, 409)
                part = index["parts"][i]
                check(0 <= offset < offset + size <= len(part["text"]), changed, 409)
                chosen.append(excerpt(part, offset, size))
        else:
            segment = selected_text(ref["anchor"], f["meta"].get("type"), decode(row["anchors"]))
            check(segment, changed, 409)
            _, original, start, stop = segment
            check(stop - start <= 16000, changed, 409)
            text = original[start:stop]
            chosen.append({"anchor": ref["anchor"], "text": text, "raw": text})
    # A large source may require rebuilding its local representation in memory.
    # Recheck the session, grants, extraction and exact transmitted cuts before returning.
    with db() as c:
        latest, f, row = _answer_source(c, current(c, p.session), mid, fid)
        check(latest == ref and receipt["stamp"] == passage_stamp(row, chosen), changed, 409)
    return {
        "id": fid,
        "name": f["name"],
        "rev": ref["rev"],
        "current": f["rev"],
        "historical": f["rev"] != ref["rev"],
        "via": "collection"
        if receipt.get("collection")
        else "project"
        if ref.get("projectSearch")
        else "file",
        "items": [
            {
                "anchor": part.get("location") or part["anchor"],
                "text": part["text"],
                "section": part.get("section", ""),
                "ocr": bool(part.get("ocr")),
            }
            for part in chosen
        ],
    }


@router.post("/knowledge/query")
async def knowledge(p: User, body: Lookup, req: Request):
    prepared = await asyncio.to_thread(begin, p, body, "query")
    spec = prepared["spec"]
    items = prepared["items"]
    if body.semantic and items:
        vectors = await embeddings(p, body, spec, prepared["texts"], req)
        await asyncio.to_thread(combine, items, prepared["dynamic"], vectors)
    items = items[:MAX_RERANK]
    if body.rerank and items:
        response = await invoke(
            p,
            body,
            spec,
            "rerank",
            {"query": body.query, "documents": [content(it["part"]) for it in items]},
            req,
        )
        for item, obj in zip(items, ordered(response, "results", len(items)), strict=True):
            rank = obj.get("relevance_score")
            check(finite(rank), "Ungültige Neusortierung", 502)
            item["rank"] = rank
        items.sort(key=lambda item: -item["rank"])
    with db() as c:
        verify(c, p, body, spec)
    return [
        {
            **{k: v for k, v in item["file"].items() if k not in ("fingerprint", "binding")},
            **item["part"],
            "score": item["score"],
            "lexical": item["lexical"],
            "semantic": item.get("similarity"),
            "proof": proof(spec, item),
            "ocr": bool(item["part"].get("ocr")),
            **({"rank": item["rank"]} if "rank" in item else {}),
        }
        for item in items[:MAX_RESULTS]
        if item["score"] > 0 or "rank" in item
    ]
