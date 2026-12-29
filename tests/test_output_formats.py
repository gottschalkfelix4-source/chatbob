"""One local, synthetic response yields native files without any model or network."""

from io import BytesIO
from zipfile import ZipFile

import pytest
from docx import Document
from openpyxl import load_workbook
from pptx import Presentation
from pypdf import PdfReader

from server.chat_files import requested_file, requested_files
from server.formats import render
from server.office_generation import Block, build, instruction_for

SOLAR = "Recherchiere die aktuellen Preise für zehn verschiedene Solarmodule, erstelle mir eine Excel-Vergleichstabelle mit Diagrammen und eine PowerPoint mit einer Kaufempfehlung."


@pytest.mark.parametrize(
    ("request_text", "expected"),
    [
        (SOLAR, ["xlsx", "pptx"]),
        (
            "Erstelle ein PDF, eine PowerPoint und noch eine Excel, PDF und DOCX.",
            ["pdf", "pptx", "xlsx", "docx"],
        ),
        ("Exportiere diesen Bericht als XLSX, PPTX, PDF und DOCX.", ["xlsx", "pptx", "pdf", "docx"]),
        ("Analysiere die PDF und erstelle Excel und PPTX", ["xlsx", "pptx"]),
        ("Erstelle aus PDF und Excel eine PowerPoint", ["pptx"]),
        ("Nutze Excel und PowerPoint als Vorlage und erstelle ein PDF", ["pdf"]),
        ("Erstelle eine PowerPoint über Solarmodule und eine Excel-Tabelle", ["pptx", "xlsx"]),
        ("Nimm die Excel und mach daraus PDF und PPT", ["pdf", "pptx"]),
        ("Aus dem PDF bitte eine Excel-Tabelle und eine Präsentation erstellen", ["xlsx", "pptx"]),
        ("Erstelle mir aus dem PDF eine Excel und eine PowerPoint", ["xlsx", "pptx"]),
        ("Erstelle eine Präsentation mit Daten aus der Excel", ["pptx"]),
        ("Gib mir das PDF als Word-Dokument", ["docx"]),
        ("Erstelle das Excel als PDF und Word", ["pdf", "docx"]),
        ("Bitte wandle den Bericht von Excel nach PDF um", ["pdf"]),
        ("Wandle PDF in DOCX um und Excel in PPTX.", ["docx", "pptx"]),
        ("Export this spreadsheet as a PDF and a Word document", ["pdf", "docx"]),
        ("Create a Word document and a PowerPoint presentation from the attached PDF", ["docx", "pptx"]),
        ("Erstelle aus dem PDF ein Dokument", ["docx"]),
        ("Bitte als .pptx und .docx", ["pptx", "docx"]),
        ("Erstelle eine Excel-Datei und kein PDF oder Word", ["xlsx"]),
        ("Nicht als Excel, sondern als PDF", ["pdf"]),
        ("Erstelle weder Excel noch PowerPoint, sondern ein PDF", ["pdf"]),
        ("Erstelle kein PDF, sondern Excel und Word", ["xlsx", "docx"]),
        ("Erstelle Excel ohne Diagramme und PowerPoint", ["xlsx", "pptx"]),
        ("Bitte nur im Chat antworten. Erstelle eine Excel-Datei.", []),
        ("Erstelle keine Dateien. Eine Excel würde reichen.", []),
        ("Schreibe eine Anleitung, wie man ein PDF erstellt", []),
        ("Schreibe einen Prompt für Excel und PowerPoint", []),
        ("Erkläre „Erstelle eine Excel-Datei“ und »Mach ein PDF«", []),
        ("'Generate a PDF' and \"give me a PowerPoint\"", []),
        ("Beispiel\n> Erstelle ein PDF\n\nBitte als Word", ["docx"]),
        ("Erstelle eine Tabelle für https://host.example.org/test.pdf", []),
        ("Erstelle eine Übersicht aus liste.xlsx als PDF", ["pdf"]),
        ("Erstelle eine Tabelle für mein PDF", []),
        ("Erstelle eine Übersicht: \x60Beispiel: Excel und PowerPoint\x60", []),
    ],
)
def test_intent(request_text, expected):
    assert requested_files(request_text) == expected
    assert requested_file(request_text) == next(iter(expected), None)


