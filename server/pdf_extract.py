"""Read-only, version-bound selection from accepted PDF files."""

from __future__ import annotations

import csv
import math
import re
from base64 import b64encode
from io import BytesIO
from itertools import pairwise
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field
from pypdf import PdfReader, PdfWriter

from .db import check, decode, digest, encode
from .fileguard import inspect
from .formats import _pdf_lock, pdf_content, pdf_rectangle, render
from .office_generation import MARKUP, UNSAFE, Block, _pdf

MAX_CHARS = 120_000
BIG = "Auszug zu groß · weniger Seiten wählen"


class PdfSelection(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)
    rev: int = Field(ge=1, lt=2**53)
    pages: list[int] = Field(min_length=1, max_length=30)
    mode: Literal["pages", "text", "tables"]
    format: Literal["preview", "pdf", "txt", "xlsx"] = "preview"
    rect: list[float] | None = Field(default=None, min_length=4, max_length=4)
    ifMatch: str | None = Field(default=None, pattern="^[a-f0-9]{64}$")


def revision(row):
    # Local OCR can update the text layer without changing the PDF revision.
    return digest(encode([row["object"], row["rev"], row["hash"], digest(row["anchors"])]))


def area_text(raw, page, number, rect):
    import pypdfium2 as pdf

    coords = pdf_rectangle(page, rect)
    with _pdf_lock, pdf.PdfDocument(raw) as document:
        item = document[number - 1]
        try:
            textpage = item.get_textpage()
            try:
                return textpage.get_text_bounded(*coords).replace("\r", "").strip()
            finally:
                textpage.close()
        finally:
            item.close()


def separated(line):
    line = line.strip()
    if not line:
        return None
    sep = next((x for x in ("\t", "|", ";") if x in line), None)
    try:
        cols = (
            next(
                csv.reader([line.strip("|") if sep == "|" else line], delimiter=sep, skipinitialspace=True)
            )
            if sep
            else re.split(r" {2,}", line)
        )
    except csv.Error:
        return None
    if 2 <= len(cols) <= 16 and sum(bool(s.strip()) for s in cols) >= 2:
        return [s.strip() for s in cols]
    return None


def groups(rows):
    """Retain consecutive records with stable structure, never infer missing values."""
    out = []
    current = []
    for row in [*rows, None]:
        if not row or current and len(row) != len(current[-1]):
            if len(current) >= 2:
                check(len(current) <= 500 and max(len(c) for r in current for c in r) <= 1000, BIG, 413)
                out.append(current)
            current = []
        if row:
            current.append(row)
    return out


def table_blocks(page, text, ocr):
    # Extract actual positioned text runs before considering delimited / OCR lines.
    positions = []

    def visit(raw, cm, tm, _font, _size):
        if not raw.strip() or abs(cm[1]) > 0.01 or abs(cm[2]) > 0.01:
            return
        value = UNSAFE.sub("", raw).strip()
        if not value or "\n" in value or "\r" in value:
            return
        x = tm[4] * cm[0] + tm[5] * cm[2] + cm[4]
        y = tm[4] * cm[1] + tm[5] * cm[3] + cm[5]
        if math.isfinite(x) and math.isfinite(y):
            positions.append((y, x, value))
            check(len(positions) <= 12000, BIG, 413)

    page.extract_text(visitor_text=visit)
    rows = []
    for y, x, cell in sorted(positions, reverse=True):
        if not rows or rows[-1][0] - y > 2:
            rows.append((y, []))
        rows[-1][1].append((x, cell))
    lines = []
    for _, cells in rows:
        cells.sort()
        if 2 <= len(cells) <= 16 and all(b[0] - a[0] >= 12 for a, b in pairwise(cells)):
            lines.append([cell for _, cell in cells])
        else:
            lines.append(separated(cells[0][1]) if len(cells) == 1 else None)
    native = groups(lines)
    if native and not ocr:
        return native
    # OCR does not supply geometric cells. Only keep explicit separators or
    # visible column gaps. The UI labels every candidate for manual review.
    for block in groups([separated(line) for line in text.splitlines()]):
        if block not in native:
            native.append(block)
    return native


