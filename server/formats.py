from __future__ import annotations

import math
import os
import re
import socket
import textwrap
import threading
from io import BytesIO
from pathlib import Path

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


def pdf_box(page):
    """Visible page in PDF user space, including nonzero origins and cropping."""
    media, crop = page.mediabox, page.cropbox
    left = max(float(media.left), float(crop.left))
    right = min(float(media.right), float(crop.right))
    bottom = max(float(media.bottom), float(crop.bottom))
    top = min(float(media.top), float(crop.top))
    check(
        all(math.isfinite(x) for x in (left, right, bottom, top)) and left < right and bottom < top,
        "Ungültiger PDF-Seitenbereich",
        422,
    )
    return left, bottom, right - left, top - bottom


def pdf_rectangle(page, rect):
    """Map the displayed top-left rectangle to the page's unrotated user space."""
    check(
        isinstance(rect, list)
        and len(rect) == 4
        and all(type(n) in (int, float) and 0 <= n <= 1 for n in rect),
        "Markierung prüfen",
        422,
    )
    x, y, width, height = rect
    check(
        width > 0 and height > 0 and x + width <= 1.000001 and y + height <= 1.000001,
        "Markierung prüfen",
        422,
    )
    angle = page.rotation % 360
    check(angle in (0, 90, 180, 270), "Drehung der Seite prüfen", 422)
    left, bottom, w, h = pdf_box(page)

    def point(u, v):
        a, b = {0: (u, 1 - v), 90: (v, u), 180: (1 - u, v), 270: (1 - v, 1 - u)}[angle]
        return left + w * a, bottom + h * b

    a, b = point(x, y)
    c, d = point(min(1, x + width), min(1, y + height))
    return min(a, c), min(b, d), max(a, c), max(b, d)


def pdf_annotations(page):
    """Only plain notes and visible highlights, never actions or embedded data."""
    annots = page.get("/Annots")
    if not annots:
        return []
    records = []
    for ref in annots.get_object()[:500]:
        annotation = ref.get_object()
        if not isinstance(annotation, dict):
            continue
        kind = annotation.get("/Subtype")
        if kind in ("/Text", "/Highlight"):
            records.append(
                {
                    "kind": "note" if kind == "/Text" else "highlight",
                    "text": str(annotation.get("/Contents") or "")[:4000],
                }
            )
    return records


def pdf_content(page):
    _, _, width, height = pdf_box(page)
    coverage = {}

    def image_area(operator, args, cm, _tm):
        if operator in (b"Do", b"INLINE IMAGE"):
            name = str(args[0]) if operator == b"Do" and args else "INLINE IMAGE"
            area = abs(cm[0] * cm[3] - cm[1] * cm[2]) / (width * height)
            coverage[name] = max(area, coverage.get(name, 0))

    content = page.extract_text(visitor_operand_before=image_area) or ""
    check(len(content) < 500000, "PDF-Seite zu groß", 413)
    return content, possible_scan(page, content, coverage), width, height


class ImportPDF(PdfReader):
    """Reject protected uploads before pypdf can try a default empty password."""

    def _handle_encryption(self, password):
        raise HTTPException(422, "PDF geschützt · kein Import. Kurzansicht mit eigenem Passwort möglich.")


def render_pdf(raw):
    doc = ImportPDF(BytesIO(raw))
    check(not doc.is_encrypted, "PDF geschützt · kein Import", 422)
    check(0 < len(doc.pages) <= 400, "PDF zu groß oder leer", 413)
    pages = []
    annotation_bytes = 0
    text_size = 0
    for i, page in enumerate(doc.pages, 1):
        content, scan, width, height = pdf_content(page)
        text_size += len(content)
        check(text_size <= 6_000_000, "Zu viel Text im Dokument", 413)
        annotations = pdf_annotations(page)
        annotation_bytes += sum(32 + len(a["text"].encode()) for a in annotations)
        check(annotation_bytes <= 2_000_000, "Zu viele PDF-Kommentare", 413)
        angle = page.rotation % 360
        pages.append(
            {
                "page": i,
                "text": content,
                "width": height if angle in (90, 270) else width,
                "height": width if angle in (90, 270) else height,
                "rotation": angle,
                "scan": scan,
                "mixed": bool(scan and content.strip()),
                "annotations": annotations,
            }
        )
    return apply_ocr({"type": "pdf", "pages": pages, "warnings": []}, ())


