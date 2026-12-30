"""Turn answer text into native, editable files. No model-supplied code, URLs or templates run."""

from __future__ import annotations

import csv
import math
import re
import textwrap
import unicodedata
from dataclasses import dataclass
from datetime import datetime
from html import escape
from io import BytesIO

from fastapi import HTTPException

from . import calculated_sheet
from .db import check

INK = "173650"
TEAL = "106A65"
MUTED = "4D667B"
SOFT = "EBF4F4"
DEFAULT = {"docx": "Dokument", "xlsx": "Arbeitsmappe", "pdf": "Bericht", "pptx": "Präsentation"}
UNSAFE = re.compile(
    r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ud800-\udfff\ufffe\uffff\ufeff]"
)
MARKUP = re.compile(r"\*\*([^*\n]{1,500})\*\*|__([^_\n]{1,500})__|" + "\\x60([^\\x60\\n]{1,500})\\x60")
BIG = "Dokument zu groß. Bitte in kürzere Abschnitte aufteilen."


@dataclass(frozen=True)
class Template:
    count: int
    customer: bool
    english: bool
    include_data: bool

    @property
    def fields(self):
        if self.customer:
            if self.english:
                return ["Customer ID", "Company", "Contact", "Phone", "Email", "Address", "Status", "Notes"]
            return [
                "Kundennr.",
                "Firma",
                "Kontaktperson",
                "Telefon",
                "E-Mail",
                "Anschrift",
                "Status",
                "Notizen",
            ]
        return ["Name", "Date", "Notes"] if self.english else ["Bezeichnung", "Datum", "Notizen"]


def _template(request):
    q = " ".join(request.casefold().split())
    if not re.search(
        r"\b(?:\w*vorlagen?|templates?|blanko\w*|vordruck|zum (?:ausfüllen|eintragen)|leere[ns]? (?:excel\w*|tabelle)|blank spreadsheet)\b",
        q,
    ):
        return None
    if re.search(r"\b(?:keine|ohne|not a|no|without a) (?:\w*vorlage|template)\b", q):
        return None
    match = re.search(
        r"\b(\d+) *(?:(?:leere|freie|weitere|zusätzliche|empty|blank) )?(?:(?:eingabe|daten)?zeilen?|rows?|kunden|customers|plätze)\b",
        q,
    )
    if match:
        check(len(match[1]) <= 5 and int(match[1]) <= 5000, BIG, 413)
    include = bool(
        re.search(
            r"\b(?:beispiel(?:e|en|daten|zeilen?|kunden|einträge|datensätze)?|musterdaten|testdaten|sample (?:data|rows?|customers?)|examples?|dummy data|meine[nr]? daten|folgenden daten|my data)\b",
            q,
        )
    ) and not re.search(
        r"\b(?:ohne|kein\w*|no|without) (?:\w+ )?(?:beispiel\w*|musterdaten|testdaten|sample\w*|examples?|dummy data)\b",
        q,
    )
    return Template(
        int(match[1]) if match else 30,
        bool(re.search(r"\b(?:kunden\w*|customers?|clients?)\b", q)),
        bool(re.search(r"\b(?:template|blank spreadsheet|customers?|clients?)\b", q) and "kunden" not in q),
        include,
    )


def instruction(ext: str, request: str = "") -> str:
    check(ext in DEFAULT, "Dokumentformat nicht unterstützt", 422)
    purpose = {
        "docx": "Nutze ## und ### für Abschnitte, kurze Absätze, Listen und bei Bedarf Markdown-Tabellen.",
        "pdf": "Gliedere mit ## und ###, kurzen Absätzen, Listen und schmalen Markdown-Tabellen.",
        "xlsx": "Gib je Blatt eine ## Überschrift und eine Markdown-Tabelle mit eindeutigen Spaltennamen aus. Pro Zeile ein Datensatz. Zahlen als 1234,56, Daten als JJJJ-MM-TT, Prozent mit %, Geld mit Währung. Kennungen mit führenden Nullen beibehalten. Keine Formeln.",
        "pptx": "Trenne Folien mit einer eigenen Zeile ---. Jede Folie beginnt mit ## und kurzem Titel. Dann 3 bis 5 konkrete Stichpunkte oder eine kleine Markdown-Tabelle. Die erste Zeile # ist der Titel der Präsentation.",
    }
    if ext == "xlsx" and (template := _template(request)):
        purpose[ext] = (
            "Excel-Vorlage mit ## Abschnitt und je einer Markdown-Tabelle mit eindeutigen Spaltennamen und Trennzeile. "
            + (
                "Nur ausdrücklich gewünschte Datensätze ergänzen. "
                if template.include_data
                else "Nur Tabellenkopf, keine Daten oder Beispielzeilen. "
            )
            + f"Die Datei ergänzt automatisch {template.count} leere Eingabezeilen. Keine Formeln."
        )
        if template.customer:
            purpose[ext] += (
                " Falls keine Spalten vorgegeben sind, verwende " + ", ".join(template.fields) + "."
            )
    elif ext == "xlsx" and (calculation := calculated_sheet.intent(request)):
        purpose[ext] = calculation.instruction() + " Beende die Antwort direkt nach der letzten Datenzeile."
    return (
        "Schreibe in der Sprache der Anfrage direkt den fertigen Dokumentinhalt in Markdown, beginnend mit # Titel. "
        + purpose[ext]
        + " Kein Vorwort, kein äußerer Codeblock, keine Downloadlinks oder Dateibefehle."
    )


