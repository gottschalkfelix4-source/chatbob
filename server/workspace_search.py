"""Internal search over the caller's visible resources, never a provider request."""

from __future__ import annotations

import heapq
import itertools
import re
import unicodedata
from datetime import date, datetime, time, timedelta
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from .auth import User
from .chat import accessible
from .db import check, db, decode, now
from .item_pages import visibility
from .policy import allowed, current, listing, unpack
from .providers import get_model

router = APIRouter(prefix="/api")
KINDS = ("chat", "file", "project", "assistant", "collection", "template", "snapshot")
MEDIA = {"image", "audio", "video", "board", "mesh"}


class Search(BaseModel):
    model_config = ConfigDict(extra="forbid")
    q: str = Field("", max_length=250)
    kind: str = Field("", max_length=32)
    project: str = Field("", max_length=64)
    model: str = Field("", max_length=64)
    shared: bool = False
    # False = current only, True = archived only, null = both.
    archive: bool | None = False
    sharing: Literal["", "incoming", "outgoing", "private"] = ""
    area: Literal["", "name", "content"] = ""
    ext: str = Field("", pattern=r"^\.?[A-Za-z0-9]{0,20}$")
    actor: str = Field("", max_length=64)
    since: date | None = None
    until: date | None = None
    zone: str = Field("", max_length=80)
    offset: int = Field(0, ge=0, le=1_000_000)
    limit: int = Field(25, ge=1, le=100)


class Target(BaseModel):
    model_config = ConfigDict(extra="forbid")
    query: Search
    id: str = Field(min_length=1, max_length=64)
    kind: str = Field(min_length=1, max_length=32)
    rev: int = Field(ge=1, le=2**53 - 1)
    anchor: str | None = Field(None, max_length=1024)


def date_bounds(s, p):
    if not (s.since or s.until):
        return 0, 9999999999999
    try:
        zone = ZoneInfo(p.prefs.get("zone") or s.zone or "UTC")

        def midnight(day):
            return int(datetime.combine(day, time(), zone).timestamp() * 1000)

        start = midnight(s.since) if s.since else 0
        # The next local midnight can be 23 or 25 hours away.
        end = midnight(s.until + timedelta(days=1)) - 1 if s.until else 9999999999999
    except (ValueError, KeyError, OSError, OverflowError, TypeError, ZoneInfoNotFoundError):
        raise HTTPException(422, "Zeitraum oder Zeitzone prüfen") from None
    check(start <= end, "Das Enddatum liegt vor dem Startdatum", 422)
    return start, end


def terms(q):
    query = unicodedata.normalize("NFC", q).translate(str.maketrans("„“”", '"""'))
    result = []
    for quoted, word in re.findall(r'"([^"]*)"|([^\s"]+)', query):
        text = " ".join((quoted or word).casefold().split())
        if text:
            result.append((text, bool(quoted)))
    check(len(result) <= 24, "Bitte höchstens 24 Suchbegriffe eingeben", 422)
    return result


def locate(text, term, exact):
    """Quoted terms require word edges. Punctuation is always literal."""
    pos = text.find(term)
    if not exact:
        return pos
    while pos >= 0:
        end = pos + len(term)
        if (not pos or not term[0].isalnum() or not text[pos - 1].isalnum()) and (
            end == len(text) or not term[-1].isalnum() or not text[end].isalnum()
        ):
            return pos
        pos = text.find(term, pos + 1)
    return -1


