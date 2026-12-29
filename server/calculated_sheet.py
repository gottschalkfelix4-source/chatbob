"""Turn an explicit calculation request into a small, locally verified workbook plan.

Only cell coordinates derived from a parsed table enter a formula. Model content,
including a possible "total" column, never becomes an executable expression.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass

from openpyxl.utils import get_column_letter as letter
from openpyxl.utils import quote_sheetname

from .db import check

_QUANTITY = {
    "menge",
    "anzahl",
    "stück",
    "stückzahl",
    "anzahl stück",
    "stunden",
    "quantity",
    "qty",
    "units",
    "hours",
}
_PRICE = {
    "einzelpreis",
    "preis",
    "einzelkosten",
    "stückpreis",
    "preis pro stück",
    "preis je stück",
    "preis pro einheit",
    "einheitspreis",
    "stundensatz",
    "ep",
    "unit price",
    "unit cost",
    "price",
    "rate",
    "hourly rate",
}
_AMOUNT = {
    "gesamt",
    "gesamtpreis",
    "gesamtbetrag",
    "gesamtkosten",
    "kosten",
    "summe",
    "zeilensumme",
    "positionssumme",
    "betrag",
    "total",
    "cost",
    "total cost",
    "line total",
    "amount",
    "line amount",
    "umsatz",
    "einnahmen",
    "ausgaben",
    "expenses",
    "revenue",
}
_TOTAL = re.compile(
    r"(?:summe|gesamtsumme|gesamt(?:preis|kosten|betrag)?|total|grand total|sum)\s*:?", re.IGNORECASE
)
_UNIT = re.compile(
    r"€|(?<![A-Z])\$(?![A-Z]{1,3}\$?\d)|£|(?<![A-Z])(?:eur|chf|usd|gbp|euro)(?![A-Z])", re.IGNORECASE
)
_CASH = re.compile(
    r"(€|EUR|CHF|USD|GBP|\$|£|Euro)?\s*([+-]?[0-9][0-9.,\u00a0\u202f ]*)\s*(€|EUR|CHF|USD|GBP|\$|£|Euro)?",
    re.IGNORECASE,
)
_GROUPED = re.compile(r"[+-]?[1-9]\d{0,2}([.,])\d{3}(?:\1\d{3})*")
_AMBIGUOUS = "Tausender ohne Trennzeichen angeben, zum Beispiel 1200 oder 1200,50."
_BAD_INPUT = "Für die Berechnung eindeutige Spalten und Zahlen ohne Formeln in einer Währung angeben."
_UNCLEAR = "Die Rechentabelle ist nicht eindeutig. Bitte Posten, Menge und Einzelpreis oder eine einzelne Betragsspalte angeben."


def _units(s):
    return {
        {"EUR": "€", "EURO": "€", "USD": "$", "GBP": "£"}.get(v.upper(), v.upper())
        for v in _UNIT.findall(s)
    }


def normalize_grouping(num, hint):
    """Return None if one separator could change the amount by a factor of 1000."""
    grouped = _GROUPED.fullmatch(num)
    if not grouped:
        return num
    sep = grouped[1]
    units = _units(hint)
    if (
        num.count(sep) > 1
        or (sep == "." and units in ({"€"}, {"CHF"}))
        or (sep == "," and units in ({"$"}, {"£"}))
    ):
        return num.replace(sep, "")
    return None


def number_input(value, *, money, unit="", error=_BAD_INPUT):
    """Use one column-wide currency for new rows, follow-ups and edits.

    A lone separator followed by three digits could also be a decimal
    point. Accept a conventional currency grouping or ask for plain digits.
    """
    from .office_generation import _typed

    if isinstance(value, str):
        token = value.strip()
        check(len(token) <= 64, error, 422)
        match = _CASH.fullmatch(token)
        check(match and not (match[1] and match[3]), error, 422)
        markers = _units(token)
        check(not markers or money and markers == _units(unit), error, 422)
        num = normalize_grouping(match[2].strip(), unit if money else "")
        check(num is not None, _AMBIGUOUS, 422)
        value, _ = _typed(num, "")
    check(type(value) in (int, float) and abs(value) < 1e15 and math.isfinite(value), error, 422)
    return value


def _label(text):
    key = _UNIT.sub("", text.casefold())
    key = re.sub(r"\b(?:in|stk|pcs|eur)\b", " ", key)
    return " ".join(re.sub(r"[\[\]().:/_-]+", " ", key).split())


def reference(name, address):
    # A name such as "Q1" needs quoting in both Excel and LibreOffice.
    label = name if re.fullmatch(r"[a-zA-Z_]{4,29}", name) else quote_sheetname(name)
    return f"={label}!{address}"


def grand_total(col, last):
    return f"=SUM({letter(col)}2:{letter(col)}{last})"


def product(qty, price, row):
    return f"={letter(qty)}{row}*{letter(price)}{row}"


@dataclass(frozen=True)
class Request:
    multiply: bool
    summary: bool
    report: str
    english: bool
    currency: str
    sheet: str
    direction: str

    def chart_type(self, count):
        return self.direction or ("bar" if count > 6 else "col")

    def instruction(self):
        required = "Bezeichnung, Menge und Einzelpreis" if self.multiply else "Bezeichnung und Betrag"
        return (
            f" Liefere genau eine Datentabelle mit {required} und ggf. weiteren ausdrücklich gewünschten Feldern. "
            "Nenne nur Einzelposten. Keine Summenzeile, keine Berechnung und kein separates Berichtsblatt ausgeben. "
            "Chatbob berechnet diese lokal. Geldwerte ohne Tausendertrennzeichen. "
            "Behalte die vom Nutzer genannten Spaltennamen und Werte exakt bei."
        )


def intent(request):
    q = " ".join(request[:8000].split())
    if not q or re.search(
        r"\b(?:ohne|kein\w*|without|no)\s+(?:\w+\s+)?(?:formel\w*|berechnung\w*|formulas?|calculations?)\b"
        r"|\b(?:statische werte|nur werte|values only)\b",
        q,
        re.IGNORECASE,
    ):
        return None
    english = bool(
        re.search(
            r"\b(?:quantity|qty|unit price|line total|grand total|amount|total cost|sum of|report sheet|with formulas?)\b",
            q,
            re.IGNORECASE,
        )
    )
    report = ""
    if not re.search(
        r"\b(?:ohne|kein\w*|without|no)\s+(?:\w+\s+)?(?:bericht\w*|report|zweite\w* blatt)\b",
        q,
        re.IGNORECASE,
    ):
        match = re.search(
            r"\b(?:blatt|arbeitsblatt|tabellenblatt|tab|sheet)\s+(?:namens\s+|called\s+)?[„“”«»\"'‘’]?(Bericht|Übersicht|Auswertung|Zusammenfassung|Summary|Report)\b"
            r"|\b(Bericht|Übersicht|Auswertung|Zusammenfassung|Summary|Report)[ -]?(?:s?blatt|sheet)\b",
            q,
            re.IGNORECASE,
        )
        if match:
            report = (match[1] or match[2]).capitalize()
    summary = bool(
        report
        or re.search(
            r"\b(?:\w*summ(?:e[n]?|iert|ier\w*|enzeile)|insgesamt|gesamtbetrag|grand total|sum|totals? row|total amount)\b",
            q,
            re.IGNORECASE,
        )
    )
    if re.search(
        r"\b(?:ohne|kein\w*|without|no)\s+(?:\w+\s+)?(?:\w*summe\w*|total|sum)\b", q, re.IGNORECASE
    ):
        summary, report = False, ""
    multiply = bool(
        re.search(r"\b(?:menge[n]?|anzahl|stückzahl|stunden|quantity|qty|hours|units)\b", q, re.IGNORECASE)
        and re.search(r"\b(?:\w*preis\w*|einzelkosten|stundensatz|price|cost|rate)\b", q, re.IGNORECASE)
        or (
            re.search(r"\d\s*(?:[×x*]|mal)\s*\d", q, re.IGNORECASE)
            and (_units(q) or re.search(r"\b(?:\w*preis\w*|\w*kosten\w*|price|costs?)\b", q, re.IGNORECASE))
        )
    )
    if re.search(
        r"\b(?:summiere|addiere|sum|total)\s+(?:nur\s+|only\s+)?(?:(?:die|der|the)\s+)?"
        r"(?:(?:Spalte|column)\s+)?[„“\"']?(?:Betrag|Beträge|amounts?)\b",
        q,
        re.IGNORECASE,
    ) and not re.search(r"\b(?:mal|times|multipl\w*)\b|[×*]", q, re.IGNORECASE):
        multiply, summary = False, True
    if not (
        summary
        or multiply
        and re.search(
            r"\b(?:gesamt\w*|formel\w*|berechn\w*|total|formulas?|calculat\w*|multipl\w*)\b"
            r"|\b(?:menge|anzahl|stunden|\d+)\s+mal\s+|[×*]",
            q,
            re.IGNORECASE,
        )
    ):
        return None
    # Leave unrelated plans (e.g. a text summary, tax schedule or arbitrary Excel functions)
    # to the normal inert exporter. We cannot infer the requested calculation from those.
    if not multiply and not re.search(
        r"\b(?:beträge|betrag|ausgaben\w*|kosten\w*|einnahmen|umsatz|umsätze|amounts?|expenses?|costs?)\b",
        q,
        re.IGNORECASE,
    ):
        return None
    if re.search(
        r"\b(?:rabatt\w*|mwst|mehrwertsteuer|netto und brutto|abzüglich|discount\w*|vat|tax rate)\b",
        q,
        re.IGNORECASE,
    ):
        return None
    currencies = _units(q)
    direction = ""
    if re.search(r"\b(?:säulen[ -]?diagramm\w*|column charts?)\b", q, re.IGNORECASE):
        direction = "col"
    elif re.search(r"\b(?:balken[ -]?diagramm\w*|bar charts?)\b", q, re.IGNORECASE):
        direction = "bar"
    sheet = ""
    for named in re.finditer(
        r"\b(?:blatt|arbeitsblatt|tabellenblatt|sheet)\s+(?:namens\s+|called\s+)?[„“«»\"'‘]([\w -]{1,29})[“”«»\"'’]",
        q,
        re.IGNORECASE,
    ):
        if named[1].strip().casefold() != report.casefold():
            sheet = named[1].strip()
            break
    return Request(
        multiply,
        summary,
        report,
        english,
        next(iter(currencies), "") if len(currencies) <= 1 else "mixed",
        sheet,
        direction,
    )


@dataclass
class Layout:
    request: Request
    rows: list[list[str]]
    quantity: int
    price: int
    result: int
    unit: str
    inputs: list[tuple[int | float, int | float]]

    @property
    def values(self):
        return [q * p for q, p in self.inputs]

    @property
    def total(self):
        return sum(self.values)

    @property
    def fmt(self):
        return '#,##0.00 "' + self.unit + '"' if self.unit else "#,##0.00"

    def formula(self, row):
        return product(self.quantity, self.price, row) if self.quantity else ""

    def display_rows(self):
        data = []
        for i, (row, value) in enumerate(zip(self.rows[1:], self.values, strict=True), 2):
            record = list(row)
            record[self.result - 1] = value
            if self.quantity:
                record[self.quantity - 1], record[self.price - 1] = self.inputs[i - 2]
            data.append(record)
        return data


def layout(rows, plan: Request):
    """Match unambiguous columns; return a fresh table so other output formats stay untouched."""
    header, *body = rows
    check(plan.currency != "mixed", _BAD_INPUT, 422)
    labels = [_label(s) for s in header]
    if not body:
        return None
    prices = [n for n, s in enumerate(labels, 1) if s in _PRICE]
    counts = [n for n, s in enumerate(labels, 1) if s in _QUANTITY]
    totals = [n for n, s in enumerate(labels, 1) if s in _AMOUNT]
    if plan.multiply:
        if len(prices) != 1 or len(counts) != 1 or len(totals) > 1:
            return None
        qty, price = counts[0], prices[0]
        dest = totals[0] if totals else len(header) + 1
    else:
        if len(totals) != 1 or not plan.summary:
            return None
        qty, price, dest = 0, totals[0], totals[0]
    if min(price, dest, qty or price) <= 1 or dest > 64 or not all(labels):
        return None
    if _TOTAL.fullmatch(body[-1][0]) and all(
        not v for j, v in enumerate(body[-1], 1) if j not in (1, dest)
    ):
        body = body[:-1]
    check(body and not any(_TOTAL.fullmatch(r[0]) for r in body), _UNCLEAR, 422)
    check(all(r[0].strip() for r in body), _UNCLEAR, 422)
    output = [list(header)]
    if dest > len(header):
        output[0].append("Total" if plan.english else "Gesamt")
    check(len(output[0]) * (len(body) + 2) <= 20000, "Zu viele Zellen für eine Rechentabelle.", 413)
    currencies = _units(header[price - 1]) | _units(output[0][dest - 1])
    if plan.currency:
        currencies.add(plan.currency)
    for row in body:
        currencies.update(_units(row[price - 1]))
    check(len(currencies) <= 1, _BAD_INPUT, 422)
    unit = next(iter(currencies), "")
    inputs = []
    for row in body:
        entry = list(row)
        if dest > len(entry):
            entry.append("")
        if qty:
            entry[dest - 1] = ""
        output.append(entry)
        quantity = number_input(row[qty - 1], money=False) if qty else 1
        unit_price = number_input(row[price - 1], money=True, unit=unit)
        check(abs(quantity * unit_price) < 1e15, _BAD_INPUT, 422)
        inputs.append((quantity, unit_price))
    check(abs(sum(q * p for q, p in inputs)) < 1e15, _BAD_INPUT, 422)
    return Layout(plan, output, qty, price, dest, unit, inputs)


def choose(blocks, plan):
    matches = []
    for block in blocks:
        if block.rows and (match := layout(block.rows, plan)):
            matches.append((block, match))
    check(len(matches) == 1, _UNCLEAR, 422)
    return matches[0]


def workbook_blocks(blocks, primary, plan):
    """Keep the live calculation first. Only separate tables at named section boundaries."""
    header = None
    has_table = False
    main = []
    additional = []
    for block in blocks:
        if block.kind in ("heading", "sub"):
            header = block
            has_table = False
        elif block.rows:
            check(not has_table, _UNCLEAR, 422)
            has_table = True
            if block is not primary and header and plan.report:
                check(
                    header.text.strip().casefold() != plan.report.casefold(),
                    "Das verknüpfte Berichtsblatt kann keine zweite Tabelle mit demselben Namen enthalten.",
                    422,
                )
            target = main if block is primary else additional
            if header:
                target.append(header)
            target.append(block)
        elif (
            block.kind == "code" and block.text.strip() or re.search(r"\t|(?:\||;).*?(?:\||;)", block.text)
        ):
            check(False, "Weitere Tabellenzeilen konnten nicht eindeutig zugeordnet werden.", 422)
    return main + additional


def write(sheet, spec: Layout, chart: bool):
    from openpyxl.styles import Alignment, Font, PatternFill

    from .office_generation import INK, SOFT, TEAL, Comparison, _sheet_chart

    n = len(spec.rows)
    result = letter(spec.result)
    sheet.column_dimensions["A"].width = max(sheet.column_dimensions["A"].width, 24)
    sheet.freeze_panes = "B2"
    for column in {spec.result, spec.price}:
        dim = sheet.column_dimensions[letter(column)]
        dim.width = max(20, dim.width)
    for i, (count, price) in enumerate(spec.inputs, 2):
        price_cell = sheet.cell(i, spec.price)
        price_cell.value = price
        price_cell.number_format = spec.fmt
        if spec.quantity:
            sheet.cell(i, spec.quantity).value = count
            cell = sheet.cell(i, spec.result)
            cell.value = spec.formula(i)
            cell.font = Font(name="Calibri", size=11, color=TEAL, bold=True)
            cell.number_format = spec.fmt
    if spec.request.summary:
        y = n + 1
        sheet.cell(y, 1).value = "Total" if spec.request.english else "Summe"
        sheet.cell(y, spec.result).value = grand_total(spec.result, n)
        sheet.cell(y, spec.result).number_format = spec.fmt
        sheet.row_dimensions[y].height = 28
        for cell in sheet[y]:
            cell.font = Font(name="Calibri", size=12, color="FFFFFF", bold=True)
            cell.fill = PatternFill("solid", fgColor=INK)
            cell.alignment = Alignment(vertical="center")
        if title := spec.request.report:
            book = sheet.parent
            check(
                len(book.worksheets) < 60
                and title.casefold() not in {s.casefold() for s in book.sheetnames},
                "Für Daten und Bericht unterschiedliche Blattnamen wählen.",
                422,
            )
            report = book.create_sheet(title)
            report.sheet_view.showGridLines = False
            report.sheet_properties.tabColor = INK
            report.column_dimensions["A"].width = 28
            report.column_dimensions["B"].width = 25
            report.row_dimensions[1].height = 36
            report["A1"] = "Grand total" if spec.request.english else "Gesamtsumme"
            report["B1"] = reference(sheet.title, f"{result}{y}")
            report["B1"].number_format = spec.fmt
            for c in report[1]:
                c.font = Font(name="Calibri", size=14, color=INK, bold=True)
                c.alignment = Alignment(horizontal="center", vertical="center")
                c.fill = PatternFill("solid", fgColor=SOFT)
    if chart:
        check(n <= 2501, "Für ein Diagramm höchstens 2.500 Posten wählen.", 413)
        label = spec.rows[0][spec.result - 1]
        if spec.unit and not _units(label):
            label += f" ({spec.unit})"
        series = Comparison(spec.rows, spec.result - 1, label, spec.values, False)
        _sheet_chart(sheet, series, 0)
        sheet._charts[-1].type = spec.request.chart_type(n - 1)
        if spec.request.summary:
            sheet._charts[-1].anchor = f"A{n + 3}"


def verify(raw, spec: Layout, chart: bool):
    """Independently read back coordinates, cached numeric results and chart ranges."""
    from io import BytesIO

    from openpyxl import load_workbook

    from .table_growth import source_column

    message = "Die erzeugte Arbeitsmappe konnte nicht nachgerechnet werden."
    formulas = load_workbook(BytesIO(raw), keep_links=False)
    cached = load_workbook(BytesIO(raw), data_only=True, keep_links=False)
    col = letter(spec.result)
    n = len(spec.rows)

    def matches(sheet):
        if sheet.auto_filter.ref != f"A1:{letter(len(spec.rows[0]))}{n}":
            return False
        if [c.value for c in sheet[1]] != spec.rows[0]:
            return False
        return not spec.quantity or sheet[f"{col}2"].value == spec.formula(2)

    sheets = [s for s in formulas if matches(s)]
    check(len(sheets) == 1, message, 422)
    sheet = sheets[0]

    def number(actual, expected):
        check(
            type(actual) in (float, int) and math.isclose(actual, expected, rel_tol=1e-14, abs_tol=1e-10),
            message,
            422,
        )

    for y, value in enumerate(spec.values, 2):
        if spec.quantity:
            check(sheet[f"{col}{y}"].value == spec.formula(y), message, 422)
        number(cached[sheet.title][f"{col}{y}"].value, value)
    if spec.request.summary:
        target = f"{col}{n + 1}"
        check(sheet[target].value == grand_total(spec.result, n), message, 422)
        number(cached[sheet.title][target].value, spec.total)
        if name := spec.request.report:
            check(
                name in formulas.sheetnames
                and formulas[name]["B1"].value == reference(sheet.title, target),
                message,
                422,
            )
            number(cached[name]["B1"].value, spec.total)
    if chart:
        check(
            len(sheet._charts) == 1
            and len(sheet._charts[0].series) == 1
            and sheet._charts[0].barDir == spec.request.chart_type(n - 1),
            message,
            422,
        )
        series = sheet._charts[0].series[0]
        check(
            source_column(series.val.numRef.f, sheet.title, 2, n) == spec.result
            and source_column((series.cat.numRef or series.cat.strRef).f, sheet.title, 2, n) == 1,
            message,
            422,
        )
