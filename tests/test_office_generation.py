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
