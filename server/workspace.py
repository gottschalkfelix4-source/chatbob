from __future__ import annotations

from fastapi import APIRouter, HTTPException

from . import move_review, share_review
from .auth import User
from .chat import accessible, message
from .context import path
from .db import check, db, decode, digest, encode, ident, now, valid
from .item_pages import LIVE, window
from .knowledge_index import update_collection, visible_collection
from .policy import allowed, current, grant, info, listing, make, policy_local, require, resource

router = APIRouter(prefix="/api")
GENERAL = {"favorite", "archive", "section", "tags", "folder", "pinned"}
META = {
    "project": {"instructions", "model", "tools", "knowledge", "isolated", "description"},
    "chat": {"exclude"},
    "assistant": {
        "instructions",
        "model",
        "style",
        "format",
        "description",
        "icon",
        "starters",
        "files",
        "tools",
        "draft",
        "memory",
    },
    "template": {"text", "fields", "description", "files", "format"},
    "collection": {"description", "files"},
    "file": set(),
    "snapshot": set(),
}


def file_action(c, p, obj):
    data = info(c, p, obj)
    data["ownerName"] = c.one("SELECT name FROM accounts WHERE id=?", obj["owner"])["name"]
    data["local"] = policy_local(c, obj)
    return visible_collection(c, p, data)


@router.get("/items")
def items(
    p: User,
    kind: str,
    project: str | None = None,
    trash: bool = False,
    limit: int = 300,
    offset: int = 0,
    pinned: bool = False,
):
    with db() as c:
        p = current(c, p.session)
        data, count = window(c, p, kind, project, trash, limit, offset, pinned=pinned)
        if trash and kind == "collection":
            data = [visible_collection(c, p, item) for item in data]
        if not trash:
            if kind in ("chat", "project"):
                for item in data:
                    item["editable"] = allowed(c, p, item, "edit")
                    if kind == "project":
                        item["manageable"] = allowed(c, p, item, "manage")
                        item["usable"] = allowed(c, p, item, "use")
            else:
                data = [file_action(c, p, item) for item in data]
        return {"items": data, "count": count}


@router.get("/items/{oid}")
def item(oid: str, p: User):
    with db() as c:
        p = current(c, p.session)
        o = require(c, p, oid)
        check(o["kind"] in LIVE)
        return file_action(c, p, o)


def clean_meta(c, p, kind, body):
    check(isinstance(body, dict), "Eigenschaften prüfen", 422)
    meta = {k: v for k, v in body.items() if k in META[kind] | GENERAL}
    check(len(encode(meta)) < 100000, "Angaben zu lang", 413)
    for k in ("favorite", "pinned", "archive", "exclude", "isolated", "knowledge"):
        if k in meta:
            check(isinstance(meta[k], bool), "Schalter prüfen", 422)
    if kind == "project" and meta.get("tools") is not None:
        tools = meta["tools"]
        check(
            isinstance(tools, list) and len(tools) <= 100 and all(isinstance(t, str) for t in tools),
            "Projektwerkzeuge prüfen",
            422,
        )
        for oid in tools:
            p.need("tools")
            require(c, p, oid, "tool", "use")
        meta["tools"] = list(dict.fromkeys(tools))
    if "tags" in meta:
        check(
            isinstance(meta["tags"], list)
            and len(meta["tags"]) <= 100
            and all(isinstance(t, str) and len(t) <= 120 for t in meta["tags"]),
            "Tags prüfen",
            422,
        )
    for k in ("folder", "section"):
        if k in meta:
            check(isinstance(meta[k], str) and len(meta[k]) <= 300, "Ordner oder Abschnitt zu lang", 422)
    for k in ("description", "instructions", "style", "format", "text", "icon", "folder", "section"):
        if k in meta:
            check(isinstance(meta[k], str), "Textfeld prüfen", 422)
    if "files" in meta:
        check(
            isinstance(meta["files"], list)
            and len(meta["files"]) <= 25
            and all(
                isinstance(r, dict)
                and isinstance(r.get("id"), str)
                and (r.get("rev") is None or type(r["rev"]) is int and 0 < r["rev"] <= 2**53)
                for r in meta["files"]
            ),
            "Dateiverweise prüfen",
            422,
        )
        chosen = []
        for r in meta["files"]:
            f = require(c, p, r["id"], "file", "use")
            check(not f["expires"], "Temporäre Datei zuerst speichern")
            check(
                not r.get("rev")
                or c.one("SELECT 1 FROM versions WHERE object=? AND rev=?", f["id"], r["rev"]),
                "Version nicht verfügbar",
                404,
            )
            chosen.append(
                {"id": f["id"], "rev": r.get("rev") or None, "anchor": str(r.get("anchor", ""))[:200]}
            )
        meta["files"] = chosen
    if meta.get("model"):
        check(isinstance(meta["model"], str), "Modellauswahl prüfen", 422)
        require(c, p, meta["model"], "model", "use")
    return meta


