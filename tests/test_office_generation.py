"""Synthetic model output read through native libraries and the application preview."""

from datetime import datetime
from io import BytesIO
from zipfile import ZipFile

import pytest
from docx import Document
from fastapi import HTTPException
from openpyxl import load_workbook
from pptx import Presentation
from pypdf import PdfReader

from server import formats
from server.fileguard import filename
from server.office_generation import build, instruction

CUSTOMER_REQUEST = "mach mal eine kleine excel mit kunden vorlage"


def test_plain_export_preserves_unclear_numbers_and_parses_grouped_currency():
    raw = build(
        "xlsx",
        """| Teil | Preis (€) | Preis ($) | Sonstiges |
|---|---|---|---|
| Server | 1.200 EUR | $1,200 | 1.200 |
| Monitor | 1.200 | 1,200 | 0.125 |
| Dock | 1,200 € | 1.200 USD | 1.200.000 |
| Kabel | 1.200 Euro | 1,200.50 | 01234 |""",
    )[1]
    sheet = load_workbook(BytesIO(raw)).active
    assert list(sheet.values)[1:] == [
        ("Server", 1200, 1200, "1.200"),
        ("Monitor", 1200, 1200, 0.125),
        ("Dock", "1,200 €", "1.200 USD", 1200000),
        ("Kabel", 1200, 1200.5, "01234"),
    ]


def test_customer_template_layout_and_empty_form_roundtrip():
    assert "30 leere Eingabezeilen" in instruction("xlsx", CUSTOMER_REQUEST)
    name, raw = build("xlsx", "Die Kundenvorlage ist fertig.", CUSTOMER_REQUEST)
    assert name == "Kundenliste.xlsx"
    sheet = load_workbook(BytesIO(raw))["Kontakte"]
    assert sheet.freeze_panes == "A4" and sheet.auto_filter.ref == "A3:H33"
    assert not sheet.sheet_view.showGridLines
    assert {str(r) for r in sheet.merged_cells.ranges} == {"A1:H1", "A2:H2"}
    assert sheet["A1"].value == "Kundenliste" and sheet["A2"].value == "Kontakte"
    assert sheet["A1"].font.size > sheet["A3"].font.size
    assert sheet["G3"].value == "Status"
    assert sheet["A3"].font.bold and sheet["A3"].font.color.rgb.endswith("FFFFFF")
    assert sheet["A3"].fill.fgColor.rgb.endswith("243B50")
    assert sheet["A4"].fill.fgColor.rgb.endswith("FFFCF2")
    assert sheet["A5"].fill.fgColor.rgb.endswith("FFF5D9")
    assert sheet["A4"].number_format == sheet["D4"].number_format == "@"
    assert sheet.column_dimensions["E"].width >= 30
    assert sheet.max_row == 33 and sheet.max_column == 8
    assert all(c.value is None for row in sheet.iter_rows(min_row=4) for c in row)
    (validation,) = sheet.data_validations.dataValidation
    assert validation.type == "list" and str(validation.sqref) == "G4:G33"
    assert validation.formula1 == '"Interessent,Aktiv,Inaktiv"'
    preview = formats.render(raw, "xlsx")["sheets"][0]["cells"]
    assert preview["A3"]["fill"] == "243B50"
    assert preview["G33"]["value"] is None


def test_template_preserves_schema_filters_samples_and_escapes_titles():
    data = "# =1+1\n## +Abschnitt\n|Kundennummer|PLZ|=1+2|\n|---|---|---|\n|0007|01234|Beispiel|\nHinweis: Nicht ins Blatt"
    for qualifier, allow in (("", False), (" ohne Beispieldaten", False), (" mit Beispieldaten", True)):
        _, raw = build("xlsx", data, "Kundenvorlage für 7 leere Zeilen" + qualifier)
        book = load_workbook(BytesIO(raw))
        assert len(book.worksheets) == 1
        sheet = book.active
        assert sheet.max_row == (11 if allow else 10)
        assert sheet["A4"].value == ("0007" if allow else None)
        assert sheet["B4"].number_format == "@"
        assert sheet["C3"].value == "=1+2"
        assert not any(c.data_type == "f" for row in sheet for c in row)
        assert formats.render(raw, "xlsx")["type"] == "sheet"


def test_example_template_does_not_authorize_example_rows():
    _, raw = build("xlsx", "Kunde\tTelefon\nMuster\t012345", "Excel Beispielvorlage für Kunden")
    assert load_workbook(BytesIO(raw)).active["A4"].value is None


def test_template_header_without_rows_and_no_changes_to_regular_tables():
    _, raw = build("xlsx", "Artikel\tDatum\tPreis", "Excel-Vorlage mit 15 Zeilen")
    sheet = load_workbook(BytesIO(raw)).active
    assert sheet["B3"].value == "Datum" and sheet["B4"].number_format == "dd.mm.yyyy"
    assert sheet.auto_filter.ref == "A3:C18"
    _, raw = build("xlsx", "Name\tAktiv\nBeispiel\tJa", "Excel mit Kundendaten, keine Vorlage")
    sheet = load_workbook(BytesIO(raw)).active
    assert sheet["A1"].value == "Name" and sheet["A2"].value == "Beispiel"
    with pytest.raises(HTTPException) as exc:
        build("xlsx", "Name\tAktiv", "Vorlage für 99999999999 Zeilen")
    assert exc.value.status_code == 413