def excerpt(value, needles, *, detail=False):
    if not value:
        return None
    if not needles:
        return ["", "", value[: 840 if detail else 160]]
    original = " ".join(unicodedata.normalize("NFC", value).split())
    folded = original.casefold()
    first, end = len(folded), 0
    for term, exact in needles:
        pos = locate(folded, term, exact)
        if pos < 0:
            return None
        if pos < first:
            first, end = pos, pos + len(term)
    # Case folding can expand a single character, e.g. Straße -> strasse.
    # Return original strings so the web client needs no UTF-16 offsets.
    if len(folded) != len(original):
        pos = 0
        for index, char in enumerate(original):
            size = len(char.casefold())
            if pos <= first < pos + size:
                first = index
            pos += size
            if pos >= end:
                end = index + 1
                break
    before, after = (320, 520) if detail else (54, 114)
    return [
        ("…" if first > before else "") + original[max(0, first - before) : first],
        original[first:end],
        original[end : end + after] + ("…" if len(original) > end + after else ""),
    ]


def hit(obj, preview, anchor=None, role=None):
    return {
        "id": obj["id"],
        "kind": obj["kind"],
        "name": obj["name"],
        "anchor": anchor,
        "rev": obj["rev"],
        "snippet": "".join(preview),
        "preview": preview,
        "updated": obj["updated"],
        "project": obj["project"],
        "media": obj["kind"] == "file" and obj["meta"].get("type") in MEDIA,
        "team": obj["kind"] == "chat" and bool(obj["meta"].get("team")),
        "archived": bool(obj["meta"].get("archive")),
        "role": role,
    }


def message_text(c, p, row):
    # Raw document-generation payloads are not rendered as chat text. Search
    # their authorized current files instead, never intermediate edit JSON.
    if row["role"] not in ("user", "assistant") or row["state"] in ("waiting", "running", "restricted"):
        return ""
    if row["role"] == "assistant":
        # Check before redaction as non-owners don't receive the proposal field.
        meta = decode(row["meta"])
        if any(meta.get(k) for k in ("edit", "proposal", "generate", "generated", "outputs")):
            return ""
    msg = accessible(c, p, row)
    return "" if msg["state"] == "restricted" else msg["text"]


def matches(c, p, obj, s, needles, target=None):
    kind, meta = obj["kind"], obj["meta"]
    found = False
    content = s.area != "name" and (needles or s.model) and (not target or target.anchor)
    if kind in ("chat", "snapshot") and content:
        args = [obj["id"]]
        sql = "SELECT * FROM messages WHERE chat=?"
        if target:
            sql += " AND id=?"
            args.append(target.anchor)
        if s.model:
            sql += " AND model=?"
            args.append(s.model)
        for row in c.execute(sql + " ORDER BY rowid DESC", args):
            preview = excerpt(message_text(c, p, row), needles, detail=bool(target))
            if preview:
                yield hit(obj, preview, row["id"], row["role"])
                found = True
    elif kind == "file" and content and "knowledge" in p.rights and allowed(c, p, obj, "use"):
        # Only the current revision. Old and withdrawn source text must not leak via snippets.
        version = c.one("SELECT anchors FROM versions WHERE object=? AND rev=?", obj["id"], obj["rev"])
        if version:
            for part in decode(version["anchors"]):
                if target and part["anchor"] != target.anchor:
                    continue
                preview = excerpt(part["text"], needles, detail=bool(target))
                if preview:
                    yield hit(obj, preview, part["anchor"])
                    found = True
    if found or s.model or (s.area == "content" and needles) or (target and target.anchor):
        return
    # Search display fields only. Internal prompts, task outputs and hidden sources stay out.
    values = [obj["name"]]
    if s.area != "name":
        values.extend((meta.get("description"), meta.get("folder"), meta.get("tags"), meta.get("section")))
    for value in values:
        if isinstance(value, list):
            value = " ".join(x for x in value if isinstance(x, str))
        if isinstance(value, str) and (preview := excerpt(value, needles, detail=bool(target))):
            yield hit(obj, preview)
            return