def charts_requested(request: str) -> bool:
    q = " ".join(request.casefold().split())
    return bool(
        re.search(r"\b\w*(?:diagramm\w*|chart[s]?|grafik(?:en)?|graph[s]?|visualisier\w*)\b", q)
    ) and not re.search(
        r"\b(?:ohne|kein\w*|no|without|nicht)\s+(?:\w+ )?\w*(?:diagramm\w*|chart[s]?|grafik(?:en)?|graph[s]?|visualisier\w*)\b",
        q,
    )


def instruction_for(formats: list[str], request: str, *, has_sources: bool = True) -> str:
    """Use one text and one set of verified values for all selected renderers."""
    check(bool(formats) and all(ext in DEFAULT for ext in formats), "Dokumentformat nicht unterstützt", 422)
    if len(set(formats)) == 1:
        result = instruction(formats[0], request)
    else:
        result = (
            "Schreibe in der Sprache der Anfrage genau einen zusammenhängenden Markdown-Text für alle Dateien. "
            "Beginne mit # Titel. Jeder Abschnitt beginnt mit ## und einer kurzen aussagekräftigen Überschrift. "
            "Keine getrennten Fassungen, Dateinamen, Formatüberschriften, Codeblöcke, Downloadlinks oder Dateibefehle. "
            "Die Anwendung verwendet denselben Inhalt für alle Formate."
        )
        if "pptx" in formats:
            result += " Pro Folie ein ## Abschnitt mit 2 bis 4 kurzen Stichpunkten (- ). Nutze die Überschrift für die Kernaussage. "
        if "xlsx" in formats and (template := _template(request)):
            result += f" Für die Vorlage eine Markdown-Tabelle mit Spaltennamen und Trennzeile. {template.count} leere Zeilen werden automatisch ergänzt."
            if not template.include_data:
                result += " Keine Beispieldaten."
            if template.customer:
                result += " Ohne eigene Feldvorgaben verwende " + ", ".join(template.fields) + "."
        elif "xlsx" in formats and (calculation := calculated_sheet.intent(request)):
            result += calculation.instruction()
    if formats == ["xlsx"] and not has_sources:
        # A standalone sheet has no numbered references. Asking a small model
        # for citations or recommendations here can create extra columns or tabs.
        return result + (
            " Gib ausschließlich die angeforderten Datentabellen in Markdown mit Trennzeile aus. "
            "Übernimm die angegebenen Spalten und Zeilen genau. "
            "Keine zusätzlichen Spalten, Quellenangaben oder Erläuterungen erfinden. "
            "Die Anwendung erzeugt gewünschte Diagramme direkt aus der Tabelle. "
            "Gib dafür keinen weiteren Abschnitt aus."
        )
    if "xlsx" in formats or charts_requested(request):
        result += (
            " Erstelle einen eigenen ## Abschnitt für die Markdown-Tabelle mit Trennzeile. "
            "Vergleichsobjekte als eindeutige Namen in der ersten Spalte, je Objekt genau eine Zeile. "
            "Preise und Messwerte rein numerisch ohne Tausendertrennzeichen, Einheiten und Währung nur im Spaltenkopf. "
            "Keine Formeln. Bei vorhandenen Quellen eine separate Spalte Quelle mit den jeweiligen [n] ergänzen."
        )
    result += (
        " Verwende nur belegte Fakten und Zahlen. Fehlende Werte offenlassen und Unsicherheiten benennen. "
        "Verweise auf vorhandene Quellen mit [n]. Keine Quellen oder Werte erfinden. "
        "Gewünschte Empfehlungen im letzten Abschnitt aus dem Vergleich begründen."
    )
    return result


@dataclass
class Block:
    kind: str
    text: str = ""
    rows: list[list[str]] | None = None


def _plain(text):
    return MARKUP.sub(lambda m: next(v for v in m.groups() if v is not None), text)


def _cells(line):
    s = line.strip().removeprefix("|")
    if s.endswith("|") and not s.endswith("\\|"):
        s = s[:-1]
    return [_plain(item.strip().replace("\\|", "|")) for item in re.split(r"(?<!\\)\|", s)]


def _looks_like_prose(line, delim):
    # A model often appends several explanatory bullets containing commas.
    # They are notes, not a second implicit CSV table. Preserve negative
    # numbers and explicitly quoted fields.
    if re.match(r"^\s*(?:[-*+•>]|#{1,6}|\d{1,4}[.)])\s+", line):
        return True
    return (
        delim == ","
        and '"' not in line
        and len(line.split()) >= 7
        and (line.rstrip().endswith((".", "!", "?")) or len(line.split(",", 1)[0].split()) >= 6)
    )


def _table(lines, index, ext, *, calculating=False):
    if index + 1 >= len(lines):
        return None
    line, after = lines[index : index + 2]
    if "|" in line and "|" in after:
        first, second = _cells(line), _cells(after)
        divider = all(re.fullmatch(r":?-+:?", s) for s in second)
        if not divider and not (line.strip().startswith("|") and after.strip().startswith("|")):
            return None
        rows = [first]
        index += 2 if divider else 1
        while index < len(lines) and "|" in lines[index]:
            rows.append(_cells(lines[index]))
            index += 1
    elif ext == "xlsx" and any(d in line and d in after for d in ("\t", ";", ",")):
        delim = next(d for d in ("\t", ";", ",") if d in line and d in after)
        rows = []
        while index < len(lines) and delim in lines[index]:
            if _looks_like_prose(lines[index], delim):
                break
            row = next(
                csv.reader([lines[index]], delimiter=delim, skipinitialspace=True, strict=calculating)
            )
            if rows and len(row) != len(rows[0]):
                if not calculating:
                    break
                # An optional trailing separator must never truncate the
                # remaining records and leave a plausible partial total.
                width = len(rows[0])
                check(
                    len(row) > width and all(not extra.strip() for extra in row[width:]),
                    "Unvollständige oder zusätzliche Spalten in der Rechentabelle.",
                    422,
                )
                row = row[:width]
            rows.append([s.strip() for s in row])
            index += 1
        if len(rows) < 2:
            return None
    else:
        return None
    cols = max(map(len, rows))
    check(
        0 < cols <= 64 and cols * len(rows) <= 20000 and all(len(v) <= 6000 for r in rows for v in r),
        BIG,
        413,
    )
    for row in rows:
        row.extend([""] * (cols - len(row)))
    return Block("table", rows=rows), index


