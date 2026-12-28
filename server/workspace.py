from __future__ import annotations

from fastapi import APIRouter, HTTPException

from .auth import User
from .chat import accessible, message
from .context import path
from .db import check, db, decode, digest, encode, ident, now, valid
from .policy import allowed, current, grant, info, listing, make, policy_local, require, resource

router = APIRouter(prefix="/api")
LIVE = {"project", "file", "chat", "assistant", "template", "collection", "snapshot"}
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
    return data


@router.get("/items")
def items(
    p: User, kind: str, project: str | None = None, trash: bool = False, limit: int = 300, offset: int = 0
):
    check(kind in LIVE)
    start = max(offset, 0)
    end = start + min(500, max(1, limit))
    with db() as c:
        if trash:
            data = [
                {**x, "meta": decode(x["meta"]), "actions": ["restore"]}
                for x in c.all(
                    "SELECT * FROM resources WHERE kind=? AND owner=? AND deleted IS NOT NULL AND expires IS NULL ORDER BY deleted DESC",
                    kind,
                    p.id,
                )
                if not x["project"]
                or c.one("SELECT id FROM resources WHERE id=? AND owner=?", x["project"], p.id)
            ]
            return {"items": data[start:end], "count": len(data)}
        else:
            data = []
            count = 0
            for x in listing(c, p, kind):
                if project and x["project"] != project:
                    continue
                count += 1
                if count <= start or count > end:
                    continue
                if kind in ("chat", "project"):
                    data.append({**x, "editable": allowed(c, p, x, "edit")})
                else:
                    data.append(file_action(c, p, x))
        return {"items": data, "count": count}


@router.get("/items/{oid}")
def item(oid: str, p: User):
    with db() as c:
        o = require(c, p, oid)
        check(o["kind"] in LIVE)
        return file_action(c, p, o)


def clean_meta(c, p, kind, body):
    check(isinstance(body, dict), "Eigenschaften prüfen", 422)
    meta = {k: v for k, v in body.items() if k in META[kind] | GENERAL}
    check(len(encode(meta)) < 100000, "Angaben zu lang", 413)
    for k in ("favorite", "pinned", "archive", "exclude", "isolated"):
        if k in meta:
            check(isinstance(meta[k], bool), "Schalter prüfen", 422)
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
        if kind in ("assistant", "template"):
            from .assistants import prepare

            meta = prepare(c, p, kind, valid(body["name"], 240), meta, bool(body.get("local")))
        o = make(c, p, kind, body["name"], meta, body.get("project"), bool(body.get("local")))
        version_item(c, p, o)
        return o


@router.get("/items/{oid}/impact")
def impact(oid: str, p: User):
    with db() as c:
        o = require(c, p, oid)
        check(o["kind"] in LIVE)
        return impact_data(c, p, o)