def subset(doc, selected):
    """Copy only static page content. Exclude navigation and action references."""
    writer = PdfWriter()
    for number in selected:
        page = doc.pages[number - 1]
        writer.add_page(
            page, excluded_keys=("/Annots", "/AA", "/B", "/PieceInfo", "/Metadata", "/StructParents")
        )
    output = BytesIO()
    writer.write(output)
    raw = output.getvalue()
    parsed = render(raw, "pdf")
    check(len(parsed["pages"]) == len(selected), "Seitenzahl im Auszug prüfen", 409)
    for result, number in zip(parsed["pages"], selected, strict=True):
        original = doc.pages[number - 1]
        check(
            result["rotation"] == original.rotation % 360 and result["text"] == original.extract_text(),
            "Seitenauszug unvollständig",
            409,
        )
    return raw


def thumbnails(raw, pages):
    """Render the static copy, so omitted interactive overlays aren't shown."""
    import pypdfium2 as pdf

    with _pdf_lock, pdf.PdfDocument(raw) as document:
        for i, item in enumerate(pages):
            page = document[i]
            try:
                w, h = page.get_size()
                check(0 < w <= 100_000 and 0 < h <= 100_000, "Seitenformat prüfen", 413)
                bitmap = page.render(scale=min(4, 256 / max(w, h)), draw_annots=False)
                try:
                    out = BytesIO()
                    bitmap.to_pil().save(out, "PNG")
                    item["thumbnail"] = b64encode(out.getvalue()).decode("ascii")
                finally:
                    bitmap.close()
            finally:
                page.close()