def _parse(ext, text, *, calculating=False):
    check(isinstance(text, str) and text.strip(), "Die Antwort enthält keinen Dokumentinhalt.", 422)
    check(len(text) <= 130000, BIG, 413)
    lines = unicodedata.normalize("NFC", UNSAFE.sub("", text)).strip().splitlines()
    check(len(lines) <= 3500 and all(len(s) <= 16000 for s in lines), BIG, 413)
    if (
        len(lines) > 1
        and re.fullmatch(r"(?:\x60{3}|~~~)(?:markdown|md|text|csv|tsv)?", lines[0].strip(), re.IGNORECASE)
        and lines[-1].strip() in ("\x60" * 3, "~~~")
    ):
        lines = lines[1:-1]
    blocks = []
    i = 0
    fence = None
    while i < len(lines):
        raw = lines[i]
        s = raw.strip()
        i += 1
        if s.startswith(("\x60" * 3, "~~~")) and (fence is None or s.startswith(fence)):
            fence = s[:3] if fence is None else None
            continue
        if fence:
            blocks.append(Block("code", raw.expandtabs(4)))
            continue
        if not s:
            continue
        if m := re.match(r"^(#{1,6})\s+(.+)$", s):
            blocks.append(Block("heading" if len(m[1]) <= 2 else "sub", _plain(m[2].strip())))
        elif re.fullmatch(r"[-=*_]{3,}", s):
            blocks.append(Block("break"))
        elif ext == "xlsx" and re.match(r"^[^|\t;:]{1,70}:\s+", s):
            blocks.append(Block("body", re.sub(r"^[-*+•]\s+", "", s)))
        elif t := _table(lines, i - 1, ext, calculating=calculating):
            table, i = t
            blocks.append(table)
        elif m := re.match(r"^[-*+•]\s+(.+)", s):
            blocks.append(Block("bullet", m[1]))
        elif m := re.match(r"^(\d{1,4}[.)])\s+(.+)", s):
            blocks.append(Block("number", s))
        elif s.startswith("> "):
            blocks.append(Block("quote", s[2:]))
        else:
            blocks.append(Block("body", s))
    check(any(b.kind != "break" and (b.text.strip() or b.rows) for b in blocks), "Leeres Dokument", 422)
    title = DEFAULT[ext]
    if blocks[0].kind == "heading" and len(blocks[0].text) <= 180:
        title = blocks.pop(0).text
    cells = sum(len(b.rows) * len(b.rows[0]) for b in blocks if b.rows)
    check(cells <= (20000 if ext == "xlsx" else 6000) and len(blocks) <= 3000, BIG, 413)
    return title, blocks


def _filename(title, ext):
    stem = re.sub(r"[^\w -]+", " ", unicodedata.normalize("NFKC", title))
    stem = " ".join(stem.split())[:82].strip(" -_")
    if not stem or re.fullmatch(r"(?i)CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9]", stem):
        stem = DEFAULT[ext]
    return stem + "." + ext


def _panels(rows, limit):
    """Repeat the first column on each horizontal continuation."""
    if len(rows[0]) <= limit:
        yield rows
    else:
        for i in range(1, len(rows[0]), limit - 1):
            yield [[r[0], *r[i : i + limit - 1]] for r in rows]


