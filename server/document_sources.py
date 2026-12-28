"""Bounded citation locations from the parts already authorized for one response."""

import re

from openpyxl.utils import get_column_letter, range_boundaries

MAX_LOCATIONS = 512
MAX_BYTES = 16_384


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
    found = dict.fromkeys(part["anchor"] for part in chosen)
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
