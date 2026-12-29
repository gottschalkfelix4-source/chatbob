"""Review the actual destination and its readers before exposing a file or chat."""

from fastapi import HTTPException

from . import project_knowledge, provenance
from .db import check, decode, digest, encode, now
from .policy import allowed, policy_local, require


def original_text(p, obj, msg, meta):
    """Only independent prompts the owner authored here can be selected."""
    return (
        not obj["meta"].get("importSource")
        and msg["owner"] == p.id
        and msg["role"] == "user"
        and msg["state"] == "done"
        and bool(msg["text"].strip())
        and not provenance.private(meta)
        and not any(meta.get(k) for k in ("generated", "outputs", "noHistory", "teamReply"))
    )


def obstacles(c, p, obj, target, impact):
    """A full move includes every branch. A copy can only include listed prompts."""
    blocked = set()
    seen = set()
    rows = {r["id"]: r for r in impact["linked"]}
    for msg in c.execute("SELECT * FROM messages WHERE chat=? ORDER BY rowid", (obj["id"],)):
        meta = decode(msg["meta"])
        if original_text(p, obj, msg, meta):
            rows[msg["id"]]["canCopy"] = True
        if msg["state"] in ("running", "waiting"):
            blocked.add("busy")
        if msg["owner"] != p.id:
            blocked.add("other")
        if not target:
            continue
        if provenance.account_only(meta):
            blocked.add("personal")
        if meta.get("private") or obj["meta"].get("sourceRestricted"):
            blocked.add("source")
        outputs = meta.get("outputs") or ([meta["generated"]] if meta.get("generated") else [])
        try:
            refs = list(provenance.references(meta))
            refs.extend(provenance.source("file", f.get("id")) for f in outputs)
            for ref in refs:
                key = provenance.key(ref)
                if key in seen:
                    continue
                seen.add(key)
                item = provenance.verify(c, p, ref)
                if item["kind"] == "file":
                    if item["project"] != target:
                        blocked.add("files")
                elif item["kind"] == "assistant":
                    project_knowledge.common_assistant(c, p, target, item)
                elif item["kind"] == "collection":
                    if item["project"] != target:
                        blocked.add("source")
                elif item["kind"] != "project" or item["id"] != target:
                    blocked.add("source")
        except HTTPException:
            blocked.add("source")
    return sorted(blocked)


def preview(c, p, obj, target, impact):
    check(
        obj["kind"] in {"chat", "file"}
        and obj["owner"] == p.id
        and not obj["expires"]
        and not obj["meta"].get("team")
        and allowed(c, p, obj, "edit"),
        "Verschieben nicht verfügbar",
    )
    check(target is None or isinstance(target, str), "Zielprojekt prüfen", 422)
    before = describe(c, p, obj["project"], "view", obj)
    after = describe(c, p, target, "edit")
    audience = [before.pop("membership"), after.pop("membership")]
    blocked = obstacles(c, p, obj, target, impact) if obj["kind"] == "chat" else []
    links = c.all(
        "SELECT id,expires FROM public_links WHERE source=? AND expires>? ORDER BY id", obj["id"], now()
    )
    local = bool(policy_local(c, obj) or after["local"])
    version = digest(
        encode(
            [
                obj["id"],
                obj["rev"],
                impact["version"],
                before,
                after,
                audience,
                local,
                links,
                blocked,
                [x["id"] for x in impact["linked"] if x.get("canCopy")],
            ]
        )
    )
    return {
        **impact,
        "version": version,
        "before": before,
        "after": after,
        "local": local,
        "blocked": blocked,
        "publicLinks": len(links),
    }


def describe(c, p, pid, action, original=None):
    project = require(c, p, pid, "project", action) if pid else None
    subject = original or project
    # Bind approval to actual readers and editors, including inherited rights.
    # Return only their total to a user who cannot inspect admin memberships.
    members = (
        [
            (m.id, allowed(c, m, subject, "edit"), allowed(c, m, subject, "download"))
            for m in project_knowledge.members(c, subject)
        ]
        if subject
        else [(p.id, True, True)]
    )
    rights = {
        "readers": len(members),
        "editors": sum(m[1] for m in members),
        "downloaders": sum(m[2] for m in members),
        "membership": members,
    }
    if not project:
        return {"id": None, "local": False, **rights}
    return {
        "id": pid,
        "name": project["name"],
        "rev": project["rev"],
        "instructions": project["meta"].get("instructions", ""),
        "isolated": bool(project["meta"].get("isolated")),
        "knowledge": bool(project["meta"].get("knowledge") or project["meta"].get("isolated")),
        "local": bool(project["local"]),
        **rights,
    }