def _word(title, blocks):
    from docx import Document
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Cm, Pt, RGBColor

    from .office import binary

    doc = Document()
    doc.core_properties.author = "Chatbob"
    doc.core_properties.title = title
    sec = doc.sections[0]
    sec.page_width, sec.page_height = Cm(21), Cm(29.7)
    sec.left_margin = sec.right_margin = Cm(2.1)
    sec.top_margin = sec.bottom_margin = Cm(2.0)
    for key, size, color in [
        ("Normal", 11, INK),
        ("Title", 29, INK),
        ("Heading 1", 18, TEAL),
        ("Heading 2", 14, INK),
    ]:
        style = doc.styles[key]
        style.font.name = "Calibri"
        style.font.color.rgb = RGBColor.from_string(color)
        style.font.size = Pt(size)
        style.font.bold = key != "Normal"
        style.paragraph_format.space_after = Pt(7)
        if key == "Normal":
            style.paragraph_format.line_spacing = 1.15
    doc.add_heading(title, 0)

    def rich(p, text):
        at = 0
        for match in MARKUP.finditer(text):
            if match.start() > at:
                p.add_run(text[at : match.start()])
            run = p.add_run(match[1] or match[2] or match[3])
            if match[3]:
                run.font.name = "Consolas"
            else:
                run.bold = True
            at = match.end()
        if at < len(text):
            p.add_run(text[at:])

    for b in blocks:
        if b.kind in ("heading", "sub"):
            doc.add_heading(b.text, 1 if b.kind == "heading" else 2)
        elif b.rows:
            for rows in _panels(b.rows, 7):
                check(len(rows) * len(rows[0]) <= 5000, BIG, 413)
                table = doc.add_table(rows=len(rows), cols=len(rows[0]))
                table.style = "Table Grid"
                table.rows[0]._tr.get_or_add_trPr().append(OxmlElement("w:tblHeader"))
                for i, (row, values) in enumerate(zip(table.rows, rows, strict=True)):
                    for cell, text in zip(row.cells, values, strict=True):
                        sh = OxmlElement("w:shd")
                        sh.set(qn("w:fill"), TEAL if not i else SOFT if i % 2 == 0 else "FFFFFF")
                        cell._tc.get_or_add_tcPr().append(sh)
                        p = cell.paragraphs[0]
                        p.paragraph_format.space_before = p.paragraph_format.space_after = Pt(4)
                        run = p.add_run(text)
                        run.font.size = Pt(10)
                        run.bold = not i
                        if not i:
                            run.font.color.rgb = RGBColor.from_string("FFFFFF")
                doc.add_paragraph().paragraph_format.space_after = Pt(0)
        elif b.kind == "break":
            continue
        elif b.kind == "code":
            p = doc.add_paragraph()
            run = p.add_run(b.text)
            run.font.name = "Consolas"
            run.font.size = Pt(10)
            p.paragraph_format.space_after = Pt(1)
        else:
            style = {"bullet": "List Bullet", "number": "List Number", "quote": "Quote"}.get(
                b.kind, "Normal"
            )
            rich(
                doc.add_paragraph(style=style),
                re.sub(r"^\d+[.)]\s+", "", b.text) if b.kind == "number" else b.text,
            )
    return binary(doc)


def _typed(value, header):
    """Convert unambiguous scalar forms only. Never let a model generate a formula."""
    if not value:
        return None, None
    if len(value) > 64 or re.search(
        r"(?i)\b(id|plz|postleitzahl|zip|telefon|phone|isbn|iban|sku|artikelnummer|code|nr)\b", header
    ):
        return value, None
    if value.lower() in ("true", "false", "wahr", "falsch"):
        return value.lower() in ("true", "wahr"), None
    for fmt, pattern in (("%Y-%m-%d", r"\d{4}-\d\d-\d\d"), ("%d.%m.%Y", r"\d{1,2}\.\d{1,2}\.\d{4}")):
        if re.fullmatch(pattern, value):
            try:
                date = datetime.strptime(value, fmt)
                return (date, "dd.mm.yyyy") if date.year >= 1900 else (value, None)
            except ValueError:
                return value, None
    m = re.fullmatch(
        r"(?i)(€|EUR|CHF|USD|GBP|\$|£|Euro)?\s*([+-]?[0-9][0-9.,\u00a0\u202f ]*)\s*(%|€|EUR|CHF|USD|GBP|\$|£|Euro)?",
        value,
    )
    if not m or (m[1] and m[3]):
        return value, None
    num = m[2].strip()
    if re.match(r"[+-]?0\d", num) or sum(ch.isdigit() for ch in num) > 15:
        return value, None
    num = calculated_sheet.normalize_grouping(num, m[1] or m[3] or header)
    if num is None:
        return value, None
    if re.fullmatch(r"[+-]?\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d+)?", num):
        num = "".join(num.split())
    if re.fullmatch(r"[+-]?\d{1,3}(?:\.\d{3})+,\d+", num):
        num = num.replace(".", "")
    elif re.fullmatch(r"[+-]?\d{1,3}(?:,\d{3})+\.\d+", num):
        num = num.replace(",", "")
    if not re.fullmatch(r"[+-]?\d+(?:[.,]\d+)?", num):
        return value, None
    num = num.replace(",", ".")
    number = float(num) if "." in num else int(num)
    unit = (m[1] or m[3] or "").upper()
    if unit == "%":
        return number / 100, "0.00%"
    if unit:
        return number, '#,##0.00 "' + unit + '"'
    return number, "#,##0.00####" if "." in num else "#,##0"


def _template_blocks(title, blocks, template):
    if title == DEFAULT["xlsx"]:
        if template.customer:
            title = "Customer list" if template.english else "Kundenliste"
        else:
            title = "Template" if template.english else "Vorlage"
    section = "Contacts" if template.english else "Kontakte"
    if not template.customer:
        section = "Entries" if template.english else "Einträge"
    result = []
    for b in blocks:
        if b.kind in ("heading", "sub") and b.text != title:
            section = b.text
        if b.rows:
            headers = b.rows[0]
            if (
                len(headers) == 2
                and headers[0].casefold() in ("feld", "spalte", "column", "field")
                and headers[1].casefold() in ("beschreibung", "description", "beispiel", "example")
            ):
                continue
            rows = [headers]
            if template.include_data:
                rows.extend(row for row in b.rows[1:] if any(row))
            result.extend([Block("heading", section), Block("table", rows=rows)])
    if not result:
        fields = template.fields
        for b in blocks:
            if b.kind not in ("body", "code"):
                continue
            line = re.sub(r"(?i)^(?:spalten|felder|columns|fields):\s*", "", _plain(b.text))
            split = _cells(line) if "|" in line else re.split(r"[\t;,]\s*", line)
            if (
                1 < len(split) <= 64
                and all(0 < len(s) <= 55 for s in split)
                and not line.endswith((".", "!"))
            ):
                fields = split
                break
        result = [Block("heading", section), Block("table", rows=[fields])]
    size = sum((len(b.rows) + template.count + 2) * len(b.rows[0]) for b in result if b.rows)
    check(size <= 75000, BIG, 413)
    return title, result


