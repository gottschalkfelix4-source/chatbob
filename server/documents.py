from __future__ import annotations

import json
import re
from decimal import Decimal
from typing import Annotated
from urllib.parse import quote

from fastapi import APIRouter, Form, HTTPException, Request, UploadFile
from fastapi.responses import Response, StreamingResponse
from starlette.concurrency import run_in_threadpool

from . import document_merge, review
from .auth import User
from .db import check, db, decode, digest, encode, ident, now
from .document_ocr import apply_ocr, keep_native, pending, recognition, update_metadata
from .document_sources import selected_text, selection_cells, text_operation
from .fileguard import CONVERT, IMAGES, LIMIT, OFFICE, filename, inspect, picture
from .formats import bridge, change, create, page_image, pdf_result, render, render_inspected, validate
from .pdf_extract import PdfSelection, revision, safe_extract
from .policy import current, info, make, policy_local, require
from .quotas import file_budget
from .sheets import csv_book

router = APIRouter(prefix="/api")
OPS = Annotated[str, Form()]


def read(c, p, oid, rev=None, action="view"):
    check(rev is None or type(rev) is int and 0 < rev < 2**53, "Versionsnummer prüfen", 422)
    f = require(c, p, oid, "file", action)
    row = c.one("SELECT * FROM versions WHERE object=? AND rev=?", oid, rev or f["rev"])
    check(row, "Dateiversion nicht verfügbar", 404)
    return f, row


def view(raw, f):
    return render(raw, f["meta"]["ext"], f["meta"].get("options"))


def public_view(obj):
    return {k: v for k, v in obj.items() if k != "anchors"}


def store(c, p, f, raw, parsed, note, base=None, origin=None, *, values_only=False):
    if base is not None:
        check(f["rev"] == base, "Versionskonflikt · aktuellen Stand zuerst laden", 409)
    rev = base + 1 if base is not None else 1
    file_budget(c, p, len(raw), f["owner"])
    stamp = now()
    sha = digest(raw)
    c.run(
        "INSERT INTO versions VALUES(?,?,?,?,?,?,?,?)",
        f["id"],
        rev,
        p.id,
        stamp,
        note[:1000],
        raw,
        sha,
        encode(parsed["anchors"]),
    )
    meta = {
        **f["meta"],
        "type": parsed["type"],
        "size": len(raw),
        "warnings": parsed["warnings"],
        "searchable": bool(parsed["anchors"]),
        "readonly": parsed.get("readonly", False),
        "hash": sha,
        "options": parsed.get("options", f["meta"].get("options", {})),
    }
    if origin:
        meta["origin"] = origin
    meta["mergeSince"] = f["meta"].get("mergeSince", base) if values_only and base else rev
    if parsed["type"] == "sheet":
        meta["sheetNames"] = [s["name"] for s in parsed["sheets"]]
        meta["numbersSince"] = f["meta"].get("numbersSince", rev)
    if meta.get("ext") == "xlsx":
        from .chat_files import entry_table, managed_table

        # A re-upload receives its own identity and history. Only reuse the
        # calculated layout for identical bytes from a private chat workbook
        # belonging to this user. Never attach the other resource or its ACL.
        reimport = (
            origin == "upload"
            and not base
            and p.scope is None
            and not f["project"]
            and not f["expires"]
            and p.id == f["owner"]
            and c.one(
                """SELECT 1 FROM versions v JOIN resources r ON r.id=v.object
                WHERE v.hash=? AND r.owner=? AND r.kind='file' AND r.project IS NULL
                AND r.local=? AND r.expires IS NULL AND r.deleted IS NULL
                AND json_extract(r.meta,'$.origin')='chat' AND json_extract(r.meta,'$.ext')='xlsx'
                LIMIT 1""",
                sha,
                p.id,
                f["local"],
            )
        )
        if managed_table(meta) or reimport:
            table = entry_table(parsed)
            if meta["origin"] == "chat" or (table and table.get("calculation")):
                meta["entryTable"] = table
                meta["tableProfile"] = 4
            else:
                meta.pop("entryTable", None)
                meta.pop("tableProfile", None)
    if parsed["type"] == "pdf":
        meta["ocrPending"] = pending(parsed)
    changed = c.run(
        "UPDATE resources SET rev=?,updated=?,meta=? WHERE id=? AND rev=?",
        rev,
        stamp,
        encode(meta),
        f["id"],
        f["rev"],
    )
    check(changed, "Versionskonflikt · Datei neu öffnen", 409)
    if not f["expires"]:
        c.audit(p.id, "file.version", f["id"])
    return info(c, p, require(c, p, f["id"], "file"))


def create_item(
    p, name, raw, project=None, local=False, temporary=False, opts=None, origin="upload", parsed=None
):
    ext = filename(name)
    parsed = parsed or render(raw, ext, opts)
    with db(True) as c:
        p = current(c, p.session)
        p.need("upload")
        if origin == "editor":
            p.need("office")
        duplicate = c.one(
            """SELECT id FROM resources WHERE owner=? AND kind='file' AND deleted IS NULL
           AND project IS ? AND expires IS NULL AND json_extract(meta,'$.hash')=?""",
            p.id,
            project,
            digest(raw),
        )
        from .fileguard import media_type

        f = make(
            c,
            p,
            "file",
            name,
            {"ext": ext, "options": opts or {}, "mime": media_type(raw, ext)},
            project,
            local,
            temporary,
        )
        out = store(c, p, f, raw, parsed, "Import" if origin == "upload" else "Neu", origin=origin)
        if duplicate and not temporary:
            out["duplicate"] = duplicate["id"]
        return out


