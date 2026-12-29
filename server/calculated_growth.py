"""Extend a single, fully recognized calculation table without moving user data."""

from __future__ import annotations

import re
from copy import copy
from math import isfinite

from openpyxl.utils import column_index_from_string as index
from openpyxl.utils import get_column_letter as letter
from openpyxl.utils import range_boundaries

from .calculated_sheet import grand_total, number_input, product, reference
from .db import check
from .table_math import unit

_INVALID = "Neue Positionen vollständig angeben. Formelspalte und Summenzeile berechnet Chatbob."
_UNSAFE = "Die Tabellenstruktur hat sich geändert. Berechnung, Bezüge und Summenzeile prüfen."


def recognize(sheets):
    """Infer from the actual workbook. Neither the file name nor stale metadata grant writes."""
    first = sheets[0]
    if not first.get("filter") or first.get("merged"):
        return None
    left, top, width, bottom = range_boundaries(first["filter"])
    if left != 1 or top != 1 or not width or width > 64 or not bottom or not 1 < bottom < 50000:
        return None
    name = first["name"]
    cells = first["cells"]
    formulas = {coord: c["raw"] for coord, c in cells.items() if c["type"] == "f"}
    if not formulas:
        return None
    footer = bottom + 1
    summary = cells.get(f"A{footer}", {}).get("raw") in ("Summe", "Total")
    report = ""
    result = quantity = price = 0
    for col in range(2, width + 1):
        field = letter(col)
        if summary and formulas.get(f"{field}{footer}") != grand_total(col, bottom):
            continue
        if match := re.fullmatch(r"=([A-Z]{1,2})2\*([A-Z]{1,2})2", formulas.get(field + "2", "")):
            quantity, price = index(match[1]), index(match[2])
            if not (1 < quantity <= width and 1 < price <= width and len({quantity, price, col}) == 3):
                return None
        elif summary:
            price = col
        else:
            continue
        result = col
        break
    if not result:
        return None
    key = letter(result)
    if summary:
        if formulas.pop(f"{key}{footer}", None) != grand_total(result, bottom):
            return None
        for other in sheets[1:]:
            b1 = other["cells"].get("B1", {})
            if b1.get("type") == "f" and b1["raw"] == reference(name, f"{key}{footer}"):
                if (
                    report
                    or other.get("cols") != 2
                    or other["rows"] != 1
                    or other["cells"].get("A1", {}).get("raw") not in ("Grand total", "Gesamtsumme")
                ):
                    return None
                report = other["name"]
            elif any(cell["type"] == "f" for cell in other["cells"].values()):
                return None
    currencies = set()
    for row in range(2, bottom + 1):
        if not cells.get(f"A{row}", {}).get("raw"):
            return None
        if quantity and formulas.pop(f"{key}{row}", None) != product(quantity, price, row):
            return None
        for col in {quantity, price} - {0}:
            cell = cells.get(letter(col) + str(row), {})
            marker = unit(cell.get("format", ""))
            if (
                type(cell.get("raw")) not in (int, float)
                or marker in ("ambiguous", "%")
                or (col == quantity and marker)
            ):
                return None
            if col == price:
                currencies.add(marker)
    if formulas or len(currencies) != 1:
        return None
    return {
        "quantity": quantity,
        "price": price,
        "result": result,
        "summary": summary,
        "report": report,
        "unit": currencies.pop(),
    }


def input_value(spec, col, value):
    if col not in (spec["quantity"], spec["price"]):
        return value
    return number_input(value, money=col == spec["price"], unit=spec.get("unit", ""), error=_INVALID)


