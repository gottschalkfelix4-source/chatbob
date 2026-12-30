"""Server-owned review groups for a versioned, already validated AI draft."""

from __future__ import annotations

from collections import defaultdict

from openpyxl.formula.tokenizer import Tokenizer, TokenizerError
from openpyxl.utils import get_column_letter, range_boundaries

from .db import check, db, decode
from .formula import bounds, split_ref
from .policy import current, require

_EXPIRED = "Vorschlag erledigt oder überholt"
_INVALID = "Nur eindeutige Ziele des Vorschlags auswählen und deren Werte korrigieren"
_STATIC = {"SUM", "MIN", "MAX", "AVERAGE", "COUNT", "COUNTA", "ABS", "ROUND", "IF"}


def _formula(value):
    return isinstance(value, str) and value.startswith("=")


def _key(anchor):
    name, coord = anchor.rsplit("!", 1)
    return name.casefold(), coord.upper()


def _dependencies(expressions, selected, merge):
    """Walk upstream from *changed formulas* only.

    Two otherwise independent inputs to an unchanged total can be selected
    separately. A changed total and its changed inputs must travel together.
    Use both the old and new graph, including manual corrections. No evaluation.
    """
    remaining = 300000
    for root in selected.keys() & expressions.keys():
        pending = [root]
        seen = set()
        while pending:
            node = pending.pop()
            if node in seen:
                continue
            seen.add(node)
            for formula in expressions[node]:
                if len(formula) > 8192:
                    raise ValueError()
                tokens = Tokenizer(formula).items
                if not tokens or len(tokens) > 1000:
                    raise ValueError()
                remaining -= len(tokens)
                if remaining < 0:
                    raise ValueError()
                for token in tokens:
                    if (
                        token.type == "FUNC"
                        and token.subtype == "OPEN"
                        and token.value[:-1].upper() not in _STATIC
                    ):
                        # Dynamic references or unsupported functions cannot be partitioned reliably.
                        raise ValueError()
                    if token.subtype == "ERROR":
                        raise ValueError()
                    if token.subtype != "RANGE":
                        continue
                    sheet, area = split_ref(token.value, node[0])
                    if ":" in sheet:
                        raise ValueError()
                    left, top, right, bottom = bounds(area)
                    remaining -= (right - left + 1) * (bottom - top + 1)
                    if remaining < 0 or left > right or top > bottom:
                        raise ValueError()
                    for col in range(left, right + 1):
                        prefix = get_column_letter(col)
                        for row in range(top, bottom + 1):
                            ref = (sheet.casefold(), prefix + str(row))
                            if ref in selected:
                                merge(selected[root], selected[ref])
                            elif ref in expressions and ref not in seen:
                                pending.append(ref)


def _groups(meta, ops, anchors, corrections):
    if ops[-1].get("op") == "design":
        data = [op for op in corrections if op.get("op") != "design"]
        groups = _groups(meta, ops[:-1], anchors, data) if len(ops) > 1 else []
        return [*groups, {"label": "Formatierung", "targets": ["@design"]}]
    targets = [op["target"] for op in ops]
    if all(op.get("op") == "appendRow" for op in ops):
        return [{"label": "Positionen und Berechnungen", "targets": targets}]
    if meta["ext"] != "xlsx" or len(targets) < 2:
        return [{"label": t, "targets": [t]} for t in targets]

    parent = {t: t for t in targets}

    def find(t):
        while parent[t] != t:
            parent[t] = parent[parent[t]]
            t = parent[t]
        return t

    def merge(first, second):
        parent[find(second)] = find(first)

    table = meta.get("blankTable") if meta.get("origin") == "chat" else None
    fill = all(op["before"] is None for op in ops)
    if fill and (area := meta.get("entryTable")):
        from openpyxl.utils import get_column_letter

        header = f"{area['sheet']}!{get_column_letter(area['columns'] + 1)}{area['header']}"
        if header in targets:
            # A column cannot be accepted independently of its heading.
            for t in targets:
                merge(header, t)
    row_keys = {}
    rows = {}
    if table or fill:
        for t in targets:
            sheet, coord = t.rsplit("!", 1)
            col, row, _, _ = range_boundaries(coord)
            if fill or (
                sheet == table["sheet"]
                and table["start"] <= row <= table["end"]
                and col <= table["columns"]
            ):
                row_keys[t] = label = f"{sheet}!{row}"
                merge(rows.setdefault(label, t), t)

    if anchors is not None:
        expressions = defaultdict(set)
        for a in anchors:
            if _formula(a.get("raw")):
                expressions[_key(a["anchor"])].add(a["raw"])
        for op in [*ops, *corrections]:
            if _formula(op["value"]):
                expressions[_key(op["target"])].add(op["value"])
        try:
            _dependencies(expressions, {_key(t): t for t in targets}, merge)
        except (ValueError, TypeError, IndexError, TokenizerError, OverflowError):
            # A named range, indirect lookup or an oversized dependency graph
            # is one indivisible review, never a guess about independence.
            for t in targets:
                merge(targets[0], t)

    ordered = defaultdict(list)
    for t in targets:
        ordered[find(t)].append(t)
    groups = []
    for members in ordered.values():
        label = " · ".join(members[:3])
        if len(members) > 3:
            label += f" (+{len(members) - 3})"
        if members[0] in row_keys and all(row_keys.get(t) == row_keys[members[0]] for t in members):
            label = row_keys[members[0]]
        groups.append({"label": label, "targets": members})
    return groups