def upload_steps(p, name, raw, project, local, temporary, opts):
    """Stream phase boundaries, never source text or an ID before an actual commit."""
    try:
        yield encode({"phase": "inspect"}) + "\n"
        ext = filename(name)
        warnings = inspect(raw, ext)
        yield encode({"phase": "extract"}) + "\n"
        parsed = render_inspected(raw, ext, opts, warnings)
        yield encode({"phase": "save"}) + "\n"
        result = create_item(p, name, raw, project, local, temporary, opts, parsed=parsed)
    except HTTPException as error:
        yield encode({"phase": "failed", "status": error.status_code, "detail": error.detail}) + "\n"
    except Exception:  # noqa: BLE001 - never include private paths or parser input
        yield (
            encode({"phase": "failed", "status": 500, "detail": "Datei konnte nicht verarbeitet werden"})
            + "\n"
        )
    else:
        yield encode({"phase": "ready", "file": result}) + "\n"


@router.post("/files")
def upload(
    p: User,
    file: UploadFile,
    request: Request,
    project: Annotated[str | None, Form()] = None,
    local: Annotated[bool, Form()] = False,
    temporary: Annotated[bool, Form()] = False,
    options: OPS = "{}",
):
    p.need("upload")
    check(
        request.headers.get("x-chatbob-owner", p.id) == p.id, "Konto gewechselt · Upload neu starten", 409
    )
    check(file.filename, "Dateiname fehlt", 422)
    raw = file.file.read(LIMIT + 1)
    try:
        opts = json.loads(options)
    except (ValueError, TypeError, RecursionError):
        raise HTTPException(422, "Ungültige Importoptionen") from None
    check(not opts or filename(file.filename) in ("csv", "tsv"), "Importoptionen nur für CSV und TSV", 422)
    check(
        isinstance(opts, dict) and set(opts) <= {"encoding", "delimiter", "decimal", "headers", "infer"},
        "Importoptionen prüfen",
        422,
    )
    if request.headers.get("accept") == "application/x-ndjson":
        return StreamingResponse(
            upload_steps(p, file.filename, raw, project, local, temporary, opts),
            media_type="application/x-ndjson",
            headers={"X-Accel-Buffering": "no", "Vary": "Accept"},
        )
    return create_item(p, file.filename, raw, project, local, temporary, opts)


@router.post("/files/new")
def generate(body: dict, p: User):
    p.need("upload")
    p.need("office")
    name = body["name"]
    ext = filename(name)
    raw = create(ext, body.get("title", ""), body.get("text", ""), bool(body.get("example")))
    return create_item(
        p,
        name,
        raw,
        body.get("project"),
        bool(body.get("local")),
        bool(body.get("temporary")),
        origin="editor",
    )


@router.post("/files/protected-preview")
async def protected_preview(request: Request, p: User):
    from .pdf_short import short_preview

    return await short_preview(request, p)


@router.get("/files/{oid}/versions")
def history(oid: str, p: User):
    with db() as c:
        p = current(c, p.session)
        obj = require(c, p, oid)
        check(obj["kind"] in ("file", "project", "assistant", "collection", "template"))
        if obj["kind"] == "collection":
            p.need("knowledge")
            return c.all(
                """SELECT v.rev,v.created,v.note,a.name AS author
                FROM versions v JOIN accounts a ON a.id=v.author WHERE v.object=? ORDER BY v.rev DESC""",
                oid,
            )
        if obj["kind"] in ("assistant", "template"):
            p.need("chat")
            check(obj["owner"] == p.id, "Versionen sind privat", 404)
        return c.all(
            """SELECT v.rev,v.created,v.note,v.hash,length(v.data) AS size,a.name AS author
            FROM versions v JOIN accounts a ON a.id=v.author WHERE v.object=? ORDER BY v.rev DESC""",
            oid,
        )


@router.post("/files/{oid}/restore")
def restore(oid: str, body: dict, p: User):
    with db(True) as c:
        p = current(c, p.session)
        obj = require(c, p, oid, action="edit")
        check(
            obj["kind"] in ("file", "assistant", "project", "template", "collection")
            and body["base"] == obj["rev"],
            "Versionskonflikt",
            409,
        )
        p.need(
            "office" if obj["kind"] == "file" else "knowledge" if obj["kind"] == "collection" else "chat"
        )
        if obj["kind"] in ("assistant", "template"):
            check(obj["owner"] == p.id)
        row = c.one("SELECT * FROM versions WHERE object=? AND rev=?", oid, body["rev"])
        check(row, "Version nicht verfügbar", 404)
        if obj["kind"] == "file":
            parsed = view(row["data"], obj)
            if parsed["type"] in ("pdf", "image"):
                apply_ocr(parsed, decode(row["anchors"]))
            obj["meta"].pop("officeTheme", None)
            return store(c, p, obj, row["data"], parsed, f"Wiederhergestellt · v{row['rev']}", body["base"])
        from .workspace import version_item

        old = decode(row["data"])
        if obj["kind"] == "project":
            from .project_knowledge import check_controls

            check_controls(c, p, obj, old["meta"])
        if obj["kind"] == "collection":
            from .knowledge_index import update_collection
            from .project_knowledge import check_collection

            update_collection(c, p, obj, old["meta"], restore=True)
            check_collection(c, p, obj["project"], old["meta"])
        if obj["kind"] in ("assistant", "template"):
            from .assistants import prepare

            old["meta"] = prepare(
                c, p, obj["kind"], old["name"], old["meta"], obj["local"], obj, restoring=True
            )
        c.run(
            "UPDATE resources SET name=?,meta=?,updated=?,rev=rev+1 WHERE id=?",
            old["name"],
            encode(old["meta"]),
            now(),
            oid,
        )
        updated = require(c, p, oid)
        version_item(c, p, updated)
        return updated


