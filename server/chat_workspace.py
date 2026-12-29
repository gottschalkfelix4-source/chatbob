"""Local name suggestions. The picker never loads file contents or calls a provider."""

from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from .auth import User
from .db import check, db, encode, now
from .item_pages import visibility
from .policy import allowed, current, listing, policy_local, require, unpack
from .team import Reference, Revision

router = APIRouter(prefix="/chat")


class Lookup(BaseModel, extra="forbid", strict=True):
    trigger: Literal["@", "/"]
    query: str = Field(max_length=90)
    chat: Reference | None = None
    project: Reference | None = None
    temporary: bool = False
    local: bool = False


def candidates(c, p, kind, pid, q):
    inside = pid if kind in ("file", "collection") else None
    where, args = visibility(c, p, kind, inside)
    if not inside:
        where += " AND r.project IS NULL"
    rows = c.execute(
        f"""SELECT r.* FROM resources r WHERE {where}
        AND COALESCE(json_extract(r.meta,'$.archive'),0) IN (0,'')
        ORDER BY r.updated DESC,r.rowid""",
        args,
    )
    count = 0
    for row in rows:
        if q not in row["name"].casefold():
            continue
        obj = unpack(row)
        action = "edit" if kind == "project" else "use"
        if not allowed(c, p, obj, action) or not allowed(c, p, obj):
            continue
        if kind in ("template", "assistant") and obj["meta"].get("draft") and obj["owner"] != p.id:
            continue
        yield {
            "id": obj["id"],
            "name": obj["name"],
            "rev": obj["rev"],
            "kind": kind,
            "project": obj["project"],
            "local": bool(policy_local(c, obj)),
            "shared": obj["owner"] != p.id,
        }
        count += 1
        if count >= 6:
            return


def tools_for(c, p, project, q, local):
    from .tools import describe, get_tool

    for obj in listing(c, p, "tool", "use"):
        if q not in obj["name"].casefold():
            continue
        accepted = project and project["meta"].get("tools")
        if isinstance(accepted, list) and obj["id"] not in accepted:
            continue
        try:
            _, co = get_tool(c, p, obj["id"])
            tool = describe(c, p, obj, co)
        except HTTPException:
            continue
        if tool["active"] and tool["connected"] and not (local and tool["external"]):
            yield {
                k: tool[k] for k in ("name", "id", "rev", "connectionRev", "target", "external", "risk")
            } | {"kind": "tool"}


@router.post("/references")
def references(body: Lookup, p: User):
    with db() as c:
        p = current(c, p.session)
        p.need("chat")
        check(p.scope is None)
        chat = require(c, p, body.chat, "chat", "edit") if body.chat else None
        check(not chat or not chat["meta"].get("team"))
        pid = chat["project"] if chat else body.project
        check(not chat or pid == body.project, "Projekt hat sich geändert", 409)
        project = require(c, p, pid, "project", "edit") if pid else None
        isolated = bool(project and project["meta"].get("isolated"))
        temporary = body.temporary or bool(chat and chat["expires"])
        local = body.local or (policy_local(c, chat) if chat else bool(project and project["local"]))
        q = body.query.strip().casefold()
        if body.trigger == "/":
            return list(candidates(c, p, "template", pid, q))
        kinds = ["file"]
        if not isolated:
            kinds.append("assistant")
        if "knowledge" in p.rights:
            kinds.append("collection")
        if not temporary:
            kinds.append("project")
        rows = [item for kind in kinds for item in candidates(c, p, kind, pid, q)]
        if "tools" in p.rights and not isolated and not temporary:
            from itertools import islice

            rows.extend(islice(tools_for(c, p, project, q, local), 6))
        return sorted(rows, key=lambda x: not x["name"].casefold().startswith(q))


class Selected(BaseModel, extra="forbid", strict=True):
    id: Reference
    rev: Revision
    updated: Revision


class Organize(BaseModel, extra="forbid", strict=True):
    operation: Literal["pin", "unpin", "archive", "restore", "section"]
    section: str = Field(default="", max_length=120)
    items: list[Selected] = Field(min_length=1, max_length=100)


@router.post("/organize")
def organize(body: Organize, p: User):
    """Atomic metadata-only updates. No moves, permissions or deletions."""
    check(len({item.id for item in body.items}) == len(body.items), "Doppelte Auswahl", 422)
    check(body.operation == "section" or not body.section, "Unerwarteter Abschnitt", 422)
    key, value = {
        "pin": ("pinned", True),
        "unpin": ("pinned", False),
        "archive": ("archive", True),
        "restore": ("archive", False),
        "section": ("section", body.section.strip()),
    }[body.operation]
    with db(True) as c:
        p = current(c, p.session)
        p.need("chat")
        check(p.scope is None)
        changed = 0
        stamp = now()
        for selected in body.items:
            row = require(c, p, selected.id, "chat", "edit")
            check(
                row["owner"] == p.id and not row["expires"] and not row["meta"].get("team"),
                "Nur eigene, gespeicherte Einzelchats auswählen",
            )
            check(
                row["rev"] == selected.rev and row["updated"] == selected.updated,
                "Auswahl hat sich geändert. Aktualisiere den Verlauf und prüfe sie erneut.",
                409,
            )
            if row["meta"].get(key, "" if key == "section" else False) == value:
                continue
            row["meta"][key] = value
            c.run(
                "UPDATE resources SET meta=?,updated=? WHERE id=?",
                encode(row["meta"]),
                max(stamp, row["updated"] + 1),
                row["id"],
            )
            changed += 1
        return {"changed": changed}
