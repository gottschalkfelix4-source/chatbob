"""T11 and §07.3: never compute a complete total from selected retrieval hits."""

from io import BytesIO

import pytest
from fastapi import HTTPException
from openpyxl import Workbook

from server.chat import Send
from server.context import pick_context
from server.db import db
from server.sheets import new_book, render_book
from server.table_math import resolve

from .helpers import account, ok, start
from .test_documents import change
from .test_office_selection import evidence
from .test_review import file, identity


def wide():
    book = Workbook()
    s = book.active
    s.title = "Projekt A"
    s.append(["Gruppe", "Betrag"])
    for i in range(1200):
        s.append(["Nicht übertragen" if i == 400 else f"Reihe {i}", 19.9 if i != 410 else 0.1])
        s[f"B{i + 2}"].number_format = '#,##0.00 "€"'
    s.append(["Gesamt", "=SUM(B2:B1201)"])
    dst = BytesIO()
    book.save(dst)
    return dst.getvalue()


def plan(p, f, text, selection="", rev=None, **kwargs):
    body = Send(
        request="math-test",
        text=text,
        models=["test"],
        files=[{"id": f["id"], "rev": rev or f["rev"], "anchor": selection}],
        **kwargs,
    )
    with db() as c:
        return pick_context(c, p, body, None)


def test_full_numeric_column_uses_every_row_with_no_neighbor_content():
    with start() as a:
        f = file(a, "xlsx", raw=wide())
        p = identity(a)
        for q, selection in (
            ("Wie hoch ist die Summe aller Werte in Spalte B?", ""),
            ("Summe der Spalte Betrag", ""),
            ("Summe der markierten Zellen", "Projekt A!B2:B1201"),
            ("Calculate the sum of column B", ""),
            ("Summiere B2:B1201", ""),
        ):
            ctx = plan(p, f, q, selection)
            fact = ctx["context"][0]["calculation"]
            assert fact == {
                "stat": "sum",
                "range": "Projekt A!B2:B1201",
                "count": 1200,
                "empty": 0,
                "unit": "€",
                "value": "23860.2",
                "rounded": False,
            }
            record = evidence(ctx)
            assert record["calculation"] == fact
            assert len(record["parts"]) == 2 and "Nicht übertragen" not in str(ctx)
            assert record["scope"] == "extract" and "boundary" in ctx["messages"][0]["content"]
        _, b = account(a)
        with pytest.raises(HTTPException):
            plan(identity(b), f, "Summe der Spalte Betrag")
        p.rights.discard("office")
        assert "calculation" not in plan(p, f, "Summe der Spalte Betrag")["context"][0]


@pytest.mark.parametrize("old", [False, True])
def test_recalculated_formulas_current_historical_and_stale_answers(old):
    with start() as a:
        p = identity(a)
        f = file(a, "xlsx", raw=new_book(True))
        if old:
            with db(True) as c:
                c.run("UPDATE resources SET meta=json_remove(meta,'$.numbersSince') WHERE id=?", f["id"])
        query = "Wie hoch ist die Summe der Spalte Gesamt?"
        fact = plan(p, f, query)["context"][0]["calculation"]
        assert fact["value"] == "3300" and fact["range"] == "Planung!D2:D4"
        ok(change(a, f, [{"target": "Planung!C3", "before": 150, "value": 165}]))
        assert plan(p, f, query, rev=2)["context"][0]["calculation"]["value"] == "3360"
        assert plan(p, f, query, rev=1)["context"][0]["calculation"]["value"] == "3300"
        with pytest.raises(HTTPException) as stale:
            plan(p, f, "Korrigiere die Summe", edit=True)
        assert stale.value.status_code == 409
        assert "calculation" not in plan(p, f, "Summe der Spalte Gesamt", rev=2, edit=True)["context"][0]


def test_csv_data_types_are_respected():
    with start() as a:
        p = identity(a)
        f = file(a, "csv", raw=b"Posten;Preis;PLZ\nA;1.234,56;01307\nB;4,44;09090\n")
        fact = plan(p, f, "Summe der Spalte Preis")["context"][0]["calculation"]
        assert fact["value"] == "1239" and fact["range"] == "Daten!B2:B3"
        assert "calculation" not in plan(p, f, "Summe der Spalte PLZ")["context"][0]


def test_no_wrong_complete_results_for_ambiguous_mixed_units_and_filtered_questions():
    source = render_book(new_book(True))["anchors"]
    for q in [
        "Summe der Spalte B",
        "Summe abzüglich Steuern",
        "Summiere B2:D4",
        "Summe nur für Januar",
        "Durchschnitt in Spalte B ohne Januar",
        "Summiere A1:B999999999",
        "Summe der Spalte X",
    ]:
        assert resolve(q, "", source) is None
    sheet = [
        {"anchor": "Data!A1", "raw": "Wert"},
        {"anchor": "Data!A2", "raw": 10},
        {"anchor": "Data!A4", "raw": 15},
        {"anchor": "Data!A5", "raw": 1},
    ]
    assert resolve("Median der Spalte Wert", "", sheet)[0]["value"] == "10"
    assert resolve("Minimum A2:A5", "", sheet)[0]["value"] == "1"
    assert resolve("Maximum A2:A5", "", sheet)[0]["value"] == "15"
    avg = resolve("Mean of all values in column A", "", sheet)[0]
    assert avg["rounded"] and avg["empty"] == 1 and avg["count"] == 3
    for invalid in [{"raw": "=Unknown()"}, {"raw": True}, {"raw": "01"}, {"raw": 3, "unit": "€"}]:
        assert resolve("Summe A2:A5", "", [*sheet, {"anchor": "Data!A3", **invalid}]) is None
    assert resolve("Summe A2:A4", "Data!B2:B4", sheet) is None