@router.get("/files/{oid}/access")
def view_access(oid: str, rev: int, actor: str, p: User):
    """Revalidate an already rendered tab without reading or parsing its file again."""
    check(0 < rev < 2**53, "Versionsnummer prüfen", 422)
    with db() as c:
        user = current(c, p.session)
        check(actor == user.id, "Kontowechsel · Datei erneut öffnen", 409)
        obj = require(c, user, oid, "file")
        check(
            c.one("SELECT 1 FROM versions WHERE object=? AND rev=?", oid, rev),
            "Dateiversion nicht verfügbar",
            404,
        )
        return info(c, user, obj)


@router.get("/files/{oid}/view")
def get_view(oid: str, p: User, rev: int | None = None):
    with db() as c:
        f, row = read(c, p, oid, rev)
    parsed = view(row["data"], f)
    if parsed["type"] in ("pdf", "image"):
        apply_ocr(parsed, decode(row["anchors"]))
    with db() as c:
        user = current(c, p.session)
        f = require(c, user, oid, "file")
        return {"file": info(c, user, f), "rev": row["rev"], "view": public_view(parsed), "actor": user.id}


def response(data, name, inline=False):
    ext = filename(name)
    disposition = "inline" if inline else "attachment"
    from .fileguard import media_type

    return Response(
        data,
        media_type=media_type(data, ext),
        headers={"Content-Disposition": disposition + "; filename*=UTF-8''" + quote(name, safe="")},
    )


@router.get("/files/{oid}/download")
def download(oid: str, p: User, rev: int | None = None, format: str = "original"):
    p.need("export")
    with db() as c:
        f, row = read(c, p, oid, rev, "download")
        pdf_text = format == "txt" and f["meta"]["ext"] == "pdf"
        if pdf_text:
            require(c, p, oid, "file", "use")
    data = row["data"]
    ext = f["meta"]["ext"]
    name = f["name"]
    check(
        ext not in CONVERT or format == "original",
        "Altformat zuerst ausdrücklich als Kopie importieren",
        422,
    )
    if format == "pdf":
        if ext in OFFICE:
            inspect(data, ext)
            data = bridge(data, ext)
        elif ext in ("csv", "tsv"):
            data = bridge(csv_book(data, ext, f["meta"]["options"]), "xlsx")
        elif ext != "pdf":
            data = pdf_result("\n".join(a["text"] for a in decode(row["anchors"])), name)
        name = name.rsplit(".", 1)[0] + ".pdf"
    elif format == "xlsx" and ext in ("csv", "tsv"):
        data = csv_book(data, ext, f["meta"]["options"])
        name = name.rsplit(".", 1)[0] + ".xlsx"
    elif format in ("csv", "tsv") and ext in ("csv", "tsv"):
        from .sheets import csv_export

        data = csv_export(data, ext, f["meta"]["options"], format)
        name = name.rsplit(".", 1)[0] + "." + format
    elif format == "svg" and ext == "board":
        from .board import export_svg

        data = export_svg(data)
        name = name.rsplit(".", 1)[0] + ".svg"
    elif format == "txt":
        data = "\n".join(a["text"] for a in decode(row["anchors"])).encode()
        name = name.rsplit(".", 1)[0] + ".txt"
    elif format != "original":
        raise HTTPException(422, "Zielformat wird nicht unterstützt")
    with db() as c:
        user = current(c, p.session)
        user.need("export")
        require(c, user, oid, "file", "download")
        if pdf_text:
            require(c, user, oid, "file", "use")
    return response(data, name)


@router.post("/files/{oid}/pdf/extract")
def pdf_extract(oid: str, body: PdfSelection, p: User):
    def source(c):
        user = current(c, p.session)
        user.need("export")
        f, row = read(c, user, oid, body.rev, "download")
        check(f["meta"]["ext"] == "pdf", "PDF-Datei wählen", 422)
        if body.mode != "pages":
            require(c, user, oid, "file", "use")
        return row

    with db() as c:
        row = source(c)
    result = safe_extract(row, body)
    with db() as c:
        check(revision(source(c)) == revision(row), "Datei oder OCR geändert · neu prüfen", 409)
    if body.format == "preview":
        return result
    title = {"pages": "Seitenauswahl", "text": "Textauszug", "tables": "Tabellenauszug"}[body.mode]
    return response(result, f"{title}-v{body.rev}.{body.format}")


@router.post("/files/{oid}/pdf/page")
def pdf_draft_page(oid: str, body: dict, p: User):
    page = body.get("page")
    check(
        set(body) == {"page", "base", "changes"} and type(page) is int and 1 <= page <= 400,
        "Seite und Version prüfen",
        422,
    )
    with db() as c:
        obj = require(c, p, oid, "file", "edit")
        check(obj["meta"]["ext"] == "pdf", "PDF-Datei wählen", 422)
    raw, _, _ = prepare(p, oid, body["base"], body["changes"])
    result = page_image(raw, page)
    with db() as c:
        user = current(c, p.session)
        user.need("office")
        obj = require(c, user, oid, "file", "edit")
        check(obj["rev"] == body["base"], "Datei geändert · Entwurf erneut prüfen", 409)
    return response(result, "view.png", True)


@router.get("/files/{oid}/preview")
def preview(
    oid: str, p: User, rev: int | None = None, page: int = 1, scale: float = 1.35, compact: bool = False
):
    with db() as c:
        f, row = read(c, p, oid, rev)
    ext = f["meta"]["ext"]
    data = row["data"]
    check(0.1 <= scale <= 3, "Zoom prüfen", 422)
    if ext in OFFICE:
        inspect(data, ext)
        data = bridge(data, ext)
        ext = "pdf"
    if ext == "pdf":
        data = page_image(data, page, scale)
        if compact and f["meta"]["ext"] == "xlsx":
            data = sheet_thumbnail(data)
        ext = "png"
    elif ext in IMAGES:
        data = picture(data, ext, thumb=1800)
        ext = "png"
    else:
        check(f["meta"]["type"] in ("audio", "video"), "Vorschau nicht verfügbar", 422)
    with db() as c:
        require(c, current(c, p.session), oid, "file")
    return response(data, "view." + ext, True)


