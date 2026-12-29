"""Project-only retrieval from the current revision, scoped before ranking."""

from fastapi import HTTPException

from .db import check, decode, now
from .knowledge_index import fingerprint, local_index, ranked, tokens
from .policy import allowed, principal, require, unpack

MAX_INPUT = 32 * 1024 * 1024
MAX_SOURCES = 8
PROJECT_CONTROLS = ("tools", "isolated", "knowledge")


def members(c, project):
    """Use actual grants and active memberships, including parent groups."""
    grants = c.all(
        "SELECT audience,target FROM grants WHERE object=? AND (expires IS NULL OR expires>?)",
        project["id"],
        now(),
    )
    if project["project"] or any(row["audience"] == "group" for row in grants):
        # A grant to an ancestor or the default group can include any account.
        candidates = c.execute("SELECT id FROM accounts WHERE state='active' ORDER BY id")
    else:
        candidates = c.execute(
            """SELECT id FROM accounts WHERE state='active'
            AND (id=? OR id IN (SELECT target FROM grants WHERE object=? AND audience='user'))
            ORDER BY id""",
            (project["owner"], project["id"]),
        )
    for row in candidates:
        person = principal(c, row["id"])
        if allowed(c, person, project):
            yield person


def common_assistant(c, p, project, assistant):
    """Every project reader needs an independent right to the assistant."""
    from .assistants import _verified

    pr = require(c, p, project, "project", "edit")
    check(not pr["meta"].get("isolated"), "Nur Projektwissen · keine Assistentenvorgaben", 409)
    for member in members(c, pr):
        check(
            allowed(c, member, assistant, "use")
            and (member.id == assistant["owner"] or _verified(assistant)),
            "Im Projekt nur Assistenten verwenden, die allen Mitgliedern zur Verfügung stehen",
            409,
        )


def check_collection(c, p, project, meta):
    if project:
        require(c, p, project, "project", "edit")
        for ref in meta.get("files", []):
            doc = require(c, p, ref["id"], "file", "use")
            check(
                doc["project"] == project and not doc["expires"], "Nur Dateien dieses Projekts wählen", 422
            )


def check_controls(c, p, project, meta):
    if any(project["meta"].get(k) != meta.get(k) for k in PROJECT_CONTROLS):
        check(allowed(c, p, project, "manage"), "Nur die Projektverwaltung ändert Quellen und Werkzeuge")


def configure(project, body):
    """Apply the project boundary regardless of client or active voice session."""
    if project["meta"].get("isolated"):
        check(not body.assistant, "Nur Projektwissen · keine externen Assistentenvorgaben")
        check(body.mode != "research" and body.web != "always", "Nur Projektwissen · keine Webquellen")
        body.web = "off"


def sources(c, p, project, query, selected):
    """Read only bounded, permitted index data. Never forward a whole directory."""
    ids = {ref["id"] for ref in selected}
    limit = min(MAX_SOURCES, max(0, 50 - len(ids)))
    candidates = []
    terms = tokens(query)
    for row in c.execute(
        """SELECT * FROM resources WHERE kind='file' AND project=? AND deleted IS NULL
           AND expires IS NULL ORDER BY updated DESC,rowid""",
        (project["id"],),
    ):
        f = unpack(row)
        if f["id"] in ids or f["meta"].get("archive") or not allowed(c, p, f, "use"):
            continue
        name = f["name"].rsplit(".", 1)[0].replace("_", " ")
        priority = len(terms & tokens(name))
        candidates.append((priority, f))

    scanned = 0
    remaining = MAX_INPUT
    scored = []
    for priority, f in sorted(candidates, key=lambda x: -x[0]):
        if not limit or remaining <= 0:
            break
        row = c.one(
            """SELECT anchors FROM versions WHERE object=? AND rev=?
               AND length(CAST(anchors AS BLOB))<=?""",
            f["id"],
            f["rev"],
            remaining,
        )
        if not row:
            continue
        remaining -= len(row["anchors"].encode("utf-8"))
        try:
            index = local_index(c, p, f, f["rev"], decode(row["anchors"]), fingerprint(row))
        except HTTPException as e:
            if e.status_code == 413:
                continue
            raise
        if not index["parts"]:
            continue
        scanned += 1
        hits = ranked(index, query)
        score = (hits[0][0] if hits else 0) + min(1.0, 0.4 * priority)
        scored.append(
            (
                score,
                {
                    "id": f["id"],
                    "rev": f["rev"],
                    "projectSearch": True,
                    "anchor": index["parts"][hits[0][1]]["anchor"] if hits else "",
                },
            )
        )
    scored.sort(key=lambda hit: -hit[0])
    found = [ref for score, ref in scored[:limit] if score > 0 or not scored[0][0] and scanned <= limit]
    return found, {"scanned": scanned, "files": len(candidates), "included": len(found)}
