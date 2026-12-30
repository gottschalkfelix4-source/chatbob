"""Downloads derived only from currently authorized resources and portable fields."""

import re
from contextlib import ExitStack
from datetime import UTC, datetime
from io import BytesIO
from tempfile import SpooledTemporaryFile
from xml.sax.saxutils import escape
from zipfile import ZIP_DEFLATED, ZipFile

from docx import Document
from fastapi import APIRouter, HTTPException
from fastapi.responses import Response, StreamingResponse
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

from . import assistants, provenance
from .auth import User
from .chat import accessible
from .context import path
from .db import check, db, decode, digest, encode, now
from .policy import allowed, current, listing, policy_local, require
from .research import Search, public_url

router = APIRouter(prefix="/api")
MIME = {
    "md": "text/markdown",
    "txt": "text/plain",
    "json": "application/json",
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}


def clean(text):
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]", "", text)


def _citation(source):
    """Keep the citation number, never historical resolver state or private links."""
    out = {}
    if not isinstance(source, dict):
        return out
    for key in ("title", "date", "anchor", "index"):
        value = source.get(key)
        if type(value) is int or (
            isinstance(value, str)
            and not assistants.CREDENTIAL.search(value)
            and not re.search(r"(?i)(?:[a-z][a-z0-9+.-]*://|javascript:|data:)", value)
        ):
            out[key] = value
    if link := source.get("url"):
        try:
            out["url"] = public_url(link, Search())[0]
        except (HTTPException, ValueError, UnicodeError):
            pass
    return out


def portable(c, p, row, gates=None):
    value = accessible(c, p, row)
    check(value["state"] != "restricted", "Eine Quelle ist nicht mehr verfügbar", 403)
    # Non-owners cannot see the hidden dependencies in the response. Apply
    # download policy to the original metadata, before that redaction.
    for ref in provenance.references(decode(row["meta"])):
        source = provenance.verify(c, p, ref, exporting=True)
        if gates is not None:
            gates[provenance.key(ref)] = (ref, policy_local(c, source))
    meta = value["meta"]
    files = []
    for f in meta.get("files", []):
        obj = require(c, p, f["id"], "file")
        if not allowed(c, p, obj, "download"):
            continue
        version = c.one("SELECT hash FROM versions WHERE object=? AND rev=?", f["id"], f["rev"])
        if version:
            files.append(
                {"name": f["name"], "anchor": f.get("anchor", ""), "hash": version["hash"], "rev": f["rev"]}
            )
            if gates is not None:
                ref = provenance.source("file", f["id"], copied=True)
                gates[provenance.key(ref)] = (ref, policy_local(c, obj))
    origin = meta.get("origin", {})
    out = {k: value[k] for k in ("id", "parent", "created", "state", "role", "text")}
    if meta.get("edit") and value["role"] == "assistant":
        out["edit"] = {
            "state": meta.get("proposalState", "draft" if meta.get("proposal") else "unavailable"),
            "version": meta.get("acceptedRev"),
        }
    if origin:
        out["origin"] = {
            k: origin[k]
            for k in ("model", "exact", "provider")
            if isinstance(origin.get(k), str) and not assistants.CREDENTIAL.search(origin[k])
        }
    if files:
        out["files"] = files
    if meta.get("sources"):
        out["sources"] = [_citation(s) for s in meta["sources"]]
    return out


