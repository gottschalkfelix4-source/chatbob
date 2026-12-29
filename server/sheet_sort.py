"""Reorder whole records while preserving links and verified row formulas."""

import re
from copy import copy
from datetime import date, time, timedelta

from openpyxl.formula.tokenizer import Tokenizer, TokenizerError
from openpyxl.utils.datetime import to_excel

from .db import check
from .formula import Calculator, bounds, split_ref

_UNSAFE = "Diese Sortierung würde Bezüge oder die Zeilenstruktur verändern. In Office prüfen."
_TOTALS = {"SUM(", "PRODUCT(", "MIN(", "MAX(", "AVERAGE(", "COUNT(", "COUNTA("}
_LOCAL = _TOTALS | {"ROUND(", "IF(", "ABS("}


def sort_key(val, kind, epoch):
    if kind == "e":
        return 3, str(val)
    if isinstance(val, bool):
        return 2, int(val)
    if isinstance(val, (date, time, timedelta)):
        return 0, to_excel(val, epoch)
    if isinstance(val, (int, float)):
        return 0, val
    return 1, str(val).casefold()


def intersects(source, owner, sheet, area):
    name, rg = split_ref(source, owner)
    x, y, x2, y2 = bounds(rg)
    left, top, right, bottom = area
    return (
        name.casefold() == sheet.title.casefold()
        and x <= right
        and x2 >= left
        and y <= bottom
        and y2 >= top,
        (x, y, x2, y2),
    )


def formulas(sheet, area):
    # Keep formula positions unchanged. Only equivalent row-local expressions
    # are invariant under a permutation. A partial sum or direct reference on
    # another sheet could otherwise silently switch the record it refers to.
    left, top, right, bottom = area
    patterns = {}
    counts = {}
    for page in sheet.parent:
        for cell in list(page._cells.values()):
            if cell.data_type != "f":
                continue
            inside = page is sheet and left <= cell.column <= right and top <= cell.row <= bottom
            tokens = [t for t in Tokenizer(cell.value).items if t.type != "WHITE-SPACE"]
            signature = []
            for token in tokens:
                text = token.value
                if token.type == "FUNC" and token.subtype == "OPEN":
                    check(text.upper() in _LOCAL, _UNSAFE, 409)
                if token.type == "OPERAND" and token.subtype == "RANGE":
                    touched, (x, y, x2, y2) = intersects(text, page.title, sheet, area)
                    if inside:
                        check(
                            touched
                            and left <= x <= x2 <= right
                            and y == y2 == cell.row
                            and not re.search(r"\$\d", text.rsplit("!", 1)[-1]),
                            _UNSAFE,
                            409,
                        )
                        text = (x, x2)
                    elif touched:
                        check(
                            y == top
                            and y2 == bottom
                            and left <= x <= x2 <= right
                            and len(tokens) == 3
                            and tokens[0].value.upper() in _TOTALS
                            and tokens[1] is token
                            and tokens[2].value == ")",
                            _UNSAFE,
                            409,
                        )
                signature.append((token.type, token.subtype, text))
            if inside:
                col = cell.column
                check(patterns.setdefault(col, signature) == signature, _UNSAFE, 409)
                counts[col] = counts.get(col, 0) + 1
    check(all(n == bottom - top + 1 for n in counts.values()), _UNSAFE, 409)


def charts(sheet, area):
    left, top, right, bottom = area
    for page in sheet.parent:
        for chart in page._charts:
            check(
                type(chart).__name__ in ("BarChart", "LineChart", "PieChart")
                and len(chart._charts) == 1
                and not getattr(getattr(chart.title, "tx", None), "strRef", None),
                _UNSAFE,
                409,
            )
            for series in chart.series:
                check(not series.errBars and not series.dPt, _UNSAFE, 409)
                links = []
                for key in ("val", "cat", "tx"):
                    source = getattr(series, key, None)
                    ref = getattr(source, "numRef", None) or getattr(source, "strRef", None)
                    if ref is None and key == "tx":
                        continue
                    check(ref is not None, _UNSAFE, 409)
                    touched, (x, y, x2, y2) = intersects(ref.f, page.title, sheet, area)
                    if touched:
                        check(
                            key != "tx" and left <= x == x2 <= right and y == top and y2 == bottom,
                            _UNSAFE,
                            409,
                        )
                        links.append(key)
                        if hasattr(ref, "numCache"):
                            ref.numCache = None
                        else:
                            ref.strCache = None
                check(not links or links == ["val", "cat"], _UNSAFE, 409)


def sort_records(sheet, area, direction, key=None):
    a, b, c, d = area
    check(direction in ("asc", "desc"), "Sortierreihenfolge prüfen", 422)
    key = a if key is None else key
    check(type(key) is int and a <= key <= c, "Sortierspalte außerhalb der Auswahl", 422)
    if sheet.auto_filter.ref:
        left, header, right, bottom = bounds(sheet.auto_filter.ref)
        if b <= bottom and d >= header and a <= right and c >= left:
            check(
                a == left and c == right and b >= header and d <= bottom,
                "Für eine Sortierung die vollständigen gefilterten Zeilen markieren",
                409,
            )
            if b == header:
                b += 1
    check(b < d, "Mindestens zwei Datenzeilen zum Sortieren markieren", 422)
    book = sheet.parent
    check(
        not sheet.tables
        and not sheet._images
        and not book.defined_names
        and not sheet.auto_filter.filterColumn
        and not sheet.auto_filter.sortState
        and not any(s.defined_names for s in book)
        and not any(
            r.min_row <= d and r.max_row >= b and r.min_col <= c and r.max_col >= a
            for r in sheet.merged_cells.ranges
        )
        and not any(b <= n <= d and r.hidden for n, r in sheet.row_dimensions.items()),
        _UNSAFE,
        409,
    )
    try:
        formulas(sheet, (a, b, c, d))
        charts(sheet, (a, b, c, d))
        calc = Calculator(book)
        ranked, empty = [], []
        for i in range(b, d + 1):
            cell = sheet.cell(i, key)
            val = calc.at(sheet.title, cell.coordinate) if cell.data_type == "f" else cell.value
            if val is None or val == "":
                empty.append(i)
            else:
                ranked.append((sort_key(val, cell.data_type, book.epoch), i))
        ordered = [i for _, i in sorted(ranked, key=lambda x: x[0], reverse=direction == "desc")] + empty
    except (ValueError, KeyError, TypeError, IndexError, TokenizerError, ArithmeticError, RecursionError):
        check(False, _UNSAFE, 409)
    data = [
        [
            (cell.value, cell.data_type, copy(cell._style), copy(cell.comment), copy(cell.hyperlink))
            for cell in row
        ]
        for row in sheet.iter_rows(min_row=b, max_row=d, min_col=a, max_col=c)
    ]
    for dest, old in enumerate(ordered, b):
        for j, (val, kind, style, note, link) in enumerate(data[old - b], a):
            cell = sheet.cell(dest, j)
            # Formula coordinates stay in place, text starting with '=' stays text.
            formula = cell.value if kind == "f" else val
            cell.hyperlink, cell.comment = link, note
            cell.value, cell.data_type, cell._style = formula, kind, style
