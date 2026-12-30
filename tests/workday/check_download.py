"""Read the actual download, independent of the application's editor and formulas."""

import argparse
import sys
from io import BytesIO

from openpyxl import load_workbook


def confirm_in_calc(data: bytes, total: int):
    """Recalculate the same bytes via a separate, networkless and read-only Office worker."""
    from pypdf import PdfReader

    from ..document_checks_worker import _isolated

    rendered = _isolated(
        data,
        "import runpy,sys; convert=runpy.run_path('/worker.py')['convert']; "
        "sys.stdout.buffer.write(convert('xlsx',sys.stdin.buffer.read()))",
    )
    pages = PdfReader(BytesIO(rendered)).pages
    assert len(pages) >= 2, "Planning sheet and report expected"
    for page in [pages[0], pages[-1]]:
        digits = "".join(page.extract_text().split()).replace(",", "").replace(".", "")
        assert str(total) in digits, "LibreOffice did not show the expected total on both sheets"


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--v2", action="store_true")
    parser.add_argument("--libreoffice", action="store_true", help="Also run the local Docker Office image")
    args = parser.parse_args()
    if not __debug__:
        parser.error("Enable Python assertions for the download check.")
    units = 4 if args.v2 else 5
    data = sys.stdin.buffer.read()
    book = load_workbook(BytesIO(data), data_only=False)
    assert book.sheetnames == ["Planung", "Bericht"]
    sheet = book["Planung"]
    assert sheet["B3"].value == units and sheet["C3"].value == 165
    assert sheet["D5"].value == "=SUM(D2:D4)"
    assert book["Bericht"]["B1"].value == "=Planung!D5"
    assert len(sheet._charts) == 1
    assert sheet.auto_filter.ref == "A1:D4" and sheet.freeze_panes == "B2"
    for row in (2, 3, 4):
        assert sheet[f"D{row}"].value == f"=B{row}*C{row}"
    total = sum(sheet[f"B{row}"].value * sheet[f"C{row}"].value for row in (2, 3, 4))
    assert total == (3360 if units == 4 else 3525)
    if args.libreoffice:
        confirm_in_calc(data, total)
    print(total)


if __name__ == "__main__":
    main()