def version_item(c, p, obj):
    data = encode({"meta": obj["meta"], "name": obj["name"]}).encode()
    c.run(
        "INSERT INTO versions(object,rev,author,created,note,data,hash) VALUES(?,?,?,?,?,?,?)",
        obj["id"],
        obj["rev"],
        p.id,
        now(),
        obj["kind"],
        data,
        digest(data),
    )


@router.post("/items")
def create(body: dict, p: User):
    kind = body["kind"]
    check(kind in ("project", "assistant", "template", "collection"), "Typ prüfen", 422)
    p.need("knowledge" if kind == "collection" else "chat")
    with db(True) as c:
        p = current(c, p.session)
        p.need("knowledge" if kind == "collection" else "chat")
        meta = clean_meta(c, p, kind, body.get("meta", {}))
        if kind == "collection":
            from .project_knowledge import check_collection

            check_collection(c, p, body.get("project"), meta)
        if kind in ("assistant", "template"):
            from .assistants import prepare

            meta = prepare(c, p, kind, valid(body["name"], 240), meta, bool(body.get("local")))
        o = make(c, p, kind, body["name"], meta, body.get("project"), bool(body.get("local")))
        version_item(c, p, o)
        return o


@router.get("/items/{oid}/impact")
def impact(oid: str, p: User, destination: str | None = None):
    with db() as c:
        p = current(c, p.session)
        o = require(c, p, oid)
        check(o["kind"] in LIVE)
        result = impact_data(c, p, o)
        if destination is not None:
            review = move_review.preview(c, p, o, destination or None, result)
            review["destinations"] = [
                {"id": pr["id"], "name": pr["name"]}
                for pr in listing(c, p, "project", "edit")
                if pr["id"] != o["project"] and allowed(c, p, pr)
            ]
            return review
        return result


