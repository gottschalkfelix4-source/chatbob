from openpyxl import Workbook
from openpyxl.styles import Alignment, Font
from openpyxl.worksheet.datavalidation import DataValidation

from server.sheets import render_book, save


def test_grid_metadata_preserves_layout_and_only_literal_choices():
    book = Workbook()
    sheet = book.active
    sheet.sheet_view.showGridLines = False
    sheet["A1"] = "Kontakte"
    sheet["A1"].font = Font(size=16, color="243B50", bold=True)
    sheet["A1"].alignment = Alignment(horizontal="center")
    sheet.merge_cells("A1:D1")
    sheet.column_dimensions["A"].width = 28
    sheet.row_dimensions[1].height = 32
    sheet.auto_filter.ref = "A3:D33"
    for column, formula in [
        ("A", '"Aktiv,Inaktiv"'),
        ("B", "Andere!A1:A2"),
        ("C", '"Aktiv,=1+1"'),
    ]:
        validation = DataValidation(type="list", formula1=formula)
        sheet.add_data_validation(validation)
        validation.add(f"{column}4:{column}33")
    result = render_book(save(book))["sheets"][0]
    assert not result["gridLines"]
    assert result["merged"] == ["A1:D1"]
    assert result["filter"] == "A3:D33"
    assert result["widths"]["A"] == 28
    assert result["heights"][1] == 32
    assert result["cells"]["A1"]["ink"] == "243B50"
    assert result["cells"]["A1"]["size"] == 16
    assert result["cells"]["A1"]["align"] == "center"
    assert result["choices"] == [{"ranges": ["A4:A33"], "values": ["Aktiv", "Inaktiv"]}]
