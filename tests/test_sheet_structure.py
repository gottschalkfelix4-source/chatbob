from datetime import datetime
from io import BytesIO

import pytest
from fastapi import HTTPException
from openpyxl import Workbook, load_workbook
from openpyxl.formatting.rule import CellIsRule
from openpyxl.worksheet.datavalidation import DataValidation

from server import formats
from server.sheet_structure import Insertion
from server.sheets import edit_book, new_book, render_book

from .helpers import ok, start
from .test_documents import change
from .test_review import contents, file


def dump(book):
    out = BytesIO()
    book.save(out)
    return out.getvalue()


def insertion(area, row=True):
    return {"target": area, "op": "addRow" if row else "addColumn", "value": True}


def test_T11_insert_preserves_formula_dependencies_chart_ranges_and_reupload():
    with start() as api:
        original = new_book(True)
        f = file(api, "xlsx", original)
        ops = [
            insertion("Planung!B3"),
            insertion("Planung!C4", False),
            {"target": "Planung!A3", "value": "Kabel"},
            {"target": "Planung!B3", "value": 2},
            {"target": "Planung!D3", "value": "10,50 €"},
            {"target": "Planung!E3", "value": "=B3*D3"},
        ]
        preview = ok(change(api, f, ops, act="preview"))
        assert contents(api, f) == original
        out = ok(change(api, f, ops))
        assert preview["view"] == out["view"]
        assert out["view"]["sheets"][0]["charts"][0]["data"][1] == {"name": "Kabel", "value": 21}
        raw = contents(api, f)
        book = load_workbook(BytesIO(raw))
        sheet = book["Planung"]
        assert sheet["E6"].value == "=SUM(E2:E5)" and sheet["E4"].value == "=B4*D4"
        assert sheet["D4"].value == 150 and sheet["D4"].number_format == sheet["D3"].number_format
        assert sheet["C4"].value is None and sheet.auto_filter.ref == "A1:E5"
        assert sheet.column_dimensions["D"].width == 19
        assert book["Bericht"]["B1"].value == "=Planung!E6"
        chart = sheet._charts[0]
        assert chart.series[0].val.numRef.f == "'Planung'!$E$2:$E$5"
        assert chart.series[0].cat.numRef.f == "'Planung'!$A$2:$A$5"
        assert chart.series[0].tx.strRef.f == "'Planung'!E1"
        assert chart.anchor._from.row == 7
        assert load_workbook(BytesIO(raw), data_only=True)["Bericht"]["B1"].value == 3321
        copied = ok(api.post("/api/files", files={"file": ("Kosten2.xlsx", raw)}))
        assert copied["id"] != f["id"] and copied["rev"] == 1
        assert render_book(contents(api, copied))["sheets"][1]["cells"]["B1"]["value"] == 3321
        assert contents(api, f, 1) == original


def test_cross_sheet_and_absolute_references_with_quoted_names_and_text_literals():
    book = Workbook()
    sheet = book.active
    sheet.title = "Jörg's Plan!West"
    sheet["B2"] = 6
    sheet["C2"] = "=$B$2+B$2+$B2"
    sheet["A3"] = '="B2"'
    sheet.freeze_panes = "B2"
    sheet.row_dimensions[2].height = 29
    sheet.column_dimensions["B"].width = 32
    remote = book.create_sheet("Bericht")
    remote["A1"] = "='Jörg''s Plan!West'!$C$2"
    remote["B2"] = "=A1"
    before = dump(book)
    ops = [insertion("Jörg's Plan!West!A1"), insertion("Jörg's Plan!West!B2", False)]
    after = edit_book(before, ops)
    formats.validate(before, after, "xlsx", render_book(before), render_book(after), ops)
    result = load_workbook(BytesIO(after))
    data = result.active
    assert data["D3"].value == "=$C$3+C$3+$C3"
    assert data["A4"].value == '="B2"'
    assert data.freeze_panes == "C3" and len(data.sheet_view.selection) == 3
    assert data.column_dimensions["C"].width == 32 and data.row_dimensions[3].height == 29
    assert result["Bericht"]["A1"].value == "='Jörg''s Plan!West'!$D$3"
    assert result["Bericht"]["B2"].value == "=A1"
    assert load_workbook(BytesIO(after), data_only=True)["Bericht"]["B2"].value == 18


def test_insertion_updates_dropdown_and_conditional_and_rejects_lost_formula():
    book = Workbook()
    sheet = book.active
    sheet["B2"] = "Aktiv"
    sheet["D1"] = "=1+2"
    val = DataValidation(type="list", formula1='"Aktiv,Inaktiv"')
    val.add("B2:B5")
    sheet.add_data_validation(val)
    sheet.conditional_formatting.add("C2:C5", CellIsRule(operator="greaterThan", formula=["5"]))
    ops = [insertion("Sheet!A3"), insertion("Sheet!B2", False)]
    raw = dump(book)
    result = edit_book(raw, ops)
    view = render_book(result)
    assert view["sheets"][0]["choices"] == [{"ranges": ["C2:C6"], "values": ["Aktiv", "Inaktiv"]}]
    assert str(next(iter(load_workbook(BytesIO(result)).active.conditional_formatting)).sqref) == "D2:D6"
    view["sheets"][0]["cells"]["E1"]["raw"] = "=9"
    with pytest.raises(HTTPException) as e:
        formats.validate(raw, result, "xlsx", render_book(raw), view, ops)
    assert e.value.status_code == 409


