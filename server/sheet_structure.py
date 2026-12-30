"""Conservative A1 updates for inserting one worksheet row or column on a working copy."""

import re
from dataclasses import dataclass

from openpyxl.formula.tokenizer import Tokenizer, TokenizerError
from openpyxl.utils import column_index_from_string, get_column_letter
from openpyxl.worksheet.cell_range import MultiCellRange

from .db import check
from .formula import bounds, safe, split_ref

_UNSUPPORTED = "Komplexer Tabellenbezug · Strukturänderung bitte in Office vornehmen"
_A1 = re.compile(r"(\$?)([A-Za-z]{1,3})(\$?)([1-9]\d{0,6})")


@dataclass(frozen=True)
class Insertion:
    sheet: str
    row: int
    col: int

    @classmethod
    def from_op(cls, op, default):
        sheet, area = split_ref(op["target"], default)
        left, top, _, _ = bounds(area)
        return cls(sheet, top if op["op"] == "addRow" else 0, left if op["op"] == "addColumn" else 0)

    def cell(self, address):
        match = _A1.fullmatch(address)
        check(match, _UNSUPPORTED, 409)
        xmark, x, ymark, y = match.groups()
        col, row = column_index_from_string(x), int(y)
        if self.col and col >= self.col:
            col += 1
        if self.row and row >= self.row:
            row += 1
        check(col <= 16384 and row <= 1048576, "Zellbezug außerhalb des Arbeitsblatts", 409)
        return f"{xmark}{get_column_letter(col)}{ymark}{row}"

    def reference(self, text, owner):
        sheet, sep, area = text.rpartition("!")
        if sep:
            if sheet.startswith("'"):
                check(re.fullmatch(r"'(?:[^']|'')+'", sheet), _UNSUPPORTED, 409)
                owner = sheet[1:-1].replace("''", "'")
            else:
                check(not any(x in sheet for x in "!:[]'"), _UNSUPPORTED, 409)
                owner = sheet
        parts = area.split(":")
        check(1 <= len(parts) <= 2 and all(_A1.fullmatch(v) for v in parts), _UNSUPPORTED, 409)
        if owner.casefold() != self.sheet.casefold():
            return text
        return sheet + sep + ":".join(self.cell(v) for v in parts)

    def expression(self, formula, owner):
        check(isinstance(formula, str) and formula.startswith("="), _UNSUPPORTED, 409)
        safe(formula)
        try:
            tokens = Tokenizer(formula).items
        except (TokenizerError, ValueError, IndexError):
            check(False, _UNSUPPORTED, 409)
        result = []
        changed = False
        for token in tokens:
            value = token.value
            if token.type == "FUNC" and token.subtype == "OPEN":
                check(
                    value.upper().split(".")[-1] not in ("INDIRECT(", "OFFSET(", "ADDRESS("),
                    _UNSUPPORTED,
                    409,
                )
            if token.type == "OPERAND" and token.subtype == "RANGE":
                value = self.reference(value, owner)
                changed |= value != token.value
            result.append(value)
        if not changed:
            return formula
        # The tokenizer can collapse repeated spaces. Don't normalize unfamiliar input.
        check("=" + "".join(token.value for token in tokens) == formula, _UNSUPPORTED, 409)
        out = "=" + "".join(result)
        safe(out)
        return out

    def _chart(self, chart, owner):
        check(
            type(chart).__name__ in ("BarChart", "LineChart", "PieChart")
            and len(chart._charts) == 1
            and not getattr(getattr(chart.title, "tx", None), "strRef", None),
            _UNSUPPORTED,
            409,
        )
        for series in chart.series:
            check(not getattr(series, "errBars", None), _UNSUPPORTED, 409)
            for attr in ("val", "cat", "tx"):
                source = getattr(series, attr, None)
                if source is None:
                    continue
                check(not getattr(source, "multiLvlStrRef", None), _UNSUPPORTED, 409)
                for name in ("numRef", "strRef"):
                    ref = getattr(source, name, None)
                    if ref is not None:
                        ref.f = self.reference(ref.f, owner)
                        # Recalculate from live worksheet values instead of exposing an old cache.
                        setattr(ref, name[:-3] + "Cache", None)
        if owner == self.sheet:
            if isinstance(chart.anchor, str):
                chart.anchor = self.cell(chart.anchor)
            else:
                for anchor in ("_from", "to"):
                    pos = getattr(chart.anchor, anchor, None)
                    if pos is None:
                        continue
                    if self.col and pos.col + 1 >= self.col:
                        pos.col += 1
                    if self.row and pos.row + 1 >= self.row:
                        pos.row += 1

    def _ranges(self, refs):
        return " ".join(self.reference(r, self.sheet) for r in str(refs).split())

    def _metadata(self, sheet):
        # Unsupported structures may bind to positions outside the insertion's sheet.
        check(
            not sheet.tables and not sheet.defined_names and not sheet._pivots,
            _UNSUPPORTED,
            409,
        )
        for rule in sheet.data_validations.dataValidation:
            for formula in (rule.formula1, rule.formula2):
                check(
                    not formula or re.fullmatch(r'"[^"]*"|[+-]?\d+(?:\.\d+)?', formula), _UNSUPPORTED, 409
                )
            if sheet.title == self.sheet:
                rule.sqref = MultiCellRange(self._ranges(rule.sqref))
        # Move the relative origin of a Chatbob condition with its target.
        from .sheet_rules import describe, expression

        rules = sheet.conditional_formatting._cf_rules
        pairs = list(rules.items())
        rules.clear()
        for key, entries in pairs:
            previous = str(key.sqref)
            if sheet.title == self.sheet:
                key.sqref = MultiCellRange(self._ranges(key.sqref))
            for entry in entries:
                if entry.type == "cellIs" and all(
                    re.fullmatch(r"[+-]?\d+(?:\.\d+)?", v) for v in entry.formula
                ):
                    continue
                safe = describe(previous, entry)
                check(safe and len(key.sqref.ranges) == 1, _UNSUPPORTED, 409)
                entry.formula = [expression(str(key.sqref), safe["comparison"], safe["threshold"])]
            rules[key] = entries
        for chart in sheet._charts:
            self._chart(chart, sheet.title)

    def _dimensions(self, sheet):
        if self.row:
            dimensions = sheet.row_dimensions
            for y in sorted((i for i in dimensions if i >= self.row), reverse=True):
                item = dimensions.pop(y)
                item.index = y + 1
                dimensions[y + 1] = item
        if self.col:
            dimensions = sheet.column_dimensions
            for key in sorted(dimensions, key=column_index_from_string, reverse=True):
                item = dimensions[key]
                idx = column_index_from_string(key)
                check((item.max or idx) == (item.min or idx) == idx, _UNSUPPORTED, 409)
                if idx >= self.col:
                    del dimensions[key]
                    item.index = get_column_letter(idx + 1)
                    item.min = item.max = idx + 1
                    dimensions[item.index] = item

    def apply(self, book):
        check(not book.defined_names, _UNSUPPORTED, 409)
        target = book[self.sheet]
        check(
            not target.merged_cells.ranges
            and not target._images
            and not target.print_area
            and not target.print_title_cols
            and not target.print_title_rows
            and not target.auto_filter.filterColumn
            and not target.auto_filter.sortState,
            _UNSUPPORTED,
            409,
        )
        for sheet in book:
            self._metadata(sheet)
            for cell in list(sheet._cells.values()):
                link = getattr(cell, "hyperlink", None)
                check(not link or not link.location, _UNSUPPORTED, 409)
                if cell.data_type == "f":
                    new = self.expression(cell.value, sheet.title)
                    if new != cell.value:
                        check(not sheet.protection.sheet, "Verknüpftes Blatt ist geschützt", 409)
                        cell.value = new
        # Move only allocated cells. A dense insert on a sparse 50,000 x 512 sheet
        # can otherwise allocate millions of blank cells just to reposition one.
        for r, c in sorted(target._cells, reverse=True):
            if (self.row and r >= self.row) or (self.col and c >= self.col):
                dr, dc = int(bool(self.row)), int(bool(self.col))
                check(r + dr <= 50000 and c + dc <= 512, "Grenze des Tabellenrasters erreicht", 413)
                target._move_cell(r, c, dr, dc)
                moved = target._cells[r + dr, c + dc]
                if moved.hyperlink:
                    moved.hyperlink.ref = moved.coordinate
        target._current_row = target.max_row
        if target.auto_filter.ref:
            target.auto_filter.ref = self.reference(target.auto_filter.ref, self.sheet)
        if target.freeze_panes:
            # Existing pane selections must be removed before reapplying a two-axis freeze.
            frozen = self.cell(target.freeze_panes)
            if frozen != target.freeze_panes:
                from openpyxl.worksheet.views import Selection

                target.sheet_view.selection = [Selection()]
                target.freeze_panes = frozen
        self._dimensions(target)


def validate_formulas(before, after, ops):
    """Independently replay address changes and verify the re-opened workbook."""
    default = before["sheets"][0]["name"]
    expressions = {
        (sheet["name"], address): cell["raw"]
        for sheet in before["sheets"]
        for address, cell in sheet["cells"].items()
        if cell["type"] == "f"
    }
    for op in ops:
        if op.get("op") in ("addRow", "addColumn"):
            move = Insertion.from_op(op, default)
            expressions = {
                (sheet, move.cell(address) if sheet == move.sheet else address): move.expression(
                    value, sheet
                )
                for (sheet, address), value in expressions.items()
            }
        elif op.get("op", "set") == "set":
            position = split_ref(op["target"], default)
            expressions.pop(position, None)
            value = op.get("value")
            if isinstance(value, str) and value.startswith("="):
                expressions[position] = value
    if any(op.get("op") == "appendRow" for op in ops):
        from .calculated_growth import verify_growth

        verify_growth(before, after, ops, expressions)
    actual = {
        (sheet["name"], address): cell["raw"]
        for sheet in after["sheets"]
        for address, cell in sheet["cells"].items()
        if cell["type"] == "f"
    }
    check(expressions == actual, "Formelbezug verändert", 409)