def kinds(c, p, s):
    check(s.kind in ("", "media", "task", *KINDS), "Unbekannter Suchbereich", 422)
    if s.model:
        try:
            get_model(c, p, s.model)
        except HTTPException:
            return set()
    result = set(KINDS) | {"task"}
    if "knowledge" not in p.rights:
        result.discard("collection")
    if "tasks" not in p.rights or s.shared or s.sharing in ("incoming", "outgoing") or s.archive:
        result.discard("task")
    if s.kind:
        result.intersection_update({"file" if s.kind == "media" else s.kind})
    if s.ext:
        result.intersection_update({"file"})
    if s.model:
        result.intersection_update({"chat", "snapshot"})
    return result


# A project share applies to its children. The outgoing/private distinction
# is made only for the caller's own items and never reveals other recipients.
OUTGOING = """(
    EXISTS (SELECT 1 FROM grants g
            WHERE (g.object=r.id OR g.object=r.project) AND (g.expires IS NULL OR g.expires>:now))
    OR EXISTS (SELECT 1 FROM public_links l WHERE l.source=r.id AND l.owner=:user AND l.expires>:now)
)"""
TASKS = """SELECT id,owner,title AS name,rev,created AS updated,'task' AS kind,
    json_extract(schedule,'$.project') AS project,schedule,source
    FROM tasks WHERE owner=?"""


def resources(c, p, s, kind, bounds, oid=None):
    if kind == "task":
        from .tasks import task_visible

        sql = TASKS + " AND created BETWEEN ? AND ?"
        args = [p.id, *bounds]
        if oid:
            sql += " AND id=?"
            args.append(oid)
        for row in c.execute(sql + " ORDER BY created DESC,rowid", args):
            if (not s.project or row["project"] == s.project) and task_visible(c, p, row):
                yield {**row, "meta": {}}
        return
    if oid:
        # Rechecking one result should not enumerate every visible project.
        where = "r.id=:oid AND r.kind=:kind AND r.expires IS NULL AND r.deleted IS NULL"
        args = {"kind": kind, "oid": oid, "user": p.id}
    else:
        # Use the same authorization-aware candidate set as the history and
        # library pages. The policy is checked again before reading a body.
        where, args = visibility(c, p, kind, s.project if kind != "project" else None)
    tests = [where, "r.updated BETWEEN :first AND :last"]
    args.update(first=bounds[0], last=bounds[1], now=now())
    if s.project:
        tests.append("r.id=:filter" if kind == "project" else "r.project=:filter")
        args["filter"] = s.project
    if kind == "chat":
        tests.append("NOT COALESCE(json_extract(r.meta,'$.assistantTest'),0)")
    if s.archive is not None:
        tests.append("COALESCE(json_extract(r.meta,'$.archive'),0)=:archive")
        args["archive"] = int(s.archive)
    if s.shared or s.sharing == "incoming":
        tests.append("r.owner<>:user")
    if s.sharing in ("private", "outgoing"):
        tests.extend(["r.owner=:user", OUTGOING if s.sharing == "outgoing" else "NOT " + OUTGOING])
    if s.ext:
        tests.append("lower(json_extract(r.meta,'$.ext'))=:extension")
        args["extension"] = s.ext.lower().removeprefix(".")
    for row in c.execute(
        "SELECT r.* FROM resources r WHERE " + " AND ".join(tests) + " ORDER BY r.updated DESC,r.rowid",
        args,
    ):
        obj = unpack(row)
        if obj["meta"].get("assistantTest") or (s.kind == "media" and obj["meta"].get("type") not in MEDIA):
            continue
        if allowed(c, p, obj):
            yield obj


def rows(c, p, s, bounds, first_only=False):
    needles = terms(s.q)
    permitted = kinds(c, p, s)
    streams = [resources(c, p, s, k, bounds) for k in (*KINDS, "task") if k in permitted]
    for obj in heapq.merge(*streams, key=lambda x: -x["updated"]):
        for result in matches(c, p, obj, s, needles):
            yield result
            if first_only:
                break


def actor(c, p, s=None):
    user = current(c, p.session)
    check(user.id == p.id and (not s or not s.actor or s.actor == user.id), "Konto gewechselt", 409)
    return user


