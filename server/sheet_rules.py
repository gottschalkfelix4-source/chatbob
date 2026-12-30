"""Small, round-trippable XLSX numeric conditions. Never evaluate imported code."""

import operator
import re
from decimal import Decimal

from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.cell_range import CellRange
from openpyxl.xml.functions import tostring

from .db import check

COLORS = {
    "orange": ("FCDABC", "733912"),
    "green": ("D6EFDF", "145440"),
    "blue": ("D9E8FA", "164780"),
    "red": ("FCE1E6", "8E273C"),
}
TESTS = {
    ">": operator.gt,
    "<": operator.lt,
    ">=": operator.ge,
    "<=": operator.le,
    "=": operator.eq,
    "<>": operator.ne,
}
_LIMIT = 64
_NUMBER = r"[+-]?\d{1,15}(?:\.\d{1,12})?"
_EXPRESSION = re.compile(
    r"AND\(ISNUMBER\(([A-Z]{1,2}[1-9]\d{0,4})\),\1(>=|<=|<>|>|<|=)(" + _NUMBER + r")\)"
)
_INVALID = "Schwellenwert, Vergleich und Farbe prüfen."
_RELOAD = "Bedingte Formatierung geändert. Regel erneut öffnen."
_UNSUPPORTED = "Weitere bedingte Formatierungen in Excel prüfen."


def expression(ref, comparison, value):
    cell = ref.split(":")[0]
    return f"AND(ISNUMBER({cell}),{cell}{comparison}{value})"


def _rule(ref, comparison, value, tone):
    background, ink = COLORS[tone]
    return FormulaRule(
        formula=[expression(ref, comparison, value)],
        fill=PatternFill("solid", fgColor="FF" + background, bgColor="FF" + background),
        font=Font(color="FF" + ink),
    )


def describe(ref, rule):
    """Recognize only literal numeric rules produced by this editor."""
    if len(rule.formula) != 1 or rule.stopIfTrue or not rule.dxf or not rule.priority:
        return None
    if rule.type == "expression" and (match := _EXPRESSION.fullmatch(rule.formula[0])):
        address, comparison, value = match.groups()
        if ref.split(":")[0] != address:
            return None
        tone = next((name for name in COLORS if rule.dxf == _rule(ref, comparison, value, name).dxf), None)
        if not tone:
            return None
        legacy = False
    elif (
        rule.type == "cellIs"
        and rule.operator == "greaterThan"
        and re.fullmatch(_NUMBER, rule.formula[0])
        and rule.dxf.fill == PatternFill("solid", fgColor="FCDABC")
        and not any(
            (rule.dxf.font, rule.dxf.border, rule.dxf.numFmt, rule.dxf.alignment, rule.dxf.protection)
        )
    ):
        comparison, value, tone, legacy = ">", rule.formula[0], "orange", True
    else:
        return None
    return {
        "range": ref,
        "priority": rule.priority,
        "comparison": comparison,
        "threshold": value,
        "tone": tone,
        "legacy": legacy,
    }


def _area(size):
    return (size.max_col - size.min_col + 1) * (size.max_row - size.min_row + 1)


def _list(sheet):
    for group in sheet.conditional_formatting:
        for rule in sheet.conditional_formatting[group]:
            yield group, rule


def _known(group, rule):
    if len(group.sqref.ranges) != 1 or group.pivot:
        return None
    area = next(iter(group.sqref.ranges))
    if _area(area) > 20000 or area.max_col > 512 or area.max_row > 50000:
        return None
    return describe(str(area), rule)