@dataclass
class Comparison:
    rows: list[list[str]]
    column: int
    title: str
    values: list[int | float]
    percentage: bool
    direction: str = ""


def _chart_label(text):
    # python-pptx writes category and series strings through XlsxWriter.
    # Keep formula and hyperlink candidates out of the embedded workbook.
    return 0 < len(text) <= 68 and not re.search(
        r"(?i)^\s*(?:[=+@-]|\{=)|(?:https?|ftp|mailto|file|external|internal):", text
    )


def _comparisons(blocks, request):
    """Choose one comparison table with complete, like-for-like numeric series."""
    if not charts_requested(request):
        return []
    plural = re.search(r"\b\w*(?:diagramme[n]?|charts|grafiken|graphs)\b", request, re.IGNORECASE)
    direction = calculated_sheet.chart_direction(request)
    options = []
    for b in blocks:
        rows = b.rows
        if not rows or not 3 <= len(rows) <= 41:
            continue
        labels = [r[0] for r in rows[1:]]
        if len(set(labels)) != len(labels) or not all(_chart_label(s) for s in labels):
            continue
        for i, header in enumerate(rows[0][1:], 1):
            if not _chart_label(header) or re.search(
                r"(?i)\b(?:jahr|year|rang|rank|quelle[n]?|source[s]?|index|nummer|modell|model|ref)\b",
                header,
            ):
                continue
            typed = [_typed(r[i], header) for r in rows[1:]]
            if not all(type(v) in (float, int) and math.isfinite(v) for v, _ in typed):
                continue
            units = {fmt.split('"')[1] if '"' in fmt else "%" if "%" in fmt else "" for _, fmt in typed}
            if len(units) != 1:
                continue
            unit = units.pop()
            name = header if not unit or unit in header.upper() else f"{header} ({unit})"
            options.append(Comparison(rows, i, name, [v for v, _ in typed], unit == "%", direction))
    if not options:
        return []
    options.sort(
        key=lambda series: (
            not re.search(r"(?i)(?:preis|kosten|price|cost|€|eur|chf)", series.title),
            -len(series.values),
        )
    )
    return [s for s in options if s.rows is options[0].rows][: (2 if plural else 1)]


def _sheet_chart(ws, series, offset):
    from openpyxl.chart import BarChart, Reference

    chart = BarChart()
    chart.type = series.direction or ("bar" if len(series.values) > 6 else "col")
    chart.title = series.title
    chart.legend = None
    chart.width = 19
    chart.height = 10
    chart.gapWidth = 60
    end = len(series.rows)
    chart.add_data(Reference(ws, min_col=series.column + 1, min_row=1, max_row=end), titles_from_data=True)
    chart.set_categories(Reference(ws, min_col=1, min_row=2, max_row=end))
    chart.series[0].graphicalProperties.solidFill = TEAL if not offset else INK
    if series.percentage:
        chart.y_axis.numFmt = "0.0%"
    ws.add_chart(chart, f"A{end + 2 + offset * 22}")


