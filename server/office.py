from __future__ import annotations

import base64
import re
from copy import deepcopy
from io import BytesIO

from docx import Document
from docx.oxml.ns import qn
from docx.shared import Inches as WordInches
from docx.text.hyperlink import Hyperlink
from docx.text.paragraph import Paragraph
from fastapi import HTTPException
from pptx import Presentation
from pptx.enum.chart import XL_CHART_TYPE
from pptx.enum.shapes import MSO_SHAPE_TYPE
from pptx.util import Inches, Pt

from . import office_design, slide_data, word_content
from .db import check
from .fileguard import picture
from .slide_objects import add_chart, add_table, position, table_cell, table_view


def binary(doc):
    b = BytesIO()
    doc.save(b)
    return b.getvalue()


def thumb(data):
    return "data:image/png;base64," + base64.b64encode(picture(data, thumb=640)).decode()


def replace_runs(p, text):
    """Retain paragraph, run attributes and embedded objects where possible."""
    check(isinstance(text, str) and len(text) <= 50000, "Text zu lang", 422)
    word = isinstance(p, Paragraph)
    if p.text == text:
        return
    linked = set()
    if word:
        runs = []
        for item in p.iter_inner_content():
            if isinstance(item, Hyperlink):
                inner = [r for r in item.runs if r.text]
                linked.update(id(r) for r in inner)
                runs.extend(inner)
            elif item.text:
                runs.append(item)
    else:
        runs = [r for r in p.runs if r.text]
    check(
        "".join(r.text for r in runs) == p.text,
        "Absatz mit Feldern oder besonderen Umbrüchen geschützt",
        422,
    )
    if not runs:
        if word:
            office_design.insert_word_text(p, text)
        else:
            office_design.insert_slide_text(p, text)
        return
    old = "".join(r.text for r in runs)
    if old == text:
        return
    start = 0
    while start < min(len(old), len(text)) and old[start] == text[start]:
        start += 1
    end = 0
    while end < min(len(old), len(text)) - start and old[-end - 1] == text[-end - 1]:
        end += 1
    inserted = False
    pos = 0
    for i, r in enumerate(runs):
        segment = r.text
        final = pos + len(segment)
        if final > start or (i == len(runs) - 1 and not inserted):
            before = segment[: max(0, start - pos)]
            after = segment[max(0, len(old) - end - pos) :]
            mid = "" if inserted else text[start : len(text) - end if end else None]
            updated = before + mid + after
            if updated != segment:
                if word:
                    check(id(r) not in linked, "Hyperlink im Absatz geschützt", 422)
                    check(
                        not r._r.xpath(
                            ".//w:drawing|.//w:fldChar|.//w:instrText|.//w:object|.//w:pict"
                            "|.//w:footnoteReference|.//w:endnoteReference|.//w:commentReference"
                            "|.//w:br[@w:type='page']|.//w:br[@w:type='column']"
                        ),
                        "Absatz mit eingebettetem Feld geschützt",
                        422,
                    )
                r.text = updated
            inserted = True
        pos = final


def new_doc(title="", text=""):
    doc = Document()
    if title:
        doc.add_heading(title, 0)
    for line in text.split("\n"):
        m = re.match(r"^(#{1,4}) (.*)", line)
        if m:
            doc.add_heading(m[2], len(m[1]))
        elif line.startswith("- "):
            doc.add_paragraph(line[2:], "List Bullet")
        else:
            doc.add_paragraph(line)
    return binary(doc)


def doc_parts(doc):
    for key, p, kind, _ in word_content.parts(doc):
        yield key, p, kind


def render_doc(raw):
    doc = Document(BytesIO(raw))
    blocks = []
    appearance = {}
    anchors = []
    pics = 0
    comments = {}
    for key, p, kind, layout in word_content.parts(doc):
        text = p.text
        item = {
            "id": key,
            "kind": kind,
            "text": text,
            "style": p.style.name if p.style else "Normal",
            "images": [],
            "bold": bool(p.runs and p.runs[0].bold),
            **layout,
            **word_content.metadata(p),
            "links": [a.url for a in p.hyperlinks if a.url.startswith(("http://", "https://"))],
        }
        for marker in p._p.xpath("./w:commentRangeStart"):
            comments[marker.get(qn("w:id"))] = key
        for blip in p._p.xpath(".//a:blip"):
            rel = blip.get(qn("r:embed"))
            if rel and rel in p.part.related_parts and pics < 25:
                try:
                    item["images"].append(thumb(p.part.related_parts[rel].blob))
                    pics += 1
                except HTTPException:
                    pass
        blocks.append(item)
        style = office_design.word_preview(p, kind == "table") or {}
        if marks := office_design.word_marks(p):
            style["marks"] = marks
        if style:
            appearance[key] = style
        anchors.append({"anchor": key, "text": text, "raw": text, "style": item["style"]})
        check(len(blocks) <= 10000, "Zu viele Absätze", 413)
    return {
        "type": "document",
        "appearance": appearance,
        "blocks": blocks,
        "anchors": anchors,
        "warnings": [],
        "comments": [
            {
                "id": c.comment_id,
                "text": c.text,
                "author": c.author,
                "anchor": comments.get(str(c.comment_id)),
            }
            for c in doc.comments
        ],
    }