def sheet_thumbnail(data):
    """Keep the spreadsheet legible when the print area fills only part of a page."""
    from io import BytesIO

    from PIL import Image, ImageChops

    with Image.open(BytesIO(data)) as original:
        image = original.convert("RGB")
        box = ImageChops.invert(image.convert("L")).getbbox()
        if not box:
            return data
        x, y, right, _ = box
        # Retain white space below the table. The chat card clips from the top.
        width = max(240, right - x + 36)
        output = image.crop(
            (max(0, x - 18), max(0, y - 18), min(image.width, x - 18 + width), image.height)
        )
        fh = BytesIO()
        output.save(fh, "PNG")
        return fh.getvalue()


@router.post("/files/{oid}/convert")
def conversion(oid: str, p: User, body: dict | None = None):
    """Make an explicitly requested standalone copy without weakening the source scope."""
    from .fileguard import media_type

    def source(c):
        user = current(c, p.session)
        for right in ("office", "upload", "export"):
            user.need(right)
        original, row = read(c, user, oid, action="use")
        require(c, user, oid, "file", "download")
        require(c, user, oid, "file", "view")
        if original["project"]:
            require(c, user, original["project"], "project", "edit")
        # Older callers may only import their own private, never-replaced v1.
        if body is None:
            check(
                original["owner"] == user.id and original["rev"] == 1 and not original["project"],
                "Dateiversion und Zielbereich bestätigen",
                428,
            )
        else:
            check(
                set(body) == {"rev", "project"} and type(body["rev"]) is int,
                "Version und Zielbereich prüfen",
                422,
            )
            check(
                original["rev"] == body["rev"] and original["project"] == body["project"],
                "Quelle geändert · Version und Zielbereich erneut prüfen",
                409,
            )
        return user, original, row, policy_local(c, original)

    with db() as c:
        _, f, row, local = source(c)
    ext = f["meta"]["ext"]
    check(ext in CONVERT, "Kein Konvertierungsformat", 422)
    inspect(row["data"], ext)
    raw = bridge(row["data"], ext)
    target_ext = CONVERT[ext]
    parsed = render(raw, target_ext)
    name = f["name"].rsplit(".", 1)[0][:200] + "." + target_ext
    with db(True) as c:
        user, original, fresh, current_local = source(c)
        check(
            original["updated"] == f["updated"]
            and revision(row) == revision(fresh)
            and original["expires"] == f["expires"]
            and local == current_local,
            "Quelle geändert · Import erneut prüfen",
            409,
        )
        target = make(
            c,
            user,
            "file",
            name,
            {
                "ext": target_ext,
                "options": {},
                "mime": media_type(raw, target_ext),
                "conversion": {"from": ext, "rev": f["rev"]},
            },
            f["project"],
            local,
            bool(f["expires"]),
        )
        if f["expires"]:
            c.run("UPDATE resources SET expires=? WHERE id=?", f["expires"], target["id"])
        return store(
            c, user, target, raw, parsed, f"Import aus {ext.upper()} · v{f['rev']}", origin="conversion"
        )


@router.post("/files/{oid}/ocr")
def ocr(oid: str, body: dict, p: User):
    p.need("knowledge")
    page, rev = body.get("page", 1), body.get("rev")
    check(
        set(body) <= {"page", "rev"}
        and type(page) is int
        and 1 <= page <= 400
        and (rev is None or type(rev) is int and 0 < rev < 2**53),
        "Seite und Version prüfen",
        422,
    )
    with db() as c:
        f, row = read(c, p, oid, rev, "edit")
        check(f["rev"] == row["rev"], "Nur die aktuelle Version kann aufbereitet werden", 409)
    ext = f["meta"]["ext"]
    check(ext == "pdf" or ext in IMAGES, "Nur Bilder oder PDF", 422)
    check(ext == "pdf" or page == 1, "Bild hat nur eine Seite", 422)
    key = f"PDF{page}" if ext == "pdf" else "Bild"
    entries = decode(row["anchors"])
    if existing := next((a for a in entries if a["anchor"] == key and a.get("ocr")), None):
        return {**existing, "page": page, "rev": row["rev"], "cached": True}
    remaining = f["meta"].get("ocrPending")
    if ext == "pdf":
        if remaining is None or page not in remaining:  # Re-evaluate old or incomplete scan detection.
            remaining = pending(apply_ocr(view(row["data"], f), entries))
        check(page in remaining, "Keine offene Scanseite · Seite prüfen", 422)
    data = (
        page_image(row["data"], page, 2, annotations=False)
        if ext == "pdf"
        else picture(row["data"], ext, thumb=2400)
    )
    text = recognition(bridge(data, "png"))
    with db(True) as c:
        user = current(c, p.session)
        user.need("knowledge")
        obj, latest = read(c, user, oid, action="edit")
        check(obj["rev"] == row["rev"], "Datei zwischenzeitlich geändert", 409)
        anchors = decode(latest["anchors"])
        if prior := next((a for a in anchors if a["anchor"] == key), None):
            if prior.get("ocr"):
                return {**prior, "page": page, "rev": row["rev"], "cached": True}
            # A native footer can coexist with a scanned page. Keep both pieces.
            text = keep_native(prior["text"], text)
            anchors.remove(prior)
        result = {"anchor": key, "text": text, "ocr": True}
        anchors.append(result)
        if ext == "pdf":
            anchors.sort(key=lambda a: int(a["anchor"].removeprefix("PDF")))
        check(sum(len(a["text"]) for a in anchors) <= 6_000_000, "Zu viel Text im Dokument", 413)
        completed = {a["anchor"] for a in anchors if a.get("ocr")}
        todo = [n for n in remaining or [] if f"PDF{n}" not in completed]
        meta = update_metadata(obj["meta"], anchors, todo)
        c.run("UPDATE versions SET anchors=? WHERE object=? AND rev=?", encode(anchors), oid, obj["rev"])
        c.run("UPDATE resources SET meta=?,updated=? WHERE id=?", encode(meta), now(), oid)
        c.run("DELETE FROM knowledge_index WHERE file=? AND rev=?", oid, obj["rev"])
        return {**result, "page": page, "rev": row["rev"], "cached": False}


