"""Browse and organize confirmed documents without exposing names outside the visible set."""

from collections import Counter

from fastapi import APIRouter

from .auth import User
from .db import check, db, decode, encode, now, valid
from .item_pages import visibility
from .policy import current, require
from .retention import DAY, effective

router = APIRouter(prefix="/api/items/library")
MODES = {"active", "favorite", "archive", "duplicates", "recent", "mine", "shared"}
SORTS = {"updated", "name", "size"}


def path(value):
    return "/".join(segment.strip() for segment in value.split("/") if segment.strip())


def entry(row):
    row["folder"] = path(row["folder"] or "")
    row["search"] = " ".join(
        (row["name"], row["folder"], *(decode(row["tags"]) if row["tags"] else []))
    ).casefold()
    return row


def children(rows, prefix):
    folders = Counter()
    for row in rows:
        rest = row["folder"].removeprefix(prefix)
        if rest:
            folders[rest.split("/")[0]] += 1
    return [
        {"path": prefix + name, "name": name, "count": folders[name]}
        for name in sorted(folders, key=str.casefold)
    ]


@router.get("/files")
def catalog(
    p: User,
    q: str = "",
    folder: str = "",
    project: str = "",
    trash: bool = False,
    mode: str = "active",
    ext: str = "",
    sort: str = "updated",
    offset: int = 0,
    limit: int = 60,
):
    from .workspace import file_action

    check(mode in MODES and sort in SORTS, "Ansicht prüfen", 422)
    check(len(q) <= 300 and len(folder) <= 300 and len(ext) <= 64, "Suchangabe zu lang", 422)
    query, group = q.strip().casefold(), path(folder)
    prefix = group + "/" if group else ""
    with db() as c:
        p = current(c, p.session)
        where, args = visibility(c, p, "file", project, trash)
        recent_days = effective(c.setting("retention", {}), "visits") or 30
        args["cutoff"] = now() - recent_days * DAY
        visible = c.execute(
            f"""SELECT r.id,r.owner,r.name,r.updated,r.deleted,v.opened,
                COALESCE(json_extract(r.meta,'$.size'),0) size, json_extract(r.meta,'$.hash') hash,
                json_extract(r.meta,'$.folder') folder, json_extract(r.meta,'$.tags') tags,
                json_extract(r.meta,'$.ext') ext, json_extract(r.meta,'$.favorite') favorite,
                json_extract(r.meta,'$.archive') archive, json_extract(r.meta,'$.pinned') pinned
                FROM resources r LEFT JOIN library_visits v
                ON v.object=r.id AND v.owner=:user AND v.opened>:cutoff WHERE {where}
                ORDER BY r.updated DESC, r.rowid""",
            args,
        )
        rows = [entry(r) for r in visible if trash or bool(r["archive"]) == (mode == "archive")]
        hashes = Counter(r["hash"] for r in rows if r["hash"])
        # Duplicate groups are always scoped to visible, non-temporary items.
        subset = [
            r
            for r in rows
            if (trash or mode != "favorite" or r["favorite"])
            and (trash or mode != "duplicates" or hashes[r["hash"]] > 1)
            and (trash or mode != "recent" or r["opened"])
            and (trash or mode != "mine" or r["owner"] == p.id)
            and (trash or mode != "shared" or r["owner"] != p.id)
            and (not group or r["folder"] == group or r["folder"].startswith(prefix))
            and query in r["search"]
        ]
        types = sorted({r["ext"] for r in subset if r["ext"]})
        if ext:
            subset = [r for r in subset if r["ext"] == ext]
        folders = children([r for r in subset if r["folder"] != group], prefix)
        if sort == "name":
            subset.sort(key=lambda r: r["name"].casefold())
        elif sort == "size":
            subset.sort(key=lambda r: -r["size"])
        elif trash:
            subset.sort(key=lambda r: -r["deleted"])
        elif mode == "recent":
            subset.sort(key=lambda r: -r["opened"])
        elif mode == "duplicates":
            subset.sort(key=lambda r: r["hash"])
        else:
            subset.sort(key=lambda r: not r["pinned"])

        first = max(offset, 0)
        size = min(100, max(1, limit))
        page = subset[first : first + size]
        # Include the bytes for retained versions, but never unrelated or temporary rows.
        stored = {
            r["object"]: r["bytes"]
            for r in c.all(
                """SELECT object,SUM(length(data)) bytes FROM versions
               WHERE object IN (SELECT value FROM json_each(?)) GROUP BY object""",
                encode([r["id"] for r in subset]),
            )
        }
        items = []
        for r in page:
            if trash:
                obj = c.one("SELECT * FROM resources WHERE id=?", r["id"])
                data = {**obj, "meta": decode(obj["meta"]), "actions": ["restore"]}
            else:
                data = file_action(c, p, require(c, p, r["id"], "file"))
            data["opened"] = r["opened"]
            data["duplicates"] = max(0, hashes[r["hash"]] - 1)
            data["stored"] = stored.get(r["id"], 0)
            items.append(data)
        return {
            "items": items,
            "recentDays": recent_days,
            "count": len(subset),
            "types": types,
            "folders": folders,
            "bytes": sum(r["size"] for r in subset),
            "stored": sum(stored.values()),
        }


