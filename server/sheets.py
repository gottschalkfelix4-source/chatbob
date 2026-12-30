import copy
import csv
import io
import math
import re
from datetime import date, datetime
from zipfile import ZIP_DEFLATED, ZipFile

import openpyxl as xl
from fastapi import HTTPException
from lxml import etree as ET
from openpyxl.chart import BarChart, LineChart, PieChart, Reference
from openpyxl.formula.tokenizer import TokenizerError
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

from .db import check
from .fileguard import xml
from .formula import Calculator, addresses, bounds, safe, split_ref
from .sheet_design import design_book, design_scope, first_stripe, split_sheet_design
from .sheet_sort import sort_records
from .sheet_structure import Insertion
from .table_growth import coordinates, extend_charts, growth_limit
from .table_math import unit

CURRENCY = '#,##0.00 "€"'
formats = {
    "euro": CURRENCY,
    "number": "#,##0.00",
    "date": "DD.MM.YYYY",
    "percent": "0.00%",
    "general": "General",
    "text": "@",
}
SHEET = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"


def new_book(example=False):
    book = xl.Workbook()
    s = book.active
    s.title = "Planung" if example else "Tabelle1"
    if example:
        s.append(["Posten", "Menge", "Einzelpreis", "Gesamt"])
        for i, (name, count, price) in enumerate(
            [("Server", 2, 1200), ("Speicher", 4, 150), ("Netzwerk", 1, 300)], 2
        ):
            s.append([name, count, price, f"=B{i}*C{i}"])
            s[f"C{i}"].number_format = CURRENCY
            s[f"D{i}"].number_format = CURRENCY
        s["A5"] = "Summe"
        s["D5"] = "=SUM(D2:D4)"
        s["D5"].number_format = CURRENCY
        for co, w in zip("ABCD", [22, 13, 19, 20]):
            s.column_dimensions[co].width = w
        for c in s[1]:
            c.font = Font(name="Calibri", bold=True, color="FFFFFF")
            c.fill = PatternFill("solid", fgColor="733912")
        for c in s[5]:
            c.font = Font(name="Calibri", bold=True, color="733912")
            c.fill = PatternFill("solid", fgColor="FCE9DC")
        s.freeze_panes = "B2"
        s.row_dimensions[1].height = 20
        s.auto_filter.ref = "A1:D4"
        add_chart(s, "A1:D4", "bar", "Kosten je Posten", "A7")
        report = book.create_sheet("Bericht")
        report.append(["Gesamtkosten", "=Planung!D5"])
        report["B1"].number_format = CURRENCY
        report.column_dimensions["A"].width = 22
        report.column_dimensions["B"].width = 18
    return save(book)


def add_chart(s, rng, kind, title, pos):
    a, b, c, d = bounds(rng)
    check(c > a and d > b and d - b <= 1000, "Diagrammbereich mit Kopfzeile und zwei Spalten wählen", 422)
    chart = {"line": LineChart, "pie": PieChart, "bar": BarChart}[kind]()
    chart.title = title
    chart.width = 13
    chart.height = 7
    chart.add_data(Reference(s, min_col=c, min_row=b, max_row=d), titles_from_data=True)
    chart.set_categories(Reference(s, min_col=a, min_row=b + 1, max_row=d))
    chart.legend = None
    s.add_chart(chart, pos)


def value(v):
    if isinstance(v, (date, datetime)):
        return v.isoformat()
    if v is None or isinstance(v, (str, float, int)):
        return v
    return str(v)


def chart_label(chart):
    """A plain literal title can be edited without losing theme or rich-text runs."""
    if not chart.title:
        return "", True
    title = chart.title.tx
    if not title or not title.rich or title.strRef:
        return "", False
    lines = title.rich.p
    label = "\n".join("".join((run.t or "") for run in line.r) for line in lines)
    return label, len(lines) == 1 and len(lines[0].r) == 1 and not lines[0].fld


def rename_chart(sheet, number, value):
    check(1 <= number <= len(sheet._charts), "Diagramm fehlt", 422)
    chart = sheet._charts[number - 1]
    check(chart_label(chart)[1], "Verknüpfte oder formatierte Titel in Office ändern", 422)
    check(
        isinstance(value, str)
        and 1 <= len(value) <= 150
        and value.strip()
        and not value.strip().startswith("=")
        and not re.search(r"[\x00-\x1f]", value),
        "Diagrammtitel als kurzen Text angeben",
        422,
    )
    if chart.title:
        chart.title.tx.rich.p[0].r[0].t = value
    else:
        chart.title = value


