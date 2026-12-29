"""Read the actual download, independent of the application's editor and formulas."""

import sys
from io import BytesIO

from openpyxl import load_workbook


def main():
    book = load_workbook(BytesIO(sys.stdin.buffer.read()), data_only=False)
    assert book.sheetnames == ["Planung", "Bericht"]
    sheet = book["Planung"]
    assert sheet["B3"].value == 5 and sheet["C3"].value == 165
    assert sheet["D5"].value == "=SUM(D2:D4)"
    assert book["Bericht"]["B1"].value == "=Planung!D5"
    assert len(sheet._charts) == 1
    assert sheet.auto_filter.ref == "A1:D4" and sheet.freeze_panes == "B2"
    for row in (2, 3, 4):
        assert sheet[f"D{row}"].value == f"=B{row}*C{row}"
    total = sum(sheet[f"B{row}"].value * sheet[f"C{row}"].value for row in (2, 3, 4))
    assert total == 3525
    print(total)


if __name__ == "__main__":
    main()