def diff(original, after, ops):
    if original["type"] == "board":
        from .board import board_diff

        return board_diff(original, after, ops)
    direct = {c["target"] for c in ops}
    restyled = "@design" in direct
    output = []
    if original["type"] == "sheet":
        prev = {s["name"]: s for s in original["sheets"]}
        for sheet in after["sheets"]:
            old = prev.get(sheet["name"], {}).get("cells", {})
            titles = {
                ch["anchor"]: ch["title"]
                for ch in prev.get(sheet["name"], {}).get("charts", [])
                if ch.get("anchor")
            }
            for key, title in {
                ch["anchor"]: ch["title"] for ch in sheet.get("charts", []) if ch.get("anchor")
            }.items():
                if key in titles and titles[key] != title:
                    output.append({"target": key, "before": titles[key], "value": title, "direct": True})
            for k in dict.fromkeys((*sheet["cells"], *old)):
                cell = sheet["cells"].get(k, {})
                before = old.get(k, {})
                if (
                    cell != before
                    and (cell.get("conditional") or before.get("conditional"))
                    and all(
                        cell.get(key) == before.get(key)
                        for key in cell.keys() | before.keys()
                        if key != "conditional"
                    )
                ):
                    continue
                # One design has one review checkbox, even on a large spreadsheet.
                if cell != before and (
                    not restyled
                    or any(cell.get(key) != before.get(key) for key in ("type", "raw", "value"))
                ):
                    target = sheet["name"] + "!" + k
                    output.append(
                        {
                            "target": target,
                            "before": before.get("raw"),
                            "value": cell.get("raw"),
                            "old": before.get("value"),
                            "new": cell.get("value"),
                            "direct": cell.get("type") != "f" or target in direct,
                        }
                    )
            previous = prev.get(sheet["name"], {})
            if previous.get("charts") and previous.get("filter") != sheet.get("filter"):
                old_charts = {c.get("anchor"): c for c in previous["charts"]}
                for chart in sheet.get("charts", ()):
                    earlier = old_charts.get(chart.get("anchor"))
                    if earlier and earlier["range"] != chart["range"]:
                        output.append(
                            {
                                "target": chart["anchor"],
                                "before": earlier["range"],
                                "value": chart["range"],
                                "direct": False,
                            }
                        )
    else:
        before = {r["anchor"]: r.get("raw", r["text"]) for r in original["anchors"]}
        parents = {
            a["anchor"].rsplit(".", 1)[0]
            for a in after["anchors"]
            if a.get("tableCell") or a.get("chartPoint")
        }
        for a in after["anchors"]:
            k = a["anchor"]
            if k in parents:
                continue
            value = a.get("raw", a["text"])
            if before.get(k) != value:
                output.append({"target": k, "before": before.get(k), "value": value, "direct": True})
    for op in ops:
        if op.get("op", "set") not in ("set", "appendRow"):
            item = {
                "target": op["target"],
                "before": op.get("op"),
                "value": op.get("value"),
                "direct": True,
            }
            if op.get("op") == "design" and op.get("scope"):
                item["scope"] = op["scope"]
            if op.get("op") in ("conditional", "removeConditional"):
                item["condition"] = {
                    "was": op.get("rule"),
                    "next": None
                    if op["op"] == "removeConditional"
                    else {
                        "comparison": op.get("comparison", ">"),
                        "threshold": op["value"],
                        "tone": op.get("tone", "orange"),
                    },
                }
            output.append(item)
    return output


def equal(v, expected):
    if isinstance(v, bool) or isinstance(expected, bool):
        return v is expected
    if type(v) in (float, int) and isinstance(expected, str):
        number = expected.strip()
        if len(number) <= 64 and re.fullmatch(r"[+-]?\d+(?:[.,]\d+)?", number):
            return Decimal(str(v)) == Decimal(number.replace(",", "."))
    return v == expected