def render_book(raw):
    from .sheet_rules import render_rules

    book = xl.load_workbook(io.BytesIO(raw), keep_links=False)
    calc = Calculator(book, trace=True)
    check(
        0 < len(book.worksheets) <= 80 and sum(len(s._cells) for s in book.worksheets) <= 80000,
        "Arbeitsmappe zu groß",
        413,
    )
    out = {"type": "sheet", "sheets": [], "warnings": [], "anchors": []}
    cached = None
    for s in book.worksheets:
        cells = {}
        for c in list(s._cells.values()):
            if c.value is None and not c.has_style:
                continue
            check(c.row <= 50000 and c.column <= 512, "Bis 50.000 Zeilen und 512 Spalten im Raster", 413)
            rawval = value(c.value)
            display = rawval
            status = None
            if c.data_type == "f":
                check(isinstance(c.value, str), "Matrixformeln werden nicht unterstützt", 422)
                safe(c.value)
                try:
                    display = value(calc.at(s.title, c.coordinate))
                except (
                    ValueError,
                    TypeError,
                    ArithmeticError,
                    IndexError,
                    KeyError,
                    RecursionError,
                    TokenizerError,
                ):
                    if cached is None:
                        cached = xl.load_workbook(io.BytesIO(raw), data_only=True, keep_links=False)
                    display = value(cached[s.title][c.coordinate].value)
                    status = "cached" if display is not None else "unknown"
                    out["warnings"].append("Einige Formeln benötigen Neuberechnung in Office")
            col = c.fill.fgColor
            color = col.rgb[-6:] if col.type == "rgb" and c.fill.patternType == "solid" else None
            cell = {
                "raw": rawval,
                "value": display,
                "format": c.number_format,
                "bold": bool(c.font.bold),
                "fill": color,
                "state": status,
                "type": c.data_type,
            }
            if c.data_type == "f" and not status and (refs := calc.inputs.get((s.title, c.coordinate))):
                cell["inputs"] = refs
            cells[c.coordinate] = cell
            font = c.font
            if font.color is not None and font.color.type == "rgb":
                cell["ink"] = font.color.rgb[-6:]
            if font.sz and math.isfinite(font.sz) and font.sz != 11:
                cell["size"] = min(32, max(8, font.sz))
            if c.alignment.horizontal in ("center", "left", "right"):
                cell["align"] = c.alignment.horizontal
            if (
                c.alignment.wrap_text
                and c.data_type == "s"
                and isinstance(rawval, str)
                and (len(rawval) > 36 or "\n" in rawval)
            ):
                cell["wrap"] = True
            if rawval is not None:
                title = f"{s.title}!{c.coordinate}"
                text = f"{title} = {rawval}" + (f" → {display}" if c.data_type == "f" else "")
                if status:
                    text += " (nicht neu berechnet)"
                record = {"anchor": title, "text": text, "raw": rawval}
                if c.data_type == "f":
                    record["calculation"] = status or "verified"
                    if status is None and type(display) not in (float, int):
                        record["result"] = display
                if status is None and type(display) in (float, int):
                    if c.data_type == "f":
                        record["numeric"] = display
                    if marker := unit(c.number_format):
                        record["unit"] = marker
                out["anchors"].append(record)
        charts = []
        for number, ch in enumerate(s._charts, 1):
            title, writable = chart_label(ch)
            anchor = f"{s.title}!Diagramm {number}"
            start = len(charts)
            for serie in ch.series:
                try:
                    vr = serie.val.numRef.f
                    cr = (serie.cat.numRef or serie.cat.strRef).f
                    vals = addresses(vr, s.title)
                    cats = addresses(cr, s.title)
                    check(len(vals) <= 2500, "Diagramm zu groß", 413)
                    charts.append(
                        {
                            "kind": type(ch).__name__,
                            "anchor": anchor,
                            "editable": writable and not s.protection.sheet,
                            "direction": getattr(ch, "barDir", None),
                            "position": coordinates(ch),
                            "title": title,
                            "range": vr,
                            "categories": cr,
                            "data": [
                                {"name": value(calc.at(*k)), "value": value(calc.at(*v))}
                                for k, v in zip(cats, vals)
                            ],
                        }
                    )
                except (AttributeError, KeyError, TypeError, ValueError, IndexError, ArithmeticError):
                    out["warnings"].append("Diagramm in der Druckansicht prüfen")
            if len(charts) > start:
                details = []
                for part in charts[start : start + 3]:
                    details.append(
                        part["range"]
                        + " · "
                        + ", ".join(
                            f"{str(d['name'])[:48]} = {str(d['value'])[:48]}" for d in part["data"][:16]
                        )
                    )
                    if len(part["data"]) > 16:
                        details.append("Weitere Daten im Zellbereich")
                out["anchors"].append(
                    {
                        "anchor": anchor,
                        "raw": title,
                        "chart": True,
                        "editable": charts[start]["editable"],
                        "text": f"{anchor} ({type(ch).__name__}) · {title} · " + " · ".join(details),
                    }
                )
        choices = []
        # Literal lists only. Do not evaluate expressions, names, or external references.
        for rule in s.data_validations.dataValidation:
            literal = rule.formula1 or ""
            if (
                rule.type == "list"
                and not rule.showDropDown
                and re.fullmatch(r'"[^"\r\n]{1,255}"', literal)
                and len(rule.sqref.ranges) <= 64
                and not any(v.lstrip().startswith("=") for v in literal[1:-1].split(","))
            ):
                choices.append({"ranges": str(rule.sqref).split(), "values": literal[1:-1].split(",")})
                if len(choices) == 64:
                    break
        tab_color = s.sheet_properties.tabColor
        conditions = render_rules(s, cells, out["warnings"])
        out["sheets"].append(
            {
                "name": s.title,
                "tabColor": tab_color.rgb[-6:] if tab_color and tab_color.type == "rgb" else None,
                "cells": cells,
                "rows": s.max_row,
                "cols": s.max_column,
                "charts": charts,
                "growthLimit": growth_limit(s),
                "freeze": s.freeze_panes,
                "filter": s.auto_filter.ref,
                "merged": [str(r) for r in s.merged_cells.ranges],
                "gridLines": s.sheet_view.showGridLines is not False,
                "widths": {
                    key: min(60, max(3, dim.width))
                    for key, dim in s.column_dimensions.items()
                    if dim.width and math.isfinite(dim.width)
                },
                "heights": {
                    key: min(64, max(12, dim.height))
                    for key, dim in s.row_dimensions.items()
                    if dim.height and math.isfinite(dim.height)
                },
                "choices": choices,
                **({"conditions": conditions} if conditions else {}),
            }
        )
    return out


