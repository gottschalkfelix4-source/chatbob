from __future__ import annotations

import os
import re
import socket
import textwrap
import threading
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

from fastapi import HTTPException
from pypdf import PdfReader, PdfWriter
from pypdf.annotations import Highlight, Text
from pypdf.generic import ArrayObject, FloatObject
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen.canvas import Canvas

from .db import check
from .document_ocr import apply_ocr, possible_scan
from .fileguard import CONVERT, IMAGES, OFFICE, TEXT, inspect
from .office import edit_doc, edit_slides, new_doc, new_slides, render_doc, render_slides
from .sheets import edit_book, edit_csv, new_book, render_book, render_csv

_pdf_lock = threading.Lock()


def bridge(data, ext):
    path = os.getenv("CHATBOB_BRIDGE", "/bridge/office.sock")
    check(
        hasattr(socket, "AF_UNIX") and Path(path).exists(),
        "Office-Dienst nicht verbunden · Docker Compose starten",
        503,
    )
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
            s.settimeout(60)
            s.connect(path)
            s.sendall(f"{ext} {len(data)}\n".encode() + data)
            with s.makefile("rb") as stream:
                n = int(stream.readline(40))
                check(0 <= n <= 48 * 1024 * 1024, "Konvertierung fehlgeschlagen", 422)
                result = stream.read(n)
                check(len(result) == n, "Unvollständige Ausgabe", 502)
                return result
    except (OSError, ValueError):
        raise HTTPException(503, "Konvertierung nicht verfügbar") from None


def render_pdf(raw):
    doc = PdfReader(BytesIO(raw))
    check(not doc.is_encrypted, "PDF geschützt · vor dem Import lokal entsperren", 422)
    check(0 < len(doc.pages) <= 400, "PDF zu groß oder leer", 413)
    pages = []
    for i, page in enumerate(doc.pages, 1):
        content = page.extract_text() or ""
        check(len(content) < 500000, "PDF-Seite zu groß", 413)
        pages.append(
            {
                "page": i,
                "text": content,
                "width": float(page.mediabox.width),
                "height": float(page.mediabox.height),
                "rotation": page.rotation,
                "scan": possible_scan(page, content),
            }
        )
    return apply_ocr({"type": "pdf", "pages": pages, "warnings": []}, ())


def page_image(raw, page, scale=1.35):
    import pypdfium2 as pdf

    with _pdf_lock, pdf.PdfDocument(raw) as doc:
        check(1 <= page <= len(doc), "Seite fehlt", 404)
        item = doc[page - 1]
        width, height = item.get_size()
        check(0 < width * height * scale**2 < 24000000, "Seitenformat zu groß", 413)
        bitmap = item.render(scale=scale, draw_annots=True)
        fh = BytesIO()
        bitmap.to_pil().save(fh, "PNG")
        bitmap.close()
        item.close()
        return fh.getvalue()


def edit_pdf(raw, ops):
    w = PdfWriter(clone_from=BytesIO(raw))
    for op in ops:
        page = int(op["target"].removeprefix("PDF")) - 1
        check(0 <= page < len(w.pages), "Seite prüfen", 422)
        if op["op"] == "rotate":
            w.pages[page].rotate(90)
        elif op["op"] in ("note", "highlight"):
            p = w.pages[page]
            x, y, width, height = op.get("rect", [0.05, 0.05, 0.35, 0.04])
            check(
                0 <= x < 1 and 0 <= y < 1 and 0 < width <= 1 - x + 0.001 and 0 < height <= 1 - y + 0.001,
                "Markierung prüfen",
                422,
            )
            W, H = float(p.mediabox.width), float(p.mediabox.height)
            a, b, c, d = x * W, (1 - y - height) * H, (x + width) * W, (1 - y) * H
            if op["op"] == "note":
                annotation = Text(rect=(a, b, c, d), text=str(op["value"])[:4000])
            else:
                annotation = Highlight(
                    rect=(a, b, c, d),
                    quad_points=ArrayObject([FloatObject(n) for n in (a, d, c, d, a, b, c, b)]),
                    highlight_color="ffcd45",
                )
            w.add_annotation(page_number=page, annotation=annotation)
        else:
            raise HTTPException(422, "PDF-Aktion nicht unterstützt")
    out = BytesIO()
    w.write(out)
    return out.getvalue()


def pdf_result(text, title="Chatbob"):
    fh = BytesIO()
    c = Canvas(fh, pagesize=A4)
    c.setTitle(title[:160])
    c.setFont("Helvetica-Bold", 16)
    c.drawString(46, 786, title[:55])
    y = 746
    for line in text.splitlines():
        for fragment in textwrap.wrap(line, 83) or [""]:
            if y < 50:
                c.showPage()
                y = 790
            c.setFont("Helvetica", 11)
            c.drawString(46, y, fragment)
            for match in re.finditer(r"https?://[^\s)]+", fragment):
                x = 46 + c.stringWidth(fragment[: match.start()], "Helvetica", 11)
                c.linkURL(
                    match.group(),
                    (x, y - 1, x + c.stringWidth(match.group(), "Helvetica", 11), y + 12),
                    relative=0,
                )
            y -= 16
    c.save()
    return fh.getvalue()