def prepare(
    p,
    oid,
    base,
    ops,
    anchor="",
    ai=False,
    copying=False,
    fill=None,
    column=None,
    *,
    normalized=None,
    allow_design=False,
    condition=None,
):
    p.need("office")
    check(type(base) is int and 0 < base < 2**53, "Versionsnummer prüfen", 422)
    check(
        isinstance(ops, list) and 0 < len(ops) <= 251 and len(encode(ops)) <= 2000000,
        "Änderungsliste prüfen",
        422,
    )
    with db() as c:
        f, row = read(c, p, oid, base, "edit")
        check(copying or f["rev"] == base, "Versionskonflikt · neu laden oder separate Kopie anlegen", 409)
        if copying:
            p.need("export")
            p.need("upload")
            require(c, p, oid, "file", "download")
        opts = f["meta"].get("options", {})
    from .sheet_design import design_scope, split_design

    edits, theme = split_design(ops)
    scope = design_scope(ops)
    ops = edits
    check(len(ops) <= 250, "Änderungsliste prüfen", 422)
    if theme:
        check(
            (not ai or (allow_design and (scope or "") == anchor))
            and f["meta"]["ext"] in ("xlsx", "docx", "pptx"),
            "Formatierung außerhalb der Auswahl",
            422,
        )
    original = view(row["data"], f)
    check(not original["readonly"], "Geschützte Leseansicht")
    if ai and ops and (segment := selected_text(anchor, original["type"], original["anchors"])):
        anchor, ops = text_operation(anchor, segment, ops)
    starts = {a["anchor"]: a.get("raw", a["text"]) for a in original["anchors"]}
    # A quoted or pasted "=..." is text. Only a real formula cell may
    # receive an expression from a model.
    formulas = (
        {
            f"{sheet['name']}!{address}"
            for sheet in original["sheets"]
            for address, cell in sheet["cells"].items()
            if cell["type"] == "f"
        }
        if ai and f["meta"]["ext"] == "xlsx"
        else None
    )
    table = None
    from .chat_files import entry_table, managed_table

    if managed_table(f["meta"]):
        table = entry_table(original)
        if f["meta"]["origin"] != "chat" and not (table and table.get("calculation")):
            table = None
    appending = any(isinstance(op, dict) and op.get("op") == "appendRow" for op in ops)
    if appending:
        from .calculated_growth import validate_rows

        check(not ai or bool(fill), "Keine Tabellenposition angefordert", 422)
        validate_rows(table, ops)
        # A reviewed insertion starts before the signed footer. There was no
        # value in the new record, even when its address held a summary label.
        if table["calculation"]["summary"]:
            starts.pop(f"{table['sheet']}!A{table['start']}", None)
    if column:
        from openpyxl.utils import get_column_letter

        check(
            ai
            and table
            and not fill
            and not anchor
            and table["columns"] < 64
            and column == f"{table['sheet']}!{get_column_letter(table['columns'] + 1)}",
            "Tabellenbereich für neue Spalte prüfen",
            422,
        )
        header = column + str(table["header"])
        check(
            isinstance(ops[0], dict)
            and ops[0].get("target") == header
            and isinstance(ops[0].get("value"), str)
            and ops[0]["value"].strip(),
            "Überschrift der neuen Spalte fehlt",
            422,
        )
        for op in ops:
            target = op.get("target") if isinstance(op, dict) else None
            num = (
                target.removeprefix(column) if isinstance(target, str) and target.startswith(column) else ""
            )
            check(
                re.fullmatch(r"[1-9][0-9]{0,4}", num)
                and table["header"] <= int(num) < table["start"]
                and target not in starts
                and op.get("before") is None,
                "Nur die neue Spalte darf ergänzt werden",
                422,
            )
            starts[target] = None
    elif fill:
        from .chat_files import blank_table, table_position

        plain = {k: v for k, v in fill.items() if k != "requested"}

        check(
            ai and not anchor and (plain == table or base == 1 and plain == blank_table(original)),
            "Vorlage wurde geändert",
            409,
        )
        for op in ops:
            # Only coordinates produced by fill_operations are eligible, and never existing values.
            check(
                isinstance(op, dict) and isinstance(op.get("target"), str), "Ungültiges Änderungsziel", 422
            )
            row_number = table_position(fill, op["target"])
            check(
                row_number and fill["start"] <= row_number <= fill["end"] and op["target"] not in starts,
                "Zeile nicht frei oder außerhalb der Tabelle",
                409,
            )
            starts[op["target"]] = None
    elif ai and table:
        from .chat_files import table_position

        # Only missing fields in already populated records, never an arbitrary
        # empty coordinate, a title row or an entirely blank row.
        occupied = {table_position(table, t) for t in starts}
        for op in ops:
            target = op.get("target") if isinstance(op, dict) else None
            if isinstance(target, str) and target not in starts:
                num = table_position(table, target)
                if num in occupied and num and table["header"] < num < table["start"]:
                    starts[target] = None
    choices = {anchor}
    charts = {a["anchor"] for a in original["anchors"] if a.get("chart")}
    if anchor and original["type"] == "sheet" and anchor not in charts:
        choices = set(selection_cells(anchor, {s["name"] for s in original["sheets"]}, edit=True))
        if ai and condition is None:
            for target in choices:
                starts.setdefault(target, None)
    if condition is not None:
        from .sheet_rule_request import condition_op

        check(
            ai
            and anchor
            and f["meta"]["ext"] == "xlsx"
            and anchor not in charts
            and not theme
            and len(ops) == 1
            and isinstance(ops[0], dict)
            and condition["scope"] == anchor
            and ops[0]
            == condition_op(
                {
                    "comparison": ops[0].get("comparison"),
                    "threshold": ops[0].get("value"),
                    "tone": ops[0].get("tone"),
                },
                condition,
            ),
            "Formatierung außerhalb der Auswahl",
            422,
        )
    seen = set()
    validated = []
    for op in ops:
        check(isinstance(op, dict) and isinstance(op.get("target"), str), "Ungültiges Änderungsziel", 422)
        target = op["target"]
        if ai and condition is None:
            check(
                set(op)
                == ({"target", "before", "value", "op"} if appending else {"target", "before", "value"})
                and target in starts
                and (target not in charts or target == anchor)
                and (not anchor or target in choices)
                and target not in seen
                and isinstance(op["value"], (str, int, float)),
                "KI-Vorschlag außerhalb der Auswahl oder ungültig",
                422,
            )
            check(
                equal(starts[target], op["before"]) or (starts[target] is None and op["before"] == ""),
                "KI-Ausgangswert stimmt nicht",
                409,
            )
            check(
                not isinstance(op["value"], str)
                or not op["value"].startswith("=")
                or (target in formulas if formulas is not None else str(starts[target]).startswith("=")),
                "Neue Formeln manuell eintragen",
                422,
            )
            seen.add(target)
        elif "before" in op and target not in seen:
            check(
                equal(starts.get(target), op["before"])
                or (table and target not in starts and op["before"] == ""),
                "Ausgangswert stimmt nicht",
                409,
            )
            seen.add(target)
        entry = dict(op)
        if op.get("op") in ("image", "addPicture", "picture"):
            with db() as c:
                pic, r = read(c, p, op["value"], action="use")
                check(
                    pic["meta"]["ext"] in IMAGES
                    and not pic["expires"]
                    and pic["owner"] == p.id
                    and pic["project"] == f["project"]
                    and (not policy_local(c, pic) or policy_local(c, f))
                )
                entry["image"] = picture(r["data"], thumb=2400)
        validated.append(entry)
    if ai and ops and not (condition or fill or column or appending):
        # Only after checking every target, duplicate and original value. Replacing
        # unchanged text can discard rich text runs and creates misleading review rows.
        validated = [
            item
            for item in validated
            if not (isinstance(item["value"], str) and item["value"] == starts[item["target"]])
        ]
        check(validated, "Keine inhaltliche Änderung erkannt", 422)
        ops = validated
    try:
        data_ops = validated
        if theme:
            style = {"op": "design", "target": "@design", "value": theme}
            if scope:
                style["scope"] = scope
            ops = [*ops, style]
            validated = [*validated, style]
        if table and data_ops and all(op.get("op", "set") in ("set", "appendRow") for op in data_ops):
            from .chat_files import table_position
            from .sheets import edit_book

            last = max((table_position(table, op["target"]) or 0) for op in data_ops)
            grow = appending or not table.get("calculation")
            extension = (table["sheet"], last) if grow and table["start"] <= last <= table["end"] else None
            raw = edit_book(row["data"], validated, extend=extension, table=table)
        else:
            raw = change(row["data"], f["meta"]["ext"], opts, validated)
        result = view(raw, f)
        if result["type"] == "pdf":
            # Existing PDF operations keep page identity (rotation and annotation only).
            entries = decode(row["anchors"])
            apply_ocr(original, entries)
            apply_ocr(result, entries)
        validate(row["data"], raw, f["meta"]["ext"], original, result, ops)
        changes = diff(original, result, ops)
    except HTTPException:
        raise
    except Exception:  # noqa: BLE001 - contain third-party parser errors without exposing user data
        raise HTTPException(422, "Änderung konnte nicht sicher angewendet werden") from None
    check(changes or original != result, "Keine inhaltliche Änderung erkannt", 422)
    if normalized is not None:
        normalized.extend(ops)
    return raw, result, changes


