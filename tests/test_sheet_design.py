"""Whole-workbook palettes keep native data and coexist with reviewed Excel changes."""

from datetime import datetime
from io import BytesIO
from zipfile import ZIP_DEFLATED, ZipFile

import pytest
from fastapi import HTTPException
from lxml import etree as ET
from openpyxl import Workbook, load_workbook
from openpyxl.comments import Comment
from openpyxl.formatting.rule import CellIsRule
from openpyxl.styles import Font
from openpyxl.worksheet.datavalidation import DataValidation

from server.chat_files import entry_table, fill_operations
from server.fileguard import xml
from server.formats import render, validate
from server.office_generation import build
from server.sheet_design import PALETTES, WHITE, split_design
from server.sheets import SHEET, edit_book, new_book


def design(value="blue"):
    return {"op": "design", "target": "@design", "value": value}


def saved(book):
    out = BytesIO()
    book.save(out)
    return out.getvalue()


def apply(raw, ops, **options):
    before = render(raw, "xlsx")
    updated = edit_book(raw, ops, **options)
    after = render(updated, "xlsx")
    validate(raw, updated, "xlsx", before, after, ops)
    return updated, after["sheets"]


def luminance(rgb):
    def linear(channel):
        c = int(channel, 16) / 255
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return sum(k * linear(rgb[i : i + 2]) for k, i in zip((0.2126, 0.7152, 0.0722), (0, 2, 4), strict=True))


@pytest.mark.parametrize("theme", ["blue", "green", "slate", "violet", "orange", "red", "teal"])
def test_real_colors_and_contrast_on_each_sheet_retain_cached_formulas_and_chart_parts(theme):
    raw = new_book(True)
    updated, (sheet, report) = apply(raw, [design(theme)])
    palette = PALETTES[theme]
    cells = sheet["cells"]
    assert cells["A1"]["ink"] == WHITE and cells["A1"]["fill"] == palette.header
    assert cells["A2"]["fill"] == WHITE and cells["A3"]["fill"] == palette.stripe
    assert cells["D3"]["ink"] == palette.accent and cells["D3"]["bold"]
    assert cells["A5"]["fill"] == palette.total and cells["D5"]["bold"]
    assert report["cells"]["B1"]["fill"] == palette.total and report["cells"]["B1"]["size"] == 16
    for tab in (sheet, report):
        for cell in tab["cells"].values():
            low, high = sorted([luminance(cell["fill"]), luminance(cell["ink"])])
            assert (high + 0.05) / (low + 0.05) >= 4.5
    assert sheet["widths"]["B"] >= 16 and sheet["heights"][1] > sheet["heights"][2]
    book = load_workbook(BytesIO(updated))
    assert book.active.sheet_properties.tabColor.rgb == "FF" + palette.accent
    assert sheet["tabColor"] == report["tabColor"] == palette.accent
    assert book.active.freeze_panes == "B2" and book.active.auto_filter.ref == "A1:D4"
    assert book.active["D5"].value == "=SUM(D2:D4)"
    assert book["Bericht"]["B1"].value == "=Planung!D5"
    assert load_workbook(BytesIO(updated), data_only=True)["Bericht"]["B1"].value == 3300
    repeated = edit_book(updated, [design(theme)])
    with (
        ZipFile(BytesIO(raw)) as src,
        ZipFile(BytesIO(updated)) as dst,
        ZipFile(BytesIO(repeated)) as again,
    ):
        assert set(src.namelist()) == set(dst.namelist())
        assert any(p.startswith("xl/charts/") for p in src.namelist())
        for part in src.namelist():
            if not (part.startswith("xl/worksheets/") or part == "xl/styles.xml"):
                assert src.read(part) == dst.read(part)
            assert dst.read(part) == again.read(part)


def test_values_then_palette_and_a_subsequent_ordinary_edit():
    raw = new_book(True)
    updated, (sheet, report) = apply(raw, [{"target": "Planung!C3", "value": 165}, design("green")])
    assert sheet["cells"]["D5"]["value"] == report["cells"]["B1"]["value"] == 3360
    assert sheet["cells"]["C3"]["fill"] == PALETTES["green"].stripe
    _, (sheet, report) = apply(updated, [{"target": "Planung!B3", "value": 5}])
    assert sheet["cells"]["D5"]["value"] == report["cells"]["B1"]["value"] == 3525
    assert sheet["cells"]["B3"]["fill"] == PALETTES["green"].stripe