def create(ext, title="", text="", example=False):
    if ext == "board":
        from .board import new_board

        return new_board(text)
    if ext == "xlsx":
        if not example and text.strip():
            from .office_generation import build

            return build(ext, f"# {title or 'Tabelle'}\n\n{text}")[1]
        return new_book(example)
    if ext == "docx":
        return new_doc(title, text)
    if ext == "pptx":
        return new_slides(title, text)
    if ext == "pdf":
        return pdf_result(text or " ", title)
    if ext in ("csv", "tsv"):
        return (text or ("A;B\n" if ext == "csv" else "A\tB\n")).encode()
    if ext in TEXT:
        return (text or "\n").encode()
    raise HTTPException(422, "Format nicht unterstützt")


def _view(raw, ext, opts):
    if ext == "board":
        from .board import render_board

        return render_board(raw)
    if ext in ("obj", "stl"):
        from .mesh import render_mesh

        return render_mesh(raw, ext)
    if ext == "xlsx":
        return render_book(raw)
    if ext == "docx":
        return render_doc(raw)
    if ext == "pptx":
        return render_slides(raw)
    if ext == "pdf":
        return render_pdf(raw)
    if ext in ("csv", "tsv"):
        return render_csv(raw, ext, opts)
    if ext in TEXT:
        enc = opts.get("encoding", "utf-8-sig")
        check(enc in ("utf-8", "utf-8-sig", "cp1252", "iso-8859-1"), "Zeichensatz prüfen", 422)
        text = raw.decode(enc)
        return {
            "type": "text",
            "text": text,
            "anchors": [
                {"anchor": f"L{i}", "text": line, "raw": line}
                for i, line in enumerate(text.split("\n"), 1)
                if line.strip()
            ],
            "warnings": [],
        }
    if ext in CONVERT:
        return {
            "type": "conversion",
            "target": CONVERT[ext],
            "anchors": [],
            "warnings": ["Import als separate Kopie. Original bleibt erhalten."],
        }
    from .fileguard import media_type

    return {
        "type": "image"
        if ext in IMAGES
        else "video"
        if media_type(raw, ext).startswith("video/")
        else "audio",
        "anchors": [],
        "warnings": [],
    }


def render(raw, ext, opts=None):
    warnings = inspect(raw, ext)
    try:
        obj = _view(raw, ext, opts or {})
        obj["warnings"] = list(dict.fromkeys([*warnings, *obj["warnings"]]))
        obj["readonly"] = bool(obj.get("readonly")) or any("Leseansicht" in s for s in warnings)
        check(sum(len(a["text"]) for a in obj["anchors"]) <= 6000000, "Zu viel Text im Dokument", 413)
        return obj
    except HTTPException:
        raise
    except Exception:  # noqa: BLE001 - never include private document content from parser errors
        raise HTTPException(
            422, "Datei beschädigt, geschützt oder nicht lesbar · Format und Zeichensatz prüfen"
        ) from None


def change(raw, ext, opts, ops):
    if ext == "board":
        from .board import edit_board

        return edit_board(raw, ops)
    if ext == "xlsx":
        return edit_book(raw, ops)
    if ext == "docx":
        return edit_doc(raw, ops)
    if ext == "pptx":
        return edit_slides(raw, ops)
    if ext == "pdf":
        return edit_pdf(raw, ops)
    if ext in ("csv", "tsv"):
        return edit_csv(raw, ext, opts, ops)
    if ext in TEXT:
        text = raw.decode(opts.get("encoding", "utf-8-sig"))
        for op in ops:
            if op["target"] == "text":
                text = op["value"]
            else:
                lines = text.split("\n")
                idx = int(op["target"][1:]) - 1
                check(0 <= idx < len(lines), "Zeile fehlt", 422)
                lines[idx] = str(op["value"])
                text = "\n".join(lines)
        return text.encode(opts.get("encoding", "utf-8"))
    raise HTTPException(422, "Keine bearbeitbare Datei")


def validate(original, updated, ext, before, after, ops):
    check(before["type"] == after["type"], "Dokumenttyp geändert", 422)
    if ext in OFFICE:
        with ZipFile(BytesIO(original)) as src, ZipFile(BytesIO(updated)) as dest:

            def parts(z):
                return [
                    p
                    for p in z.namelist()
                    if any(
                        k in p
                        for k in (
                            "/media/",
                            "/charts/",
                            "/slideMasters/",
                            "/slideLayouts/",
                            "/theme/",
                            "/pivot",
                        )
                    )
                ]

            check(
                len(parts(src)) <= len(parts(dest)),
                "Medien oder Office-Objekte gingen verloren · Speichern abgebrochen",
                409,
            )
    if ext == "xlsx":
        check(
            all(
                a["name"] == b["name"] and len(a["charts"]) <= len(b["charts"])
                for a, b in zip(before["sheets"], after["sheets"])
            ),
            "Blatt oder Diagramm fehlt",
            409,
        )
        direct = {o["target"] for o in ops if o.get("op", "set") == "set"}
        for s, t in zip(before["sheets"], after["sheets"]):
            for coord, cell in s["cells"].items():
                if cell["type"] == "f" and s["name"] + "!" + coord not in direct:
                    check(t["cells"].get(coord, {}).get("raw") == cell["raw"], "Formelbezug verändert", 409)
    if ext == "pptx":
        check(
            before["width"] == after["width"] and before["height"] == after["height"],
            "Foliengröße verändert",
            409,
        )
        check({s["id"] for s in before["slides"]} <= {s["id"] for s in after["slides"]}, "Folie fehlt", 409)
    if ext == "pdf":
        check(len(before["pages"]) == len(after["pages"]), "Seitenzahl verändert", 409)
    if ext == "docx":
        check(len(before["blocks"]) <= len(after["blocks"]), "Absätze gingen verloren", 409)