def edit_doc(raw, ops):
    edits, design = office_design.split_text_design(ops)
    doc = Document(BytesIO(raw))
    paragraphs = None
    for op in edits:
        k, v = op.get("op", "set"), op.get("value", "")
        if k == "append":
            doc.add_paragraph(str(v))
            paragraphs = None
        elif k == "pageBreak":
            doc.add_page_break()
            paragraphs = None
        elif k == "table":
            word_content.insert_table(doc, v)
            paragraphs = None
        else:
            if paragraphs is None:
                paragraphs = {key: p for key, p, _ in doc_parts(doc)}
            p = paragraphs.get(op["target"])
            check(p is not None, "Absatz nicht vorhanden", 422)
            if k == "set":
                check(
                    not p._p.xpath(".//w:fldSimple|.//w:instrText|.//w:fldChar|.//w:sdt"),
                    "Feld im Absatz geschützt",
                    422,
                )
                replace_runs(p, str(v))
            elif k == "style":
                check(v in doc.styles, "Formatvorlage fehlt", 422)
                p.style = v
            elif k in (*word_content.MARKS, "link", "align", "comment"):
                word_content.change_paragraph(doc, p, op)
            elif k == "image":
                p.add_run().add_picture(BytesIO(op["image"]), width=WordInches(3))
            else:
                raise HTTPException(422, "Unbekannte Textaktion")
    if design:
        office_design.word(doc, design, office_design.design_scope(ops))
    return binary(doc)


def new_slides(title="", text=""):
    prs = Presentation()
    prs.slide_width = Inches(13 + 1 / 3)
    prs.slide_height = Inches(7.5)
    for i, chunk in enumerate(text.split("\n---\n")):
        slide = prs.slides.add_slide(prs.slide_layouts[1])
        slide.shapes.title.text = title if i == 0 else f"{title} · {i + 1}"
        slide.placeholders[1].text = chunk
    return binary(prs)