def impact_data(c, p, o):
    oid = o["id"]
    linked = []
    if o["kind"] == "project":
        linked = [
            {
                "id": r["id"],
                "name": r["name"],
                "kind": r["kind"],
                "rev": r["rev"],
                **({"teamRev": r["meta"]["teamRev"]} if r["meta"].get("team") else {}),
            }
            for kind in ("file", "chat", "collection")
            for r in listing(c, p, kind)
            if r["project"] == oid
        ]
        note = c.one("SELECT max(rev) rev FROM team_notes WHERE project=?", oid)
        if note["rev"]:
            linked.append(
                {"id": oid, "name": "Gemeinsame Projektnotiz", "kind": "note", "rev": note["rev"]}
            )
    if o["kind"] == "file":
        from .policy import unpack

        for row in c.execute(
            """SELECT * FROM resources WHERE deleted IS NULL AND expires IS NULL AND
               ((kind='chat' AND id IN (SELECT chat FROM messages WHERE instr(meta,?)>0))
                OR (kind IN ('collection','assistant','template') AND EXISTS
                 (SELECT 1 FROM json_each(resources.meta,'$.files') f WHERE json_extract(f.value,'$.id')=?)))
                ORDER BY kind,id""",
            (oid, oid),
        ):
            if allowed(c, p, unpack(row)):
                linked.append(
                    {"kind": row["kind"], "id": row["id"], "name": row["name"], "rev": row["rev"]}
                )
    if o["kind"] in ("file", "project") and "tasks" in p.rights:
        from .tasks import task_visible

        binding = "source" if o["kind"] == "file" else "json_extract(schedule,'$.project')"
        linked.extend(
            {"kind": "task", "id": r["id"], "name": r["title"], "rev": r["rev"]}
            for r in c.all(
                f"SELECT id,title,rev,schedule,source FROM tasks WHERE owner=? AND {binding}=? ORDER BY id",
                p.id,
                oid,
            )
            if task_visible(c, p, r)
        )
    if o["kind"] == "chat":
        for r in c.all("SELECT * FROM messages WHERE chat=? ORDER BY rowid", oid):
            visible = accessible(c, p, r)
            meta = visible["meta"]
            generated = meta.get("outputs") or ([meta["generated"]] if meta.get("generated") else [])
            linked.append(
                {
                    "kind": r["role"],
                    "id": r["id"],
                    "parent": r["parent"],
                    "name": visible["text"],
                    "files": [
                        {k: item[k] for k in ("id", "rev", "name") if k in item}
                        for item in [*meta.get("files", []), *generated]
                        if not item.get("blocked")
                    ],
                    "state": visible["state"],
                }
            )
    shares = (
        c.all("SELECT audience,target,actions,expires FROM grants WHERE object=?", oid)
        if allowed(c, p, o, "share")
        else []
    )
    return {
        "linked": linked,
        "shares": [{**g, "actions": decode(g["actions"])} for g in shares],
        "version": digest(encode([o["updated"], linked, shares])),
    }


@router.patch("/items/{oid}")
def edit(oid: str, body: dict, p: User):
    with db(True) as c:
        p = current(c, p.session)
        if body.get("restore"):
            o = resource(c, oid, trashed=True)
            check(o["kind"] in LIVE and o["owner"] == p.id and o["deleted"])
            if o["project"]:
                require(c, p, o["project"], "project", "edit")
            p.need("delete")
            c.run("UPDATE resources SET deleted=NULL,updated=? WHERE id=?", now(), oid)
            return visible_collection(c, p, resource(c, oid))
        o = require(c, p, oid, action="edit")
        kind = o["kind"]
        check(kind in LIVE and kind != "snapshot" and not o["expires"])
        meta = {**o["meta"], **clean_meta(c, p, kind, body.get("meta", {}))}
        if kind == "project":
            from .project_knowledge import check_controls

            check_controls(c, p, o, meta)
        if kind == "collection":
            from .project_knowledge import check_collection

            meta = update_collection(c, p, o, meta)
            check_collection(c, p, o["project"], meta)
        if kind == "chat" and meta.get("exclude") != o["meta"].get("exclude"):
            check(o["owner"] == p.id, "Nur der Eigentümer bestimmt die persönliche Verlaufssuche")
        if "rev" in body:
            check(body["rev"] == o["rev"], "Version hat sich geändert", 409)
        if "updated" in body:
            check(
                body["updated"] == o["updated"], "Zwischenzeitlich geändert · Vorschlag erneut prüfen", 409
            )
        project = o["project"]
        local = policy_local(c, o) or bool(body.get("local"))
        destination = body.get("project", project)
        check(destination is None or isinstance(destination, str), "Zielprojekt prüfen", 422)
        if (destination or None) != project:
            check(not o["meta"].get("team"), "Gruppenchats bleiben in ihrem ursprünglichen Projekt", 409)
            check(o["owner"] == p.id and kind in ("chat", "file"))
            project = destination or None
            impact = move_review.preview(c, p, o, project, impact_data(c, p, o))
            check(
                body.get("impact") == impact["version"],
                "Ziel oder Berechtigungen geändert · Folgen erneut prüfen",
                428,
            )
            check(
                not impact["blocked"],
                "Laufende Antwort abwarten oder eigene Fragen als bereinigte Kopie übernehmen",
                409,
            )
            local = local or impact["local"]
            c.run("DELETE FROM grants WHERE object=?", oid)
            c.audit(p.id, "resource.move", oid)
        save = kind in ("assistant", "template", "collection", "project")
        name = valid(body.get("name", o["name"]), 240)
        if kind in ("assistant", "template"):
            from .assistants import prepare

            meta = prepare(c, p, kind, name, meta, local, o)
        if kind == "file":
            check(name.lower().endswith("." + o["meta"]["ext"]), "Dateiendung beibehalten", 422)
        c.run(
            "UPDATE resources SET name=?,meta=?,project=?,local=?,rev=rev+?,updated=? WHERE id=?",
            name,
            encode(meta),
            project,
            int(local),
            int(save),
            now(),
            oid,
        )
        obj = resource(c, oid)
        if save:
            version_item(c, p, obj)
        return visible_collection(c, p, obj)