def result_view(raw, result, changes, base):
    return {"base": base, "view": public_view(result), "changes": changes, "hash": digest(raw)}


@router.post("/files/{oid}/preview")
def preview_changes(oid: str, body: dict, p: User):
    raw, result, changes = prepare(
        p, oid, body["base"], body["changes"], copying=body.get("asCopy") is True
    )
    with db() as c:
        require(c, current(c, p.session), oid, "file", "edit")
    return result_view(raw, result, changes, body["base"])


@router.post("/files/{oid}/merge")
def merge(oid: str, body: dict, p: User):
    with db() as c:
        user = current(c, p.session)
        user.need("office")
        base = body.get("base")
        check(type(base) is int, "Basisversion angeben", 422)
        f, row = read(c, user, oid, base, "edit")
        return document_merge.comparison(c, user, f, row, body)


@router.post("/files/{oid}/commit")
def commit(oid: str, body: dict, p: User):
    base = body["base"]
    ops = body.get("changes")
    copying = body.get("asCopy") is True
    snapshot = None
    if body.get("proposal") is not None:
        check(body.get("decision") is True, "Vorschlag ausdrücklich bestätigen", 428)
        snapshot, proposed, _ = review.plan(p, body["proposal"], oid=oid, base=base, corrections=ops)
    raw, result, changes = prepare(p, oid, base, ops, copying=copying)
    check(
        not result["warnings"] or body.get("ack") is True,
        "Formathinweise vor dem Speichern bestätigen",
        428,
    )
    with db(True) as c:
        user = current(c, p.session)
        user.need("office")
        f = require(c, user, oid, "file", "edit")
        if snapshot:
            # Reject a changed version, rejection, revocation or concurrent
            # acceptance even when the requested output is a separate copy.
            review.verify(c, user, snapshot)
        tag = body.get("_ifMatch")
        row = c.one("SELECT data FROM drafts WHERE owner=? AND slot=?", p.id, "edit:" + oid)
        saved = decode(row["data"]) if row else {}
        same_draft = saved.get("_etag") == tag and (not row or saved.get("base") == base)
        # A copy also resolves the underlying AI proposal. It must not strand
        # a newer selection saved against that same proposal in another tab.
        same_proposal = snapshot and saved.get("proposal") == snapshot["id"]
        if same_proposal or (not copying and ("_ifMatch" in body or (snapshot and row))):
            check(
                same_draft and (not snapshot or not row or saved.get("proposal") == snapshot["id"]),
                "Entwurf in einem anderen Fenster geändert · neu laden oder separate Kopie anlegen",
                409,
            )
        target = None
        if copying:
            user.need("export")
            user.need("upload")
            require(c, user, oid, "file", "download")
            check(
                body.get("decision") is True and "project" in body and f["project"] == body["project"],
                "Zielbereich der Kopie erneut bestätigen",
                428,
            )
            ext = f["meta"]["ext"]
            name = f["name"].rsplit(".", 1)[0][:155] + " · Kopie v" + str(base) + "." + ext
            target = make(
                c,
                user,
                "file",
                name,
                {"ext": ext, "options": f["meta"].get("options", {}), "mime": f["meta"]["mime"]},
                f["project"],
                policy_local(c, f),
                bool(f["expires"]),
            )
            if f["expires"]:
                c.run("UPDATE resources SET expires=? WHERE id=?", f["expires"], target["id"])
        if snapshot:
            check(
                c.run(
                    "UPDATE edits SET state='accepted',updated=? WHERE id=? AND owner=? AND state='pending'",
                    now(),
                    snapshot["id"],
                    user.id,
                ),
                "Vorschlag erledigt oder überholt",
                409,
            )
            c.run(
                """UPDATE messages SET meta=json_set(meta,'$.proposalState',?,'$.acceptedRev',?,
                     '$.acceptedTargets',?,'$.proposedTargets',?),seq=seq+1
                  WHERE owner=? AND json_extract(meta,'$.proposal')=?""",
                "copied" if copying else "accepted",
                1 if copying else base + 1,
                len(ops),
                len(proposed),
                p.id,
                snapshot["id"],
            )
        note = ", ".join(
            dict.fromkeys(
                ("Formatierung " + op.get("scope", "")).rstrip()
                if op.get("op") == "design"
                else op["target"]
                for op in ops
            )
        )
        if result["type"] == "pdf":
            current_page_data = c.one("SELECT anchors FROM versions WHERE object=? AND rev=?", oid, base)
            apply_ocr(result, decode(current_page_data["anchors"]))
        if ops[-1].get("op") == "design" and not ops[-1].get("scope"):
            (target or f)["meta"]["officeTheme"] = ops[-1]["value"]
        out = store(
            c,
            user,
            target or f,
            raw,
            result,
            note,
            None if copying else base,
            origin="copy" if copying else None,
            values_only=document_merge.values_only(ops),
        )
        if (
            same_draft
            and saved.get("proposal") == body.get("proposal")
            and (snapshot or saved.get("changes") == ops)
        ):
            c.run("DELETE FROM drafts WHERE owner=? AND slot=?", p.id, "edit:" + oid)
        return {"file": out, "changes": changes, "view": public_view(result), "rev": out["rev"]}