def render_slides(raw):
    prs = Presentation(BytesIO(raw))
    check(0 < len(prs.slides) <= 250, "Folienzahl prüfen", 413)
    w, h = prs.slide_width, prs.slide_height
    result = []
    appearance = {}
    anchors = []
    warnings = []
    for i, slide in enumerate(prs.slides):
        key = "S" + str(slide.slide_id)
        office_design.slide_preview(slide, key, appearance)
        shapes = []
        for shape in slide.shapes:
            ident = f"{key}.{shape.shape_id}"
            x, y, c, d = [int(v or 0) for v in (shape.left, shape.top, shape.width, shape.height)]
            text = shape.text if shape.has_text_frame else ""
            item = {
                "id": ident,
                "name": shape.name,
                "x": x,
                "y": y,
                "w": c,
                "h": d,
                "text": text,
                "editable": shape.has_text_frame,
                "title": shape == slide.shapes.title,
            }
            if shape.has_text_frame:
                r = next((r for p in shape.text_frame.paragraphs for r in p.runs), None)
                item["font"] = r.font.size.pt if r and r.font.size else 32 if item["title"] else 22
                item["bold"] = bool(r and r.font.bold)
                if text and (
                    x < 0
                    or y < 0
                    or x + c > w
                    or y + d > h
                    or len(text) * item["font"] ** 2 * 12700**2 * 0.45 > c * d
                ):
                    warnings.append(f"Folie {i + 1} · {shape.name} auf abgeschnittenen Text prüfen")
            if shape.shape_type == MSO_SHAPE_TYPE.PICTURE:
                try:
                    item["image"] = thumb(shape.image.blob)
                except HTTPException:
                    warnings.append("Bild in der Druckansicht prüfen")
            if shape.has_table:
                table_view(shape, item, anchors, i + 1)
                text = "\n".join("\t".join(row) for row in item["table"])
            office_design.shape_preview(shape, item, appearance)
            if shape.has_chart:
                try:
                    chart = shape.chart
                    item["chart"] = [{"name": s.name, "values": list(s.values)} for s in chart.series]
                    if chart.has_title and chart.chart_title.has_text_frame:
                        item["chartTitle"] = chart.chart_title.text_frame.text
                    text = "\n".join(f"{s['name']}: {s['values']}" for s in item["chart"])
                    if len(item["chart"]) == 1 and chart.chart_type == XL_CHART_TYPE.BAR_CLUSTERED:
                        values = item["chart"][0]["values"]
                        plot = chart.plots[0]
                        if 0 < len(values) <= 12 and len(plot.categories) == len(values):
                            labels = [str(cat.label) for cat in plot.categories]
                            fmt = plot.data_labels.number_format if plot.has_data_labels else ""
                            item["bars"] = {"labels": labels, "percent": "%" in (fmt or "")}
                            if slide_data.values(shape):
                                item["editablePoints"] = True
                                for j, (name, value) in enumerate(zip(labels, values, strict=True), 1):
                                    anchors.append(
                                        {
                                            "anchor": f"{ident}.v{j}",
                                            "text": f"Folie {i + 1} · {item.get('chartTitle') or shape.name} · {name}: {value}",
                                            "raw": value,
                                            "chartPoint": True,
                                        }
                                    )
                            text = (item.get("chartTitle", "") + "\n").lstrip() + "\n".join(
                                f"{label}: {v}" for label, v in zip(labels, values, strict=True)
                            )
                except (ValueError, TypeError, KeyError, AttributeError, IndexError, NotImplementedError):
                    warnings.append("Diagramm in der Druckansicht prüfen")
            for other in shapes:
                if (
                    (text or item.get("image"))
                    and (other["text"] or other.get("image") or other.get("chart") or other.get("table"))
                    and min(x + c, other["x"] + other["w"]) - max(x, other["x"]) > min(c, other["w"]) * 0.5
                    and min(y + d, other["y"] + other["h"]) - max(y, other["y"]) > min(d, other["h"]) * 0.5
                ):
                    warnings.append(f"Folie {i + 1} · mögliche Überlagerung")
            shapes.append(item)
            anchors.append(
                {
                    "anchor": ident,
                    "text": f"Folie {i + 1} · {shape.name}: {text}",
                    "raw": text,
                    "editable": item["editable"],
                    **({"title": True} if item["title"] else {}),
                }
            )
        notes = (
            slide.notes_slide.notes_text_frame.text
            if slide.has_notes_slide and slide.notes_slide.notes_text_frame
            else ""
        )
        result.append(
            {
                "id": key,
                "shapes": shapes,
                "notes": notes,
                "layout": slide.slide_layout.name,
                "layoutRef": str(slide.slide_layout.part.partname),
                "master": str(slide.slide_layout.slide_master.part.partname),
            }
        )
        anchors.append({"anchor": key + ".notes", "text": f"Folie {i + 1} Notizen: {notes}", "raw": notes})
    return {
        "type": "slides",
        "appearance": appearance,
        "width": w,
        "height": h,
        "layouts": {
            str(master.part.partname): [
                {"index": n, "name": layout.name, "ref": str(layout.part.partname)}
                for n, layout in enumerate(master.slide_layouts)
            ]
            for master in prs.slide_masters
        },
        "slides": result,
        "anchors": anchors,
        "warnings": warnings,
    }


def replace_frame(frame, text):
    """Keep unmodified paragraphs, bullets, notes and inline styling in place."""
    check(frame is not None and len(text) <= 50000, "Text oder Platzhalter prüfen", 422)
    lines = text.split("\n")
    paragraphs = list(frame.paragraphs)
    # Keep both the prefix and suffix when lines are inserted or removed.
    prefix = 0
    while prefix < min(len(lines), len(paragraphs)) and paragraphs[prefix].text == lines[prefix]:
        prefix += 1
    paragraphs, lines = paragraphs[prefix:], lines[prefix:]
    following = None
    while lines and paragraphs and paragraphs[-1].text == lines[-1]:
        following = paragraphs.pop()._p
        lines.pop()
    for para, line in zip(paragraphs, lines):
        replace_runs(para, line)
    for para in paragraphs[len(lines) :]:
        check(
            not para._p.xpath(".//a:fld|.//a:hlinkClick|.//a:hlinkMouseOver"),
            "Verknüpfte Inhalte im Absatz geschützt",
            422,
        )
        para._p.getparent().remove(para._p)
    for line in lines[len(paragraphs) :]:
        p = frame.add_paragraph()
        p.text = line
        office_design.new_slide_paragraph(frame, p)
        if following is not None:
            following.addprevious(p._p)