@router.delete("/items/{oid}")
def remove(oid: str, p: User, impact: str = ""):
    p.need("delete")
    with db(True) as c:
        o = require(c, p, oid, action="delete")
        check(o["kind"] in LIVE)
        effects = impact_data(c, p, o)
        if not o["expires"] and (effects["linked"] or effects["shares"]):
            check(impact == effects["version"], "Löschfolgen zuerst bestätigen", 428)
        c.run("DELETE FROM grants WHERE object=?", oid)
        c.run("DELETE FROM edits WHERE object=?", oid)
        if o["expires"]:
            c.run("DELETE FROM resources WHERE id=?", oid)
        else:
            c.run("UPDATE resources SET deleted=? WHERE id=?", now(), oid)
        c.audit(p.id, "item.trash", oid if not o["expires"] else None)
        return {"ok": True}


@router.get("/recipients")
def recipients(p: User, q: str = ""):
    with db() as c:
        p = current(c, p.session)
        p.need("share")
        return share_review.directory(c, p, q)


@router.post("/recipients/search")
def search_recipients(body: dict, p: User):
    return recipients(p, body.get("query", ""))


def share_target(c, p, oid):
    p.need("share")
    obj = require(c, p, oid, action="share")
    check(obj["kind"] in LIVE and not obj["expires"])
    check(obj["owner"] == p.id, "Nur Eigentümer können Freigaben ändern")
    return obj


def plan_share(c, p, obj, body):
    if obj["kind"] in ("assistant", "template"):
        from .assistants import share_check

        share_check(c, p, obj, body.get("actions", []))
    branch = None
    if obj["kind"] == "chat":
        leaf = valid(body.get("leaf"), 128)
        _, _, branch, _ = copy_plan(c, p, obj, leaf, snapshot=True)
        check(branch, "Zweig auswählen", 422)
    return share_review.prepare(c, p, obj, body, impact_data(c, p, obj), branch)


@router.post("/items/{oid}/share/review")
def review_share(oid: str, body: dict, p: User):
    with db() as c:
        p = current(c, p.session)
        obj = share_target(c, p, oid)
        return plan_share(c, p, obj, body)


@router.post("/items/{oid}/share")
def share(oid: str, body: dict, p: User):
    with db(True) as c:
        p = current(c, p.session)
        obj = share_target(c, p, oid)
        actions = body.get("actions")
        check(isinstance(actions, list), "Berechtigung fehlt", 422)
        if actions:
            review = plan_share(c, p, obj, body)
            check(
                body.get("impact") == review["version"],
                "Empfänger, Zugriff oder Inhalt geändert · Freigabe erneut prüfen",
                428,
            )
            check(not review["empty"], "Keine freigegebenen Inhalte für dieses Ziel", 409)
            if obj["kind"] == "chat":
                obj = copy_chat(c, p, obj, body["leaf"], True)
        grant(
            c,
            obj,
            body.get("audience"),
            valid(body.get("target"), 128),
            actions,
            body.get("expires") if actions else None,
        )
        c.audit(p.id, "grant.save" if actions else "grant.revoke", obj["id"])
        return visible_collection(c, p, obj)