async def ai_draft(p, ref, text, guard, fill=None, *, design=None):
    try:
        clean = re.sub(
            r"^" + chr(96) * 3 + r"(?:json)?\s*|\s*" + chr(96) * 3 + r"$",
            "",
            text.strip(),
            flags=re.IGNORECASE,
        )
        decoded = json.loads(clean)
        if design and design["only"]:
            ops = []
        elif fill:
            from .chat_files import fill_operations

            check(isinstance(decoded, dict) and set(decoded) == {"rows"}, "Ungültige Tabellendaten", 422)
            ops = fill_operations(fill, decoded["rows"])
        else:
            check(
                isinstance(decoded, dict) and set(decoded) == {"changes"},
                "KI-Ausgabe ist keine Änderungsliste",
                422,
            )
            ops = decoded["changes"]
        if design:
            from .office_followup import with_design

            ops = with_design(decoded, ops, design)
    except (ValueError, TypeError):
        raise HTTPException(422, "Modell lieferte keinen gültigen Änderungsvorschlag") from None
    accepted = []
    await run_in_threadpool(
        prepare,
        p,
        ref["id"],
        ref["rev"],
        ops,
        ref.get("anchor", ""),
        True,
        fill=fill,
        column=ref.get("addColumn"),
        normalized=accepted,
        allow_design=bool(design),
        condition=design if design and "condition" in design else None,
    )
    guard()
    with db(True) as c:
        f = require(c, current(c, p.session), ref["id"], "file", "edit")
        check(f["rev"] == ref["rev"], "Die Basisversion hat sich geändert", 409)
        key = ident()
        c.run(
            "INSERT INTO edits VALUES(?,?,?,?,?,'pending',?)",
            key,
            f["id"],
            p.id,
            f["rev"],
            encode(accepted),
            now(),
        )
        return key


@router.get("/edits/{eid}")
def proposal(eid: str, p: User):
    draft, ops, groups = review.plan(p, eid)
    with db() as c:
        review.verify(c, current(c, p.session), draft)
    return {**draft, "changes": ops, "groups": groups}


@router.delete("/edits/{eid}")
def reject(eid: str, p: User, ifMatch: str | None = None):
    with db(True) as c:
        p = current(c, p.session)
        proposal = c.one("SELECT object FROM edits WHERE owner=? AND id=? AND state='pending'", p.id, eid)
        check(proposal, "Vorschlag nicht verfügbar", 404)
        slot = "edit:" + proposal["object"]
        if ifMatch is not None:
            row = c.one(
                """SELECT data FROM drafts WHERE owner=? AND slot=? AND json_extract(data,'$.proposal')=?""",
                p.id,
                slot,
                eid,
            )
            expected = decode(row["data"]).get("_etag") if row else None
            check(ifMatch == (expected or ""), "Entwurf in einem anderen Fenster geändert · neu laden", 409)
        check(
            c.run("DELETE FROM edits WHERE owner=? AND id=? AND state='pending'", p.id, eid),
            "Vorschlag nicht verfügbar",
            404,
        )
        c.run(
            """DELETE FROM drafts WHERE owner=? AND slot=? AND
                 json_extract(data,'$.proposal')=?""",
            p.id,
            slot,
            eid,
        )
        c.run(
            """UPDATE messages SET meta=json_set(meta,'$.proposalState','rejected'),seq=seq+1
                  WHERE owner=? AND json_extract(meta,'$.proposal')=?""",
            p.id,
            eid,
        )
    return {"ok": True}
