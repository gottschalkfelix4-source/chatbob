"""Read back native Office designs and enforce the existing fidelity barriers."""

from io import BytesIO
from zipfile import ZipFile

import pytest
from docx import Document
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm
from fastapi import HTTPException
from PIL import Image
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.util import Inches, Pt

from server import formats
from server.office import binary, edit_doc, edit_slides
from server.office_generation import build
from server.sheet_design import PALETTES, WHITE


def design(value="blue"):
    return {"op": "design", "target": "@design", "value": value}


def update(raw, ext, ops):
    source = formats.render(raw, ext)
    saved = formats.change(raw, ext, {}, ops)
    after = formats.render(saved, ext)
    formats.validate(raw, saved, ext, source, after, ops)
    return saved, after


def png():
    stream = BytesIO()
    Image.new("RGB", (50, 30), "#B45E3A").save(stream, "PNG")
    return stream.getvalue()


def originals(raw, prefixes):
    with ZipFile(BytesIO(raw)) as archive:
        return {key: archive.read(key) for key in archive.namelist() if key.startswith(prefixes)}


MARKDOWN = """# Projektbericht

## Übersicht

Der erste **Meilenstein** steht fest.

- Lieferung im April
- Zweiter Bericht im Mai

## Auswahl

| Bereich | Kosten (EUR) |
| --- | ---: |
| Wartung | 200 |
| Software | 400 |
"""


@pytest.mark.parametrize("name", list(PALETTES))
@pytest.mark.parametrize("ext", ["docx", "pptx"])
def test_design_generated_documents(name, ext):
    colors = PALETTES[name]
    _, raw = build(ext, MARKDOWN)
    original = formats.render(raw, ext)
    saved, view = update(raw, ext, [design(name)])
    assert original["anchors"] == view["anchors"]
    preview = view["appearance"]
    if ext == "docx":
        doc = Document(BytesIO(saved))
        assert str(doc.paragraphs[0].runs[0].font.color.rgb) == colors.header
        assert doc.paragraphs[0].runs[0].font.size.pt == 27
        assert doc.paragraphs[1].paragraph_format.keep_with_next
        assert doc.paragraphs[1].paragraph_format.space_before.pt == 15
        assert doc.paragraphs[2].runs[1].bold
        assert preview["P1"]["bottom"] == colors.accent
        assert preview["P2"]["left"] == colors.accent
        for row, color in enumerate([colors.header, colors.stripe, WHITE]):
            cell = doc.tables[0].cell(row, 0)
            assert cell._tc.tcPr.find(qn("w:shd")).get(qn("w:fill")) == color
            assert preview[f"T1.R{row + 1}C1.P1"]["fill"] == color
        assert originals(raw, ("word/styles", "word/numbering")) == originals(
            saved, ("word/styles", "word/numbering")
        )
    else:
        deck = Presentation(BytesIO(saved))
        for slide in deck.slides:
            assert str(slide.background.fill.fore_color.rgb) == colors.stripe
            assert str(slide.shapes.title.fill.fore_color.rgb) == colors.header
            assert str(slide.shapes.title.text_frame.paragraphs[0].runs[0].font.color.rgb) == WHITE
            ident = f"S{slide.slide_id}"
            assert preview[ident] == {"fill": colors.stripe}
            assert preview[f"{ident}.{slide.shapes.title.shape_id}"]["ink"] == WHITE
        table = next(obj for slide in deck.slides for obj in slide.shapes if obj.has_table).table
        assert str(table.cell(0, 0).fill.fore_color.rgb) == colors.header
        assert str(table.cell(1, 0).fill.fore_color.rgb) == colors.stripe
        assert str(table.cell(2, 0).fill.fore_color.rgb) == WHITE


@pytest.mark.parametrize("ext", ["docx", "pptx"])
def test_recolor_after_content_and_later_edits_remain_possible(ext):
    raw = formats.create(ext, "Titel", "Anfang")
    target = "P1" if ext == "docx" else "S256.2"
    ops = [{"target": target, "value": "Neue Fassung"}, design("red")]
    first, a = update(raw, ext, ops)
    second, b = update(first, ext, [design("violet")])
    final, c = update(second, ext, [{"target": target, "value": "Geprüft"}])
    assert a["appearance"] != b["appearance"] == c["appearance"]
    assert c["anchors"][0]["raw"] == "Geprüft"
    _, again = update(final, ext, [design("violet")])
    assert again["appearance"] == c["appearance"]


