"""Recheck a fixed document location against immutable, authorized revisions.

Only revision numbers are kept between checks. Values, computed results and
content fingerprints never enter a task, run, delivery, or notification.
"""

import re

from .db import check, decode
from .document_sources import selected_text, selection_cells
from .policy import require

_LOCATION = "Markierte Stelle nicht verfügbar. Datei öffnen und erneut auswählen."
_STALE = "Nur neu berechenbare Formeln können auf Änderungen geprüft werden."
_PATTERNS = {
    "document": r"(?:[A-Z]\d+|T\d+\.R\d+C\d+\.P\d+)",
    "slides": r"S\d+\.(?:\d+(?:\.(?:r\d+c\d+|v\d+))?|notes)",
    "text": r"L\d+",
}


def _records(c, file, rev, keys):
    # A range contains at most 250 keys. Read only the saved anchors, never
    # access the file content or invoke an Office worker during a timer tick.
    rows = c.all(
        """SELECT a.value AS part FROM versions v, json_each(v.anchors) a
           WHERE v.object=? AND v.rev=? AND json_extract(a.value,'$.anchor') IN ("""
        + ",".join("?" for _ in keys)
        + ")",
        file,
        rev,
        *keys,
    )
    items = [decode(row["part"]) for row in rows]
    check(len(items) == len({row["anchor"] for row in items}), _LOCATION, 422)
    return items


def _value(value):
    # Preserve the difference between numbers, booleans, text and blanks.
    return ("number" if type(value) in (float, int) else type(value).__name__, value)


def _cells(c, f, rev, anchor, compare):
    keys = selection_cells(anchor, set(f["meta"].get("sheetNames", ())), edit=True)
    records = _records(c, f["id"], rev, keys)
    if not records:
        check(c.one("SELECT 1 FROM versions WHERE object=? AND rev=?", f["id"], rev), _LOCATION, 422)
    contents = {}
    for part in records:
        raw = part.get("raw")
        computed = part.get("numeric")
        if f["meta"]["ext"] in ("csv", "tsv") and raw == "":
            # Editing a cell further right can add delimiters for empty
            # columns without changing their visible or stored content.
            continue
        if "calculation" in part:
            check(not compare or part["calculation"] == "verified", _STALE, 422)
            computed = part.get("result", computed)
        elif f["meta"]["ext"] == "xlsx" and isinstance(raw, str) and raw.startswith("="):
            # Pre-existing revisions have only the display text and numeric
            # evidence. Never interpret a stale cache as a calculated value.
            text = part["text"]
            prefix = part["anchor"] + " = " + raw + " → "
            if text.startswith(prefix):
                check(not compare or not text.endswith(" (nicht neu berechnet)"), _STALE, 422)
                if computed is None:
                    computed = text[len(prefix) :]
        contents[part["anchor"]] = (_value(raw), _value(computed))
    return contents


def selection_value(c, p, source, rev, anchor, *, compare=False):
    check(source and anchor, _LOCATION, 422)
    f = require(c, p, source, "file", "use")
    check(not f["expires"] and 0 < rev <= f["rev"], _LOCATION, 422)
    kind = f["meta"].get("type")
    if kind == "sheet":
        return _cells(c, f, rev, anchor, compare)
    key = anchor.partition(" · ")[0]
    check(kind in _PATTERNS and re.fullmatch(_PATTERNS[kind], key), _LOCATION, 422)
    parts = _records(c, source, rev, [key])
    check(len(parts) == 1 and "raw" in parts[0], _LOCATION, 422)
    if segment := selected_text(anchor, kind, parts):
        _, raw, start, end = segment
        return _value(raw[start:end])
    return _value(parts[0]["raw"])


def check_selection(c, p, source, rule):
    if rule.anchor:
        check(source, "Für eine Markierung eine Datei wählen", 422)
        selection_value(
            c,
            p,
            source["id"],
            source["rev"],
            rule.anchor,
            compare=rule.changesOnly or rule.repeat == "event",
        )


def compare_selection(c, user, f, rule, previous, evidence):
    """Compare with the last eligible revision, including through skipped ticks."""
    marker = "file:" + f["id"] + ":" + str(f["rev"])
    watch = rule.changesOnly or rule.repeat == "event"
    new = selection_value(c, user, f["id"], f["rev"], rule.anchor, compare=watch)
    if not watch:
        return "done", marker
    if not previous:
        return "baseline", marker
    before = int(previous.rpartition(":")[2])
    evidence["comparedRev"] = before
    if before != f["rev"]:
        old = selection_value(c, user, f["id"], before, rule.anchor, compare=True)
        if old != new:
            return "done", marker
    if previous.startswith("initial:") and rule.repeat != "once":
        return "baseline", marker
    return "unchanged", marker
