"""Bounded citation locations from the parts already authorized for one response."""

import re

from openpyxl.utils import get_column_letter, range_boundaries

from .db import check

MAX_LOCATIONS = 512
MAX_BYTES = 16_384


def selected_text(selection, kind, anchors):
    """Resolve one-based inclusive Unicode character offsets against this exact revision."""
    if kind not in ("document", "slides", "text") or " · " not in selection:
        return None
    pattern = re.fullmatch(r"([\w.]+) · ([1-9]\d{0,6})–([1-9]\d{0,6})", selection)
    check(pattern, "Textstelle erneut markieren", 422)
    key, first, last = pattern.groups()
    value = next((a.get("raw") for a in anchors if a["anchor"] == key), None)
    start, stop = int(first) - 1, int(last)
    check(isinstance(value, str) and 0 <= start < stop <= len(value), "Textstelle nicht verfügbar", 422)
    return key, value, start, stop


def text_operation(selection, segment, ops):
    """Only the replacement comes from the model. The surrounding runs come from the file."""
    key, original, start, stop = segment
    check(
        len(ops) == 1
        and isinstance(ops[0], dict)
        and set(ops[0]) == {"target", "before", "value"}
        and ops[0]["target"] == selection
        and isinstance(ops[0]["value"], str),
        "Änderung außerhalb der markierten Textstelle",
        422,
    )
    op = ops[0]
    check(op["before"] == original[start:stop], "Ausgangstext stimmt nicht", 409)
    result = original[:start] + op["value"] + original[stop:]
    check(len(result) <= 50000, "Text zu lang", 422)
    return key, [{"target": key, "before": original, "value": result}]


def selection_cells(selection, sheets, *, edit=False):
    """Resolve the editor's literal sheet name and bounded A1 range, including empty cells."""
    sheet, _, cells = selection.rpartition("!")
    check(
        sheet
        and sheet in sheets
        and re.fullmatch(r"[A-Z]{1,3}[1-9]\d{0,4}(?::[A-Z]{1,3}[1-9]\d{0,4})?", cells),
        "Blatt oder markierten Bereich erneut auswählen",
        422,
    )
    a, b, c, d = range_boundaries(cells)
    limit = 250 if edit else MAX_LOCATIONS
    check(
        1 <= a <= c <= 512 and 1 <= b <= d <= 50000 and (c - a + 1) * (d - b + 1) <= limit,
        f"Bitte einen Bereich mit höchstens {limit} Zellen markieren",
        422,
    )
    return [f"{sheet}!{get_column_letter(x)}{y}" for y in range(b, d + 1) for x in range(a, c + 1)]


def selected_values(selection, f, base, anchors, *, edit):
    """Persisted anchors omit blank cells. Only synthesize a blank on a verified sheet."""
    if not selection or f["meta"].get("type") != "sheet":
        return []
    if re.fullmatch(r"Diagramm [1-9]\d{0,3}", selection.rpartition("!")[2]):
        part = next((a for a in anchors if a.get("chart") and a["anchor"] == selection), None)
        check(part, "Diagramm fehlt", 422)
        check(not edit or part.get("editable"), "Diagrammtitel geschützt", 422)
        return [part]
    names = set(f["meta"].get("sheetNames", ())) if base == f["rev"] else set()
    names.update(a["anchor"].rpartition("!")[0] for a in anchors)
    keys = selection_cells(selection, names, edit=edit)
    index = {a["anchor"]: a for a in anchors}
    return [index.get(key, {"anchor": key, "text": key + " (leer)", "raw": None}) for key in keys]


def selected_range(selection, locations):
    sheet, _, cells = selection.rpartition("!")
    if not sheet or not re.fullmatch(r"[A-Z]{1,3}[1-9]\d{0,4}:[A-Z]{1,3}[1-9]\d{0,4}", cells):
        return False
    a, b, c, d = range_boundaries(cells)
    return (
        1 <= a <= c <= 512
        and 1 <= b <= d <= 50000
        and (c - a + 1) * (d - b + 1) <= MAX_LOCATIONS
        and all(
            f"{sheet}!{get_column_letter(x)}{y}" in locations
            for y in range(b, d + 1)
            for x in range(a, c + 1)
        )
    )


def source_locations(chosen, selection):
    """No copies of text, values or prompts. Preserve a verified late selection first."""
    found = dict.fromkeys(part.get("location") or part["anchor"] for part in chosen)
    ocr = {part["anchor"] for part in chosen if part.get("ocr")}
    locations, remaining = [], MAX_BYTES
    if selection in found or selected_range(selection, found):
        found.pop(selection, None)
        locations.append(selection)
        remaining -= len(selection.encode("utf-8"))
    for anchor in found:
        remaining -= len(anchor.encode("utf-8"))
        if remaining < 0 or len(locations) >= MAX_LOCATIONS:
            break
        locations.append(anchor)
    return {"sources": locations, "ocr": bool(ocr), "ocrSources": [x for x in locations if x in ocr]}