def test_sparse_sheet_does_not_materialize_a_rectangle():
    book = Workbook()
    book.active["A1"] = 1
    book.active.cell(row=49999, column=500, value="Ende")
    updated = edit_book(dump(book), [insertion("Sheet!A2")])
    result = load_workbook(BytesIO(updated))
    assert len(result.active._cells) == 2 and result.active.cell(50000, 500).value == "Ende"
    with pytest.raises(HTTPException) as e:
        edit_book(updated, [insertion("Sheet!A2")])
    assert e.value.status_code == 413


@pytest.mark.parametrize(
    "formula", ['=INDIRECT("B4")', "=OFFSET(B1,1,1)", "=SUM(A:A)", "=SUM(Preis)", "=SUM(Sheet:Sheet3!A1)"]
)
def test_unresolved_positional_dependencies_block_insertion(formula):
    with pytest.raises(HTTPException):
        Insertion("Sheet", 1, 0).expression(formula, "Sheet")


@pytest.mark.parametrize(
    "direction, expected",
    [("asc", ["Zwei", "Datum", "Wort", "Leer"]), ("desc", ["Wort", "Datum", "Zwei", "Leer"])],
)
def test_sorting_keeps_filter_header_related_fields_and_empty_rows(direction, expected):
    book = Workbook()
    sheet = book.active
    sheet.append(["Schlüssel", "Bezeichnung"])
    sheet.append(["abc", "Wort"])
    sheet.append([None, "Leer"])
    sheet.append([datetime(2026, 1, 2), "Datum"])
    sheet.append([2, "Zwei"])
    sheet.auto_filter.ref = "A1:B5"
    op = {"op": "sort", "target": "Sheet!A1:B5", "value": direction}
    before = dump(book)
    result = load_workbook(BytesIO(edit_book(before, [op]))).active
    assert [r[1].value for r in result.rows] == ["Bezeichnung", *expected]
    with pytest.raises(HTTPException):
        edit_book(before, [{**op, "target": "Sheet!A2:A5"}])


def test_T11_sort_computed_values_preserves_whole_records_formula_caches_and_chart():
    with start() as api:
        original = new_book(True)
        item = file(api, "xlsx", original)
        op = {"op": "sort", "target": "Planung!A2:D4", "value": "asc", "sortBy": 4}
        preview = ok(change(api, item, [op], act="preview"))
        assert contents(api, item) == original
        out = ok(change(api, item, [op]))
        assert preview["view"] == out["view"]
        assert out["view"]["sheets"][0]["charts"][0]["data"] == [
            {"name": "Netzwerk", "value": 300},
            {"name": "Speicher", "value": 600},
            {"name": "Server", "value": 2400},
        ]
        data = contents(api, item)
        wb = load_workbook(BytesIO(data))
        s = wb["Planung"]
        assert list(s.values)[1:4] == [
            ("Netzwerk", 1, 300, "=B2*C2"),
            ("Speicher", 4, 150, "=B3*C3"),
            ("Server", 2, 1200, "=B4*C4"),
        ]
        cached = load_workbook(BytesIO(data), data_only=True)
        assert s["D5"].value == "=SUM(D2:D4)" and cached["Planung"]["D5"].value == 3300
        assert cached["Bericht"]["B1"].value == 3300 and cached["Planung"]["D2"].value == 300
        assert s.auto_filter.ref == "A1:D4" and s.freeze_panes == "B2"
        assert contents(api, item, 1) == original


@pytest.mark.parametrize(
    "reason", ["key", "direct", "partial", "fixed", "mixed", "merged", "chart", "hidden"]
)
def test_sort_rejects_nonuniform_or_ambiguous_relationships(reason):
    book = load_workbook(BytesIO(new_book(True)))
    sheet = book["Planung"]
    op = {"op": "sort", "target": "Planung!A1:D4", "value": "desc", "sortBy": 2}
    if reason == "key":
        op["sortBy"] = 5
    elif reason == "direct":
        book["Bericht"]["B1"] = "=Planung!C2"
    elif reason == "partial":
        sheet["D5"] = "=SUM(D2:D3)"
    elif reason == "fixed":
        sheet["D2"] = "=B$2*C2"
    elif reason == "mixed":
        sheet["D3"] = "=B3+C3"
    elif reason == "merged":
        sheet.merge_cells("A3:B3")
    elif reason == "chart":
        sheet._charts[0].series[0].cat.numRef.f = "'Planung'!$A$2:$A$3"
    elif reason == "hidden":
        sheet.row_dimensions[3].hidden = True
    with pytest.raises(HTTPException):
        edit_book(dump(book), [op])