def test_relocate_footer_first_then_style_appended_positions_and_report():
    request = (
        "Erstelle eine Excel-Datei mit Menge mal Einzelpreis, Summe in Euro, "
        "Blatt „Planung“, Säulendiagramm und zweitem Blatt „Bericht“."
    )
    source = "|Posten|Menge|Einzelpreis|\n|---|---|---|\n|A|2|10|\n|B|1|5|"
    _, raw = build("xlsx", source, request)
    table = entry_table(render(raw, "xlsx"))
    ops = fill_operations(table, [["C", 4, 6], ["D", 1, 1]])
    ops.append(design("violet"))
    updated, (sheet, report) = apply(raw, ops, table=table, extend=("Planung", 5))
    assert sheet["filter"] == "A1:D5" and sheet["charts"][0]["range"].endswith("$D$2:$D$5")
    assert sheet["cells"]["D5"]["raw"] == "=B5*C5" and sheet["cells"]["D6"]["raw"] == "=SUM(D2:D5)"
    assert sheet["cells"]["D6"]["fill"] == PALETTES["violet"].total
    assert report["cells"]["B1"]["raw"] == "=Planung!D6"
    assert load_workbook(BytesIO(updated), data_only=True)["Bericht"]["B1"].value == 50
    assert entry_table(render(updated, "xlsx"))["start"] == 6


def test_one_record_keeps_the_chosen_palette_on_future_additions():
    source = "|Posten|Menge|Einzelpreis|\n|---|---|---|\n|A|2|10|"
    _, raw = build("xlsx", source, "Erstelle eine Excel-Datei mit Menge mal Einzelpreis und Summe.")
    styled, _ = apply(raw, [design("red")])
    table = entry_table(render(styled, "xlsx"))
    rows = fill_operations(table, [["B", 3, 10], ["C", 4, 10]])
    _, (sheet,) = apply(styled, rows, table=table, extend=(table["sheet"], 4))
    assert sheet["cells"]["A2"]["fill"] == sheet["cells"]["A4"]["fill"] == WHITE
    assert sheet["cells"]["A3"]["fill"] == sheet["cells"]["D3"]["fill"] == PALETTES["red"].stripe
    assert sheet["cells"]["D5"]["fill"] == PALETTES["red"].total
    assert sheet["cells"]["D5"]["value"] == 90


def test_plain_title_above_unfiltered_labels_and_long_note_get_readable_dimensions():
    book = Workbook()
    book.active.append(["Planung für das nächste Quartal"])
    book.active.append(["Kategorie", "Anmerkungen"])
    note = "Ein mehrzeiliger Eintrag mit einem erklärenden Hinweis.\nNoch eine Zeile."
    book.active.append(["Lager", note])
    _, (sheet,) = apply(saved(book), [design("slate")])
    assert sheet["cells"]["A1"]["size"] == 16 and sheet["filter"] is None
    assert sheet["cells"]["A2"]["fill"] == PALETTES["slate"].header
    assert sheet["cells"]["B3"]["wrap"] and sheet["cells"]["B3"]["raw"] == note
    assert sheet["widths"]["B"] == 44 and sheet["heights"][3] >= 40