@router.post("/opened")
def opened(body: dict, p: User):
    oid = valid(body.get("id"), 100)
    with db(True) as c:
        p = current(c, p.session)
        check(p.id == body.get("actor"), "Konto gewechselt", 409)
        doc = require(c, p, oid, "file")
        check(not doc["expires"], "Temporäre Datei", 409)
        c.run(
            """INSERT INTO library_visits(owner,object,opened) VALUES(?,?,?)
               ON CONFLICT(owner,object) DO UPDATE SET opened=excluded.opened""",
            p.id,
            oid,
            now(),
        )
        return {"ok": True}


@router.delete("/opened")
def clear_opened(p: User, actor: str):
    with db(True) as c:
        p = current(c, p.session)
        check(p.id == actor, "Konto gewechselt", 409)
        c.run("DELETE FROM library_visits WHERE owner=?", p.id)
        return {"ok": True}


@router.post("/organize")
def organize(body: dict, p: User):
    """Apply one metadata operation atomically, including rechecks at write time."""
    from .workspace import clean_meta

    refs = body.get("files")
    action, value = body.get("action"), body.get("value")
    check(isinstance(refs, list) and 1 <= len(refs) <= 100, "1 bis 100 Dateien auswählen", 422)
    check(action in ("folder", "tag", "archive"), "Aktion prüfen", 422)
    if action == "tag":
        value = valid(value, 120)
    elif action == "folder":
        check(isinstance(value, str) and len(value) <= 300, "Ordner prüfen", 422)
        value = path(value)
    else:
        check(isinstance(value, bool), "Archivstatus prüfen", 422)
    with db(True) as c:
        p = current(c, p.session)
        check(p.id == body.get("actor"), "Konto gewechselt", 409)
        seen = set()
        for ref in refs:
            check(isinstance(ref, dict) and isinstance(ref.get("id"), str), "Datei prüfen", 422)
            oid = ref["id"]
            check(oid not in seen, "Datei mehrfach ausgewählt", 422)
            seen.add(oid)
            file = require(c, p, oid, "file", "edit")
            check(
                not file["expires"]
                and ref.get("rev") == file["rev"]
                and ref.get("updated") == file["updated"],
                "Auswahl hat sich geändert · Dateien erneut prüfen",
                409,
            )
            meta = file["meta"]
            if action == "tag":
                tags = meta.get("tags", [])
                change = {"tags": tags if value in tags else [*tags, value]}
            else:
                change = {action: value}
            updated = {**meta, **clean_meta(c, p, "file", change)}
            if updated != meta:
                c.run(
                    "UPDATE resources SET meta=?,updated=? WHERE id=?",
                    encode(updated),
                    max(now(), file["updated"] + 1),
                    oid,
                )
        return {"count": len(seen)}