def _excel(title, blocks, template=None, comparisons=(), calculation=None, chart=False):
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter
    from openpyxl.worksheet.datavalidation import DataValidation

    from .office import binary

    book = Workbook()
    book.remove(book.active)
    book.properties.title = title
    book.properties.creator = "Chatbob"

    def page(name, rows, typed=True):
        compute = calculation is not None and calculation.rows is rows
        if compute:
            name = calculation.request.sheet or name
            if name.casefold() == calculation.request.report.casefold():
                name = "Data" if calculation.request.english else "Daten"
        check(len(book.worksheets) < 60, BIG, 413)
        base = re.sub(r"[\\/*?:\[\]']", " ", name).strip()[:29] or "Daten"
        names = {s.casefold() for s in book.sheetnames}
        sheet = base
        n = 2
        while sheet.casefold() in names:
            sheet = base[:26] + " " + str(n)
            n += 1
        ws = book.create_sheet(sheet)
        ws.sheet_view.showGridLines = False
        ws.sheet_properties.pageSetUpPr.fitToPage = True
        ws.page_setup.fitToWidth = 1
        ws.page_setup.fitToHeight = 0
        ws.sheet_properties.tabColor = TEAL
        head = 3 if template else 1
        ws.freeze_panes = f"A{head + 1}"
        ws.print_title_rows = f"1:{head}"
        widths = [min(51, max(14, max(len(r[col]) for r in rows) + 4)) for col in range(len(rows[0]))]
        formats = [None] * len(widths)
        if template:
            ws.page_setup.orientation = "landscape"
            ws.sheet_properties.tabColor = "243B50"
            for y, label, size in [(1, title, 17), (2, name, 12)]:
                cell = ws.cell(y, 1, label)
                cell.data_type = "s"
                cell.quotePrefix = label.lstrip().startswith(("=", "+", "-", "@"))
                cell.font = Font(name="Calibri", size=size, bold=True, color="243B50")
                cell.alignment = Alignment(vertical="center", indent=1, shrink_to_fit=True)
                ws.row_dimensions[y].height = 34 if y == 1 else 25
                if y == 1:
                    cell.border = Border(bottom=Side(style="thin", color="ADCAD9"))
                if len(widths) > 1:
                    ws.merge_cells(start_row=y, start_column=1, end_row=y, end_column=len(widths))
            rows = [*rows, *([[None] * len(widths)] * template.count)]
            for i, label in enumerate(rows[0]):
                key = re.sub(r"[\s.:-]+", "", label.casefold())
                minimum = 19
                if key in ("notizen", "notes", "adresse", "anschrift", "address", "bemerkungen"):
                    minimum = 38
                elif key in ("email", "emailadresse", "mail"):
                    minimum = 33
                elif key in ("firma", "company", "kontaktperson", "name", "ansprechpartner", "contact"):
                    minimum = 27
                widths[i] = min(55, max(widths[i], minimum, len(label) + 6))
                if key in (
                    "kundennr",
                    "kundennummer",
                    "kundenid",
                    "customerid",
                    "id",
                    "telefon",
                    "tel",
                    "phone",
                    "mobil",
                    "mobilnummer",
                    "telefonnummer",
                    "plz",
                    "postleitzahl",
                    "zip",
                    "postcode",
                    "iban",
                    "sku",
                ):
                    formats[i] = "@"
                elif key in ("datum", "date", "geburtsdatum"):
                    formats[i] = "dd.mm.yyyy"
                if template.customer and key in ("status", "kundenstatus") and len(rows) > 1:
                    criteria = (
                        '"Prospect,Active,Inactive"' if template.english else '"Interessent,Aktiv,Inaktiv"'
                    )
                    validation = DataValidation(
                        type="list",
                        formula1=criteria,
                        allow_blank=True,
                        showDropDown=False,
                        showErrorMessage=True,
                    )
                    ws.add_data_validation(validation)
                    col = get_column_letter(i + 1)
                    validation.add(f"{col}4:{col}{len(rows) + 2}")
        for x, width in enumerate(widths, 1):
            ws.column_dimensions[get_column_letter(x)].width = width
        fonts = [
            Font(name="Calibri", size=11, color=color, bold=bold)
            for color, bold in (("FFFFFF", True), (INK, False))
        ]
        colors = ("243B50", "FFFCF2", "FFF5D9") if template else (TEAL, SOFT, "FFFFFF")
        fills = [PatternFill("solid", fgColor=v) for v in colors]
        align = Alignment(vertical="center", wrap_text=True)
        heading = Alignment(horizontal="center", vertical="center", wrap_text=True) if template else align
        for y, row in enumerate(rows, head):
            lines = 1
            for x, text in enumerate(row, 1):
                cell = ws.cell(y, x)
                if y == head or not typed:
                    val, fmt = text, None
                elif text is None or formats[x - 1] == "@":
                    val, fmt = text, formats[x - 1]
                else:
                    val, fmt = _typed(text, rows[0][x - 1])
                if isinstance(val, str):
                    check(len(val) <= 32767, BIG, 413)
                    cell.value = val
                    cell.data_type = "s"
                    if val.lstrip().startswith(("=", "+", "-", "@")):
                        cell.quotePrefix = True
                    lines = max(lines, math.ceil(len(val) / (widths[x - 1] - 3)))
                else:
                    cell.value = val
                if fmt:
                    cell.number_format = fmt
                cell.font = fonts[int(y != head)]
                cell.fill = fills[0 if y == head else 1 + y % 2]
                cell.alignment = heading if y == head else align
            ws.row_dimensions[y].height = min(390, max(28 if y == head else 21, lines * 16 + 6))
        if len(rows) > 1:
            ws.auto_filter.ref = f"A{head}:{get_column_letter(len(widths))}{head + len(rows) - 1}"
        if compute:
            calculated_sheet.write(ws, calculation, chart)
        for offset, series in enumerate(comparisons):
            if series.rows is rows:
                _sheet_chart(ws, series, offset)

    section = title
    notes = []
    pairs = []
    for b in blocks:
        if b.kind in ("heading", "sub"):
            section = b.text
        elif b.rows:
            page(section, b.rows)
        elif b.kind != "break":
            text = b.text if b.kind == "code" else _plain(b.text)
            if b.kind != "code" and (match := re.fullmatch(r"([^:\t|]{1,70}):\s+(.+)", text)):
                pairs.append([match[1].strip(), match[2].strip()])
            else:
                notes.append([section, text])
    if pairs:
        page("Kennzahlen" if book.worksheets else title, [["Merkmal", "Wert"], *pairs])
    if notes or not book.worksheets:
        page(
            "Notizen" if book.worksheets else title,
            [["Abschnitt", "Inhalt"], *(notes or [[title, ""]])],
            False,
        )
    if calculation:
        from .sheets import save

        return save(book)
    return binary(book)