def test_word_comments_links_images_fields_and_headers_stay_in_place():
    doc = Document()
    doc.sections[0].header.paragraphs[0].text = "Kopf"
    doc.sections[0].footer.paragraphs[0].text = "Fuß"
    doc.add_heading("Abnahme", 1)
    p = doc.add_paragraph(style="List Number")
    p.add_run("Vorfahrt ").bold = True
    p.add_run("für den Bus ").italic = True
    doc.add_picture(BytesIO(png()), width=Cm(2))
    field = doc.add_paragraph("Feld ")
    code = OxmlElement("w:instrText")
    code.text = " PAGE "
    field.add_run()._r.append(code)
    field.add_run("14")
    doc.add_page_break()
    raw = edit_doc(
        binary(doc),
        [
            {"op": "comment", "target": "P2", "value": "Geprüft"},
            {"op": "link", "target": "P2", "label": "Fahrplan", "value": "https://example.test/plan"},
        ],
    )
    saved, view = update(raw, "docx", [{"target": "P1", "value": "Bericht"}, design()])
    assert "P4" not in view["appearance"] and "header1.P1" not in view["appearance"]
    current = Document(BytesIO(saved))
    assert current.sections[0].header.paragraphs[0].text == "Kopf"
    assert current.sections[0].footer.paragraphs[0].text == "Fuß"
    assert current.paragraphs[1].runs[0].bold and current.paragraphs[1].runs[1].italic
    assert current.paragraphs[1].hyperlinks[0].url == "https://example.test/plan"
    assert current.paragraphs[1].style.name == "List Number"
    assert len(current.inline_shapes) == 1 and next(iter(current.comments)).text == "Geprüft"
    assert originals(raw, ("word/media/",)) == originals(saved, ("word/media/",))
    assert current.paragraphs[3]._p.xpath(".//w:instrText")[0].text == " PAGE "


@pytest.mark.parametrize("ext", ["docx", "pptx"])
def test_clear_and_retype_a_designed_header_keeps_contrast_and_emphasis(ext):
    saved, view = update(build(ext, MARKDOWN)[1], ext, [design("teal")])
    target = next(item["anchor"] for item in view["anchors"] if item.get("raw") == "Bereich")
    for text in ("", "Rubrik"):
        saved, after = update(saved, ext, [{"target": target, "value": text}])
        assert after["appearance"] == view["appearance"]
    if ext == "docx":
        header = Document(BytesIO(saved)).tables[0].cell(0, 0).paragraphs[0]
        assert header.runs[0].bold and header.runs[0].font.size.pt == 10
    else:
        slide = Presentation(BytesIO(saved)).slides[-1]
        header = next(o.table for o in slide.shapes if o.has_table).cell(0, 0).text_frame.paragraphs[0]
        assert header.runs[0].font.bold and header.runs[0].font.size.pt == 14
    assert header.runs[0].text == "Rubrik"
    assert str(header.runs[0].font.color.rgb) == WHITE


def test_new_line_in_dark_title_inherits_white_after_design():
    saved, view = update(formats.create("pptx", "Titel", "Text"), "pptx", [design("violet")])
    title = view["slides"][0]["shapes"][0]["id"]
    saved, _ = update(saved, "pptx", [{"target": title, "value": "Titel\nNeu"}])
    header = Presentation(BytesIO(saved)).slides[0].shapes.title.text_frame
    assert header.paragraphs[1].text == "Neu"
    assert str(header.paragraphs[1].font.color.rgb) == WHITE


def test_word_only_known_fill_change_per_cell_is_authorized():
    _, original = build("docx", MARKDOWN)
    saved, _ = update(original, "docx", [design()])
    for kind in ("origin", "fill", "override", "width", "shape", "page", "text"):
        doc = Document(BytesIO(saved))
        tc_pr = doc.tables[0].cell(0, 0)._tc.tcPr
        if kind == "fill":
            tc_pr.find(qn("w:shd")).set(qn("w:fill"), PALETTES["red"].header)
        if kind == "override":
            tc_pr.find(qn("w:shd")).set(qn("w:themeFill"), "accent1")
        if kind == "width":
            tc_pr.find(qn("w:tcW")).set(qn("w:w"), "42")
        if kind == "shape":
            tc_pr.append(OxmlElement("w:hideMark"))
        if kind == "page":
            doc.sections[0].top_margin = Cm(7)
        if kind == "text":
            doc.paragraphs[2].text = "Falscher Text"
        result = original if kind == "origin" else binary(doc)
        with pytest.raises(HTTPException) as exc:
            formats.validate(
                original,
                result,
                "docx",
                formats.render(original, "docx"),
                formats.render(result, "docx"),
                [design()],
            )
        assert exc.value.status_code == 409
    with pytest.raises(HTTPException):
        formats.validate(
            original, saved, "docx", formats.render(original, "docx"), formats.render(saved, "docx"), []
        )


def test_complex_word_table_keeps_its_original_fill_and_text():
    doc = Document()
    doc.add_heading("Liste")
    table = doc.add_table(2, 2)
    cell = table.cell(0, 0).merge(table.cell(0, 1))
    cell.text = "Gruppe"
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "pct20")
    shd.set(qn("w:fill"), "ABCDEF")
    cell._tc.tcPr.append(shd)
    saved, view = update(binary(doc), "docx", [design()])
    after = Document(BytesIO(saved)).tables[0]
    assert after.cell(0, 0).text == "Gruppe"
    assert after.cell(0, 0)._tc.tcPr.find(qn("w:shd")).attrib == shd.attrib
    assert not any(key.startswith("T") for key in view["appearance"])