def save(book):
    """Populate formula caches from the same calculation used by the preview."""
    calc = Calculator(book)
    cached = {}
    for s in book.worksheets:
        for cell in list(s._cells.values()):
            if cell.data_type != "f":
                continue
            try:
                v = calc.at(s.title, cell.coordinate)
                if type(v) in (int, float) and math.isfinite(v):
                    cached[(s.title, cell.coordinate)] = str(v)
            except (
                ValueError,
                TypeError,
                ArithmeticError,
                IndexError,
                KeyError,
                RecursionError,
                TokenizerError,
            ):
                continue
    book.calculation.fullCalcOnLoad = True
    fh = io.BytesIO()
    book.save(fh)
    buf = io.BytesIO()
    with ZipFile(fh) as src, ZipFile(buf, "w", compression=ZIP_DEFLATED) as dst:
        for path in src.namelist():
            content = src.read(path)
            match = re.fullmatch(r"xl/worksheets/sheet(\d+)\.xml", path)
            if match:
                name = book.worksheets[int(match[1]) - 1].title
                root = xml(content)
                for cell in root.iter(SHEET + "c"):
                    val = cached.get((name, cell.get("r")))
                    if val is not None:
                        el = cell.find(SHEET + "v")
                        if el is None:
                            el = ET.SubElement(cell, SHEET + "v")
                        el.text = val
                content = ET.tostring(root, encoding="utf-8")
            dst.writestr(path, content)
    return buf.getvalue()


def typed(raw, old=None):
    if raw is None or raw == "":
        return None
    if isinstance(raw, (int, float)):
        check(math.isfinite(raw) and abs(raw) < 1e305, "Ungültige Zahl", 422)
        return raw
    check(isinstance(raw, str) and len(raw) <= 32767, "Ungültiger Zellwert", 422)
    if raw.startswith("="):
        safe(raw)
        return raw
    if raw.startswith("'"):
        return raw[1:]
    if old and (old.number_format == "@" or old.data_type == "s" and old.value is not None):
        return raw
    if old and old.number_format and old.number_format != "General":
        from .calculated_sheet import _CASH, number_input
        from .table_math import unit

        marker = unit(old.number_format)
        if marker and marker not in ("ambiguous", "%") and len(raw) <= 64 and _CASH.fullmatch(raw.strip()):
            return number_input(raw, money=True, unit=marker)
    s = raw.replace("€", "").replace("\u00a0", "").strip()
    if re.fullmatch(r"\d{1,2}\.\d{1,2}\.\d{4}", s):
        return datetime.strptime(s, "%d.%m.%Y")
    if re.fullmatch(r"-?0\d+", s):
        return raw
    if "," in s and "." in s:
        if re.fullmatch(r"[+-]?\d{1,3}(?:,\d{3})+\.\d+%?", s):
            s = s.replace(",", "")
        elif re.fullmatch(r"[+-]?\d{1,3}(?:\.\d{3})+,\d+%?", s):
            s = s.replace(".", "").replace(",", ".")
        else:
            return raw
    elif "," in s:
        s = s.replace(",", ".")
    elif re.fullmatch(r"[+-]?\d{1,3}(\.\d{3})+", s) and "€" in raw:
        s = s.replace(".", "")
    if len(s) < 17 and re.fullmatch(r"[-+]?\d+(\.\d+)?%?", s):
        return float(s[:-1]) / 100 if s.endswith("%") else (float(s) if "." in s else int(s))
    return raw