def validate_rows(table, ops):
    """Only permit consecutive complete records. Never take computed fields from a client."""
    check(table and table.get("calculation"), _UNSAFE, 409)
    spec = table["calculation"]
    rows = {}
    for op in ops:
        check(
            isinstance(op, dict)
            and set(op) == {"op", "target", "before", "value"}
            and op["op"] == "appendRow"
            and isinstance(op["target"], str)
            and op["before"] is None,
            _INVALID,
            422,
        )
        name, _, coord = op["target"].rpartition("!")
        match = re.fullmatch(r"([A-Z]{1,2})([1-9]\d{0,4})", coord)
        check(name == table["sheet"] and match, _INVALID, 422)
        col, row = index(match[1]), int(match[2])
        record = rows.setdefault(row, {})
        value = op["value"]
        check(
            table["start"] <= row <= table["end"]
            and col <= table["columns"]
            and col not in record
            and (not spec["quantity"] or col != spec["result"])
            and type(value) in (str, int, float)
            and not str(value).lstrip().startswith("=")
            and str(value).strip(),
            _INVALID,
            422,
        )
        record[col] = input_value(spec, col, value)
    required = {1, spec["quantity"], spec["price"]} - {0}
    check(
        rows
        and sorted(rows) == list(range(table["start"], table["start"] + len(rows)))
        and all(required <= r.keys() for r in rows.values()),
        _INVALID,
        422,
    )
    return max(rows)


def relocate(book, sheet, spec, first, last):
    """The footer is intentionally outside AutoFilter. All other cells must be empty."""
    if not spec["summary"]:
        return
    col = letter(spec["result"])
    check(
        sheet[f"A{first}"].value in ("Summe", "Total")
        and sheet[f"{col}{first}"].value == grand_total(spec["result"], first - 1)
        and not sheet.tables
        and not sheet._images
        and not sheet.merged_cells.ranges
        and not sheet.protection.sheet
        and not sheet.print_area
        and not sheet.defined_names
        and not book.defined_names,
        _UNSAFE,
        409,
    )
    for (r, c), cell in list(sheet._cells.items()):
        if r >= first:
            check(
                r == first
                and (c in (1, spec["result"]) or cell.value is None)
                and not (cell.comment or cell.hyperlink),
                _UNSAFE,
                409,
            )
            sheet._move_cell(r, c, last - first + 1, 0)
    y = last + 1
    if first in sheet.row_dimensions:
        dim = copy(sheet.row_dimensions.pop(first))
        dim.index = y
        sheet.row_dimensions[y] = dim
    sheet[f"{col}{y}"] = grand_total(spec["result"], last)
    if name := spec["report"]:
        report = book[name]
        check(
            not report.protection.sheet and report["B1"].value == reference(sheet.title, f"{col}{first}"),
            _UNSAFE,
            409,
        )
        report["B1"] = reference(sheet.title, f"{col}{y}")


def complete(sheet, spec, first, last):
    for row in range(first, last + 1):
        for col in {spec["quantity"], spec["price"]} - {0}:
            num = sheet.cell(row, col).value
            check(type(num) in (float, int) and isfinite(num) and abs(num) < 1e15, _INVALID, 422)
        if q := spec["quantity"]:
            price = spec["price"]
            check(abs(sheet.cell(row, q).value * sheet.cell(row, price).value) < 1e15, _INVALID, 422)
            sheet.cell(row, spec["result"]).value = product(q, price, row)


def verify_growth(before, after, ops, expressions):
    """Reconstruct expected formula changes from submitted input rows, not generated bytes."""
    from .chat_files import entry_table

    table = entry_table(before)
    last = validate_rows(table, ops)
    spec = table["calculation"]
    name = table["sheet"]
    start = table["start"]
    col = letter(spec["result"])
    target = after["sheets"][0]
    check(target["filter"] == f"A1:{letter(table['columns'])}{last}", _UNSAFE, 409)
    if spec["summary"]:
        check(
            target["cells"].get(f"A{last + 1}", {}).get("raw")
            == before["sheets"][0]["cells"][f"A{start}"]["raw"],
            _UNSAFE,
            409,
        )
        expressions.pop((name, f"{col}{start}"))
        expressions[name, f"{col}{last + 1}"] = grand_total(spec["result"], last)
        if report := spec["report"]:
            expressions[report, "B1"] = reference(name, f"{col}{last + 1}")
    if qty := spec["quantity"]:
        for row in range(start, last + 1):
            expressions[name, f"{col}{row}"] = product(qty, spec["price"], row)
    check(recognize(after["sheets"]) == spec, _UNSAFE, 409)