def copy_plan(c, p, obj, leaf, snapshot=False, clean=False):
    from . import provenance

    check(not obj["expires"], "Temporären Chat zuerst übernehmen")
    check(not obj["meta"].get("assistantTest"), "Testgespräche bleiben privat")
    branch = path(c, obj["id"], leaf)
    inherited = {}
    base = []
    if obj["kind"] == "snapshot" or obj["owner"] != p.id:
        base.append(provenance.source(obj["kind"], obj["id"], copied=True))
    if obj["project"]:
        base.append(provenance.source("project", obj["project"], copied=True))
    protected = bool(base or obj["meta"].get("sourceRestricted"))
    name = obj["name"][:200] + (" · Momentaufnahme" if snapshot else " · Kopie")
    if clean:
        name = "Bereinigte Kopie"
    elif snapshot and any(provenance.private(m["meta"]) for m in branch):
        name = "Geteilte Momentaufnahme"
    local = policy_local(c, obj)
    messages = []
    personal = False
    for m in branch:
        original = m["meta"]
        # A scrubbed copy retains only the caller's independent text. Do not
        # require access to a source that is entirely excluded from the copy.
        if clean and (m["owner"] != p.id or m["role"] != "user" or provenance.private(original)):
            continue
        r = accessible(c, p, {**m, "meta": encode(original)})
        check(
            r["state"] not in ("running", "waiting", "restricted"),
            "Zweig ist nicht vollständig verfügbar",
            409,
        )
        # Reconstruct references from the original metadata. The public view
        # deliberately redacts them from non-owners.
        direct = {provenance.key(ref): ref for ref in [*base, *provenance.references(original)]}
        inherited.update(direct)
        sources = inherited if r["role"] == "assistant" else direct
        for ref in direct.values():
            item = provenance.verify(c, p, ref)
            local = local or policy_local(c, item)
        account_only = provenance.account_only(original)
        personal = personal or account_only
        meta = {
            k: r["meta"][k] for k in ("files", "mode", "omitFromContext", "noHistory") if k in r["meta"]
        }
        if sources:
            meta["inherited"] = list(sources.values())
        if account_only or personal and r["role"] == "assistant":
            check(not snapshot, "Persönlichen Kontext zuerst aus der Kopie entfernen")
            meta.update(accountOnly=True, omitFromContext=True)
        if protected or snapshot or m["owner"] != p.id or provenance.private(original) or sources:
            meta["private"] = True
        if r["meta"].get("origin"):
            meta["origin"] = {"model": r["meta"]["origin"].get("model")}
        if snapshot:
            meta.pop("files", None)
        messages.append(
            {
                "id": m["id"],
                "role": r["role"],
                "owner": p.id,
                "text": r["text"],
                "model": None if snapshot else r["model"],
                "meta": meta,
                "state": r["state"],
            }
        )
    state = {
        "exclude": bool(obj["meta"].get("exclude")),
        "noPersonal": bool(obj["meta"].get("noPersonal")),
    }
    if protected or snapshot:
        state["sourceRestricted"] = True
    return name, local, messages, state


def copy_chat(c, p, obj, leaf, snapshot=False, clean=False):
    name, local, messages, state = copy_plan(c, p, obj, leaf, snapshot, clean)
    out = make(c, p, "snapshot" if snapshot else "chat", name, {}, local=local)
    parent = None
    for row in messages:
        parent = message(
            c, out["id"], parent, row["role"], p, row["text"], row["model"], row["meta"], row["state"]
        )
    state["leaf"] = parent
    c.run("UPDATE resources SET meta=?,local=? WHERE id=?", encode(state), int(local), out["id"])
    return resource(c, out["id"])


@router.post("/chats/{oid}/copy")
def duplicate(oid: str, body: dict, p: User):
    with db(True) as c:
        p = current(c, p.session)
        p.need("chat")
        o = require(c, p, oid, action="use")
        check(o["kind"] in ("snapshot", "chat"))
        if "project" in body or "selection" in body:
            return copy_selection(c, p, o, body)
        return copy_chat(c, p, o, body.get("leaf") or o["meta"].get("leaf"), clean=bool(body.get("clean")))