def impact_data(c, p, o):
    oid = o["id"]
    linked = []
    if o["kind"] == "project":
        linked = [
            {"id": r["id"], "name": r["name"], "kind": r["kind"], "rev": r["rev"]}
            for kind in ("file", "chat", "collection")
            for r in listing(c, p, kind)
            if r["project"] == oid
        ]
    if o["kind"] == "file":
        for chat in listing(c, p, "chat"):
            if c.one("SELECT 1 FROM messages WHERE chat=? AND instr(meta,?)>0", chat["id"], oid):
                linked.append({"kind": "chat", "id": chat["id"], "name": chat["name"]})
    if o["kind"] == "chat":
        for r in c.all("SELECT * FROM messages WHERE chat=? ORDER BY rowid", oid):
            visible = accessible(c, p, r)
            linked.append(
                {
                    "kind": r["role"],
                    "id": r["id"],
                    "parent": r["parent"],
                    "name": visible["text"],
                    "files": visible["meta"].get("files", []),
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
            return resource(c, oid)
        o = require(c, p, oid, action="edit")
        kind = o["kind"]
        check(kind in LIVE and kind != "snapshot" and not o["expires"])
        meta = {**o["meta"], **clean_meta(c, p, kind, body.get("meta", {}))}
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
        if "project" in body and body["project"] != project:
            check(o["owner"] == p.id and kind in ("chat", "file"))
            check(body.get("impact") == impact_data(c, p, o)["version"], "Zuerst Folgen prüfen", 428)
            project = body["project"]
            if project:
                target = require(c, p, project, "project", "edit")
                local = local or target["local"]
                if kind == "chat":
                    for m in c.all("SELECT * FROM messages WHERE chat=?", oid):
                        data = decode(m["meta"])
                        check(
                            m["state"] not in ("waiting", "running")
                            and not any(
                                data.get(k)
                                for k in ("memorySaved", "memorySource", "memoryOffer", "accountOnly")
                            )
                            and not any(
                                x.get("kind") in ("memory", "history", "preferences")
                                for x in data.get("context", [])
                            ),
                            "Privater Kontext oder laufende Antwort · erst bereinigte Kopie erstellen",
                            409,
                        )
                        for f in data.get("files", []):
                            check(
                                require(c, p, f["id"], "file")["project"] == project,
                                "Datei zuerst ins Projekt aufnehmen",
                                409,
                            )
            c.run("DELETE FROM grants WHERE object=?", oid)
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
        return obj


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
    p.need("share")
    with db() as c:
        result = c.all(
            """SELECT id,name,'user' AS audience FROM accounts WHERE state='active' AND id!=?
                         AND (instr(lower(name),?) OR email=?) LIMIT 50""",
            p.id,
            q.lower(),
            q.lower(),
        )
        result += c.all(
            "SELECT id,name,'group' AS audience FROM groups WHERE instr(lower(name),?) LIMIT 50", q.lower()
        )
        return result


@router.post("/items/{oid}/share")
def share(oid: str, body: dict, p: User):
    p.need("share")
    with db(True) as c:
        p = current(c, p.session)
        p.need("share")
        obj = require(c, p, oid, action="share")
        check(obj["kind"] in LIVE and not obj["expires"])
        check(obj["owner"] == p.id, "Nur Eigentümer können Freigaben ändern")
        actions = body.get("actions", [])
        if actions:
            check(
                body.get("impact") == impact_data(c, p, obj)["version"],
                "Freigabevorschau aktualisieren",
                428,
            )
            if obj["kind"] in ("assistant", "template"):
                from .assistants import share_check

                share_check(c, p, obj, actions)
            if obj["kind"] == "chat":
                check(body.get("leaf"), "Zweig auswählen", 422)
                obj = copy_chat(c, p, obj, body["leaf"], True)
                actions = [k for k in actions if k in ("view", "use", "download")]
        grant(c, obj, body["audience"], body["target"], actions, body.get("expires"))
        c.audit(p.id, "grant.save" if actions else "grant.revoke", obj["id"])
        return obj


def copy_chat(c, p, obj, leaf, snapshot=False, clean=False):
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
    out = make(c, p, "snapshot" if snapshot else "chat", name, {}, local=local)
    parent = None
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
        parent = message(
            c,
            out["id"],
            parent,
            r["role"],
            p,
            r["text"],
            None if snapshot else r["model"],
            meta,
            r["state"],
        )
    state = {
        "leaf": parent,
        "exclude": bool(obj["meta"].get("exclude")),
        "noPersonal": bool(obj["meta"].get("noPersonal")),
    }
    if protected or snapshot:
        state["sourceRestricted"] = True
    c.run("UPDATE resources SET meta=?,local=? WHERE id=?", encode(state), int(local), out["id"])
    return resource(c, out["id"])


@router.post("/chats/{oid}/copy")
def duplicate(oid: str, body: dict, p: User):
    with db(True) as c:
        p = current(c, p.session)
        p.need("chat")
        o = require(c, p, oid, action="use")
        check(o["kind"] in ("snapshot", "chat"))
        return copy_chat(c, p, o, body.get("leaf") or o["meta"].get("leaf"), clean=bool(body.get("clean")))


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


@router.get("/search")
def search(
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
    needle = q.strip().strip('"').casefold()[:250]
    results = []

    def match(obj, text, anchor=None, rev=None):
        pos = text.casefold().find(needle)
        if pos < 0:
            return False
        results.append(
            {
                "id": obj["id"],
                "kind": obj["kind"],
                "name": obj["name"],
                "anchor": anchor,
                "rev": rev or obj["rev"],
                "snippet": text[max(0, pos - 60) : pos + len(needle) + 120],
                "updated": obj["updated"],
                "project": obj["project"],
            }
        )
        return True

    with db() as c:
        for k in ("chat", "file", "project", "assistant", "collection", "template", "snapshot"):
            if kind and kind != k:
                continue
            for obj in listing(c, p, k):
                if (
                    project
                    and obj["project"] != project
                    or not after <= obj["updated"] <= before
                    or bool(obj["meta"].get("archive")) != archive
                    or (shared and obj["owner"] == p.id)
                ):
                    continue
                if model and not c.one("SELECT 1 FROM messages WHERE chat=? AND model=?", obj["id"], model):
                    continue
                if match(obj, obj["name"]):
                    continue
                if k in ("chat", "snapshot"):
                    for r in c.all("SELECT * FROM messages WHERE chat=? ORDER BY rowid DESC", obj["id"]):
                        if match(obj, accessible(c, p, r)["text"], r["id"]):
                            break
                elif k == "file" and "knowledge" in p.rights and allowed(c, p, obj, "use"):
                    row = c.one(
                        "SELECT anchors FROM versions WHERE object=? AND rev=?", obj["id"], obj["rev"]
                    )
                    if row:
                        for a in decode(row["anchors"]):
                            if match(obj, a["text"], a["anchor"]):
                                break
        if (
            not project
            and not archive
            and not model
            and not shared
            and kind in ("", "task")
            and "tasks" in p.rights
        ):
            for t in c.all(
                "SELECT id,title AS name,rev,created AS updated,'task' AS kind,NULL AS project FROM tasks WHERE owner=?",
                p.id,
            ):
                if after <= t["updated"] <= before:
                    match(t, t["name"])
    return sorted(results, key=lambda r: -r["updated"])[:150]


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
                    "rev": int(ref.get("rev", file["rev"])),
                    "anchor": str(ref.get("anchor") or "")[:220],
                }
            )
        except HTTPException:
            continue
    return {**payload, "files": refs}


@router.get("/drafts/{slot}")
def get_draft(slot: str, p: User):
    with db() as c:
        draft_access(c, p, slot)
        row = c.one("SELECT data FROM drafts WHERE owner=? AND slot=?", p.id, slot)
        return draft_refs(c, p, decode(row["data"])) if row else {}


@router.put("/drafts/{slot}")
def save_draft(slot: str, body: dict, p: User):
    check(len(slot) < 170 and len(encode(body)) <= 1000000, "Entwurf zu groß", 413)
    with db(True) as c:
        p = current(c, p.session)
        check(body.pop("_owner", p.id) == p.id, "Kontowechsel · Entwurf nicht übernommen", 409)
        obj = draft_access(c, p, slot)
        if obj:
            etag = body.pop("_ifMatch", None)
            existing = c.one("SELECT data FROM drafts WHERE owner=? AND slot=?", p.id, slot)
            expected = decode(existing["data"]).get("_etag") if existing else None
            check(
                etag == expected,
                "Ein anderes Fenster hat diesen Entwurf geändert. Separat speichern oder neu laden.",
                409,
            )
            if body:
                body["_etag"] = ident()
        if body:
            if obj:
                check(body.get("base") == obj["rev"], "Veralteter Entwurf", 409)
            body = draft_refs(c, p, body)
            c.run("INSERT OR REPLACE INTO drafts VALUES(?,?,?,?)", p.id, slot, encode(body), now())
        else:
            c.run("DELETE FROM drafts WHERE owner=? AND slot=?", p.id, slot)
    return {"ok": True, "_etag": body.get("_etag")}