def test_slide_notes_photos_hyperlinks_and_chart_bindings_survive():
    deck = Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[5])
    slide.shapes.title.text = "Plan"
    slide.notes_slide.notes_text_frame.text = "Vortrag"
    slide.notes_slide.notes_text_frame.paragraphs[0].runs[0].font.italic = True
    image = slide.shapes.add_picture(BytesIO(png()), Inches(1), Inches(5))
    image.crop_left = 0.25
    linked = slide.shapes.add_textbox(Inches(4), Inches(5), Inches(3), Inches(1))
    linked.text = "Verweis"
    run = linked.text_frame.paragraphs[0].runs[0]
    run.hyperlink.address = "https://example.test/fahrplan"
    run.font.size = Pt(11)
    raw = edit_slides(
        binary(deck),
        [
            {
                "target": "S256",
                "op": "chart",
                "value": {"names": ["Ost", "West"], "values": [30, 40], "title": "Planung"},
            }
        ],
    )
    protected = ("ppt/media/", "ppt/embeddings/", "ppt/charts/")
    saved, view = update(raw, "pptx", [design("green")])
    assert originals(raw, protected) == originals(saved, protected)
    after = Presentation(BytesIO(saved)).slides[0]
    assert after.shapes[1].crop_left == 0.25
    assert after.notes_slide.notes_text_frame.text == "Vortrag"
    assert after.notes_slide.notes_text_frame.paragraphs[0].runs[0].font.italic
    link = after.shapes[2].text_frame.paragraphs[0].runs[0]
    assert link.font.size.pt == 11 and link.hyperlink.address == "https://example.test/fahrplan"
    assert "S256.4" not in view["appearance"]
    target = next(a["anchor"] for a in view["anchors"] if a.get("chartPoint"))
    _, edited = update(saved, "pptx", [{"target": target, "value": 54}, design("red")])
    assert next(a["raw"] for a in edited["anchors"] if a["anchor"] == target) == 54


def test_presentation_with_only_dark_custom_background_refuses_instead_of_overwriting():
    deck = Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[5])
    slide.shapes.title.text = "Titel"
    slide.background.fill.solid()
    slide.background.fill.fore_color.rgb = RGBColor.from_string("242835")
    with pytest.raises(HTTPException) as exc:
        edit_slides(binary(deck), [design()])
    assert exc.value.status_code == 422


def test_text_over_photo_is_not_obscured_by_new_title_fill():
    deck = Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[1])
    slide.shapes.title.text = "Titel im Foto"
    title = slide.shapes.title
    picture = slide.shapes.add_picture(
        BytesIO(png()), title.left, title.top, width=title.width, height=title.height
    )
    title._element.addprevious(picture._element)
    slide.placeholders[1].text = "Darunter steht Text"
    raw = binary(deck)
    saved, view = update(raw, "pptx", [design()])
    assert f"S{slide.slide_id}.{title.shape_id}" not in view["appearance"]
    assert originals(raw, ("ppt/media/",)) == originals(saved, ("ppt/media/",))
    after = Presentation(BytesIO(saved)).slides[0]
    assert not after.shapes.title._element.xpath("./p:spPr/a:solidFill")
    assert after.shapes.title.text == title.text
    assert str(after.background.fill.fore_color.rgb) == PALETTES["blue"].stripe


@pytest.mark.parametrize(
    "ext, structural",
    [
        ("docx", {"op": "append", "target": "P1", "value": "Zusatz"}),
        ("docx", {"op": "table", "target": "P1", "value": [2, 2]}),
        ("docx", {"op": "image", "target": "P1", "image": png()}),
        ("pptx", {"op": "duplicate", "target": "S256", "value": True}),
        ("pptx", {"op": "moveSlide", "target": "S256", "value": 0}),
        ("pptx", {"op": "addPicture", "target": "S256", "image": png()}),
    ],
)
def test_design_does_not_authorize_structural_changes(ext, structural):
    original = formats.create(ext, "Titel", "Text")
    with pytest.raises(HTTPException, match="Wertänderungen") as exc:
        formats.change(original, ext, {}, [structural, design()])
    assert exc.value.status_code == 422
    # Unrelated manual actions remain available through their normal route.
    assert formats.change(original, ext, {}, [structural])


@pytest.mark.parametrize("ext", ["docx", "pptx"])
def test_operation_must_match_exact_contract(ext):
    raw = formats.create(ext, "Bericht", "Hauptteil")
    for ops in (
        [design(), design()],
        [design(), {"target": "P1", "value": "x"}],
        [dict(design(), target="P1")],
        [dict(design(), before=None)],
        [dict(design(), xml="<foo>")],
        [design("../blue")],
        [design([])],
        [design("blue; background: url(https://example.test)")],
        [{"op": "style", "target": "@design", "value": "blue"}],
    ):
        with pytest.raises(HTTPException) as exc:
            formats.change(raw, ext, {}, ops)
        assert exc.value.status_code == 422