def _slides(title, blocks, comparisons=()):
    from pptx import Presentation
    from pptx.chart.data import CategoryChartData
    from pptx.dml.color import RGBColor
    from pptx.enum.chart import XL_CHART_TYPE, XL_LABEL_POSITION
    from pptx.enum.text import MSO_ANCHOR
    from pptx.util import Inches, Pt

    from .office import binary

    deck = Presentation()
    deck.slide_width = Inches(13 + 1 / 3)
    deck.slide_height = Inches(7.5)
    deck.core_properties.title = title
    deck.core_properties.author = "Chatbob"

    def write(shape, text, size, color, bold=False):
        frame = shape.text_frame
        frame.auto_size = None
        frame.word_wrap = True
        frame.vertical_anchor = MSO_ANCHOR.MIDDLE
        frame.margin_left = frame.margin_right = Pt(5)
        frame.margin_top = frame.margin_bottom = Pt(1)
        frame.clear()
        p = frame.paragraphs[0]
        p.space_after = p.space_before = Pt(0)
        run = p.add_run()
        run.text = text
        run.font.name = "Calibri"
        run.font.size = Pt(size)
        run.font.bold = bold
        run.font.color.rgb = RGBColor.from_string(color)

    def box(slide, x, y, w, h):
        return slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))

    def start(heading):
        check(len(deck.slides) < 150, BIG, 413)
        slide = deck.slides.add_slide(deck.slide_layouts[5])
        bg = slide.background.fill
        bg.solid()
        bg.fore_color.rgb = RGBColor.from_string("F8FAFC")
        header = slide.shapes.title
        header.left, header.top, header.width, header.height = (
            Inches(0.65),
            Inches(0.48),
            Inches(12),
            Inches(1.38),
        )
        write(header, heading, 33 if len(heading) < 55 else 26 if len(heading) < 102 else 19, INK, True)
        tag = textwrap.shorten(title, width=95, placeholder="…") if title != heading else ""
        write(box(slide, 0.65, 6.85, 11.8, 0.4), f"{len(deck.slides):02d}   {tag}", 12, TEAL, True)
        return slide

    def chart_slide(series):
        slide = start(series.title)
        data = CategoryChartData()
        data.categories = [row[0] for row in series.rows[1:]]
        data.add_series(
            series.title, series.values, number_format="0.0%" if series.percentage else "General"
        )
        chart = slide.shapes.add_chart(
            XL_CHART_TYPE.BAR_CLUSTERED, Inches(0.7), Inches(1.95), Inches(11.9), Inches(4.7), data
        ).chart
        chart.has_legend = False
        chart.has_title = False
        chart.category_axis.reverse_order = True
        chart.category_axis.tick_labels.font.size = Pt(12)
        chart.value_axis.tick_labels.font.size = Pt(11)
        chart.value_axis.has_major_gridlines = False
        chart.series[0].format.fill.solid()
        chart.series[0].format.fill.fore_color.rgb = RGBColor.from_string(TEAL)
        plot = chart.plots[0]
        plot.gap_width = 55
        plot.has_data_labels = True
        labels = plot.data_labels
        labels.show_value = True
        labels.position = XL_LABEL_POSITION.OUTSIDE_END
        labels.font.size = Pt(12)
        if series.percentage:
            labels.number_format = "0.0%"
            chart.value_axis.tick_labels.number_format = "0%"
        slide.notes_slide.notes_text_frame.text = "\n".join(
            f"{r[0]} · {r[series.column]}" for r in series.rows[1:]
        )

    slide = None
    heading = title
    y = 2
    pending = False
    for b in blocks:
        if b.kind in ("heading", "break"):
            if pending:
                start(heading)
            slide = None
            pending = False
            if b.kind == "heading":
                if len(b.text) <= 180:
                    heading = b.text
                    pending = True
                    continue
                b = Block("sub", b.text)
            else:
                heading = title
                continue
        pending = False
        if b.rows:
            if comparisons and comparisons[0].rows is b.rows and len(b.rows) <= 13:
                chart_slide(comparisons[0])
            for rows in _panels(b.rows, 6):
                cols = len(rows[0])
                maxchars = max(12, math.floor(95 / cols))
                wrapped = []
                for row in rows:
                    cells = [textwrap.wrap(value, maxchars) or [""] for value in row]
                    size = max(map(len, cells))
                    for pos in range(0, size, 7):
                        wrapped.append(["\n".join(lines[pos : pos + 7]) for lines in cells])
                first = wrapped[0]
                data = wrapped[1:] or [None]
                while data:
                    group = [first]
                    heights = [max(text.count("\n") + 1 for text in first) * 0.27 + 0.15]
                    while data:
                        row = data[0]
                        if row is None:
                            data.pop(0)
                            break
                        h = max(text.count("\n") + 1 for text in row) * 0.27 + 0.15
                        if sum(heights) + h > 4.65:
                            break
                        heights.append(h)
                        group.append(data.pop(0))
                    slide = start(heading)
                    table = slide.shapes.add_table(
                        len(group), cols, Inches(0.7), Inches(2), Inches(11.9), Inches(sum(heights))
                    ).table
                    for i, row in enumerate(group):
                        table.rows[i].height = Inches(heights[i])
                        for j, value in enumerate(row):
                            cell = table.cell(i, j)
                            cell.fill.solid()
                            cell.fill.fore_color.rgb = RGBColor.from_string(
                                TEAL if not i else SOFT if i % 2 else "FFFFFF"
                            )
                            cell.margin_top = cell.margin_bottom = Pt(2)
                            frame = cell.text_frame
                            frame.word_wrap = True
                            for k, line in enumerate(value.split("\n")):
                                p = frame.paragraphs[0] if not k else frame.add_paragraph()
                                run = p.add_run()
                                run.text = line
                                run.font.name = "Calibri"
                                run.font.size = Pt(14)
                                run.font.bold = not i
                                run.font.color.rgb = RGBColor.from_string("FFFFFF" if not i else INK)
            slide = None
            continue
        content = b.text if b.kind == "code" else _plain(b.text)
        if b.kind == "bullet":
            content = "•  " + content
        lines = textwrap.wrap(content, 64) or [""]
        for offset in range(0, len(lines), 7):
            chunk = lines[offset : offset + 7]
            height = 0.41 * len(chunk) + 0.19
            if slide is None or y + height > 6.65:
                slide = start(heading)
                y = 2
            emph = b.kind in ("sub", "quote")
            write(
                box(slide, 0.68, y, 11.95, height),
                " ".join(chunk),
                21 if emph else 20,
                TEAL if emph else INK,
                emph,
            )
            y += height + 0.11
    if pending or not deck.slides:
        start(heading)
    return binary(deck)