def pending(c, p, eid):
    p.need("office")
    draft = c.one("SELECT * FROM edits WHERE owner=? AND id=?", p.id, eid)
    check(draft, "Vorschlag nicht verfügbar", 404)
    f = require(c, p, draft["object"], "file", "edit")
    check(draft["state"] == "pending" and draft["base"] == f["rev"], _EXPIRED, 409)
    return draft, f


def verify(c, p, snapshot):
    draft, _ = pending(c, p, snapshot["id"])
    check(snapshot == draft, _EXPIRED, 409)


def _selection(ops, corrections):
    check(isinstance(corrections, list) and 0 < len(corrections) <= len(ops), _INVALID, 422)
    if len(ops) == 1 and ops[0].get("op") == "conditional":
        check(ops == corrections, _INVALID, 422)
        return {ops[0]["target"]}
    available = {op["target"]: op.get("op", "set") for op in ops}
    chosen = set()
    for change in corrections:
        check(
            isinstance(change, dict)
            and (change.get("op") == "design" or set(change) <= {"target", "before", "value", "op"})
            and isinstance(change.get("target"), str)
            and change["target"] in available
            and change["target"] not in chosen
            and change.get("op", "set") == available[change["target"]]
            and (change.get("op") != "design" or change == ops[-1])
            and isinstance(change.get("value"), (str, int, float)),
            _INVALID,
            422,
        )
        chosen.add(change["target"])
    return chosen


def plan(p, eid, *, oid=None, base=None, corrections=None):
    """Build the same group plan for GET and commit, outside the write transaction."""
    check(isinstance(eid, str) and eid, "Vorschlag nicht verfügbar", 404)
    anchors = None
    with db() as c:
        user = current(c, p.session)
        draft, f = pending(c, user, eid)
        ops = decode(draft["changes"])
        if len(ops) > 1 and "entryTable" not in f["meta"] and all(op.get("before") is None for op in ops):
            from .chat_files import current_table

            f["meta"]["entryTable"] = current_table(c, f)
        if oid is not None:
            check(f["id"] == oid and draft["base"] == base, _EXPIRED, 409)
            chosen = _selection(ops, corrections)
        if (
            f["meta"]["ext"] == "xlsx"
            and len(ops) > 1
            and any(
                _formula(op.get("before")) or _formula(op.get("value"))
                for op in [*ops, *(corrections or ())]
            )
        ):
            row = c.one("SELECT anchors FROM versions WHERE object=? AND rev=?", f["id"], draft["base"])
            check(row, _EXPIRED, 409)
            anchors = row["anchors"]
    groups = _groups(f["meta"], ops, decode(anchors) if anchors is not None else None, corrections or ())
    if oid is not None:
        for group in groups:
            targets = set(group["targets"])
            check(
                not targets & chosen or targets <= chosen,
                "Zusammengehörige Änderungen vollständig auswählen",
                422,
            )
    return draft, ops, groups