def test_template_and_sparse_sheet_keep_validation_hidden_dimensions_comments_and_formats():
    book = Workbook()
    sheet = book.active
    sheet.merge_cells("A1:C1")
    sheet["A1"] = "Quartalsplanung"
    sheet.append(["Stand März"])
    sheet.append(["Artikel", "Datum", "Rabatt"])
    sheet.append(["A", datetime(2026, 2, 28), 0.25])
    sheet["A4"].comment = Comment("Lokal geprüft", "Test")
    sheet["B4"].number_format = "dd.mm.yyyy"
    sheet["C4"].number_format = "0.00%"
    sheet["A4"].font = Font(italic=True)
    sheet.auto_filter.ref = "A3:C4"
    sheet.sheet_view.zoomScale = 125
    sheet.column_dimensions["B"].width = 45
    sheet.column_dimensions["C"].hidden = True
    sheet.row_dimensions[4].height = 42
    sheet.row_dimensions[4].hidden = True
    validation = DataValidation(type="list", formula1='"A,B"')
    sheet.add_data_validation(validation)
    validation.add("A4:A10")
    sheet.conditional_formatting.add("C4:C10", CellIsRule(operator="greaterThan", formula=["0.1"]))
    other = book.create_sheet("Archiv")
    other.sheet_state = "hidden"
    other["A1"] = "Code"
    other["SR50000"] = "00123"
    raw = saved(book)
    updated, (main, sparse) = apply(raw, [design("orange")])
    assert main["cells"]["A1"]["size"] == 16
    assert main["cells"]["A3"]["fill"] == PALETTES["orange"].header
    assert main["choices"] == [{"ranges": ["A4:A10"], "values": ["A", "B"]}]
    assert len(sparse["cells"]) == 2 and sparse["cells"]["SR50000"]["raw"] == "00123"
    result = load_workbook(BytesIO(updated))
    assert result["Archiv"].sheet_state == "hidden"
    assert result.active["C4"].number_format == "0.00%"
    assert result.active["B4"].number_format == "dd.mm.yyyy"
    assert result.active["A4"].comment.text == "Lokal geprüft" and result.active["A4"].font.italic
    assert result.active.column_dimensions["B"].width == 45
    assert result.active.column_dimensions["C"].hidden
    assert result.active.row_dimensions[4].hidden and result.active.row_dimensions[4].height == 42
    assert result.active.sheet_view.zoomScale == 125 and len(result.active.conditional_formatting) == 1


def test_unknown_local_formula_keeps_excel_cache_after_design():
    book = Workbook()
    book.active.append(["Eingabe", "Ergebnis"])
    book.active.append([9, "=SQRT(A2)"])
    out = BytesIO()
    with ZipFile(BytesIO(saved(book))) as original, ZipFile(out, "w", compression=ZIP_DEFLATED) as result:
        for path in original.namelist():
            data = original.read(path)
            if path == "xl/worksheets/sheet1.xml":
                root = xml(data)
                root.find(f'.//{SHEET}c[@r="B2"]/{SHEET}v').text = "3"
                data = ET.tostring(root, encoding="utf-8")
            result.writestr(path, data)
    updated, (sheet,) = apply(out.getvalue(), [design("teal")])
    assert sheet["cells"]["B2"]["state"] == "cached"
    assert load_workbook(BytesIO(updated), data_only=True).active["B2"].value == 3


@pytest.mark.parametrize(
    "ops",
    [
        [design("#FF0000")],
        [design(["red"])],
        [dict(design(), target="Planung!A1")],
        [dict(design(), before=None)],
        [design(), design("red")],
        [design(), {"target": "Planung!A1", "value": "X"}],
        [{"op": "set", "target": "@design", "value": "blue"}],
        [{"op": "addSheet", "target": "A1", "value": "Test"}, design()],
    ],
)
def test_invalid_or_ambiguous_style_is_rejected(ops):
    with pytest.raises(HTTPException) as exc:
        edit_book(new_book(True), ops)
    assert exc.value.status_code == 422


def test_protected_other_sheet_or_empty_workbook_cannot_be_partially_styled():
    book = load_workbook(BytesIO(new_book(True)))
    book["Bericht"].protection.sheet = True
    assert split_design([design()]) == ([], "blue")
    for raw in [saved(book), new_book()]:
        with pytest.raises(HTTPException) as exc:
            edit_book(raw, [design()])
        assert exc.value.status_code == 422


def test_design_only_integrity_check_rejects_modified_values_and_filter():
    raw = new_book(True)
    before = render(raw, "xlsx")
    for row in (
        {"target": "Planung!B3", "value": 99},
        {"target": "Planung!A1:D3", "op": "filter", "value": True},
    ):
        updated = edit_book(raw, [row])
        with pytest.raises(HTTPException) as exc:
            validate(raw, updated, "xlsx", before, render(updated, "xlsx"), [design()])
        assert exc.value.status_code == 409
