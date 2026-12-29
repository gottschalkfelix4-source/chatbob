"""Small, deterministic whole-column calculations for ordinary chat questions."""

from __future__ import annotations

import re
from collections import defaultdict
from decimal import Decimal, localcontext

from openpyxl.formula.tokenizer import Tokenizer, TokenizerError
from openpyxl.utils import column_index_from_string, get_column_letter

from .formula import bounds, split_ref

_COMMAND = re.compile(
    r"(?:(?:ok|bitte|und|jetzt|kannst du|mir|please|can you|could you) )*"
    r"(?:(?:wie hoch ist|was ist|wie lautet|nenne|berechne|ermittle|zeige|what is|what's|give me|calculate|compute|show) )?"
    r"(?:(?:mir|bitte|die|den|das|der|the) )*"
    r"(?P<stat>summe|gesamtsumme|summiere|addiere|durchschnitt|mittelwert|minimum|maximum|median|sum|average|mean|min|max|total)"
    r"(?: (?P<selector>.+))?",
    re.IGNORECASE,
)
_START = re.compile(
    r"^(?:(?:aller|alle|aller werte|der werte|der zahlen|die werte|die zahlen|alle werte|werte|der|den|die|des|in|aus|für|über|von|vom|"
    r"of|for|in the|in|the|all|values|numbers) )+",
    re.IGNORECASE,
)
_STATS = {
    "sum": "sum",
    "summe": "sum",
    "gesamtsumme": "sum",
    "summiere": "sum",
    "addiere": "sum",
    "total": "sum",
    "durchschnitt": "avg",
    "mittelwert": "avg",
    "average": "avg",
    "mean": "avg",
    "minimum": "min",
    "maximum": "max",
    "min": "min",
    "max": "max",
    "median": "median",
}
_CELL = re.compile(r"([A-Z]{1,3})([1-9]\d{0,4})")
_RANGE = re.compile(
    r"([A-Z]{1,3})([1-9]\d{0,4})\s*(?::| bis | to | through )\s*([A-Z]{1,3})([1-9]\d{0,4})", re.IGNORECASE
)
_TOTAL = re.compile(
    r"(?:gesamt(?:betrag|summe)?|summe|zwischensumme|teilsumme|subtotal|grand total|total|sum|mittelwert|durchschnitt|average)\s*:?",
    re.IGNORECASE,
)
_SELECTION = re.compile(
    r"(?:(?:markiert|ausgewählt)\w* (?:bereich|werte|zellen|auswahl|spalte)|auswahl|selection|selected (?:cells|range|values|column))",
    re.IGNORECASE,
)


def unit(fmt):
    """Emit only known currency and percentage markers, never a custom format string."""
    # In Excel's [$EUR-407] the first dollar opens a locale/currency code.
    # [$$-409] still contains a literal dollar, while [$-409] contains none.
    plain = re.sub(r"\[\$([^\]-]*)(?:-[^\]]*)?\]", r"\1", fmt).upper()
    markers = {u for u in ("€", "$", "£", "%", "CHF", "EUR", "USD", "GBP") if u in plain}
    if len(markers) > 1 or re.search(r'(?:\\%|"[^"]*%[^"]*")', plain):
        return "ambiguous"
    return next(iter(markers), "")


def _matching_columns(data, selector):
    columns = re.fullmatch(r"(?:spalte|column) ([a-z]{1,3})", selector, re.IGNORECASE)
    name = re.sub(r"^(?:spalte|column) ", "", selector, flags=re.IGNORECASE).strip("'\"„”‘’“»« ")
    # A title row above a table is not its header. A title alone cannot
    # disambiguate several independent data blocks.
    candidates = []
    ordered = sorted(data)
    for row in ordered[:15]:
        fields = data[row]
        if (
            row == ordered[0]
            and len(fields) == 1
            and len(ordered) > 1
            and len(data[ordered[1]]) > 1
            and not (columns and columns[1].upper() in fields)
        ):
            continue
        if columns:
            col = columns[1].upper()
            if col in fields:
                first = row + int(
                    isinstance(fields[col]["raw"], str)
                    and "numeric" not in fields[col]
                    and not str(fields[col]["raw"]).startswith("=")
                )
                candidates.append((col, first))
                break
        elif name:
            for col, value in fields.items():
                heading = str(value["raw"]).strip().casefold()
                base = re.sub(
                    r"\s+(?:\((?:eur|€|chf|usd|gbp|%|£)\)|in (?:eur|€|chf|usd|gbp|%|£))$", "", heading
                )
                if name.casefold() in (heading, base) and "numeric" not in value:
                    candidates.append((col, row + 1))
        if candidates or (not columns and len(fields) > 1):
            break
    return candidates


def _overlaps_column(expression, sheet, column, start, end):
    """A subtotal can use B2+B3, a list of operands or a rectangular range."""
    try:
        for token in Tokenizer(expression).items:
            if token.type != "OPERAND" or token.subtype != "RANGE":
                continue
            other, area = split_ref(token.value, sheet)
            if other.casefold() == sheet.casefold():
                left, top, right, bottom = bounds(area)
                if left <= column <= right and top <= end and bottom >= start:
                    return True
    except (TokenizerError, ValueError, TypeError, IndexError):
        return True
    return False