def assign(c, v):
    val = typed(v, c)
    c.value = val
    if isinstance(val, str) and val.startswith("=") and isinstance(v, str) and v.startswith("'"):
        c.data_type = "s"
    if isinstance(v, str) and "€" in v and isinstance(val, (float, int)):
        c.number_format = CURRENCY
    if isinstance(val, datetime):
        c.number_format = formats["date"]


def _extend_rows(sheet, last):
    """Extend a server-selected chat table without inserting or shifting cells."""
    from openpyxl.utils import range_boundaries

    left, header, width, bottom = range_boundaries(sheet.auto_filter.ref)
    if last <= bottom:
        return
    check(
        left == 1 and header < bottom and last <= 50000 and (last - bottom) * width <= 250,
        "Tabellenbereich prüfen",
        422,
    )
    extend_charts(sheet, bottom, last)
    alternates = {"EBF4F4": "FFFFFF", "FFFCF2": "FFF5D9"}
    if bottom == header + 1 and (stripe := first_stripe(sheet, header)):
        alternates["FFFFFF"] = stripe
    for row in range(bottom + 1, last + 1):
        source = bottom if (row - bottom) % 2 == 0 or bottom == header + 1 else bottom - 1
        sheet.row_dimensions[row].height = sheet.row_dimensions[source].height
        for col in range(1, width + 1):
            c = sheet.cell(row, col)
            check(
                c.value is None and not isinstance(c, xl.cell.cell.MergedCell),
                "Zelle ist bereits belegt",
                409,
            )
            if not c.has_style:
                c._style = copy.copy(sheet.cell(source, col)._style)
                if bottom == header + 1 and (row - bottom) % 2 and c.fill.fgColor.type == "rgb":
                    alternate = alternates.get(c.fill.fgColor.rgb[-6:])
                    if alternate:
                        c.fill = PatternFill("solid", fgColor=alternate)
    sheet.auto_filter.ref = f"A{header}:{get_column_letter(width)}{last}"
    for rule in sheet.data_validations.dataValidation:
        if rule.type != "list" or not re.fullmatch(r'"[^"\r\n]{1,255}"', rule.formula1 or ""):
            continue
        ranges = []
        for area in rule.sqref.ranges:
            if area.min_row == header + 1 and area.max_row == bottom and area.max_col <= width:
                area = copy.copy(area)
                area.max_row = last
            ranges.append(str(area))
        rule.sqref = " ".join(ranges)


def _extend_column(sheet, table, label):
    """Keep the original cell coordinates and extend the filter and row banding."""
    from openpyxl.utils import range_boundaries

    left, header, width, bottom = range_boundaries(sheet.auto_filter.ref)
    check(
        left == 1
        and header == table["header"]
        and width == table["columns"]
        and width < 64
        and not sheet.protection.sheet
        and growth_limit(sheet) >= bottom
        and bottom - header <= 5000,
        "Tabelle zu groß oder nicht sicher erweiterbar",
        422,
    )
    check(
        isinstance(label, str)
        and 0 < len(label.strip()) <= 255
        and not label.startswith("=")
        and all(
            str(sheet.cell(header, i).value).strip().casefold() != label.strip().casefold()
            for i in range(1, width + 1)
        ),
        "Eindeutige Überschrift angeben",
        422,
    )
    key = get_column_letter(width + 1)
    sheet.column_dimensions[key].width = max(16, min(44, len(label) + 5))
    for row in range(header, bottom + 1):
        cell = sheet.cell(row, width + 1)
        check(cell.value is None, "Die Spalte ist bereits belegt", 409)
        if not cell.has_style:
            cell._style = copy.copy(sheet.cell(row, width)._style)
            cell.number_format = "General"
    sheet.auto_filter.ref = f"A{header}:{key}{bottom}"


