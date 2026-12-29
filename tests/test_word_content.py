from io import BytesIO

import pytest
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH as Align
from fastapi import HTTPException

from server import formats
from server.office import binary, edit_doc, render_doc

from .helpers import ok, start
from .test_documents import change, get
from .test_review import file


def newsletter():
    doc = Document()
    sec = doc.sections[0]
    sec.different_first_page_header_footer = True
    sec.header.paragraphs[0].text = "Planung"
    sec.first_page_header.paragraphs[0].text = "Werkstatt · Einkauf"
    sec.footer.paragraphs[0].text = "Interne Fassung"
    doc.add_heading("Waren für April", level=1)
    p = doc.add_paragraph()
    p.add_run("Die 📦 Lieferung enthält ")
    p.add_run("Papier").bold = True
    p.add_run(" und Stifte.")
    tab = doc.add_table(rows=4, cols=3)
    tab.cell(0, 0).merge(tab.cell(0, 2)).text = "Bedarf"
    tab.cell(1, 0).text = "Gruppe"
    tab.cell(1, 1).text = "Artikel"
    tab.cell(1, 2).text = "Menge"
    tab.cell(2, 0).merge(tab.cell(3, 0)).text = "Büro"
    tab.cell(2, 1).text = "Papier"
    tab.cell(2, 2).text = "12"
    tab.cell(3, 1).text = "Stifte"
    tab.cell(3, 2).text = "25"
    doc.add_heading("Nächste Schritte", level=2)
    doc.add_paragraph("Menge mit dem Lager abgleichen.", style="List Number")
    doc.add_paragraph("Bestellung an die Zentrale geben.", style="List Number")
    return binary(doc)


def mark(word):
    text = Document(BytesIO(newsletter())).paragraphs[1].text
    start = text.index(word)
    return {"start": start, "end": start + len(word), "before": word}


def op(kind, value, word=None, key="P2"):
    return {"op": kind, "target": key, "value": value, **({"span": mark(word)} if word else {})}


def test_word_highlighting_keeps_styled_runs_comments_links_and_merged_cells_after_reupload():
    with start() as client:
        src = newsletter()
        f = file(client, "docx", raw=src)
        address = "https://example.test/packliste"
        ops = [
            op("italic", True, "enthält Papier"),
            op("underline", True, "Stifte"),
            op("link", address, "Lieferung"),
            op("comment", "Nachbestellen", "Papier"),
            op("align", "center", key="P1"),
            op("set", "Schreibwaren", key="T1.R3C1.P1"),
            op("table", [["Ziel", "Status"], ["München", "offen"]]),
            op("pageBreak", ""),
            op("append", "Auftrag geprüft"),
        ]
        res = ok(change(client, f, ops))
        assert res["rev"] == 2
        data = get(client, f, 2)
        assert get(client, f, 1) == src
        view = render_doc(data)
        blocks = {b["id"]: b for b in view["blocks"]}
        assert blocks["T1.R1C1.P1"]["cell"]["colSpan"] == 3
        assert blocks["T1.R3C1.P1"]["cell"]["rowSpan"] == 2
        assert "T1.R4C1.P1" not in blocks and "T1.R1C2.P1" not in blocks
        assert blocks["first_page_header1.P1"]["text"] == "Werkstatt · Einkauf"
        assert blocks["footer1.P1"]["text"] == "Interne Fassung"
        assert blocks["P6"]["break"] is True and blocks["P7"]["text"] == "Auftrag geprüft"
        assert view["comments"][0]["anchor"] == "P2"
        read = Document(BytesIO(data))
        assert read.paragraphs[0].alignment == Align.CENTER
        p = read.paragraphs[1]
        assert p.text == Document(BytesIO(src)).paragraphs[1].text
        assert p.hyperlinks[0].text == "Lieferung" and p.hyperlinks[0].url == address
        runs = {x.text: x for x in p.runs}
        assert runs["Papier"].bold and runs["Papier"].italic
        assert runs["Stifte"].underline
        assert not runs["Die 📦 "].bold and not runs["Die 📦 "].italic
        assert read.tables[0].cell(3, 0).text == "Schreibwaren"
        assert read.tables[1].cell(1, 0).text == "München"
        assert read.tables[1].cell(0, 1).paragraphs[0].runs[0].bold
        again = ok(client.post("/api/files", files={"file": ("Entwurf.docx", data)}))
        reopened = ok(client.get("/api/files/" + again["id"] + "/view"))
        assert reopened["view"]["comments"] == view["comments"]


def test_formatting_outside_selection_is_detected():
    src = newsletter()
    ops = [op("bold", True, "Lieferung")]
    data = edit_doc(src, ops)
    altered = Document(BytesIO(data))
    altered.paragraphs[1].runs[-1].underline = True
    damaged = binary(altered)
    with pytest.raises(HTTPException, match="Zeichenformatierung"):
        formats.validate(src, damaged, "docx", render_doc(src), render_doc(damaged), ops)


def test_manual_selection_stale_or_invalid_cannot_be_applied_to_the_wrong_span():
    with start() as a:
        f = file(a, "docx", raw=newsletter())
        stale = op("italic", True, "Papier")
        stale["span"]["before"] = "Falsch"
        assert change(a, f, [stale]).status_code == 409
        for invalid in (
            op("italic", "yes", "Papier"),
            op("align", "none"),
            op("link", "file:///tmp/x", "Lieferung"),
            op("link", "https://name:test@example.org"),
            op("table", [["A", "B"], ["C"]]),
            op("table", [True, 3]),
            op("comment", "Leer", key="header1.P1"),
        ):
            assert change(a, f, [invalid]).status_code == 422
        assert ok(a.get("/api/items/" + f["id"]))["rev"] == 1
