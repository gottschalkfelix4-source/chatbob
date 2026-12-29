"""Three-way comparison for manual value edits. A plan never writes a draft or a version."""

from .db import check, decode, encode
from .document_sources import selection_cells

_INCOMPATIBLE = "Die Struktur hat sich geändert. Änderungen als separate Kopie prüfen oder neu beginnen."
_MIME = {"xlsx", "docx", "pptx", "csv", "tsv"}


def values_only(ops):
    return bool(ops) and all(
        isinstance(op, dict)
        and isinstance(op.get("target"), str)
        and 0 < len(op["target"]) <= 220
        and op.get("op", "set") == "set"
        and op.keys() <= {"op", "value", "target", "before"}
        and "value" in op
        and (op["value"] is None or type(op["value"]) in (str, float, int, bool))
        for op in ops
    )


def _values(ops):
    check(
        isinstance(ops, list) and 0 < len(ops) <= 250 and len(encode(ops)) <= 1000000 and values_only(ops),
        "Nur einzelne Werte und Textänderungen lassen sich zusammenführen.",
        422,
    )
    # The editor records each keystroke group for undo: only its last value is the user's intent.
    return {op["target"]: op["value"] for op in ops}


def _anchors(data):
    return {a["anchor"]: a.get("raw", a["text"]) for a in decode(data)}


def _same(a, b):
    # Don't accidentally treat text '001', 1, True, or an empty cell as the same value.
    return (type(a) is type(b) or (type(a) in (float, int) and type(b) in (float, int))) and a == b


def comparison(c, user, f, row, body):
    base, live, oid = row["rev"], f["rev"], f["id"]
    check(
        f["meta"]["ext"] in _MIME and not f["expires"] and not f["meta"].get("readonly"),
        "Dieses Dokument kann nicht zusammengeführt werden.",
        422,
    )
    # Never reapply positional edits across insertion, deletion, sorting or a restore.
    # Older files acquire a trusted boundary on their first value edit after upgrading.
    check(f["meta"].get("mergeSince", live) <= base <= live, _INCOMPATIBLE, 409)
    saved_row = c.one("SELECT data FROM drafts WHERE owner=? AND slot=?", user.id, "edit:" + oid)
    saved = decode(saved_row["data"]) if saved_row else {}
    check(
        not body.get("proposal") and not saved.get("proposal"),
        "Einen KI-Vorschlag bitte neu planen oder zuerst abschließen.",
        409,
    )
    token = saved.get("_etag")
    concurrent = bool(saved and token != body.get("_ifMatch"))
    check(base < live or concurrent, "Keine parallele Änderung vorhanden.", 409)
    check(
        not concurrent or saved.get("base") == live,
        "Der andere Entwurf hat eine ältere Basis. Bitte öffne ihn zuerst.",
        409,
    )
    mine = _values(body.get("changes"))
    theirs = _values(saved.get("changes")) if concurrent else {}
    check(len(mine.keys() | theirs.keys()) <= 250, "Zu viele Änderungen für einen Entwurf.", 422)
    old = _anchors(row["anchors"])
    latest = c.one("SELECT anchors FROM versions WHERE object=? AND rev=?", oid, live)
    check(latest, "Dateiversion nicht verfügbar", 409)
    current = _anchors(latest["anchors"])
    results = []
    for target in dict.fromkeys((*theirs, *mine)):
        if f["meta"]["type"] == "sheet" and not (target in old and target in current):
            check(
                ":" not in target.rpartition("!")[2]
                and selection_cells(target, set(f["meta"].get("sheetNames") or []), edit=True) == [target],
                "Zelladresse prüfen",
                422,
            )
        else:
            check(target in old and target in current, _INCOMPATIBLE, 409)
        before, value = old.get(target), current.get(target)
        remote = theirs.get(target, value)
        local = mine.get(target, before)
        mine_changed = target in mine and not _same(before, local)
        other_changed = target in theirs or not _same(before, value)
        conflict = mine_changed and other_changed and not _same(local, remote)
        results.append(
            {
                "target": target,
                "before": before,
                "current": value,
                "theirs": remote,
                "otherDraft": target in theirs,
                "mine": local,
                "conflict": conflict,
                "choice": None if conflict else "mine" if mine_changed else "theirs",
            }
        )
    return {
        "base": live,
        "original": base,
        "draftBase": saved.get("base"),
        "_etag": token,
        "cells": results,
    }