def edit_book(raw, ops, *, extend=None, table=None):
    original_ops = ops
    ops, design = split_sheet_design(ops)
    scope = design_scope(original_ops)
    book = xl.load_workbook(io.BytesIO(raw), keep_links=False, rich_text=True)
    if scope:
        from .document_sources import selection_cells

        targets = set(selection_cells(scope, set(book.sheetnames), edit=True))
        check(
            not extend and all(op.get("target") in targets for op in ops),
            "Änderung außerhalb des markierten Bereichs",
            422,
        )
    check(not book.security or not book.security.lockStructure, "Arbeitsmappe geschützt", 422)
    if design and not ops:
        check(not extend, "Keine neuen Zeilen angegeben", 422)
        return design_book(raw, book, design, scope)
    check(
        sum(op.get("op") in ("addRow", "addColumn") for op in ops) <= 16,
        "Bis zu 16 Einfügungen pro Version. Bitte zuerst speichern.",
        422,
    )
    if extend:
        name, last = extend
        check(name in book.sheetnames and not book[name].protection.sheet, "Blatt geschützt", 422)
        if table and (calc := table.get("calculation")):
            from .calculated_growth import input_value, relocate, validate_rows

            check(validate_rows(table, ops) == last, "Zeilenbereich prüfen", 422)
            relocate(book, book[name], calc, table["start"], last)
        _extend_rows(book[name], last)
    if table and table["columns"] < 64:
        header = f"{table['sheet']}!{get_column_letter(table['columns'] + 1)}{table['header']}"
        # The proposal preview, corrected draft and final commit all carry the
        # same header target. Ordinary manual edits need no structural change.
        for op in ops:
            if op["target"] == header and "before" in op and op["before"] is None:
                _extend_column(book[table["sheet"]], table, op["value"])
                break
    for change in ops:
        k = change.get("op", "set")
        if k == "appendRow":
            check(extend and table and table.get("calculation"), "Berechnete Tabelle fehlt", 422)
            k = "set"
        name, coord = split_ref(change["target"], book.worksheets[0].title)
        val = change.get("value")
        if k == "addSheet":
            check(
                isinstance(val, str)
                and val.strip() == val
                and 0 < len(val) <= 31
                and not val.startswith("'")
                and not val.endswith("'")
                and not re.search(r"[\[\]:*?/\\\x00-\x1f]", val)
                and val.casefold() not in {s.casefold() for s in book.sheetnames},
                "Blattname ungültig oder bereits vergeben",
                422,
            )
            book.create_sheet(val)
            continue
        check(name in book.sheetnames, "Blatt nicht gefunden", 422)
        sheet = book[name]
        check(not sheet.protection.sheet, "Blatt geschützt", 422)
        if k == "set" and (match := re.fullmatch(r"DIAGRAMM ([1-9]\d{0,3})", coord)):
            rename_chart(sheet, int(match.group(1)), val)
            continue
        a, b, c, d = bounds(coord)
        check(c <= 512 and d <= 50000 and (d - b + 1) * (c - a + 1) <= 20000, "Bereich zu groß", 413)
        if k == "set":
            check(a == c and b == d, "Einzelne Zelle als Ziel wählen", 422)
            cell = sheet[coord]
            check(not isinstance(cell, xl.cell.cell.MergedCell), "Verbundene Zelle", 422)
            if change.get("op") == "appendRow":
                val = input_value(calc, a, val)
            assign(cell, val)
        elif k in ("bold", "format", "fill"):
            for row in sheet.iter_rows(min_row=b, max_row=d, min_col=a, max_col=c):
                for cell in row:
                    if k == "format":
                        cell.number_format = formats[val]
                    elif k == "fill":
                        check(re.fullmatch(r"[0-9A-Fa-f]{6}", val), "Farbe prüfen", 422)
                        cell.fill = PatternFill("solid", fgColor=val)
                    else:
                        font = copy.copy(cell.font)
                        font.bold = bool(val)
                        cell.font = font
        elif k == "freeze":
            sheet.freeze_panes = coord.split(":")[0] if val else None
        elif k == "filter":
            sheet.auto_filter.ref = coord if val else None
        elif k in ("conditional", "removeConditional"):
            from .sheet_rules import edit_rule

            edit_rule(sheet, coord, change)
        elif k == "chart":
            add_chart(sheet, coord, val, "Diagramm", f"A{d + 2}")
        elif k in ("addRow", "addColumn"):
            Insertion.from_op(change, book.worksheets[0].title).apply(book)
        elif k == "sort":
            sort_records(sheet, (a, b, c, d), val, change.get("sortBy"))
        else:
            raise HTTPException(422, "Unbekannte Tabellenaktion")
    if extend and table and (calc := table.get("calculation")):
        from .calculated_growth import complete

        complete(book[table["sheet"]], calc, table["start"], extend[1])
    from .office_checks import verify_cells

    raw = save(book)
    reopened = xl.load_workbook(io.BytesIO(raw), rich_text=True, keep_links=False)
    verify_cells(book, reopened)
    return design_book(raw, reopened, design, scope) if design else raw