def test_explicit_ranges_match_the_active_sheet_only_and_reject_whole_column_double_counting():
    rows = [
        {"anchor": "Plan A!B1", "raw": 10},
        {"anchor": "Plan A!A2", "raw": "Kurz"},
        {"anchor": "Plan A!B2", "raw": 20},
        {"anchor": "Plan A!B3", "raw": 5},
        {"anchor": "Plan B!B2", "raw": 40},
    ]
    name = "Plan A!B1:B3"
    for ask in ["Summe B1:B3", "Summe B1 bis B3", "Summiere 'Plan A'!B1:B3"]:
        assert resolve(ask, name, rows)[0]["value"] == "35"
    assert resolve("Summe 'Plan B'!B1:B3", name, rows) is None
    assert resolve("Summe der Spalte B", "", rows) is None
    assert resolve("Summe der Spalte B", "", rows[:-1])[0]["value"] == "35"
    total = {"anchor": "Plan A!B4", "raw": "=SUM($B$1:B3)", "numeric": 35}
    assert resolve("Summe der Spalte B", "", [*rows[:-1], total]) is None
    assert (
        resolve("Summe der Spalte B", "", [*rows[:-1], total, {"anchor": "Plan A!A4", "raw": "Summe"}])[0][
            "value"
        ]
        == "35"
    )


@pytest.mark.parametrize(
    "expression",
    ["=B2+B3", "=SUM(B2,B3)", "=SUM($B$2,$B$3)", "=SUM('Plan A'!B2:B3)", "=SUM(A2:C3)"],
)
def test_implicit_column_does_not_add_its_own_subtotal_twice(expression):
    book = Workbook()
    sheet = book.active
    sheet.title = "Plan A"
    sheet.append(["Artikel", "Betrag"])
    sheet.append(["A", 10])
    sheet.append(["B", 20])
    sheet.append(["Gesamt inkl. USt", expression])
    out = BytesIO()
    book.save(out)
    anchors = render_book(out.getvalue())["anchors"]
    assert next(a for a in anchors if a["anchor"] == "Plan A!B4")["numeric"] == 30
    assert resolve("Summe der Spalte Betrag", "", anchors) is None
    assert resolve("Summe der Spalte B", "", anchors) is None
    assert resolve("Summe B2:B3", "Plan A!B2:B3", anchors)[0]["value"] == "30"


@pytest.mark.parametrize("reverse", [False, True])
@pytest.mark.parametrize(
    "north",
    [
        [["Ort", "Betrag", "Betrag"], ["A", 10, 20]],
        [["Ort", "Betrag"], ["A", 10], ["B", "=B2+10"]],
        [["Ort", "Betrag"], ["A", 10], ["Zwischensumme", 10], ["B", 20]],
        [["Ort", "Betrag"]],
    ],
)
def test_ambiguous_column_never_silently_selects_the_other_sheet(north, reverse):
    book = Workbook()
    book.active.title = "Nord"
    for row in north:
        book.active.append(row)
    south = book.create_sheet("Süd", 0 if reverse else 1)
    south.append(["Ort", "Betrag"])
    south.append(["B", 80])
    out = BytesIO()
    book.save(out)
    anchors = render_book(out.getvalue())["anchors"]
    assert resolve("Summe der Spalte Betrag", "", anchors) is None
    assert resolve("Summe 'Süd'!Betrag", "", anchors)[0]["value"] == "80"


def test_implicit_column_accepts_other_sheets_and_does_not_parse_text_as_a_reference():
    book = Workbook()
    book.active.title = "Plan A"
    book.active.append(["Posten", "Betrag"])
    book.active.append(["A", "='Preise'!B2"])
    book.active.append(["B", '=IF("B2"="B2",20,0)'])
    book.create_sheet("Preise")["B2"] = 10
    out = BytesIO()
    book.save(out)
    anchors = render_book(out.getvalue())["anchors"]
    assert resolve("Summe der Spalte Betrag", "", anchors)[0]["value"] == "30"


@pytest.mark.parametrize(
    ("fmt", "expected"),
    [
        ("[$EUR-407]0.00", "EUR"),
        ("[$CHF-807]#,##0", "CHF"),
        ("[$-409]0.0", ""),
        ("[$$-409]0.0", "$"),
        ("0.0%", "%"),
        ('0.0"%"', "ambiguous"),
        ('0.0 "GBP";0.0 "USD"', "ambiguous"),
    ],
)
def test_localized_currency_codes_are_not_us_dollars(fmt, expected):
    from server.table_math import unit

    assert unit(fmt) == expected
