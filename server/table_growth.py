"""Permit appending records only when generated charts can follow the whole table."""

from __future__ import annotations

import re

from openpyxl.utils import column_index_from_string, quote_sheetname, range_boundaries

from .db import check


def coordinates(chart):
    start = getattr(chart.anchor, "_from", None)
    if start is not None:
        return [start.col + 1, start.row + 1]
    return None


def source_column(ref, name, first, last):
    if not isinstance(ref, str):
        return None
    sheet, _, cells = ref.rpartition("!")
    if sheet != quote_sheetname(name):
        return None
    m = re.fullmatch(r"\$([A-Z]{1,2})\$(\d+)(?::\$\1\$(\d+))?", cells)
    if m and (int(m[2]), int(m[3] or m[2])) == (first, last):
        return column_index_from_string(m[1])
    return None


def longer_reference(ref, last):
    """Excel uses a single absolute cell instead of a range for one item."""
    sheet, _, cells = ref.rpartition("!")
    start = cells.split(":", 1)[0]
    return f"{sheet}!{start}:{start.rsplit('$', 1)[0]}${last}"


def growth_limit(sheet):
    """Return max data row, or zero for drawings that require manual placement."""
    if sheet._images or sheet.protection.sheet or sheet.tables:
        return 0
    if not sheet._charts:
        return 50000
    if not sheet.auto_filter.ref:
        return 0
    left, first, width, last = range_boundaries(sheet.auto_filter.ref)
    if left != 1 or first != 1 or not last or not width:
        return 0
    for chart in sheet._charts:
        pos = coordinates(chart)
        if (
            type(chart).__name__ != "BarChart"
            or not pos
            or pos[0] != 1
            or pos[1] < last + 2
            or getattr(chart.anchor, "to", None) is not None
            or len(chart._charts) != 1
            or len(chart.series) != 1
        ):
            return 0
        series = chart.series[0]
        if series.cat is None or series.val is None or series.val.numRef is None:
            return 0
        labels = series.cat.numRef or series.cat.strRef
        data = source_column(series.val.numRef.f, sheet.title, first + 1, last)
        if (
            labels is None
            or source_column(labels.f, sheet.title, first + 1, last) != 1
            or not data
            or not 1 < data <= width
            or series.errBars is not None
        ):
            return 0
    return first + 2500


def extend_charts(sheet, bottom, last):
    if not sheet._charts and not sheet._images and not sheet.tables:
        return
    check(last <= growth_limit(sheet), "Zeichnungen oder Tabellenbereich vor dem Ergänzen prüfen", 422)
    for chart in sheet._charts:
        serie = chart.series[0]
        for ref in (serie.val.numRef, serie.cat.numRef or serie.cat.strRef):
            ref.f = longer_reference(ref.f, last)
            if hasattr(ref, "numCache"):
                ref.numCache = None
            if hasattr(ref, "strCache"):
                ref.strCache = None
        chart.anchor._from.row += last - bottom


def expected_growth(original, updated, ops):
    """Check that the new filter ends at an actual direct addition, not a purported range."""
    if not original.get("charts") or not original.get("filter") or not updated.get("filter"):
        return 0
    old = range_boundaries(original["filter"])
    new = range_boundaries(updated["filter"])
    if old[:3] != new[:3] or old[3] >= new[3] or new[3] > original.get("growthLimit", 0):
        return 0
    for op in ops:
        name, _, coord = op["target"].rpartition("!")
        if (
            op.get("op", "set") in ("set", "appendRow")
            and name == original["name"]
            and re.fullmatch(r"[A-Z]{1,2}\d{1,5}", coord)
        ):
            col, row, _, _ = range_boundaries(coord)
            if col <= old[2] and row == new[3]:
                return new[3] - old[3]
    return 0