def csv_options(opts):
    """The CSV dialect and type hints are supplied by the uploader, never by file contents."""
    check(
        isinstance(opts, dict) and set(opts) <= {"encoding", "delimiter", "decimal", "headers", "infer"},
        "Importoptionen prüfen",
        422,
    )
    encoding = opts.get("encoding", "auto")
    delimiter = opts.get("delimiter", "auto")
    decimal = opts.get("decimal", ",")
    headers = opts.get("headers", True)
    kinds = opts.get("infer", True)
    check(encoding in ("auto", "utf-8-sig", "utf-8", "cp1252", "iso-8859-1"), "Zeichensatz prüfen", 422)
    check(delimiter in ("auto", ";", ",", "\t", "|"), "Trennzeichen prüfen", 422)
    check(decimal in (",", "."), "Dezimalzeichen prüfen", 422)
    check(type(headers) is bool, "Kopfzeile prüfen", 422)
    if type(kinds) is bool:
        kinds = {"*": "auto" if kinds else "text"}
    check(
        isinstance(kinds, dict)
        and len(kinds) <= 513
        and all(
            isinstance(col, str)
            and (col == "*" or re.fullmatch(r"[A-Z]{1,2}", col))
            and hint in ("auto", "text", "number", "date", "boolean")
            for col, hint in kinds.items()
        ),
        "Datentypen prüfen",
        422,
    )
    return {
        "encoding": encoding,
        "delimiter": delimiter,
        "decimal": decimal,
        "headers": headers,
        "infer": {"*": "auto", **kinds},
    }


def csv_delimiter(text, ext):
    from itertools import pairwise

    if ext == "tsv":
        return "\t"

    # Count parsed fields instead of punctuation inside quoted text or decimal numbers.
    def score(char):
        counts = {}
        decimal_only = char == ","
        try:
            for n, row in enumerate(csv.reader(io.StringIO(text, newline=""), delimiter=char, strict=True)):
                if row:
                    counts[len(row)] = counts.get(len(row), 0) + 1
                if decimal_only and len(row) > 1:
                    decimal_only = all(
                        left[-1:].isdigit() and right[:1].isdigit() for left, right in pairwise(row)
                    )
                if n >= 31:
                    break
        except csv.Error:
            return (-1, 0, 0, 0, 0, 0)
        matches = max((n for width, n in counts.items() if width > 1), default=0)
        first = next(iter(counts), 0)
        width = max((size for size, n in counts.items() if n == matches), default=0)
        # A decimal comma within every value can tie with a real column separator.
        return (
            matches,
            -len(counts) if matches else 0,
            int(first > 1),
            int(not decimal_only),
            width,
            int(char != ","),
        )

    return max((";", ",", "\t", "|"), key=score)