def render(payload, ext):
    if ext == "json":
        return encode(payload).encode()
    heading = clean(payload["name"])
    lines = [(0, heading)]
    for m in payload["messages"]:
        when = datetime.fromtimestamp(m["created"] / 1000, UTC).strftime("%d.%m.%Y %H:%M UTC")
        who = m.get("origin", {}).get("model") or ("Chatbob" if m["role"] == "assistant" else "Frage")
        lines.append((1, clean(who) + " · " + when + (" · " + m["state"] if m["state"] != "done" else "")))
        lines.append((2, clean(m["text"])))
        for item in m.get("files", []):
            lines.append((2, clean(item["name"]) + " · V" + str(item["rev"]) + " " + item["anchor"]))
        for i, s in enumerate(m.get("sources", []), 1):
            lines.append((2, f"[{i}] " + clean(str(s.get("title", "")) + " " + str(s.get("url", "")))))
    if ext in ("txt", "md"):
        return "\n\n".join(
            ("#" * (k + 1) + " " if ext == "md" and k < 2 else "") + s for k, s in lines
        ).encode()
    buf = BytesIO()
    if ext == "docx":
        doc = Document()
        for level, s in lines:
            if level < 2:
                doc.add_heading(s, level)
            else:
                doc.add_paragraph(s)
        doc.save(buf)
    else:
        styles = getSampleStyleSheet()
        story = []
        for k, s in lines:
            fmt = styles[("Title", "Heading2", "BodyText")[k]]
            fmt.splitLongWords = True
            for line in s.splitlines():
                for j in range(0, len(line), 1500):
                    story.append(Paragraph(escape(line[j : j + 1500]), fmt))
                if not line:
                    story.append(Spacer(0, 5))
        SimpleDocTemplate(buf, pagesize=A4, title=heading, author="Chatbob").build(story)
    return buf.getvalue()


def _portable_chat(c, obj, messages, leaf, gates, *, keep_ids=False):
    # Browser exports use graph-local labels. Keep the platform API's existing
    # message IDs for clients that use them when continuing a conversation.
    if not keep_ids:
        labels = {m["id"]: f"m{i}" for i, m in enumerate(messages, 1)}
        messages = [{**m, "id": labels[m["id"]], "parent": labels.get(m["parent"])} for m in messages]
        leaf = labels.get(leaf)
    return {
        "format": "chatbob/1",
        "name": obj["name"],
        "local": policy_local(c, obj) or any(local for _, local in gates.values()),
        "leaf": leaf,
        "messages": messages,
    }


def _branch(c, p, cid, leaf):
    p.need("export")
    obj = require(c, p, cid, action="download")
    if p.scope is not None:
        from .api import authorize

        authorize(c, p, cid)
    check(obj["kind"] in ("chat", "snapshot") and not obj["expires"], "Temporären Chat zuerst übernehmen")
    leaf = leaf or obj["meta"].get("leaf")
    branch = path(c, cid, leaf)
    check(sum(len(m["text"]) for m in branch) <= 5000000, "Zweig für Export zu lang", 413)
    gates = {}
    messages = [portable(c, p, {**m, "meta": encode(m["meta"])}, gates) for m in branch]
    return _portable_chat(c, obj, messages, leaf, gates, keep_ids=p.scope is not None)


@router.get("/chats/{cid}/export")
def export_chat(cid: str, p: User, format: str = "md", leaf: str = ""):
    check(format in MIME, "Format prüfen", 422)
    with db() as c:
        result = _branch(c, current(c, p.session), cid, leaf)
    data = render(result, format)
    with db() as c:
        fresh = _branch(c, current(c, p.session), cid, leaf)
        check(fresh == result, "Export oder Berechtigungen verändert · neu anfordern", 409)
    return Response(
        data,
        media_type=MIME[format],
        headers={"Content-Disposition": "attachment; filename=Chatbob." + format},
    )


def _safe_archive_name(name):
    safe = re.sub(r"[^a-zA-Z0-9äÄöÖüÜß_.-]+", "_", name)
    return "Datei_" + safe.strip(".")[-150:]


def _portable_template(c, p, obj, gates=None):
    """Portable data only. References are hints for explicit local hash matching."""
    check(obj["owner"] == p.id and not obj["expires"], "Vorlage nicht verfügbar", 404)
    meta = obj["meta"]
    result = {
        "format": "chatbob-template/1",
        "name": obj["name"],
        "local": policy_local(c, obj),
        "text": meta["text"],
        "files": [],
        "omitted": 0,
    }
    for source, target in (("description", "description"), ("format", "output")):
        if isinstance(meta.get(source), str) and meta[source]:
            result[target] = meta[source]
    fields = meta.get("fields")
    if isinstance(fields, dict):
        result["fields"] = {
            k: fields[k]
            for k in ("mode", "tone", "audience", "length", "correction")
            if isinstance(fields.get(k), str) and fields[k]
        }
    for ref in meta.get("files", []):
        gate = provenance.source("file", ref["id"], copied=True)
        try:
            file = provenance.verify(c, p, gate, exporting=True)
            check(not file["expires"], "Datei nicht verfügbar", 404)
            rev = ref.get("rev") or file["rev"]
            version = c.one("SELECT hash FROM versions WHERE object=? AND rev=?", file["id"], rev)
            check(version and re.fullmatch("[a-f0-9]{64}", version["hash"]), "Version fehlt", 404)
        except HTTPException:
            # Do not expose a revoked reference, even by its name or hash.
            result["omitted"] += 1
            result["local"] = True
            continue
        local = policy_local(c, file)
        result["local"] = result["local"] or local
        result["files"].append({"name": file["name"], "rev": rev, "hash": version["hash"]})
        if gates is not None:
            gates[provenance.key(gate)] = (gate, local)
    assistants._private_content(obj["name"], result)
    return result