def edit_slides(raw, ops):
    edits, design = office_design.split_text_design(ops)
    prs = Presentation(BytesIO(raw))
    for op in edits:
        k, v = op.get("op", "set"), op.get("value", "")
        sid, _, obj = op["target"].partition(".")
        slide = next((s for s in prs.slides if "S" + str(s.slide_id) == sid), None)
        check(slide is not None, "Folie nicht vorhanden", 422)
        if k == "addSlide":
            layouts = slide.slide_layout.slide_master.slide_layouts
            index = op.get("layout", min(1, len(layouts) - 1))
            check(type(index) is int and 0 <= index < len(layouts), "Layout prüfen", 422)
            fresh = prs.slides.add_slide(layouts[index])
            if fresh.shapes.title is not None:
                fresh.shapes.title.text = str(v)
        elif k == "duplicate":
            check(
                all(s.has_text_frame or s.shape_type == MSO_SHAPE_TYPE.PICTURE for s in slide.shapes),
                "Duplizieren nur für Text und Bilder",
                422,
            )
            fresh = prs.slides.add_slide(slide.slide_layout)
            for sh in list(fresh.shapes):
                sh.element.getparent().remove(sh.element)
            for sh in slide.shapes:
                check(
                    not sh.element.xpath(".//a:hlinkClick|.//a:hlinkMouseOver"),
                    "Duplizieren mit Verknüpfungen nicht unterstützt",
                    422,
                )
                if sh.shape_type == MSO_SHAPE_TYPE.PICTURE:
                    _, rid = fresh.part.get_or_add_image_part(BytesIO(sh.image.blob))
                    element = deepcopy(sh.element)
                    element.blipFill.blip.rEmbed = rid
                    fresh.shapes._spTree.insert_element_before(element, "p:extLst")
                else:
                    check(
                        not sh.element.xpath(".//a:hlinkClick|.//a:blip"),
                        "Duplizieren mit Verknüpfungen nicht unterstützt",
                        422,
                    )
                    fresh.shapes._spTree.insert_element_before(deepcopy(sh.element), "p:extLst")
            if slide.has_notes_slide and slide.notes_slide.notes_text_frame is not None:
                source = slide.notes_slide.notes_text_frame
                dest = fresh.notes_slide.notes_text_frame
                check(
                    dest is not None
                    and not source._txBody.xpath(".//a:hlinkClick|.//a:hlinkMouseOver|.//a:blip"),
                    "Notizen mit Verknüpfungen können nicht dupliziert werden",
                    422,
                )
                dest._txBody.getparent().replace(dest._txBody, deepcopy(source._txBody))
        elif k == "moveSlide":
            ids = prs.slides._sldIdLst
            src = next(i for i, s in enumerate(prs.slides) if s.slide_id == slide.slide_id)
            check(type(v) is int and 0 <= v < len(prs.slides), "Position prüfen", 422)
            elem = ids[src]
            ids.remove(elem)
            ids.insert(int(v), elem)
        elif k == "addText":
            sh = slide.shapes.add_textbox(Inches(1), Inches(2), Inches(6), Inches(1))
            sh.text = str(v)
        elif k == "addPicture":
            slide.shapes.add_picture(BytesIO(op["image"]), Inches(1), Inches(1), width=Inches(4))
        elif k == "chart":
            add_chart(slide, prs, v)
        elif k == "addTable":
            add_table(slide, prs, v)
        elif obj == "notes" and k == "set":
            replace_frame(slide.notes_slide.notes_text_frame, str(v))
        else:
            obj, suffix, key = obj.partition(".")
            sh = next((s for s in slide.shapes if str(s.shape_id) == obj), None)
            check(sh is not None, "Objekt fehlt", 422)
            if suffix:
                check(k == "set", "Nur Zelltext oder Diagrammwert ändern", 422)
                if match := slide_data.TARGET.fullmatch(op["target"]):
                    check(sh.has_chart, "Diagramm fehlt", 422)
                    slide_data.write_value(sh, int(match[2]) - 1, v)
                else:
                    replace_frame(table_cell(sh, key).text_frame, str(v))
            elif k == "set" and sh.has_text_frame:
                replace_frame(sh.text_frame, str(v))
            elif k == "position":
                position(sh, prs, v)
            elif k == "font" and sh.has_text_frame:
                check(5 <= int(v) <= 140, "Schriftgröße prüfen", 422)
                for p in sh.text_frame.paragraphs:
                    for r in p.runs:
                        r.font.size = Pt(int(v))
            elif k == "picture" and sh.shape_type == MSO_SHAPE_TYPE.PICTURE:
                _, rid = slide.part.get_or_add_image_part(BytesIO(op["image"]))
                sh._element.blipFill.blip.rEmbed = rid
            else:
                raise HTTPException(422, "Objekt nicht bearbeitbar")
    if design:
        office_design.slides(prs, design, office_design.design_scope(ops))
    return binary(prs)
