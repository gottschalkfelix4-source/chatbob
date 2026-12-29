from __future__ import annotations

import base64
import re
from copy import deepcopy
from io import BytesIO

from docx import Document
from docx.opc.constants import RELATIONSHIP_TYPE as RT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches as WordInches
from docx.table import Table
from docx.text.paragraph import Paragraph
from fastapi import HTTPException
from pptx import Presentation
from pptx.chart.data import ChartData
from pptx.enum.chart import XL_CHART_TYPE
from pptx.enum.shapes import MSO_SHAPE_TYPE
from pptx.util import Inches, Pt

from .db import check
from .fileguard import picture


def binary(doc):
    b = BytesIO()
    doc.save(b)
    return b.getvalue()


def thumb(data):
    return "data:image/png;base64," + base64.b64encode(picture(data, thumb=640)).decode()


def replace_runs(p, text):
    """Retain paragraph, run attributes and embedded objects where possible."""
    check(isinstance(text, str) and len(text) <= 50000, "Text zu lang", 422)
    runs = [r for r in p.runs if r.text]
    if not runs:
        p.add_run(text) if isinstance(p, Paragraph) else setattr(p, "text", text)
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
                if isinstance(p, Paragraph):
                    check(
                        not r._r.xpath(".//w:drawing|.//w:fldChar|.//w:instrText"),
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
    i = 0
    j = 0
    for block in doc.iter_inner_content():
        if isinstance(block, Paragraph):
            i += 1
            yield f"P{i}", block, "paragraph"
        elif isinstance(block, Table):
            j += 1
            check(len(block.rows) * len(block.columns) <= 5000, "Tabelle zu groß", 413)
            for a, row in enumerate(block.rows, 1):
                for b, cell in enumerate(row.cells, 1):
                    for k, p in enumerate(cell.paragraphs, 1):
                        yield f"T{j}.R{a}C{b}.P{k}", p, "table"
    for idx, sec in enumerate(doc.sections, 1):
        for kind in ("header", "footer"):
            part = getattr(sec, kind)
            if not part.is_linked_to_previous:
                for n, p in enumerate(part.paragraphs, 1):
                    yield f"{kind}{idx}.P{n}", p, kind


def render_doc(raw):
    doc = Document(BytesIO(raw))
    blocks = []
    anchors = []
    pics = 0
    for key, p, kind in doc_parts(doc):
        text = p.text
        item = {
            "id": key,
            "kind": kind,
            "text": text,
            "style": p.style.name if p.style else "Normal",
            "images": [],
            "bold": bool(p.runs and p.runs[0].bold),
            "links": [a.url for a in p.hyperlinks if a.url.startswith(("http://", "https://"))],
        }
        for blip in p._p.xpath(".//a:blip"):
            rel = blip.get(qn("r:embed"))
            if rel and rel in p.part.related_parts and pics < 25:
                try:
                    item["images"].append(thumb(p.part.related_parts[rel].blob))
                    pics += 1
                except HTTPException:
                    pass
        blocks.append(item)
        anchors.append({"anchor": key, "text": text, "raw": text, "style": item["style"]})
        check(len(blocks) <= 10000, "Zu viele Absätze", 413)
    return {
        "type": "document",
        "blocks": blocks,
        "anchors": anchors,
        "warnings": [],
        "comments": [{"id": c.comment_id, "text": c.text, "author": c.author} for c in doc.comments],
    }


def edit_doc(raw, ops):
    doc = Document(BytesIO(raw))
    for op in ops:
        k, v = op.get("op", "set"), op.get("value", "")
        paragraphs = {key: p for key, p, _ in doc_parts(doc)}
        p = paragraphs.get(op["target"])
        if k == "append":
            doc.add_paragraph(str(v))
        elif k == "pageBreak":
            doc.add_page_break()
        elif k == "table":
            rows, cols = map(int, v)
            check(1 <= rows <= 100 and 1 <= cols <= 30, "Tabellenmaße prüfen", 422)
            table = doc.add_table(rows, cols)
            if "Table Grid" in doc.styles:
                table.style = "Table Grid"
        else:
            check(p is not None, "Absatz nicht vorhanden", 422)
            if k == "set":
                check(
                    not p.hyperlinks and not p._p.xpath(".//w:fldSimple|.//w:instrText"),
                    "Hyperlink oder Feld im Absatz geschützt",
                    422,
                )
                replace_runs(p, str(v))
            elif k == "style":
                check(v in doc.styles, "Formatvorlage fehlt", 422)
                p.style = v
            elif k == "bold":
                for r in p.runs:
                    r.bold = bool(v)
            elif k == "comment":
                check(p.runs and v, "Für einen Kommentar Text auswählen", 422)
                doc.add_comment(runs=p.runs, text=str(v), author="Chatbob", initials="CB")
            elif k == "link":
                check(re.fullmatch(r"https?://[^\s]+", v), "Webadresse prüfen", 422)
                rid = p.part.relate_to(v, RT.HYPERLINK, is_external=True)
                link = OxmlElement("w:hyperlink")
                link.set(qn("r:id"), rid)
                run = OxmlElement("w:r")
                text = OxmlElement("w:t")
                text.text = op.get("label") or v
                run.append(text)
                link.append(run)
                p._p.append(link)
            elif k == "image":
                p.add_run().add_picture(BytesIO(op["image"]), width=WordInches(3))
            else:
                raise HTTPException(422, "Unbekannte Textaktion")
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
    anchors = []
    warnings = []
    for i, slide in enumerate(prs.slides):
        key = "S" + str(slide.slide_id)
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
                item["table"] = [[cell.text for cell in row.cells] for row in shape.table.rows]
                text = "\n".join("\t".join(row) for row in item["table"])
            if shape.has_chart:
                try:
                    chart = shape.chart
                    item["chart"] = [{"name": s.name, "values": list(s.values)} for s in chart.series]
                    if len(item["chart"]) == 1 and chart.chart_type == XL_CHART_TYPE.BAR_CLUSTERED:
                        values = item["chart"][0]["values"]
                        plot = chart.plots[0]
                        if 0 < len(values) <= 12 and len(plot.categories) == len(values):
                            labels = [str(cat.label) for cat in plot.categories]
                            fmt = plot.data_labels.number_format if plot.has_data_labels else ""
                            item["bars"] = {"labels": labels, "percent": "%" in (fmt or "")}
                            text = "\n".join(
                                f"{label}: {v}" for label, v in zip(labels, values, strict=True)
                            )
                except (ValueError, TypeError, KeyError, AttributeError, IndexError, NotImplementedError):
                    warnings.append("Diagramm in der Druckansicht prüfen")
            for other in shapes:
                if (
                    text
                    and other["text"]
                    and min(x + c, other["x"] + other["w"]) - max(x, other["x"]) > min(c, other["w"]) * 0.5
                    and min(y + d, other["y"] + other["h"]) - max(y, other["y"]) > min(d, other["h"]) * 0.5
                ):
                    warnings.append(f"Folie {i + 1} · mögliche Überlagerung")
            shapes.append(item)
            anchors.append({"anchor": ident, "text": f"Folie {i + 1} · {shape.name}: {text}", "raw": text})
        notes = (
            slide.notes_slide.notes_text_frame.text
            if slide.has_notes_slide and slide.notes_slide.notes_text_frame
            else ""
        )
        result.append({"id": key, "shapes": shapes, "notes": notes, "layout": slide.slide_layout.name})
        anchors.append({"anchor": key + ".notes", "text": f"Folie {i + 1} Notizen: {notes}", "raw": notes})
    return {
        "type": "slides",
        "width": w,
        "height": h,
        "slides": result,
        "anchors": anchors,
        "warnings": warnings,
    }


def edit_slides(raw, ops):
    prs = Presentation(BytesIO(raw))
    for op in ops:
        k, v = op.get("op", "set"), op.get("value", "")
        sid, _, obj = op["target"].partition(".")
        slide = next((s for s in prs.slides if "S" + str(s.slide_id) == sid), None)
        check(slide is not None, "Folie nicht vorhanden", 422)
        if k == "addSlide":
            index = int(op.get("layout", 1))
            check(0 <= index < len(prs.slide_layouts), "Layout prüfen", 422)
            fresh = prs.slides.add_slide(prs.slide_layouts[index])
            if fresh.shapes.title:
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
                if sh.shape_type == MSO_SHAPE_TYPE.PICTURE:
                    fresh.shapes.add_picture(BytesIO(sh.image.blob), sh.left, sh.top, sh.width, sh.height)
                else:
                    check(
                        not sh.element.xpath(".//a:hlinkClick|.//a:blip"),
                        "Duplizieren mit Verknüpfungen nicht unterstützt",
                        422,
                    )
                    fresh.shapes._spTree.insert_element_before(deepcopy(sh.element), "p:extLst")
            if slide.has_notes_slide:
                fresh.notes_slide.notes_text_frame.text = slide.notes_slide.notes_text_frame.text
        elif k == "moveSlide":
            ids = prs.slides._sldIdLst
            src = next(i for i, s in enumerate(prs.slides) if s.slide_id == slide.slide_id)
            check(0 <= int(v) < len(prs.slides), "Position prüfen", 422)
            elem = ids[src]
            ids.remove(elem)
            ids.insert(int(v), elem)
        elif k == "addText":
            sh = slide.shapes.add_textbox(Inches(1), Inches(2), Inches(6), Inches(1))
            sh.text = str(v)
        elif k == "addPicture":
            slide.shapes.add_picture(BytesIO(op["image"]), Inches(1), Inches(1), width=Inches(4))
        elif k == "chart":
            chart = ChartData()
            chart.categories = v["names"]
            chart.add_series(v["title"], [float(n) for n in v["values"]])
            slide.shapes.add_chart(
                XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(1), Inches(2), Inches(8), Inches(4), chart
            )
        elif obj == "notes" and k == "set":
            slide.notes_slide.notes_text_frame.text = str(v)
        else:
            sh = next((s for s in slide.shapes if str(s.shape_id) == obj), None)
            check(sh is not None, "Objekt fehlt", 422)
            if k == "set" and sh.has_text_frame:
                lines = str(v).split("\n")
                paras = sh.text_frame.paragraphs
                if len(lines) == len(paras):
                    for p, line in zip(paras, lines):
                        replace_runs(p, line)
                else:
                    sh.text = str(v)
            elif k == "position":
                for prop in ("left", "top", "width", "height"):
                    if prop in v:
                        n = int(v[prop])
                        check(0 <= n <= 100000000, "Ungültige Position", 422)
                        setattr(sh, prop, n)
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
    return binary(prs)
