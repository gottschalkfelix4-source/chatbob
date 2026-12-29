"""Windowed, permission-aware resource reads in a single SQLite snapshot."""

from .db import check, encode, now
from .policy import allowed, listing, unpack

LIVE = {"project", "file", "chat", "assistant", "template", "collection", "snapshot"}


def visibility(c, p, kind, project=None, trash=False):
    """Match policy.listing(..., "view") for non-temporary workspace items.

    Evaluate each eligible parent or direct share with the normal policy.
    Only hydrate private, unshared leaf objects for the requested window.
    The same predicate is used for counts, folder names and storage totals.
    """
    check(kind in LIVE)
    check(p.account["state"] == "active", "Konto nicht aktiv", 403)
    args = {"kind": kind, "user": p.id}
    tests = ["r.kind=:kind", "r.expires IS NULL"]
    if project:
        tests.append("r.project=:project")
        args["project"] = project
    if trash:
        tests += [
            "r.deleted IS NOT NULL AND r.owner=:user",
            """(r.project IS NULL OR EXISTS
                (SELECT 1 FROM resources parent WHERE parent.id=r.project AND parent.owner=:user))""",
        ]
    else:
        tests.append("r.deleted IS NULL")
        alternatives = []
        if not project:
            # Permission to see the object itself does not bypass a private parent.
            eligible = c.execute(
                """SELECT DISTINCT r.* FROM grants g JOIN resources r ON r.id=g.object
                   WHERE r.kind=? AND r.owner<>? AND r.project IS NULL
                   AND r.deleted IS NULL AND r.expires IS NULL
                   AND (g.expires IS NULL OR g.expires>?)
                   AND ((g.audience='user' AND g.target=?) OR
                        (g.audience='group' AND g.target IN (SELECT value FROM json_each(?))))""",
                (kind, p.id, now(), p.id, encode(sorted(p.gids))),
            )
            shared = [row["id"] for row in eligible if allowed(c, p, unpack(row))]
            alternatives.append("(r.owner=:user AND r.project IS NULL)")
            if shared:
                args["shared"] = encode(shared)
                alternatives.append("r.id IN (SELECT value FROM json_each(:shared))")
        if kind in {"file", "chat", "collection"}:
            parents = [
                root["id"]
                for root in listing(c, p, "project", temp=True)
                if not root["project"] and (not project or root["id"] == project)
            ]
            if parents:
                args["parents"] = encode(parents)
                alternatives.append("r.project IN (SELECT value FROM json_each(:parents))")
        tests.append("(" + (" OR ".join(alternatives) or "0") + ")")
        if kind == "chat":
            ordinary = "COALESCE(json_extract(r.meta,'$.team'),0) IN (0,'')"
            if p.scope is None and "chat" in p.rights:
                ordinary += " OR r.project IS NOT NULL"
            tests.append("(" + ordinary + ")")
    return " AND ".join(tests), args


def window(c, p, kind, project, trash, limit, offset, *, pinned=False):
    where, args = visibility(c, p, kind, project, trash)
    count = c.execute("SELECT COUNT(*) n FROM resources r WHERE " + where, args).fetchone()["n"]
    args.update(size=min(500, max(1, limit)), start=min(count, max(0, offset)))
    order = "r.deleted" if trash else "r.updated"
    if pinned and kind == "chat" and not trash:
        order = "COALESCE(json_extract(r.meta,'$.pinned'),0) DESC,r.updated"
    rows = c.execute(
        f"SELECT r.* FROM resources r WHERE {where} ORDER BY {order} DESC,r.rowid LIMIT :size OFFSET :start",
        args,
    )
    items = []
    for row in rows:
        obj = unpack(row)
        if trash:
            obj["actions"] = ["restore"]
        else:
            # Fail closed if a timed grant expires during a read.
            check(allowed(c, p, obj), "Zugriff geändert · Liste neu laden", 409)
        items.append(obj)
    return items, count