TEXT = (
    """# Photovoltaik
## Übersicht
- Zehn Angebote im Test
- Gleicher Liefertermin
## Module im Vergleich
| Modell | Nennleistung (Wp) | Preis (EUR) | Quelle |
| -- | --: | --: | -- |"""
    + "".join(f"\n| Modell {i} | {400 + i * 5} | {90 + i},50 | [{i}] |" for i in range(1, 11))
    + """
## Kaufempfehlung
- Modell 1 kostet am wenigsten [1].
- Vor der Bestellung die Maße mit dem Dachplan abgleichen."""
)


def test_one_answer_with_verified_appendix():
    instructions = instruction_for(["docx", "xlsx", "pptx", "pdf"], SOLAR)
    for term in ("Markdown", "##", "Stichpunkte", "Folie", "Tabelle", "rein numerisch", "[n]", "Quelle"):
        assert term in instructions
    assert SOLAR not in instructions
    for ext in ["xlsx", "pptx", "docx", "pdf"]:
        source = (
            Block("table", rows=[["Nr", "Titel"], ["[1]", "Prüfbeleg"]])
            if ext == "xlsx"
            else Block("bullet", "[1] Prüfbeleg")
        )
        name, raw = build(ext, TEXT, SOLAR, appendix=[Block("heading", "Quellen"), source])
        assert name == "Photovoltaik." + ext
        view = render(raw, ext)
        assert not view["warnings"]
        assert any("Prüfbeleg" in item["text"] for item in view["anchors"])
        if ext == "xlsx":
            sheet = load_workbook(BytesIO(raw)).active
            assert len(sheet._charts) == 2 and sheet["C2"].value == 91.5 and sheet["D2"].value == "[1]"
            chart = view["sheets"][0]["charts"][0]
            assert chart["data"][-1] == {"name": "Modell 10", "value": 100.5}
            assert chart["title"] == "Preis (EUR)"
            assert sheet.auto_filter.ref == "A1:D11"
        elif ext == "pptx":
            (bars,) = [o["bars"] for slide in view["slides"] for o in slide["shapes"] if "bars" in o]
            assert bars["labels"][0] == "Modell 1" and not bars["percent"]
            deck = Presentation(BytesIO(raw))
            assert [s.shapes.title.text for s in deck.slides] == [
                "Übersicht",
                "Preis (EUR)",
                "Module im Vergleich",
                "Kaufempfehlung",
                "Quellen",
            ]
            (chart,) = [s.chart for slide in deck.slides for s in slide.shapes if s.has_chart]
            assert list(chart.series[0].values) == [90.5 + i for i in range(1, 11)]
            assert next(iter(chart.plots[0].categories)).label == "Modell 1"
            with ZipFile(BytesIO(raw)) as archive:
                (embedded,) = [p for p in archive.namelist() if p.endswith(".xlsx")]
                ws = load_workbook(BytesIO(archive.read(embedded))).active
                assert ws["B2"].value == 91.5
                assert not any(c.hyperlink or c.data_type == "f" for row in ws for c in row)
        elif ext == "docx":
            assert Document(BytesIO(raw)).tables[0].cell(1, 0).text == "Modell 1"
        else:
            assert "Modell 1" in PdfReader(BytesIO(raw)).pages[0].extract_text()


@pytest.mark.parametrize(
    ("q", "label", "price"),
    [
        ("ohne Diagramme", "A", "12 €"),
        ("mit Diagramm", "A", ""),
        ("mit Diagramm", "A", "12 CHF"),
        ("mit Diagramm", "A", "=1+1"),
        ("mit Diagramm", "=1+1", "12 €"),
        ("mit Diagramm", "https://invalid.invalid", "12 €"),
    ],
)
def test_no_misleading_or_unsafe_charts(q, label, price):
    md = f"|Artikel|Preis|\n|--|--|\n|{label}|{price}|\n|B|13 €|"
    for ext in ("xlsx", "pptx"):
        raw = build(ext, md, q)[1]
        assert not render(raw, ext)["warnings"]
        with ZipFile(BytesIO(raw)) as archive:
            assert not any("/charts/" in p or "/embeddings/" in p for p in archive.namelist())


def test_no_appendix_in_empty_template():
    raw = build(
        "xlsx",
        "# Kundenliste",
        "Kundenvorlage",
        appendix=[Block("heading", "Quellen"), Block("table", rows=[["A", "B"]])],
    )[1]
    sheet = load_workbook(BytesIO(raw)).active
    assert sheet["G3"].value == "Status" and sheet.max_row == 33