def copy_selection(c, p, obj, body):
    """Create independent text from an explicitly reviewed branch. Never transfer its grants."""
    project = body.get("project")
    check(project is None or isinstance(project, str), "Zielprojekt prüfen", 422)
    project = project or None
    check(body.get("clean") is True and obj["kind"] == "chat", "Bereinigte Kopie wählen", 422)
    review = move_review.preview(c, p, obj, project, impact_data(c, p, obj))
    check(review["version"] == body.get("impact"), "Ziel oder Inhalte geändert · erneut prüfen", 428)
    selected = body.get("selection")
    check(
        isinstance(selected, list)
        and 0 < len(selected) <= 1500
        and all(isinstance(s, str) for s in selected)
        and len(set(selected)) == len(selected),
        "Eigene Fragen auswählen",
        422,
    )
    leaf = body.get("leaf") or obj["meta"].get("leaf")
    check(isinstance(leaf, str), "Zweig auswählen", 422)
    ids = set(selected)
    chosen = [m for m in path(c, obj["id"], leaf) if m["id"] in ids]
    check(
        len(chosen) == len(ids) and all(move_review.original_text(p, obj, m, m["meta"]) for m in chosen),
        "Nur eigene, unabhängige Fragen aus einem Zweig auswählen",
        409,
    )
    copy = make(c, p, "chat", "Bereinigte Kopie", {}, project, review["local"])
    parent = None
    for msg in chosen:
        parent = message(c, copy["id"], parent, "user", p, msg["text"])
    meta = {"leaf": parent, "exclude": True, "noPersonal": True}
    c.run("UPDATE resources SET meta=? WHERE id=?", encode(meta), copy["id"])
    c.audit(p.id, "chat.copy_selection", copy["id"])
    return resource(c, copy["id"])


@router.post("/chats/{oid}/keep")
def keep(oid: str, body: dict, p: User):
    with db(True) as c:
        o = require(c, p, oid, "chat", "edit")
        check(not o["meta"].get("assistantTest"), "Testgespräche bleiben privat")
        check(o["expires"] and o["owner"] == p.id and body.get("impact") == impact_data(c, p, o)["version"])
        for row in c.all("SELECT * FROM messages WHERE chat=?", oid):
            for f in decode(row["meta"]).get("files", []):
                require(c, p, f["id"], "file", "use")
                c.run("UPDATE resources SET expires=NULL WHERE owner=? AND id=?", p.id, f["id"])
        c.run("UPDATE resources SET expires=NULL WHERE id=?", oid)
        return resource(c, oid)


def draft_access(c, p, slot):
    if slot.startswith("edit:"):
        p.need("office")
        obj = require(c, p, slot[5:], "file", "edit")
        check(not obj["expires"])
        return obj
    fields = slot.split(":")
    check(len(fields) == 3, "Ungültiger Entwurf", 422)
    project, cid, leaf = fields
    if project != "home":
        require(c, p, project, "project", "edit")
    if cid != "new":
        chat = require(c, p, cid, "chat", "edit")
        check(
            not chat["expires"] and (chat["project"] or "home") == project, "Entwurf nicht verfügbar", 404
        )
        if leaf != "base":
            check(
                c.one("SELECT 1 FROM messages WHERE chat=? AND id=?", cid, leaf),
                "Zweig nicht vorhanden",
                404,
            )
    return None


def draft_refs(c, p, payload):
    files = payload.get("files", [])
    check(
        isinstance(files, list)
        and len(files) <= 25
        and all(
            isinstance(item, dict)
            and isinstance(item.get("id"), str)
            and (item.get("rev") is None or type(item["rev"]) is int and 0 < item["rev"] < 2**53)
            and (
                item.get("anchor") is None or isinstance(item["anchor"], str) and len(item["anchor"]) <= 220
            )
            for item in files
        ),
        "Dateiauswahl im Entwurf prüfen",
        422,
    )
    if not payload.get("files"):
        return payload
    refs = []
    for ref in payload["files"]:
        try:
            file = require(c, p, ref["id"], "file", "use")
            check(not file["expires"])
            refs.append(
                {
                    "id": file["id"],
                    "name": file["name"],
                    "rev": ref.get("rev") or file["rev"],
                    "anchor": str(ref.get("anchor") or "")[:220],
                    **(
                        {"uploaded": True}
                        if ref.get("uploaded") is True
                        and not ref.get("anchor")
                        and file["owner"] == p.id
                        and ref.get("rev") == file["rev"]
                        and not file["meta"].get("readonly")
                        and allowed(c, p, file, "edit")
                        else {}
                    ),
                }
            )
        except HTTPException:
            continue
    return {**payload, "files": refs}


