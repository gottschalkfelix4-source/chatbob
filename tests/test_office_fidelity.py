from copy import deepcopy
from io import BytesIO
from zipfile import ZipFile

import openpyxl
import pytest
from docx import Document
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm
from fastapi import HTTPException
from openpyxl.cell.rich_text import CellRichText, TextBlock
from openpyxl.cell.text import InlineFont
from PIL import Image
from pptx import Presentation
from pptx.util import Inches, Pt

from server import formats
from server.office import binary, edit_doc, edit_slides
from server.office_checks import document, slides, verify_cells, workbook
from server.sheets import edit_book, new_book

from .helpers import ok, start
from .test_documents import change, get


def png(color):
    data = BytesIO()
    Image.new("RGB", (40, 30), color).save(data, format="PNG")
    return data.getvalue()


def doc():
    source = Document()
    source.sections[0].header.paragraphs[0].text = "Kopfzeile"
    source.sections[0].footer.paragraphs[0].text = "Fußzeile"
    source.add_heading("Termine", 1)
    paragraph = source.add_paragraph(style="List Number")
    paragraph.add_run("Am Dienstag ").bold = True
    paragraph.add_run("treffen wir uns ").italic = True
    source.add_table(1, 2).cell(0, 0).text = "Uhrzeit"
    source.add_picture(BytesIO(png("blue")), width=Cm(3))
    return edit_doc(
        binary(source), [{"op": "link", "target": "P2", "value": "https://example.org/a", "label": "hier."}]
    )


def validate(raw, updated, ext, ops):
    before = formats.render(raw, ext)
    after = formats.render(updated, ext)
    formats.validate(raw, updated, ext, before, after, ops)
    return before, after


def test_T10_unchanged_hyperlink_in_same_paragraph_and_styled_runs():
    raw = doc()
    ops = [
        {"target": "P2", "value": "Am Freitag treffen wir uns hier."},
        {"target": "P2", "op": "comment", "value": "Geprüft"},
        {"target": "P2", "op": "table", "value": [2, 1]},
        {"target": "P2", "op": "pageBreak", "value": ""},
    ]
    edited = edit_doc(raw, ops)
    before, after = validate(raw, edited, "docx", ops)
    view = Document(BytesIO(edited))
    p = view.paragraphs[1]
    assert p.style.name == "List Number"
    assert p.runs[0].bold and p.runs[1].italic
    assert p.hyperlinks[0].url == "https://example.org/a"
    assert p.text == ops[0]["value"]
    assert next(iter(view.comments)).text == "Geprüft"
    assert len(view.tables) == 2 and len(view.inline_shapes) == 1
    assert len(view.sections) == 1
    with pytest.raises(HTTPException, match="Hyperlink"):
        edit_doc(raw, [{"target": "P2", "value": "Am Dienstag treffen wir uns dort."}])
    damaged = deepcopy(after)
    damaged["blocks"][0]["style"] = "Normal"
    with pytest.raises(HTTPException, match="Formatierung"):
        document(before, damaged, ops)


def test_T10_lost_assignment_or_changed_page_settings_prevent_new_revision(monkeypatch):
    raw = doc()
    ops = [{"target": "P1", "value": "Herbst"}]
    edited = Document(BytesIO(edit_doc(raw, ops)))
    edited.sections[0].top_margin = Cm(6)
    with pytest.raises(HTTPException, match="Seiteneinstellungen"):
        validate(raw, binary(edited), "docx", ops)
    baseline = edit_doc(raw, ops)
    with ZipFile(BytesIO(baseline)) as z:
        dest = BytesIO()
        with ZipFile(dest, "w") as out:
            for name in z.namelist():
                out.writestr(name, png("green") if name.startswith("word/media/") else z.read(name))
    monkeypatch.setattr("server.documents.change", lambda *a, **kw: dest.getvalue())
    with start() as api:
        f = ok(api.post("/api/files", files={"file": ("Liste.docx", raw)}))
        result = change(api, f, ops)
        assert result.status_code == 409 and "Bild" in result.text
        assert get(api, f) == raw
        assert len(ok(api.get("/api/files/" + f["id"] + "/versions"))) == 1


def test_protected_word_document_remains_read_only():
    doc = Document()
    doc.add_paragraph("Vorlage")
    protection = OxmlElement("w:documentProtection")
    protection.set(qn("w:edit"), "readOnly")
    protection.set(qn("w:enforcement"), "true")
    doc.settings.element.append(protection)
    raw = binary(doc)
    with start() as api:
        f = ok(api.post("/api/files", files={"file": ("Vorlage.docx", raw)}))
        view = ok(api.get("/api/files/" + f["id"] + "/view"))["view"]
        assert view["readonly"] and "Bearbeitungsschutz" in " ".join(view["warnings"])
        assert change(api, f, [{"target": "P1", "value": "Änderung"}]).status_code == 403
        assert get(api, f) == raw