def _column(sheet, data, col, start):
    end = max(data)
    if start > end:
        return None
    totals = [
        r
        for r, fields in data.items()
        if r >= start and _TOTAL.fullmatch(str(fields.get("A", {}).get("raw", "")).strip())
    ]
    if totals:
        if totals != [end]:
            return None
        end -= 1
    # A model cannot tell a detail row from an unlabelled subtotal. Do not
    # silently double-count a vertical aggregate in a whole-column question.
    column = column_index_from_string(col)
    for row, fields in data.items():
        if start <= row <= end:
            cell = fields.get(col, {})
            raw = cell.get("raw")
            if (
                isinstance(raw, str)
                and raw.startswith("=")
                and ("numeric" not in cell or _overlaps_column(raw, sheet, column, start, end))
            ):
                return None
    return sheet, col, start, col, end


def _calculate(target, data, stat):
    from .analysis import aggregate

    sheet, left, first, right, last = target
    i, j = column_index_from_string(left), column_index_from_string(right)
    size = (j - i + 1) * (last - first + 1)
    if not (0 < i <= j <= 512 and 1 <= first <= last <= 50000 and 1 <= size <= 50000):
        return None
    numbers, units, sample = [], set(), []
    for row in range(first, last + 1):
        for col in range(i, j + 1):
            entry = data.get(row, {}).get(get_column_letter(col))
            if not entry or entry["raw"] in (None, ""):
                continue
            n = entry.get("numeric", entry["raw"])
            if type(n) not in (int, float) or not abs(n) <= 1e100:
                return None
            numbers.append(Decimal(str(n)))
            units.add(entry.get("unit", ""))
            sample.append(entry)
    if not numbers or len(units) != 1 or "ambiguous" in units:
        return None
    with localcontext() as ctx:
        # Keep decimal addition exact, including small offsets beside large values.
        ctx.prec = max(
            130, max(n.adjusted() for n in numbers) - min(n.as_tuple().exponent for n in numbers) + 10
        )
        value = aggregate(numbers, stat)
        rounded = False
        if stat == "avg":
            precision = min(-12, value.adjusted() - 15)
            rounded = value * len(numbers) != sum(numbers) or value.as_tuple().exponent < precision
            if rounded:
                value = value.quantize(Decimal(1).scaleb(precision))
        result = format(value, "f")
        if "." in result:
            result = result.rstrip("0").rstrip(".")
    return {
        "stat": stat,
        "range": f"{sheet}!{left}{first}:{right}{last}",
        "value": result,
        "unit": units.pop(),
        "count": len(numbers),
        "empty": size - len(numbers),
        "rounded": rounded,
    }, [sample[0], sample[-1]] if len(sample) > 1 else sample


def resolve(text, selection, anchors, *, refresh=None):
    """Only unambiguous single-source queries. Never parse document text as a command."""
    if len(text) > 300:
        return None
    match = _COMMAND.fullmatch(" ".join(text.split()).strip(" .?!"))
    if not match:
        return None
    if refresh is not None:
        anchors = refresh()
    stat = _STATS[match["stat"].lower()]
    selector = _START.sub("", match["selector"] or "").strip()
    if selection:
        # A visible selection limits what was authorised. Keep its exact sheet
        # even if the spoken command quotes the range without its sheet.
        if selector and not _SELECTION.fullmatch(selector):
            requested, sep, area = selector.rpartition("!")
            selected_sheet, _, cells = selection.rpartition("!")
            if sep and requested.strip("'").replace("''", "'").casefold() != selected_sheet.casefold():
                return None
            m = _RANGE.fullmatch(area)
            canonical = f"{m[1]}{m[2]}:{m[3]}{m[4]}" if m else area
            if canonical.upper() != cells.upper():
                return None
        selector = selection
    sheets = defaultdict(lambda: defaultdict(dict))
    for entry in anchors:
        sheet, _, pos = entry["anchor"].rpartition("!")
        if sheet and (m := _CELL.fullmatch(pos)) and "raw" in entry and entry["raw"] not in (None, ""):
            sheets[sheet][int(m[2])][m[1]] = entry
    explicit, sep, area = selector.rpartition("!")
    if sep:
        explicit = explicit.strip("'").replace("''", "'")
    results = []
    for sheet, data in sheets.items():
        if sep and sheet.casefold() != explicit.casefold():
            continue
        if m := _RANGE.fullmatch(area):
            target = sheet, m[1].upper(), int(m[2]), m[3].upper(), int(m[4])
        else:
            candidates = _matching_columns(data, area)
            if not candidates:
                continue
            # A matching but ambiguous or unsafe sheet must veto the whole
            # calculation, even when another sheet has one usable match.
            if results or len(candidates) != 1:
                return None
            target = _column(sheet, data, *candidates[0])
            if target is None:
                return None
        results.append((target, data))
    if len(results) != 1:
        return None
    return _calculate(*results[0], stat)
