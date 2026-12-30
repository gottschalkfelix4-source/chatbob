"""Office palettes and bounded whole-file or selected-area formatting."""

from __future__ import annotations

import re
from collections import defaultdict
from copy import deepcopy
from io import BytesIO
from math import ceil
from typing import NamedTuple
from zipfile import ZIP_DEFLATED, ZipFile

from lxml import etree as ET
from openpyxl.cell.cell import MergedCell
from openpyxl.utils import range_boundaries

from .db import check
from .document_sources import selection_cells
from .fileguard import xml

INK = "1C2C42"
WHITE = "FFFFFF"


class Palette(NamedTuple):
    header: str
    accent: str
    stripe: str
    total: str
    line: str


PALETTES = {
    "blue": Palette("164780", "12599E", "EFF6FF", "DBEAFF", "C4DBF6"),
    "green": Palette("145440", "126344", "EDF8F2", "D6EFDF", "C1E3D0"),
    "slate": Palette("293B54", "39536E", "F0F4F8", "E0E8F2", "CDD9E5"),
    "violet": Palette("502F86", "603D9A", "F6F2FF", "EAE2FF", "DCD0F3"),
    "orange": Palette("873D0C", "973F09", "FFF6ED", "FFE7CF", "F2D5B8"),
    "red": Palette("8E273C", "9C273F", "FFF1F3", "FFDFE5", "F4CFD6"),
    "teal": Palette("08565F", "06626A", "ECF9F9", "D2F0EF", "BDE1E3"),
}


def split_design(ops):
    """Keep structural validators unaware of styling, without accepting extra payloads."""
    for index, op in enumerate(ops):
        check(isinstance(op, dict), "Ungültige Änderung", 422)
        if op.get("op") == "design" or op.get("target") == "@design":
            check(
                index == len(ops) - 1
                and set(op) - {"scope"} == {"op", "target", "value"}
                and ("scope" not in op or isinstance(op["scope"], str) and 0 < len(op["scope"]) <= 220)
                and op["op"] == "design"
                and op["target"] == "@design"
                and isinstance(op["value"], str)
                and op["value"] in PALETTES,
                "Ein gültiges Design einmal am Ende angeben",
                422,
            )
            return ops[:-1], op["value"]
    return ops, None


def design_scope(ops):
    """Only call after split_design validated the final operation."""
    return ops[-1].get("scope") if ops and ops[-1].get("op") == "design" else None


def split_sheet_design(ops):
    edits, design = split_design(ops)
    if design:
        check(
            all(item.get("op", "set") in ("set", "appendRow") for item in edits)
            and not (design_scope(ops) and any(item.get("op") == "appendRow" for item in edits)),
            "Ein Design nur mit Zellwerten oder neuen Positionen kombinieren",
            422,
        )
    return edits, design


def first_stripe(sheet, header):
    """Recover the missing second band when a one-record table grows later."""
    tab = sheet.sheet_properties.tabColor
    head = sheet.cell(header, 1).fill.fgColor
    if tab and tab.type == head.type == "rgb":
        for palette in PALETTES.values():
            if tab.rgb[-6:] == palette.accent and head.rgb[-6:] == palette.header:
                return "FF" + palette.stripe
    return None


_MAIN = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
_RID = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
_INVALID = "Das Design kann auf diese Arbeitsmappe nicht sicher angewendet werden."
_SUM = re.compile(
    r"(?:gesamt(?:betrag|kosten|summe|preis)?|summe|zwischensumme|teilsumme|subtotal|grand total|total|sum)"
    r"\s*:?",
    re.IGNORECASE,
)


def _key(node):
    """Stable across namespace prefixes and repeated applications of a palette."""
    return node.tag, tuple(sorted(node.items())), node.text, tuple(_key(child) for child in node)


def _child(parent, name, **attrs):
    node = parent.find(_MAIN + name)
    if node is None:
        node = ET.SubElement(parent, _MAIN + name)
    node.attrib.update(attrs)
    return node