TEXT = """# Haushaltsplan 2026
## Einführung
Die **Auswertung** enthält reale Zahlen und Termine.
- Positionen abstimmen
- Abweichungen prüfen
---
## Regionen
| Ort | Betrag | Datum | Anteil | Aktiv | PLZ |
| --- | ---: | --- | ---: | --- | --- |
| Köln | 1.234,56 € | 2026-03-19 | 12,5 % | Wahr | 01234 |
| München | -15.75 | 20.03.2026 | 87.5% | false | 80331 |
"""


@pytest.mark.parametrize(
    ("ext", "kind"), [("docx", "document"), ("xlsx", "sheet"), ("pptx", "slides"), ("pdf", "pdf")]
)
def test_native_output_is_compatible_with_preview(ext, kind):
    assert "Markdown" in instruction(ext)
    name, raw = build(ext, TEXT)
    assert name == "Haushaltsplan 2026." + ext and filename(name) == ext
    view = formats.render(raw, ext)
    assert view["type"] == kind and not view["warnings"]
    assert any("München" in a["text"] for a in view["anchors"])
    source = BytesIO(raw)
    if ext == "docx":
        doc = Document(source)
        assert doc.tables[0].cell(1, 0).text == "Köln"
        assert any(p.style.name == "List Bullet" for p in doc.paragraphs)
        assert any(run.bold and run.text == "Auswertung" for p in doc.paragraphs for run in p.runs)
    if ext == "xlsx":
        sheet = load_workbook(source)["Regionen"]
        assert sheet.freeze_panes == "A2" and sheet.auto_filter.ref == "A1:F3"
        assert sheet["B2"].value == 1234.56 and "€" in sheet["B2"].number_format
        assert sheet["B3"].value == -15.75
        assert sheet["C2"].value == datetime(2026, 3, 19)
        assert sheet["C3"].value == datetime(2026, 3, 20)
        assert sheet["D2"].value == 0.125 and "%" in sheet["D2"].number_format
        assert sheet["E2"].value is True and sheet["E3"].value is False
        assert sheet["F2"].value == "01234"
    if ext == "pptx":
        deck = Presentation(source)
        assert len(deck.slides) == 2
        assert [s.shapes.title.text for s in deck.slides] == ["Einführung", "Regionen"]
        assert any(shape.has_table for shape in deck.slides[1].shapes)
    if ext == "pdf":
        assert "Auswertung" in PdfReader(source).pages[0].extract_text()
        assert formats.page_image(raw, 1, 0.65).startswith(b"\x89PNG")


@pytest.mark.parametrize("ext", ["docx", "pptx", "xlsx", "pdf"])
def test_plain_answer_and_untrusted_markup_do_not_create_actions(ext):
    payload = 'Nur Text <img src="https://invalid.invalid/a"> & nichts laden.\n\n=HYPERLINK("https://invalid.invalid/x")'
    name, raw = build(ext, payload)
    assert filename(name) == ext
    assert "Nur Text" in " ".join(x["text"] for x in formats.render(raw, ext)["anchors"])
    if ext == "pdf":
        assert not PdfReader(BytesIO(raw)).pages[0].get("/Annots")
    else:
        with ZipFile(BytesIO(raw)) as archive:
            for path in archive.namelist():
                if path.endswith(".rels"):
                    assert b'TargetMode="External"' not in archive.read(path)


def test_tsv_formulas_and_padded_numbers_are_text():
    text = (
        "Name\tAnzahl\tNr\n=2+2\t6\t00123\n+cmd\t2\t01789\n-evil\t-1\t007\n@SUM(A1)\t5\t010\n#REF!\t3\t011"
    )
    raw = build("xlsx", text)[1]
    sheet = load_workbook(BytesIO(raw)).active
    assert sheet["B2"].value == 6 and sheet["B4"].value == -1
    assert all(sheet["A" + str(i)].data_type == "s" for i in range(2, 7))
    assert sheet["A2"].value == "=2+2" and sheet["C2"].value == "00123"
    assert not any(c.data_type == "f" for row in sheet for c in row)


def test_short_answers_and_multiple_sheets():
    raw = build("xlsx", "**Kosten:** 12,50 €\n- Menge: 5\n- Rabatt: 15 %")[1]
    sheet = load_workbook(BytesIO(raw)).active
    assert [sheet["B" + str(y)].value for y in range(2, 5)] == [12.5, 5, 0.15]
    raw = build("xlsx", "# Zahlen\n## Plan / A\nOrt;Menge\nKöln;2\n\n## Plan / A\nOrt;Menge\nBonn;4")[1]
    book = load_workbook(BytesIO(raw))
    assert len(book.worksheets) == 2 and len(set(book.sheetnames)) == 2
    assert book.worksheets[1]["B2"].value == 4


def test_long_deck_and_pdf_keep_last_sentence():
    text = (
        "# Projekt\n## Details\n"
        + ("- Gut verteilte Inhalte für eine längere Präsentation.\n" * 80)
        + "- Ziel erreicht"
    )
    _, raw = build("pptx", text)
    view = formats.render(raw, "pptx")
    assert len(view["slides"]) > 3 and not view["warnings"]
    assert any("Ziel erreicht" in shape["text"] for shape in view["slides"][-1]["shapes"])
    pages = formats.render(build("pdf", text)[1], "pdf")["pages"]
    assert len(pages) > 1 and "Ziel erreicht" in pages[-1]["text"]


def test_filename_and_size_limits():
    for value in ("CON", "../../Bericht: 2026?*", "NUL", "..\\abc\x00\u202e"):
        name, _ = build("docx", "# " + value + "\nText")
        assert filename(name) == "docx" and name not in ("CON.docx", "NUL.docx")
    for ext, text in (("exe", "x"), ("docx", " "), ("pptx", "a" * 140000), ("pdf", "\x00")):
        with pytest.raises(HTTPException):
            build(ext, text)
