"""Bind a grant to the selected audience, permitted content and reviewed expiry."""

from . import provenance
from .db import check, digest, encode, now, valid
from .policy import allowed, principal, require


def directory(c, p, q):
    """Match addresses exactly, without returning addresses or inactive accounts."""
    check(isinstance(q, str) and len(q) <= 320, "Suchbegriff prüfen", 422)
    term = q.strip().casefold()
    users = c.all(
        "SELECT id,name,email FROM accounts WHERE state='active' AND id!=? ORDER BY name,id", p.id
    )
    groups = c.all("SELECT id,name FROM groups ORDER BY name,id")
    result = []
    for audience, entries in (("user", users), ("group", groups)):
        seen, duplicate = set(), set()
        for row in entries:
            name = row["name"].casefold()
            if name in seen:
                duplicate.add(name)
            seen.add(name)
        matches = []
        for row in entries:
            name = row["name"].casefold()
            if term in name or (term and row.get("email", "").casefold() == term):
                matches.append(
                    {
                        "id": row["id"],
                        "name": row["name"],
                        "audience": audience,
                        "ambiguous": name in duplicate,
                        "exact": bool(term and row.get("email", "").casefold() == term),
                    }
                )
        result.extend(matches[:50])
    return result


def audience_members(c, p, audience, target):
    if audience == "user":
        check(p.id != target, "Anderes Konto auswählen", 422)
        person = principal(c, target)
        return person.account["name"], [person]
    group = c.one("SELECT name FROM groups WHERE id=?", target)
    check(group, "Gruppe nicht verfügbar", 404)
    members = []
    for row in c.execute("SELECT id FROM accounts WHERE state='active' AND id!=? ORDER BY id", (p.id,)):
        user = principal(c, row["id"])
        if target in user.gids:
            members.append(user)
    return group["name"], members


def prepare(c, p, obj, body, impact, branch=None):
    target = valid(body.get("target"), 128)
    audience = body.get("audience")
    check(audience in ("group", "user"), "Empfänger prüfen", 422)
    expires = body.get("expires")
    t = now()
    check(
        expires is None or (type(expires) is int and t < expires < t + 3660 * 86400000),
        "Ablaufdatum prüfen",
        422,
    )
    actions = body.get("actions")
    choices = {"view", "use", "download"}
    if obj["kind"] in ("file", "project", "collection"):
        choices.add("edit")
    if obj["kind"] == "project":
        choices.add("comment")
    check(
        isinstance(actions, list) and actions and all(isinstance(a, str) and a in choices for a in actions),
        "Berechtigung prüfen",
        422,
    )
    actions = sorted({"view", *actions})
    name, members = audience_members(c, p, audience, target)
    active = len(members)
    # A direct grant never confers membership in a containing project.
    if obj["project"] and not branch:
        parent = require(c, p, obj["project"], "project")
        members = [m for m in members if allowed(c, m, parent)]
    ids = [m.id for m in members]
    rows = []
    visibility = []
    if branch:
        # Same immutable plan as the real snapshot. Never create a test grant,
        # and never disclose other users' identities or private resource names.
        for msg in branch:
            readers = [m.id for m in members if provenance.readable(c, m, msg, msg["meta"])]
            rows.append({"id": msg["id"], "readers": len(readers)})
            visibility.append(readers)
    stamp = [
        p.id,
        obj["id"],
        obj["rev"],
        impact["version"],
        audience,
        target,
        name,
        active,
        ids,
        actions,
        expires,
        body.get("leaf") if branch else None,
        visibility,
        digest(encode(branch)) if branch else None,
    ]
    return {
        "version": digest(encode(stamp)),
        "impact": impact["version"],
        "name": name,
        "active": active,
        "readers": len(ids),
        "rows": rows,
        "empty": (active > 0 and not ids) or bool(branch and active and not any(visibility)),
    }