class _Styles:
    """Append derived styles. Source styles may also be used by other cells or named styles."""

    def __init__(self, root, palette):
        self.palette = palette
        self.tables = {}
        self.indices = {}
        self.cache = {}
        for name in ("fonts", "fills", "cellXfs"):
            group = root.find(_MAIN + name)
            check(group is not None and len(group), _INVALID, 422)
            self.tables[name] = group
            self.indices[name] = {_key(node): i for i, node in enumerate(group)}

    def derived(self, table, index):
        group = self.tables[table]
        check(0 <= index < len(group), _INVALID, 422)
        return deepcopy(group[index])

    def add(self, name, node):
        group = self.tables[name]
        key = _key(node)
        if key not in self.indices[name]:
            check(len(group) < (512 if name == "fonts" else 64000), "Zu viele Excel-Formatvorlagen", 422)
            self.indices[name][key] = len(group)
            group.append(node)
            group.set("count", str(len(group)))
        return str(self.indices[name][key])

    def style(self, original, role, wrap):
        key = original, role, wrap
        if key in self.cache:
            return self.cache[key]
        p = self.palette
        background, ink, size, strong = {
            "title": (p.total, p.header, 16, True),
            "subtitle": (p.stripe, p.accent, 11, False),
            "head": (p.header, WHITE, 11, True),
            "total": (p.total, p.header, 12, True),
            "metric": (p.total, p.header, 16, True),
            "plain": (WHITE, INK, 0, False),
            "stripe": (p.stripe, INK, 0, False),
            "plain_result": (WHITE, p.accent, 0, True),
            "stripe_result": (p.stripe, p.accent, 0, True),
            "selection": (p.header, WHITE, 0, True),
        }[role]
        style = self.derived("cellXfs", original)
        font = self.derived("fonts", int(style.get("fontId", 0)))
        _child(font, "color").attrib.clear()
        _child(font, "color", rgb="FF" + ink)
        if strong:
            _child(font, "b", val="1")
        if size:
            current = _child(font, "sz")
            if float(current.get("val", 0)) < size:
                current.set("val", str(size))
        fill = ET.Element(_MAIN + "fill")
        pattern = _child(fill, "patternFill", patternType="solid")
        _child(pattern, "fgColor", rgb="FF" + background)
        _child(pattern, "bgColor", indexed="64")
        style.set("fontId", self.add("fonts", font))
        style.set("fillId", self.add("fills", fill))
        style.set("applyFont", "1")
        style.set("applyFill", "1")
        if role != "selection":
            alignment = style.find(_MAIN + "alignment")
            if alignment is None:
                alignment = ET.Element(_MAIN + "alignment")
                style.insert(0, alignment)
            if "vertical" not in alignment.attrib:
                alignment.set("vertical", "center")
            if wrap and alignment.get("shrinkToFit") not in ("1", "true"):
                alignment.set("wrapText", "1")
            style.set("applyAlignment", "1")
        result = self.add("cellXfs", style)
        self.cache[key] = result
        return result