def _pdf(title, blocks):
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
    from reportlab.platypus.doctemplate import LayoutError

    output = BytesIO()
    doc = SimpleDocTemplate(
        output,
        pagesize=A4,
        leftMargin=40,
        rightMargin=40,
        topMargin=49,
        bottomMargin=54,
        title=_filename(title, "pdf")[:-4],
        author="Chatbob",
        pageCompression=1,
    )

    def color(value):
        return colors.HexColor("#" + value)

    def frame(c, d):
        check(d.page <= 350, BIG, 413)
        c.saveState()
        c.setStrokeColor(color(TEAL))
        c.setLineWidth(2)
        c.line(46, A4[1] - 38, A4[0] - 46, A4[1] - 38)
        c.setFillColor(color(MUTED))
        c.setFont("Helvetica", 9)
        c.drawString(46, 29, title[:64])
        c.drawRightString(A4[0] - 46, 29, str(d.page))
        c.restoreState()

    def style(name, size, ink=INK, bold=False, **kw):
        return ParagraphStyle(
            name,
            fontName="Helvetica-Bold" if bold else "Helvetica",
            fontSize=size,
            textColor=color(ink),
            leading=size * 1.35,
            splitLongWords=True,
            **kw,
        )

    normal = style("Body", 11, spaceAfter=7)
    heading = style("Heading", 17, TEAL, True, spaceBefore=10, spaceAfter=6, keepWithNext=True)
    sub = style("Sub", 13, INK, True, spaceBefore=8, spaceAfter=5, keepWithNext=True)
    quote = style("Quote", 11, TEAL, leftIndent=18, spaceAfter=8)
    bullet = style("List", 11, leftIndent=16, bulletIndent=1, spaceAfter=5)
    code = ParagraphStyle(
        "Code",
        fontName="Courier",
        fontSize=9,
        leading=12,
        leftIndent=8,
        backColor=color(SOFT),
        spaceAfter=1,
    )
    header = style("Column", 9, "FFFFFF", True)
    cell = style("Cell", 9)
    story = [Paragraph(escape(title), style("Title", 26, INK, True, spaceAfter=15))]
    for b in blocks:
        if b.rows:
            for rows in _panels(b.rows, 6):
                cols = len(rows[0])
                widths = [max(5, min(38, max(len(row[i]) for row in rows))) ** 0.6 for i in range(cols)]
                widths = [(doc.width - 12) * v / sum(widths) for v in widths]
                values = [
                    [Paragraph(escape(value), header if i == 0 else cell) for value in row]
                    for i, row in enumerate(rows)
                ]
                table = Table(values, colWidths=widths, repeatRows=1, splitInRow=1, hAlign="LEFT")
                table.setStyle(
                    TableStyle(
                        [
                            ("BACKGROUND", (0, 0), (-1, 0), color(TEAL)),
                            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, color(SOFT)]),
                            ("LINEBELOW", (0, -1), (-1, -1), 0.6, color(TEAL)),
                            ("VALIGN", (0, 0), (-1, -1), "TOP"),
                            ("TOPPADDING", (0, 0), (-1, -1), 6),
                            ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                        ]
                    )
                )
                story.extend([table, Spacer(1, 10)])
        elif b.kind == "break":
            story.append(Spacer(1, 9))
        else:
            body = escape(b.text)
            if b.kind != "code":
                body = MARKUP.sub(lambda m: "<b>" + (m[1] or m[2]) + "</b>" if not m[3] else m[3], body)
            st = {"heading": heading, "sub": sub, "quote": quote, "bullet": bullet, "code": code}.get(
                b.kind, normal
            )
            story.append(Paragraph(body, st, bulletText="•" if b.kind == "bullet" else None))
    try:
        doc.build(story, onFirstPage=frame, onLaterPages=frame)
    except LayoutError:
        raise HTTPException(413, BIG) from None
    return output.getvalue()


def build(ext: str, text: str, request: str = "", *, appendix=()) -> tuple[str, bytes]:
    """Produce native bytes. The caller validates with the editor parser before storage."""
    check(ext in DEFAULT, "Dokumentformat nicht unterstützt", 422)
    try:
        from .chat_files import requested_name

        template = _template(request) if ext == "xlsx" else None
        plan = calculated_sheet.intent(request) if ext == "xlsx" and not template else None
        title, blocks = _parse(ext, text, calculating=bool(plan))
        name = requested_name(request, ext)
        if template:
            title, blocks = _template_blocks(title, blocks, template)
            raw = _excel(title, blocks, template)
        elif plan:
            table, layout = calculated_sheet.choose(blocks, plan)
            table.rows = layout.rows
            # Keep additional structured sheets but never turn commentary
            # or a hand-written total into a competing report.
            blocks = calculated_sheet.workbook_blocks(blocks, table, plan)
            blocks.extend(appendix)
            raw = _excel(title, blocks, calculation=layout, chart=charts_requested(request))
            calculated_sheet.verify(raw, layout, charts_requested(request))
        else:
            comparisons = _comparisons(blocks, request) if ext in ("xlsx", "pptx") else []
            blocks.extend(appendix)
            if ext in ("xlsx", "pptx"):
                raw = (_excel if ext == "xlsx" else _slides)(title, blocks, comparisons=comparisons)
            else:
                raw = (_word if ext == "docx" else _pdf)(title, blocks)
        return _filename(name or title, ext), raw
    except HTTPException:
        raise
    except (ValueError, TypeError, OverflowError, csv.Error, RecursionError):
        raise HTTPException(
            422, "Dokument konnte nicht erstellt werden. Inhalt und Tabellen prüfen."
        ) from None