@router.get("/drafts/{slot}")
def get_draft(slot: str, p: User, actor: str | None = None):
    with db() as c:
        p = current(c, p.session)
        check(actor is None or actor == p.id, "Kontowechsel · Entwurf erneut öffnen", 409)
        obj = draft_access(c, p, slot)
        row = c.one("SELECT data FROM drafts WHERE owner=? AND slot=?", p.id, slot)
        data = draft_refs(c, p, decode(row["data"])) if row else {}
        if not obj and actor is not None and row:
            data["_etag"] = digest(row["data"])
        return data


@router.put("/drafts/{slot}")
def save_draft(slot: str, body: dict, p: User):
    check(len(slot) < 170 and len(encode(body)) <= 1000000, "Entwurf zu groß", 413)
    with db(True) as c:
        p = current(c, p.session)
        check(body.pop("_owner", p.id) == p.id, "Kontowechsel · Entwurf nicht übernommen", 409)
        obj = draft_access(c, p, slot)
        guarded = "_ifMatch" in body
        etag = body.pop("_ifMatch", None)
        existing = c.one("SELECT data FROM drafts WHERE owner=? AND slot=?", p.id, slot)
        if not obj:
            body.pop("_etag", None)
            expected_files = body.get("expectedFiles", 0)
            check(
                isinstance(body.get("text", ""), str)
                and type(body.get("edit", False)) is bool
                and type(body.get("continueFiles", True)) is bool
                and type(expected_files) is int
                and 0 <= expected_files <= 25,
                "Nachrichtenentwurf prüfen",
                422,
            )
        if obj:
            prior = decode(existing["data"]) if existing else {}
            expected = prior.get("_etag")
            resolved = body.pop("_resolveBase", None)
            check(
                etag == expected,
                "Ein anderes Fenster hat diesen Entwurf geändert. Separat speichern oder neu laden.",
                409,
            )
            if body:
                check(
                    not prior
                    or prior.get("base") == obj["rev"]
                    or (not prior.get("proposal") and resolved == prior.get("base")),
                    "Vorhandenen Entwurf vor dem Speichern zusammenführen oder verwerfen.",
                    409,
                )
                body["_etag"] = ident()
        if body:
            if obj:
                check(body.get("base") == obj["rev"], "Veralteter Entwurf", 409)
                if body.get("proposal") is not None:
                    check(
                        isinstance(body["proposal"], str)
                        and isinstance(body.get("changes"), list)
                        and c.one(
                            """SELECT 1 FROM edits
                               WHERE id=? AND owner=? AND object=? AND base=? AND state='pending'""",
                            body["proposal"],
                            p.id,
                            obj["id"],
                            obj["rev"],
                        ),
                        "Dieser Vorschlag ist nicht mehr verfügbar",
                        409,
                    )
            body = draft_refs(c, p, body)
        payload = encode(body)
        if not obj and guarded:
            stamp = digest(existing["data"]) if existing else None
            check(
                stamp == etag or (existing["data"] == payload if existing else not body),
                "Ein anderes Fenster hat diesen Chatentwurf geändert.",
                409,
            )
        if body:
            c.run("INSERT OR REPLACE INTO drafts VALUES(?,?,?,?)", p.id, slot, payload, now())
        else:
            c.run("DELETE FROM drafts WHERE owner=? AND slot=?", p.id, slot)
    return {"ok": True, "_etag": body.get("_etag") if obj else digest(payload) if body else None}