def table_file(pages):
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    book = Workbook()
    book.remove(book.active)
    for page in pages:
        for i, block in enumerate(page.get("tables", []), 1):
            sheet = book.create_sheet(f"Seite {page['page']} · {i}" + (" · OCR" if page["ocr"] else ""))
            sheet.freeze_panes = "A2"
            sheet.sheet_view.showGridLines = False
            for col in range(len(block[0])):
                sheet.column_dimensions[get_column_letter(col + 1)].width = min(
                    60, max(16, max(len(r[col]) for r in block) + 4)
                )
            for no, row in enumerate(block, 1):
                for col, value in enumerate(row, 1):
                    cell = sheet.cell(no, col, value)
                    cell.data_type = "s"  # Source data is literal, including leading '=' and zeros.
                    cell.font = Font(
                        name="Calibri", size=11, bold=no == 1, color="FFFFFF" if no == 1 else "22364C"
                    )
                    cell.fill = PatternFill(
                        "solid", fgColor="106A65" if no == 1 else "FFFFFF" if no % 2 else "EDF5F5"
                    )
                    cell.alignment = Alignment(wrap_text=True, vertical="center")
                sheet.row_dimensions[no].height = max(
                    23, min(180, max(len(v) for v in row) // 42 * 17 + 23)
                )
            sheet.auto_filter.ref = sheet.dimensions
    stream = BytesIO()
    book.save(stream)
    raw = stream.getvalue()
    parsed = render(raw, "xlsx")
    check(len(parsed["sheets"]) == len(book.worksheets), "Tabellenexport unvollständig", 409)
    return raw


def report(selection):
    blocks = []
    for page in selection["pages"]:
        label = f"Seite {page['page']}"
        if page["ocr"]:
            label += " · OCR, am Original prüfen"
        elif page["scan"]:
            label += " · Scan nicht ausgewertet"
        if selection["partial"]:
            label += " · Markierter Bereich"
        blocks.append(Block("heading", label))
        if "text" in page:
            lines = page["text"].splitlines() or ["Kein lesbarer Seitentext."]
            # A document is literal data. Preserve Markdown-like identifiers.
            blocks.extend(
                Block("code" if MARKUP.search(line) else "body", line) for line in lines if line.strip()
            )
        elif not page.get("tables"):
            blocks.append(Block("body", "Keine Tabelle mit erkennbaren Spalten."))
        else:
            blocks.extend(Block("table", rows=rows) for rows in page["tables"])
    check(len(blocks) <= 3000, BIG, 413)
    raw = _pdf(selection["title"], blocks)
    parsed = render(raw, "pdf")
    check(parsed["anchors"], "Keine lesbaren Auszüge im PDF", 409)
    return raw


def extract(row, body):
    """Return a reviewable selection or its deterministic export. No database writes."""
    formats = {"pages": {"pdf"}, "text": {"pdf", "txt"}, "tables": {"pdf", "xlsx"}}
    check(body.format == "preview" or body.format in formats[body.mode], "Ausgabeformat prüfen", 422)
    check(
        body.pages == sorted(set(body.pages)) and min(body.pages) > 0 and max(body.pages) <= 400,
        "Seiten aufsteigend ohne Wiederholung auswählen",
        422,
    )
    check(
        not body.rect or body.mode == "text" and len(body.pages) == 1,
        "Bereich nur für Text einer Seite",
        422,
    )
    raw = row["data"]
    inspect(raw, "pdf")
    doc = PdfReader(BytesIO(raw))
    check(not doc.is_encrypted, "PDF geschützt", 422)
    check(max(body.pages) <= len(doc.pages), "Ausgewählte Seite fehlt", 422)
    anchors = {a["anchor"]: a for a in decode(row["anchors"])}
    results = []
    chars = 0
    count = 0
    for number in body.pages:
        page = doc.pages[number - 1]
        anchor = anchors.get("PDF" + str(number), {})
        ocr = bool(anchor.get("ocr"))
        entry = {"page": number, "ocr": ocr, "scan": not ocr and pdf_content(page)[1]}
        results.append(entry)
        if body.mode == "pages":
            continue
        if body.rect:
            check(not ocr, "Für OCR liegt kein genauer Textbereich vor · ganze Seite wählen", 422)
            value = area_text(raw, page, number, body.rect)
        else:
            value = anchor.get("text", "").strip()
        value = UNSAFE.sub("", value)
        chars += len(value)
        check(chars <= MAX_CHARS, BIG, 413)
        if body.mode == "text":
            entry["text"] = value
            count += bool(value)
        else:
            entry["tables"] = table_blocks(page, value, ocr)
            count += len(entry["tables"])
            check(count <= 30, BIG, 413)
    title = {"pages": "Seitenauswahl", "text": "Textauszug", "tables": "Tabellenauszug"}[
        body.mode
    ] + f" · v{body.rev}"
    result = {
        "title": title,
        "pages": results,
        "count": len(body.pages) if body.mode == "pages" else count,
        "partial": bool(body.rect),
    }
    if body.mode != "pages":
        try:
            encode(results).encode("cp1252")
        except UnicodeEncodeError:
            result["fontWarning"] = True
    result["proof"] = digest(encode([revision(row), body.mode, body.pages, body.rect, result]))
    if body.format == "preview":
        if body.mode == "pages":
            thumbnails(subset(doc, body.pages), results)
        return result
    check(
        body.ifMatch and body.ifMatch == result["proof"],
        "Auswahl oder Texterkennung geändert · Auszug erneut prüfen",
        409,
    )
    check(result["count"], "Kein lesbarer Inhalt in der Auswahl", 422)
    if body.mode == "pages":
        return subset(doc, body.pages)
    if body.format == "txt":
        return "\n\n".join(
            f"Seite {p['page']}" + (" · OCR" if p["ocr"] else "") + "\n" + p["text"] for p in results
        ).encode()
    if body.format == "xlsx":
        return table_file(results)
    return report(result)


def safe_extract(row, body):
    try:
        return extract(row, body)
    except HTTPException:
        raise
    except Exception:  # noqa: BLE001 - prevent exposing parser details or document text
        raise HTTPException(422, "PDF-Auszug nicht möglich · Auswahl und Format prüfen") from None