def _template_snapshot(c, session, oid, rev):
    person = current(c, session)
    person.need("chat")
    person.need("export")
    check(person.scope is None, "Anmeldung im Browser erforderlich")
    obj = require(c, person, oid, "template", "download")
    check(obj["owner"] == person.id, "Vorlage nicht verfügbar", 404)
    check(obj["rev"] == rev, "Vorlage geändert · bitte neu öffnen", 409)
    return _portable_template(c, person, obj)


@router.get("/templates/{oid}/export")
def export_template(oid: str, rev: int, p: User):
    with db() as c:
        result = _template_snapshot(c, p.session, oid, rev)
    data = encode(result).encode()
    with db() as c:
        fresh = _template_snapshot(c, p.session, oid, rev)
        check(fresh == result, "Vorlage oder Berechtigungen verändert · neu anfordern", 409)
    return Response(
        data,
        media_type=MIME["json"],
        headers={"Content-Disposition": "attachment; filename=Chatbob-Template.json"},
    )


def _personal_stamp(c, p, rights):
    facts = [p.id, p.account["name"], p.account["email"], p.prefs]
    if "memory" in rights:
        p.need("memory")
        facts.append(
            c.all(
                "SELECT id,updated FROM memories WHERE owner=? AND (expires IS NULL OR expires>?) ORDER BY id",
                p.id,
                now(),
            )
        )
    if "tasks" in rights:
        from .tasks import task_visible

        p.need("tasks")
        facts.append(
            [
                (row["id"], row["rev"])
                for row in c.all("SELECT id,rev,schedule,source FROM tasks WHERE owner=? ORDER BY id", p.id)
                if task_visible(c, p, row)
            ]
        )
    return digest(encode(facts))


def _object_stamp(c, obj):
    return obj["kind"], obj["owner"], obj["project"], obj["rev"], obj["updated"], policy_local(c, obj)