def test_T12_slide_multiline_changes_duplicate_master_cropped_picture_and_notes():
    deck = Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[6])
    frame = slide.shapes.add_textbox(Inches(1), Inches(2), Inches(4), Inches(3))
    frame.text = "Titel\nEnde"
    frame.text_frame.paragraphs[0].runs[0].font.size = Pt(32)
    frame.text_frame.paragraphs[1].runs[0].font.bold = True
    slide.notes_slide.notes_text_frame.text = "Sprechtext"
    slide.notes_slide.notes_text_frame.paragraphs[0].runs[0].font.italic = True
    picture = slide.shapes.add_picture(BytesIO(png("yellow")), Inches(6), Inches(1))
    picture.crop_left = 0.25
    raw = binary(deck)
    sid = f"S{slide.slide_id}"
    target = f"{sid}.{frame.shape_id}"
    ops = [
        {"target": target, "value": "Titel\nNeue Mitte\nEnde"},
        {"target": sid, "op": "duplicate", "value": True},
        {"target": sid, "op": "moveSlide", "value": 1},
    ]
    edited = edit_slides(raw, ops)
    before, after = validate(raw, edited, "pptx", ops)
    expanded = Presentation(BytesIO(edited))
    assert len(expanded.slides) == 2
    for copy in expanded.slides:
        top, middle, tail = copy.shapes[0].text_frame.paragraphs
        assert top.runs[0].font.size.pt == 32 and middle.text == "Neue Mitte" and tail.runs[0].font.bold
        assert copy.shapes[1].crop_left == 0.25
        assert copy.notes_slide.notes_text_frame.text == "Sprechtext"
        assert copy.notes_slide.notes_text_frame.paragraphs[0].runs[0].font.italic
    for key in ("master", "layout", "notes"):
        damaged = deepcopy(after)
        damaged["slides"][1][key] = "Falsch"
        with pytest.raises(HTTPException, match="Master"):
            slides(before, damaged, ops)
    damaged = deepcopy(after)
    damaged["slides"].reverse()
    with pytest.raises(HTTPException, match="Folienreihenfolge"):
        slides(before, damaged, ops)


def test_T11_correct_chart_binding_and_other_formats_verified_after_reopen():
    source = openpyxl.load_workbook(BytesIO(new_book(True)))
    sheet = source.active
    sheet["A9"] = CellRichText("Währung ", TextBlock(InlineFont(b=True), "Euro"))
    sheet["B9"] = "001245"
    raw = binary(source)
    ops = [{"target": "Planung!C3", "value": "165,00 €"}]
    edited = edit_book(raw, ops)
    before, after = validate(raw, edited, "xlsx", ops)
    result = openpyxl.load_workbook(BytesIO(edited), rich_text=True)
    assert result.active["C3"].value == 165
    assert result.active["A9"].value[1].font.b
    assert result.active["B9"].value == "001245"
    damaged = deepcopy(after)
    damaged["sheets"][0]["charts"][0]["range"] = "Planung!$A$2:$A$4"
    with pytest.raises(HTTPException, match="Diagramm"):
        workbook(before, damaged, ops)
    other = openpyxl.load_workbook(BytesIO(edited), rich_text=True)
    other.active["B9"].number_format = "0"
    with pytest.raises(HTTPException, match="B9"):
        verify_cells(result, other)
    with pytest.raises(HTTPException, match="Blattname"):
        edit_book(raw, [{"target": "Planung!A1", "op": "addSheet", "value": "planung"}])


@pytest.mark.parametrize("enc", ["utf-8", "utf-8-sig", "iso-8859-1", "cp1252"])
def test_text_edit_preserves_bom_and_existing_mixed_line_endings(enc):
    raw = "März\r\nÄpfel\rBerlin\nEnde".encode(enc)
    opts = {"encoding": "utf-8" if enc == "utf-8-sig" else enc}
    view = formats.render(raw, "txt", opts)
    assert [a["raw"] for a in view["anchors"]] == ["März", "Äpfel", "Berlin", "Ende"]
    saved = formats.change(raw, "txt", opts, [{"target": "L2", "value": "Birnen"}])
    assert saved == "März\r\nBirnen\rBerlin\nEnde".encode(enc)