def csv_rows(raw, ext, opts):
    config = csv_options(opts)
    enc = config["encoding"]
    if enc == "auto":
        enc = "utf-8-sig" if raw.startswith(b"\xef\xbb\xbf") else "utf-8"
    try:
        try:
            text = raw.decode(enc)
        except UnicodeDecodeError:
            if config["encoding"] != "auto" or enc == "utf-8-sig":
                raise
            enc = "cp1252"
            text = raw.decode(enc)
    except UnicodeError:
        raise HTTPException(422, "Zeichensatz wechseln") from None
    check(not re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", text), "Steuerzeichen in Texttabelle", 422)
    delim = config["delimiter"]
    if delim == "auto":
        delim = csv_delimiter(text, ext)
    rows = []
    count = 0
    try:
        for row in csv.reader(io.StringIO(text, newline=""), delimiter=delim, strict=True):
            count += len(row)
            check(
                len(row) <= 512 and len(rows) < 50000 and count <= 80000,
                "Höchstens 50.000 Zeilen, 512 Spalten und 80.000 Werte",
                413,
            )
            rows.append(row)
    except csv.Error:
        raise HTTPException(422, "Anführungszeichen, Trennzeichen oder Feldlänge prüfen") from None
    check(count > 0, "Leere Texttabelle", 422)
    width = max(map(len, rows))
    check(
        set(config["infer"]) <= {"*", *(get_column_letter(j + 1) for j in range(width))},
        "Spaltentypen passen nicht zur Tabelle",
        422,
    )
    return rows, delim, enc


_CSV_NUMBERS = {
    decimal: re.compile(
        r"[+-]?(?:0|[1-9][0-9]*|[1-9][0-9]{0,2}(?:"
        + re.escape(group)
        + r"[0-9]{3})+)(?:"
        + re.escape(decimal)
        + r"[0-9]+)?"
    )
    for decimal, group in ((",", "."), (".", ","))
}


def csv_expression(v):
    start = re.sub(r"^[\s\ufeff\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f]+", "", v)
    return start.startswith(("=", "+", "-", "@", "＝", "＋", "－", "＠")) and not any(
        pattern.fullmatch(start.strip()) for pattern in _CSV_NUMBERS.values()
    )


def csv_value(v, mode, decimal):
    """Coerce unambiguous short values only. Keep the original text for round trips."""
    if mode == "text" or not v.strip() or csv_expression(v):
        return "text", v
    s = v.strip()
    if mode in ("boolean", "auto") and s.lower() in ("true", "false", "wahr", "falsch"):
        return "boolean", s.lower() in ("true", "wahr")
    if mode in ("date", "auto") and re.fullmatch(r"(?:\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.\d{4})", s):
        try:
            d = date.fromisoformat(s) if "-" in s else datetime.strptime(s, "%d.%m.%Y").date()
            if d.year >= 1900:
                return "date", d
        except ValueError:
            pass
    if mode in ("number", "auto") and len(s) <= 40:
        sep = "." if decimal == "," else ","
        if s.startswith("−"):
            s = "-" + s[1:]
        if _CSV_NUMBERS[decimal].fullmatch(s) and sum(ch.isdigit() for ch in s) <= 15:
            normalized = s.replace(sep, "").replace(decimal, ".")
            return "number", float(normalized) if "." in normalized else int(normalized)
    return "text", v


def csv_kind(config, i, j):
    if i == 1 and config["headers"]:
        return "text"
    hints = config["infer"]
    return hints.get(get_column_letter(j), hints["*"])


def csv_content(raw, ext, opts, preview=False):
    rows, delim, enc = csv_rows(raw, ext, opts)
    config = {**csv_options(opts), "delimiter": delim, "encoding": enc}
    width = max(map(len, rows))
    cells = {}
    anchors = []
    summary = [{"id": get_column_letter(j), "counts": {}, "mismatch": 0} for j in range(1, width + 1)]
    samples = []
    expressions = 0
    inconsistent = 0
    warnings = []
    for i, row in enumerate(rows, 1):
        if len(row) != width:
            inconsistent += 1
        sample = []
        for j, v in enumerate(row, 1):
            mode = csv_kind(config, i, j)
            hint, parsed = csv_value(v, mode, config["decimal"])
            if csv_expression(v):
                expressions += 1
            if v.strip() and not (config["headers"] and i == 1):
                info = summary[j - 1]
                info["counts"][hint] = info["counts"].get(hint, 0) + 1
                info["mismatch"] += int(mode not in ("auto", hint))
                if mode not in ("auto", hint):
                    info.setdefault("firstMismatch", i)
            if preview:
                if i <= 12:
                    sample.append(
                        {
                            "raw": v[:140],
                            "type": hint,
                            "value": str(value(parsed))[:140],
                            "short": len(v) > 140,
                            "expression": bool(csv_expression(v)),
                        }
                    )
                continue
            coord = get_column_letter(j) + str(i)
            typ = {"number": "n", "boolean": "b", "date": "d", "text": "s"}[hint]
            fmt = {"text": "@", "date": "DD.MM.YYYY"}.get(hint, "General")
            cells[coord] = {
                "raw": v,
                "value": value(parsed),
                "type": typ,
                "format": fmt,
                "bold": i == 1 and config["headers"],
            }
            anchors.append(
                {
                    "anchor": "Daten!" + coord,
                    "text": f"Daten!{coord} = {v}",
                    "raw": v,
                    **({"numeric": parsed} if hint == "number" else {}),
                }
            )
        if preview and i <= 12:
            samples.append(sample)
    mismatches = sum(x["mismatch"] for x in summary)
    if inconsistent == 1:
        warnings.append("Eine Zeile hat weniger Felder als die breiteste Zeile. Trennzeichen prüfen.")
    elif inconsistent:
        warnings.append(
            f"{inconsistent} Zeilen haben weniger Felder als die breiteste Zeile. Trennzeichen prüfen."
        )
    if expressions == 1:
        warnings.append(
            "Eine mögliche Formel bleibt Text. Zum Öffnen in Tabellenprogrammen den sicheren Export wählen."
        )
    elif expressions:
        warnings.append(
            f"{expressions} mögliche Formeln bleiben Text. Zum Öffnen in Tabellenprogrammen den sicheren Export wählen."
        )
    if mismatches == 1:
        warnings.append("Ein Wert passt nicht zum Spaltentyp und bleibt als Text erhalten.")
    elif mismatches:
        warnings.append(f"{mismatches} Werte passen nicht zum Spaltentyp und bleiben als Text erhalten.")
    if preview:
        return {
            "rows": len(rows),
            "width": width,
            "columns": summary,
            "sample": samples,
            "options": config,
            "warnings": warnings,
            "expressions": expressions,
            "mismatches": mismatches,
            "irregular": inconsistent,
        }
    return {
        "type": "sheet",
        "sheets": [
            {
                "name": "Daten",
                "cells": cells,
                "cols": width,
                "rows": len(rows),
                "charts": [],
                **(
                    {"filter": f"A1:{get_column_letter(width)}{len(rows)}", "freeze": "A2"}
                    if config["headers"]
                    else {}
                ),
            }
        ],
        "anchors": anchors,
        "options": config,
        "warnings": warnings,
    }


def render_csv(raw, ext, opts):
    return csv_content(raw, ext, opts)


def csv_serialize(rows, delim, enc):
    out = io.StringIO(newline="")
    writer = csv.writer(out, delimiter=delim, lineterminator="\r\n")
    for row in rows:
        writer.writerow(["'" + s if csv_expression(s) else s for s in row])
    try:
        return out.getvalue().encode(enc)
    except UnicodeEncodeError:
        raise HTTPException(
            422, "Zeichen passen nicht zum gewählten Zeichensatz. Als UTF-8 neu importieren."
        ) from None


def csv_export(raw, ext, opts, format):
    rows, delim, _ = csv_rows(raw, ext, opts)
    return csv_export_rows(rows, delim, opts, format)


def csv_export_rows(rows, delim, opts, format):
    check(format in ("csv", "tsv"), "Textformat prüfen", 422)
    if format == "tsv":
        delim = "\t"
    elif delim == "\t":
        delim = ";" if opts.get("decimal", ",") == "," else ","
    return csv_serialize(rows, delim, "utf-8-sig")


def edit_csv(raw, ext, opts, ops):
    rows, delim, enc = csv_rows(raw, ext, opts)
    config = csv_options(opts)
    for op in ops:
        name, coord = split_ref(op["target"], "Daten")
        check(name == "Daten", "Unbekanntes Tabellenblatt", 422)
        a, b, c, d = bounds(coord)
        check(d <= 50000 and c <= 512, "Bereich zu groß", 413)
        if op.get("op") == "sort":
            check(op["value"] in ("asc", "desc"), "Sortierung prüfen", 422)
            if a == c and b == d:
                b, d = 1, len(rows)
            start = max(b - 1, int(config["headers"]))
            check(
                d <= len(rows) and start + 1 < d and a <= max(map(len, rows)),
                "Mindestens zwei Datenzeilen zum Sortieren wählen",
                422,
            )

            def order(row, idx=a):
                raw = row[idx - 1] if len(row) >= idx else ""
                hint, v = csv_value(raw, csv_kind(config, 2, idx), config["decimal"])
                return hint, v.casefold() if isinstance(v, str) else v

            data, empty = [], []
            for record in rows[start:d]:
                (data if len(record) >= a and record[a - 1].strip() else empty).append(record)
            rows[start:d] = sorted(data, key=order, reverse=op["value"] == "desc") + empty
            continue
        check(op.get("op", "set") == "set" and b == d and a == c, "Ungültige CSV-Änderung", 422)
        while len(rows) < b:
            rows.append([])
        while len(rows[b - 1]) < a:
            rows[b - 1].append("")
        rows[b - 1][a - 1] = str(op["value"])
    return csv_serialize(rows, delim, enc)


def csv_book(raw, ext, opts):
    rows, _, _ = csv_rows(raw, ext, opts)
    config = csv_options(opts)
    return save(csv_workbook(rows, config))


def csv_workbook(rows, config):
    """Write typed cells once for full, filtered and selected-row downloads."""
    from openpyxl.styles import Alignment

    book = xl.Workbook()
    s = book.active
    s.title = "Daten"
    widths = {}
    normal = Alignment(vertical="center")
    wrap = Alignment(vertical="center", wrap_text=True)
    header_font = Font(bold=True, color="FFFFFF")
    header_fill = PatternFill("solid", fgColor="19576A")
    stripe = PatternFill("solid", fgColor="F0F6F8")
    s.sheet_view.showGridLines = False
    for i, row in enumerate(rows, 1):
        lines = 1
        for j, v in enumerate(row, 1):
            check(len(v) <= 32767, "XLSX unterstützt hier höchstens 32.767 Zeichen je Zelle", 422)
            cell = s.cell(i, j)
            hint, parsed = csv_value(v, csv_kind(config, i, j), config["decimal"])
            cell.value = parsed
            if hint == "text":
                cell.data_type = "s"
                cell.number_format = "@"
            if hint == "date":
                cell.number_format = "DD.MM.YYYY"
            if hint == "number" and config["decimal"] in v:
                cell.number_format = "#,##0." + "0" * len(v.strip().rsplit(config["decimal"], 1)[1])
            parts = v.splitlines() or [""]
            widest = max(map(len, parts))
            widths[j] = max(widths.get(j, 12), min(54, widest + 5))
            lines = max(lines, len(parts), (widest + 47) // 48)
            cell.alignment = wrap if len(parts) > 1 or widest > 48 else normal
            if i == 1 and config["headers"]:
                cell.font = header_font
                cell.fill = header_fill
            elif i % 2 == 0:
                cell.fill = stripe
        if lines > 1:
            s.row_dimensions[i].height = min(210, lines * 16 + 6)
    for j, width in widths.items():
        s.column_dimensions[get_column_letter(j)].width = width
    if config["headers"]:
        s.row_dimensions[1].height = max(23, s.row_dimensions[1].height or 0)
        s.freeze_panes = "A2"
        s.auto_filter.ref = s.dimensions
    return book