def _bundle(c, p, out):
    zip_index = []
    skipped = 0
    size = 0
    owned = {}
    gates = {}
    rights = p.rights & {"memory", "tasks"}
    stamp = _personal_stamp(c, p, rights)
    with ZipFile(out, "w", compression=ZIP_DEFLATED, compresslevel=3) as z:

        def add(key, value):
            nonlocal size
            raw = value if isinstance(value, bytes) else encode(value).encode()
            size += len(raw)
            check(
                size <= 2 * 1024**3,
                "Persönliche Daten größer als 2 GiB. Bitte Dateien einzeln herunterladen.",
                413,
            )
            z.writestr(key, raw)

        add("profil.json", {"name": p.account["name"], "email": p.account["email"], "preferences": p.prefs})
        if "memory" in p.rights:
            add(
                "gedaechtnis.json",
                c.all(
                    "SELECT text,topic,created,updated,used,expires FROM memories WHERE owner=? AND (expires IS NULL OR expires>?)",
                    p.id,
                    now(),
                ),
            )
        if "tasks" in p.rights:
            from .tasks import task_visible

            add(
                "aufgaben.json",
                [
                    {
                        **{k: v for k, v in r.items() if k != "source"},
                        # Like file IDs, a sheet name belongs to the source, not a portable schedule.
                        "schedule": {k: v for k, v in decode(r["schedule"]).items() if k != "anchor"},
                    }
                    for r in c.all(
                        "SELECT title,schedule,state,next,last,source FROM tasks WHERE owner=?", p.id
                    )
                    if task_visible(c, p, r)
                ],
            )
        for kind in ("file", "project", "chat", "snapshot", "assistant", "collection", "template"):
            for o in listing(c, p, kind, "download"):
                if o["owner"] != p.id:
                    continue
                key = kind + "/" + o["id"]
                entry = {
                    "path": key,
                    "name": o["name"],
                    "project": o["project"],
                    "local": policy_local(c, o),
                    "rev": o["rev"],
                }
                if kind in ("chat", "snapshot"):
                    pending = {}
                    try:
                        msgs = [
                            portable(c, p, row, pending)
                            for row in c.all("SELECT * FROM messages WHERE chat=? ORDER BY rowid", o["id"])
                        ]
                    except HTTPException:
                        skipped += 1
                        continue
                    gates.update(pending)
                    payload = _portable_chat(c, o, msgs, o["meta"].get("leaf"), pending)
                    entry["local"] = payload["local"]
                    add(key + ".json", payload)
                elif kind == "file":
                    for v in c.execute(
                        "SELECT rev,data FROM versions WHERE object=? ORDER BY rev", (o["id"],)
                    ):
                        add(f"{key}/v{v['rev']}/" + _safe_archive_name(o["name"]), v["data"])
                elif kind == "template":
                    pending = {}
                    try:
                        template = _portable_template(c, p, o, pending)
                    except HTTPException:
                        skipped += 1
                        continue
                    gates.update(pending)
                    entry["local"] = template["local"]
                    add(key + ".json", template)
                else:
                    # Restrict the remaining definitions to their public authoring
                    # fields. Internal revision proofs and integration IDs stay here.
                    from .workspace import GENERAL, META

                    fields = (META[kind] | GENERAL) - {"tools", "model", "files"}
                    add(
                        key + ".json",
                        {k: v for k, v in o["meta"].items() if k in fields},
                    )
                zip_index.append(entry)
                owned[o["id"]] = _object_stamp(c, o)
        add("index.json", {"format": "chatbob-profile/1", "entries": zip_index, "omitted": skipped})
    return rights, stamp, owned, gates


def _validate_bundle(session, proof):
    # Each call opens a new transaction. Holding the original read transaction
    # while streaming would hide a newer grant revocation or account change.
    rights, stamp, owned, gates = proof
    with db() as c:
        person = current(c, session)
        person.need("export")
        check(
            person.scope is None and _personal_stamp(c, person, rights) == stamp, "Kontodaten geändert", 409
        )
        for oid, previous in owned.items():
            obj = require(c, person, oid, action="download")
            check(not obj["expires"] and _object_stamp(c, obj) == previous, "Export geändert", 409)
        for ref, was_local in gates.values():
            obj = provenance.verify(c, person, ref, exporting=True)
            check(policy_local(c, obj) == was_local, "Quellenrichtlinie geändert", 409)


@router.get("/profile/export")
def profile_export(p: User):
    p.need("export")
    with ExitStack() as preparing:
        out = preparing.enter_context(SpooledTemporaryFile(max_size=4 * 1024**2))
        with db() as c:
            person = current(c, p.session)
            person.need("export")
            check(person.scope is None)
            proof = _bundle(c, person, out)
        _validate_bundle(p.session, proof)
        length = out.tell()
        out.seek(0)
        streaming = preparing.pop_all()

    def chunks():
        with streaming:
            while chunk := out.read(256 * 1024):
                try:
                    _validate_bundle(p.session, proof)
                except HTTPException:
                    # Do not send further bytes or a ZIP central directory.
                    # Content-Length makes a truncated download detectable.
                    return
                yield chunk

    return StreamingResponse(
        chunks(),
        media_type="application/zip",
        headers={"Content-Disposition": "attachment; filename=Chatbob.zip", "Content-Length": str(length)},
    )


@router.post("/profile/activity")
def activity_export(body: dict, p: User):
    from .activity_records import download

    return download(body, p)


@router.delete("/profile/drafts")
def clear_drafts(p: User):
    with db(True) as c:
        from .auth import live_browser

        actor = live_browser(c, p)
        count = c.run("DELETE FROM drafts WHERE owner=?", actor.id)
        return {"deleted": count}