def _layout(sheet):
    """Use actual cells only. Sparse worksheets must never expand to their bounding box."""
    rows = defaultdict(list)
    for cell in sheet._cells.values():
        if not isinstance(cell, MergedCell) and (cell.value is not None or cell.has_style):
            rows[cell.row].append(cell)
    populated = sorted(y for y, row in rows.items() if any(c.value is not None for c in row))
    if not populated:
        return {}, {}, {}
    headers = set()
    totals = set()
    if sheet.auto_filter.ref:
        headers.add(range_boundaries(sheet.auto_filter.ref)[1])
    for table in sheet.tables.values():
        _, first, _, last = range_boundaries(table.ref)
        if table.headerRowCount:
            headers.add(first)
        if table.totalsRowCount:
            totals.add(last)
    headers.discard(None)
    title_rows = {r.min_row for r in sheet.merged_cells.ranges if r.min_col != r.max_col}
    if not headers:
        # A title or subtitle can precede the labels of an unfiltered table.
        candidates = [y for y in populated[:4] if y not in title_rows]
        for y in candidates:
            labels = [c for c in rows[y] if c.value is not None]
            if not all(c.data_type == "s" for c in labels):
                break
            if len(labels) > 1:
                headers.add(y)
                break
        if not headers and candidates and all(c.data_type == "s" for c in rows[candidates[0]]):
            headers.add(candidates[0])
    top = min(headers, default=populated[0])
    widths = {}
    heights = {}
    styles = {}
    start = top
    for y in sorted(rows):
        cells = sorted(rows[y], key=lambda c: c.column)
        first = str(cells[0].value or "").strip()
        if y in headers:
            role = "head"
            start = y
        elif y in totals or _SUM.fullmatch(first):
            role = "total"
        elif y < top:
            role = "title" if y == populated[0] else "subtitle"
        else:
            role = "stripe" if (y - start) % 2 == 0 else "plain"
        metric = len(populated) == 1 and role == "total"
        height = 35 if metric or role == "title" else 28 if role in ("head", "total") else 21
        for cell in cells:
            kind = role
            if metric:
                kind = "head" if cell == cells[0] else "metric"
            elif cell.data_type == "f" and role in ("plain", "stripe"):
                kind += "_result"
            text = "" if cell.value is None else str(cell.value)
            lines = text.splitlines() or [""]
            length = max(map(len, lines))
            pad = 7 if role == "head" else 4
            if cell.data_type == "f":
                width = 24 if metric else 19
            elif role in ("title", "subtitle") and y in title_rows:
                width = 18
            elif cell.is_date:
                width = 21
            elif cell.data_type == "n" and cell.value is not None:
                width = max(16, min(32, length + 8))
            else:
                width = max(14, min(44, length + pad))
            widths[cell.column] = max(width, widths.get(cell.column, 0))
            wrap = cell.data_type == "s" and (len(lines) > 1 or length + pad > 44)
            if wrap:
                height = max(height, min(64, 17 * sum(max(1, ceil(len(line) / 39)) for line in lines) + 7))
            styles[cell.coordinate] = kind, wrap
        heights[y] = height
    return styles, widths, heights


def _dimensions(root, data, widths):
    columns = root.find(_MAIN + "cols")
    if columns is None:
        columns = ET.Element(_MAIN + "cols")
        root.insert(root.index(data), columns)
    for col in columns:
        low, high = int(col.get("min")), int(col.get("max"))
        if low != high:
            # Keep grouped and outlined columns intact.
            for index in range(max(1, low), min(512, high) + 1):
                widths.pop(index, None)
            continue
        desired = widths.pop(low, 0)
        if desired > float(col.get("width", "0")) and col.get("hidden") not in ("1", "true"):
            col.set("width", str(desired))
            col.set("customWidth", "1")
    for index, width in sorted(widths.items()):
        ET.SubElement(
            columns, _MAIN + "col", min=str(index), max=str(index), width=str(width), customWidth="1"
        )
    columns[:] = sorted(columns, key=lambda node: int(node.get("min")))


def _sheet(root, sheet, styles):
    cells, widths, heights = _layout(sheet)
    if not cells:
        return False
    data = root.find(_MAIN + "sheetData")
    check(data is not None, _INVALID, 422)
    _dimensions(root, data, widths)
    props = root.find(_MAIN + "sheetPr")
    if props is None:
        props = ET.Element(_MAIN + "sheetPr")
        root.insert(0, props)
    old_color = props.find(_MAIN + "tabColor")
    if old_color is not None:
        props.remove(old_color)
    props.insert(0, ET.Element(_MAIN + "tabColor", rgb="FF" + styles.palette.accent))
    for view in root.iter(_MAIN + "sheetView"):
        view.set("showGridLines", "0")
    for row in data.iterchildren(_MAIN + "row"):
        height = heights.get(int(row.get("r", "0")))
        if height and height > float(row.get("ht", "0")) and row.get("hidden") not in ("1", "true"):
            row.set("ht", str(height))
            row.set("customHeight", "1")
        for node in row.iterchildren(_MAIN + "c"):
            if rule := cells.pop(node.get("r"), None):
                node.set("s", styles.style(int(node.get("s", "0")), *rule))
    check(not cells, _INVALID, 422)
    return True