def render_rules(sheet, cells, warnings):
    """Store the effective appearance separately from unchanged cell styles."""
    accepted, other = [], []
    budget = 120000
    for group, rule in _list(sheet):
        if len(accepted) + len(other) >= _LIMIT or len(group.sqref.ranges) > _LIMIT:
            warnings.append(_UNSUPPORTED)
            return []
        meta = _known(group, rule)
        if not meta:
            other.extend(group.sqref.ranges)
            continue
        area = next(iter(group.sqref.ranges))
        budget -= _area(area)
        if budget < 0:
            warnings.append(_UNSUPPORTED)
            return []
        accepted.append((area, meta))
    if other:
        warnings.append(_UNSUPPORTED)
    result = []
    for area, meta in sorted(accepted, key=lambda pair: pair[1]["priority"]):
        if any(not area.isdisjoint(r) for r in other):
            continue
        color, ink = COLORS[meta["tone"]]
        compare = TESTS[meta["comparison"]]
        value = Decimal(meta["threshold"])
        hits = unknown = 0
        for y in range(area.min_row, area.max_row + 1):
            for x in range(area.min_col, area.max_col + 1):
                cell = cells.get(f"{get_column_letter(x)}{y}")
                if not cell:
                    continue
                if cell.get("state") or cell["type"] == "e":
                    unknown += 1
                elif (
                    type(cell["value"]) in (int, float)
                    and "conditional" not in cell
                    and compare(Decimal(str(cell["value"])), value)
                ):
                    cell["conditional"] = {"fill": color, "ink": ink, "priority": meta["priority"]}
                    hits += 1
        result.append({**meta, "matches": hits, "unknown": unknown})
    return result


def canonical_threshold(raw):
    check(type(raw) in (str, int, float) and len(str(raw)) <= 38, _INVALID, 422)
    value = str(raw).strip().replace(",", ".")
    check(re.fullmatch(_NUMBER, value), _INVALID, 422)
    number = Decimal(value)
    check(abs(number) < Decimal("1e15") and len(number.normalize().as_tuple().digits) <= 15, _INVALID, 422)
    return format(number.normalize(), "f") if number else "0"


def edit_rule(sheet, ref, op):
    """A rule edit/removal must match the exact prior rule in this revision."""
    ref = str(CellRange(ref))
    area = CellRange(ref)
    prior = op.get("rule")
    removing = op.get("op") == "removeConditional"
    entries = list(_list(sheet))
    check(len(entries) <= _LIMIT, "Zu viele bedingte Formatierungen auf dem Blatt.", 422)
    if prior is not None or removing:
        check(
            isinstance(prior, dict)
            and set(prior) == {"priority", "comparison", "threshold", "tone", "legacy", "range"}
            and type(prior["priority"]) is int
            and type(prior["legacy"]) is bool,
            _RELOAD,
            409,
        )
        matches = [
            (group, rule)
            for group, rule in entries
            if prior["range"] == ref and _known(group, rule) == prior
        ]
        check(len(matches) == 1, _RELOAD, 409)
        group, old = matches[0]
        if removing:
            items = sheet.conditional_formatting[group]
            items.remove(old)
            if not items:
                del sheet.conditional_formatting[str(group.sqref)]
            return
    else:
        old = None
    check(len(entries) < _LIMIT or old is not None, "Zu viele bedingte Formatierungen auf dem Blatt.", 422)
    budget = _area(area)
    for group, rule in entries:
        if rule is old:
            continue
        check(
            all(area.isdisjoint(r) for r in group.sqref.ranges),
            "Der Bereich überschneidet sich mit einer Regel. Vorhandene Regel bearbeiten oder einen anderen Bereich wählen.",
            422,
        )
        if _known(group, rule):
            budget += _area(next(iter(group.sqref.ranges)))
    check(budget <= 120000, "Zu viele Zellen mit bedingter Formatierung.", 422)
    comparison, tone = op.get("comparison", ">"), op.get("tone", "orange")
    check(
        isinstance(comparison, str) and comparison in TESTS and isinstance(tone, str) and tone in COLORS,
        _INVALID,
        422,
    )
    new = _rule(ref, comparison, canonical_threshold(op.get("value")), tone)
    if old is not None:
        items = sheet.conditional_formatting[matches[0][0]]
        new.priority = old.priority
        items[items.index(old)] = new
    else:
        new.priority = 1 + max([r.priority for _, r in entries], default=0)
        check(new.priority <= 2147483647, _INVALID, 422)
        sheet.conditional_formatting.add(ref, new)


def rules_signature(sheet):
    """Verify operators, thresholds, priorities and differential styles after saving."""
    return sorted(
        (str(g.sqref), tostring(r.to_tree()), tostring(r.dxf.to_tree()) if r.dxf else b"")
        for g, r in _list(sheet)
    )