def page_image(raw, page, scale=1.35, *, annotations=True):
    import pypdfium2 as pdf

    with _pdf_lock, pdf.PdfDocument(raw) as doc:
        check(1 <= page <= len(doc), "Seite fehlt", 404)
        item = doc[page - 1]
        width, height = item.get_size()
        check(0 < width * height * scale**2 < 24000000, "Seitenformat zu groß", 413)
        try:
            bitmap = item.render(scale=scale, draw_annots=annotations)
            fh = BytesIO()
            try:
                bitmap.to_pil().save(fh, "PNG")
            finally:
                bitmap.close()
        finally:
            item.close()
        return fh.getvalue()


def edit_pdf(raw, ops):
    w = PdfWriter(clone_from=BytesIO(raw))
    for op in ops:
        check(re.fullmatch(r"PDF[1-9]\d{0,2}", op["target"]), "PDF-Seite prüfen", 422)
        page = int(op["target"].removeprefix("PDF")) - 1
        check(0 <= page < len(w.pages), "Seite prüfen", 422)
        if op["op"] == "rotate":
            check(
                type(op.get("value", 90)) is int and op.get("value", 90) == 90,
                "Nur Drehungen um 90° möglich",
                422,
            )
            w.pages[page].rotate(90)
        elif op["op"] in ("note", "highlight"):
            p = w.pages[page]
            a, b, c, d = pdf_rectangle(p, op.get("rect", [0.05, 0.05, 0.35, 0.04]))
            notes = p.get("/Annots")
            check(not notes or len(notes.get_object()) < 500, "Zu viele Anmerkungen auf einer Seite", 413)
            if op["op"] == "note":
                check(
                    isinstance(op.get("value"), str) and op["value"].strip() and len(op["value"]) <= 4000,
                    "Kommentar muss 1 bis 4.000 Zeichen enthalten",
                    422,
                )
                annotation = Text(rect=(a, b, c, d), text=op["value"])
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


def decode_text(raw, opts):
    encoding = opts.get("encoding", "utf-8-sig")
    check(encoding in ("utf-8", "utf-8-sig", "cp1252", "iso-8859-1"), "Zeichensatz prüfen", 422)
    if encoding in ("utf-8", "utf-8-sig"):
        encoding = "utf-8-sig" if raw.startswith(b"\xef\xbb\xbf") else "utf-8"
    return raw.decode(encoding), encoding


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
        text, _ = decode_text(raw, opts)
        return {
            "type": "text",
            "text": text,
            "anchors": [
                {"anchor": f"L{i}", "text": line, "raw": line}
                for i, line in enumerate(re.split(r"\r\n|\r|\n", text), 1)
                if line.strip()
            ],
            "warnings": [],
        }
    if ext in CONVERT:
        return {
            "type": "conversion",
            "target": CONVERT[ext],
            "readonly": True,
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
    return render_inspected(raw, ext, opts, inspect(raw, ext))


def render_inspected(raw, ext, opts, warnings):
    """Render the same immutable bytes immediately after fileguard.inspect."""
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
        text, encoding = decode_text(raw, opts)
        for op in ops:
            if op["target"] == "text":
                check(isinstance(op["value"], str), "Text erforderlich", 422)
                text = op["value"]
            else:
                check(re.fullmatch(r"L[1-9]\d{0,7}", op["target"]), "Zeilenangabe prüfen", 422)
                lines = re.split(r"(\r\n|\r|\n)", text)
                idx = 2 * (int(op["target"][1:]) - 1)
                check(0 <= idx < len(lines), "Zeile fehlt", 422)
                ending = lines[idx + 1] if idx + 1 < len(lines) else lines[1] if len(lines) > 1 else "\n"
                lines[idx] = re.sub(r"\r\n|\r|\n", ending, str(op["value"]))
                text = "".join(lines)
        return text.encode(encoding)
    raise HTTPException(422, "Keine bearbeitbare Datei")


def validate(original, updated, ext, before, after, ops):
    check(before["type"] == after["type"], "Dokumenttyp geändert", 422)
    if ext in OFFICE:
        from .office_checks import verify

        verify(original, updated, ext, before, after, ops)
    if ext == "pdf":
        check(len(before["pages"]) == len(after["pages"]), "Seitenzahl verändert", 409)
        for a, b in zip(before["pages"], after["pages"], strict=True):
            changes = [op for op in ops if op["target"] == "PDF" + str(a["page"])]
            rotation = (a["rotation"] + 90 * sum(op["op"] == "rotate" for op in changes)) % 360
            notes = [
                {"kind": op["op"], "text": op["value"] if op["op"] == "note" else ""}
                for op in changes
                if op["op"] != "rotate"
            ]
            check(
                b["rotation"] == rotation
                and a["text"] == b["text"]
                and b["annotations"] == a["annotations"] + notes,
                "Seiteninhalt oder Anmerkung konnte nicht bestätigt werden",
                409,
            )