def _selection(root, sheet, styles, scope):
    keys = {key.rpartition("!")[2] for key in selection_cells(scope, {sheet.title}, edit=True)}
    left, top, right, bottom = range_boundaries(scope.rpartition("!")[2])
    check(
        not any(
            area.min_col <= right
            and area.max_col >= left
            and area.min_row <= bottom
            and area.max_row >= top
            for area in sheet.merged_cells.ranges
        ),
        "Verbundene Zellen können hier nicht einzeln gestaltet werden.",
        422,
    )
    cells = {c.coordinate for c in sheet._cells.values() if c.coordinate in keys and c.value is not None}
    check(cells, "Mindestens eine ausgefüllte Zelle markieren.", 422)
    data = root.find(_MAIN + "sheetData")
    check(data is not None, _INVALID, 422)
    for row in data.iterchildren(_MAIN + "row"):
        for node in row.iterchildren(_MAIN + "c"):
            if node.get("r") in cells:
                node.set("s", styles.style(int(node.get("s", "0")), "selection", False))
                cells.remove(node.get("r"))
    check(not cells, _INVALID, 422)
    return True


def design_book(raw, book, name, scope=None):
    """Edit only worksheet presentation and styles, preserving Excel's original cached values."""
    check(name in PALETTES, "Unbekanntes Design", 422)
    selected = scope.rpartition("!")[0] if scope else None
    if scope:
        selection_cells(scope, set(book.sheetnames), edit=True)
    check(
        not any(s.protection.sheet for s in book.worksheets if not scope or s.title == selected),
        "Blatt geschützt",
        422,
    )
    check(sum(len(s._cells) for s in book.worksheets) <= 80000, "Arbeitsmappe zu groß", 413)
    out = BytesIO()
    with ZipFile(BytesIO(raw)) as archive, ZipFile(out, "w", compression=ZIP_DEFLATED) as result:
        links = {
            rel.get("Id"): rel.get("Target")
            for rel in xml(archive.read("xl/_rels/workbook.xml.rels"))
            if rel.get("Type", "").endswith("/worksheet")
        }
        parts = {}
        for ref in xml(archive.read("xl/workbook.xml")).iter(_MAIN + "sheet"):
            target = links.get(ref.get(_RID))
            if target:
                path = target[1:] if target.startswith("/") else "xl/" + target
                check(path in archive.namelist() and path.startswith("xl/worksheets/"), _INVALID, 422)
                parts[path] = ref.get("name")
        check(set(parts.values()) == {s.title for s in book.worksheets}, _INVALID, 422)
        check("xl/styles.xml" in archive.namelist(), _INVALID, 422)
        root = xml(archive.read("xl/styles.xml"))
        styles = _Styles(root, PALETTES[name])
        for path in archive.namelist():
            if path == "xl/styles.xml":
                continue
            blob = archive.read(path)
            if path in parts and (not scope or parts[path] == selected):
                sheet = xml(blob)
                current = book[parts[path]]
                if _selection(sheet, current, styles, scope) if scope else _sheet(sheet, current, styles):
                    blob = ET.tostring(sheet, encoding="utf-8")
            result.writestr(path, blob)
        check(styles.cache, "Das Design benötigt mindestens ein ausgefülltes Blatt", 422)
        result.writestr("xl/styles.xml", ET.tostring(root, encoding="utf-8"))
    return out.getvalue()
