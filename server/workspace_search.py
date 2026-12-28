"""Internal search over the caller's visible resources, never a provider request."""

from __future__ import annotations

import heapq
import itertools
import re
import unicodedata
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from .auth import User
from .chat import accessible
from .db import check, db, decode
from .policy import allowed, listing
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
    archive: bool = False
    since: date | None = None
    until: date | None = None
    zone: str = Field("", max_length=80)
    offset: int = Field(0, ge=0, le=1_000_000)
    limit: int = Field(25, ge=1, le=100)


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


def excerpt(value, needles):
    if not value:
        return None
    if not needles:
        return ["", "", value[:160]]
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
    return [
        ("…" if first > 54 else "") + original[max(0, first - 54) : first],
        original[first:end],
        original[end : end + 114] + ("…" if len(original) > end + 114 else ""),
    ]


def hit(obj, preview, anchor=None):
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
    }


def matches(c, p, obj, s, needles):
    kind, meta = obj["kind"], obj["meta"]
    found = False
    if kind in ("chat", "snapshot") and (needles or s.model):
        args = [obj["id"]]
        sql = "SELECT * FROM messages WHERE chat=?"
        if s.model:
            sql += " AND model=?"
            args.append(s.model)
        for row in c.execute(sql + " ORDER BY rowid DESC", args):
            msg = accessible(c, p, row)
            if msg["state"] == "restricted":
                continue
            preview = excerpt(msg["text"], needles)
            if preview:
                yield hit(obj, preview, row["id"])
                found = True
    elif kind == "file" and needles and "knowledge" in p.rights and allowed(c, p, obj, "use"):
        # Only the current revision. Old and withdrawn source text must not leak via snippets.
        version = c.one("SELECT anchors FROM versions WHERE object=? AND rev=?", obj["id"], obj["rev"])
        if version:
            for part in decode(version["anchors"]):
                preview = excerpt(part["text"], needles)
                if preview:
                    yield hit(obj, preview, part["anchor"])
                    found = True
    if found or s.model:
        return
    # Search display fields only. Internal prompts, task outputs and hidden sources stay out.
    for value in (obj["name"], meta.get("description"), meta.get("folder"), meta.get("tags")):
        if isinstance(value, list):
            value = " ".join(x for x in value if isinstance(x, str))
        if isinstance(value, str) and (preview := excerpt(value, needles)):
            yield hit(obj, preview)
            return


def rows(c, p, s, bounds, first_only=False):
    check(s.kind in ("", "media", "task", *KINDS), "Unbekannter Suchbereich", 422)
    needles = terms(s.q)
    if s.model:
        try:
            get_model(c, p, s.model)
        except HTTPException:
            return
    streams = []
    for kind in KINDS:
        if s.kind and kind != ("file" if s.kind == "media" else s.kind):
            continue
        if s.model and kind not in ("chat", "snapshot"):
            continue
        streams.append(listing(c, p, kind))
    if (
        s.kind in ("", "task")
        and not (s.project or s.model or s.shared or s.archive)
        and "tasks" in p.rights
    ):
        tasks = c.execute(
            """SELECT id,owner,title AS name,rev,created AS updated,'task' AS kind,NULL AS project
            FROM tasks WHERE owner=? ORDER BY created DESC""",
            (p.id,),
        )
        streams.append({**r, "meta": {}} for r in tasks)
    for obj in heapq.merge(*streams, key=lambda x: -x["updated"]):
        if obj["updated"] < bounds[0]:
            return
        if (
            obj["updated"] > bounds[1]
            or obj["meta"].get("assistantTest")
            or (s.project and obj["project"] != s.project and obj["id"] != s.project)
            or bool(obj["meta"].get("archive")) != s.archive
            or (s.shared and obj["owner"] == p.id)
            or (s.kind == "media" and obj["meta"].get("type") not in MEDIA)
        ):
            continue
        for result in matches(c, p, obj, s, needles):
            yield result
            if first_only:
                break


@router.post("/search")
def search(body: Search, p: User):
    # The browser posts sensitive terms in the body, outside URLs and access logs.
    with db() as c:
        hits = rows(c, p, body, date_bounds(body, p))
        items = list(itertools.islice(hits, body.offset, body.offset + body.limit + 1))
    return {"items": items[: body.limit], "more": len(items) > body.limit}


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
    with db() as c:
        return list(itertools.islice(rows(c, p, s, (after, before), first_only=True), 150))