def publish(p, s, items, bounds, *, detail=False):
    """Check the selected page in a fresh snapshot after a potentially long scan.

    A read transaction can still hold a grant revoked in another connection.
    Never derive the continuation flag from unchecked rows.
    """
    if not items:
        return []
    with db() as c:
        p = actor(c, p, s)
        permitted = kinds(c, p, s)
        objects = {}
        projects = {}
        needles = terms(s.q)
        safe = []
        for item in items:
            kind = item["kind"]
            if kind not in permitted:
                continue
            key = (kind, item["id"])
            if key not in objects:
                objects[key] = next(resources(c, p, s, kind, bounds, item["id"]), None)
            obj = objects[key]
            if not obj or any(obj[k] != item[k] for k in ("rev", "name", "project", "updated")):
                continue
            if item["anchor"]:
                if kind == "file":
                    if "knowledge" not in p.rights or not allowed(c, p, obj, "use"):
                        continue
                else:
                    row = c.one("SELECT * FROM messages WHERE chat=? AND id=?", item["id"], item["anchor"])
                    if not row or (s.model and row["model"] != s.model):
                        continue
                    if excerpt(message_text(c, p, row), needles, detail=detail) != item["preview"]:
                        continue
            if project := item["project"]:
                if project not in projects:
                    parent = c.one("SELECT * FROM resources WHERE id=? AND kind='project'", project)
                    projects[project] = parent["name"] if parent and allowed(c, p, unpack(parent)) else None
                if not projects[project]:
                    continue
                item["projectName"] = projects[project]
            safe.append(item)
        return safe


def page(s, p, legacy=False, bounds=None):
    with db() as c:
        p = actor(c, p, s)
        bounds = bounds or date_bounds(s, p)
        hits = rows(c, p, s, bounds, first_only=legacy)
        items = list(itertools.islice(hits, s.offset, 150 if legacy else s.offset + s.limit + 1))
    return publish(p, s, items, bounds)


@router.post("/search")
def search(body: Search, p: User):
    # The browser posts sensitive terms in the body, outside URLs and access logs.
    items = page(body, p)
    return {"items": items[: body.limit], "more": len(items) > body.limit}


@router.post("/search/preview")
def preview(body: Target, p: User):
    # Re-run the exact match, including its scope and filters. An arbitrary anchor
    # or old revision is not a capability to read a document or message.
    s = body.query
    with db() as c:
        p = actor(c, p, s)
        bounds = date_bounds(s, p)
        if body.kind not in kinds(c, p, s):
            return None
        obj = next(resources(c, p, s, body.kind, bounds, body.id), None)
        if not obj or obj["rev"] != body.rev:
            return None
        result = next(matches(c, p, obj, s, terms(s.q), target=body), None)
    if result and result["anchor"] == body.anchor:
        return next(iter(publish(p, s, [result], bounds, detail=True)), None)
    return None


@router.post("/search/options")
def options(body: Search, p: User):
    with db() as c:
        p = actor(c, p, body)
        projects = [{"id": o["id"], "name": o["name"]} for o in listing(c, p, "project")]
        models = []
        if "chat" in p.rights:
            for m in listing(c, p, "model", "use"):
                try:
                    get_model(c, p, m["id"])
                except HTTPException:
                    continue
                models.append({"id": m["id"], "name": m["name"]})
    return {"actor": p.id, "projects": projects, "models": models}


@router.get("/search")
def legacy_search(
    p: User,
    q: str = "",
    kind: str = "",
    project: str = "",
    archive: bool = False,
    after: int = 0,
    before: int = 9999999999999,
    model: str = "",
    shared: bool = False,
):
    s = Search(
        q=q[:250], kind=kind[:32], project=project[:64], archive=archive, model=model[:64], shared=shared
    )
    return page(s, p, legacy=True, bounds=(after, before))
