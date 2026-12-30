"""Local, non-structural DOCX and PPTX design presets.

The reader derives its preview from the reopened XML. Neither a prompt nor
a client can supply CSS, font names, markup, sizes or OOXML fragments.
"""

from __future__ import annotations

import re

from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt as WordPt
from docx.shared import RGBColor as WordRGB
from docx.text.run import Run
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE_TYPE
from pptx.oxml.ns import qn as pqn
from pptx.util import Pt

from .db import check
from .document_sources import selected_text
from .sheet_design import INK, PALETTES, WHITE, design_scope, split_design
from .word_content import parts, selection

_HEADERS = {colors.header for colors in PALETTES.values()}
_ACCENTS = {colors.accent for colors in PALETTES.values()}
_STRIPES = {colors.stripe for colors in PALETTES.values()}
_TEXT = {*_HEADERS, *_ACCENTS, INK}
_LIGHT = {*_STRIPES, WHITE}
_PLAIN = {qn("w:val"), qn("w:fill"), qn("w:color")}
_SKIP_WORD = {
    qn("w:" + name)
    for name in (
        "drawing",
        "object",
        "pict",
        "fldSimple",
        "instrText",
        "fldChar",
        "sdt",
        "ins",
        "del",
        "altChunk",
        "smartTag",
        "vanish",
        "webHidden",
        "highlight",
        "footnoteReference",
        "endnoteReference",
        "br",
    )
}
_SKIP_TABLE = _SKIP_WORD | {qn("w:" + tag) for tag in ("tbl", "hyperlink", "vMerge", "hMerge", "gridSpan")}


def split_text_design(ops):
    edits, design = split_design(ops)
    if design:
        scope = design_scope(ops)
        check(
            all(
                item.get("op", "set") == "set" and (not scope or item.get("target") == scope)
                for item in edits
            ),
            "Ein Design nur mit Text- oder Wertänderungen kombinieren",
            422,
        )
    return edits, design


def _row(colors, index):
    if not index:
        return colors.header, WHITE
    return (colors.stripe if index % 2 else WHITE), INK


def _simple_word_table(table):
    # Atomic for each table. Do not recolour only half a merged, nested or
    # linked area, or replace a meaningful hatch or theme background.
    for node in table.iterdescendants():
        if node.tag in _SKIP_TABLE:
            return False
        if node.tag == qn("w:tc") and (
            len(node.findall(qn("w:tcPr"))) != 1 or len(node.find(qn("w:tcPr")).findall(qn("w:shd"))) > 1
        ):
            return False
        if node.tag == qn("w:shd") and (
            node.getparent().tag != qn("w:tcPr")
            or node.get(qn("w:val"), "clear") not in {"clear", "nil"}
            or not set(node.attrib) <= _PLAIN
            or len(node)
        ):
            return False
    return True


def _table_colors(root, colors):
    body = root.find(qn("w:body"))
    if body is None:
        return
    for table in body.findall(qn("w:tbl")):
        if not _simple_word_table(table):
            continue
        for index, row in enumerate(table.findall(qn("w:tr"))):
            fill, ink = _row(colors, index)
            for cell in row.findall(qn("w:tc")):
                props = cell.find(qn("w:tcPr"))
                if props is not None and len(props.findall(qn("w:shd"))) <= 1:
                    yield cell, props, fill, ink


def _shade(props, fill):
    elem = props.find(qn("w:shd"))
    if elem is None:
        elem = OxmlElement("w:shd")
        # CT_TcPr requires shd after borders and before wrapping/margins.
        following = {
            qn("w:" + tag)
            for tag in ("noWrap", "tcMar", "textDirection", "tcFitText", "vAlign", "hideMark", "tcPrChange")
        }
        next_node = next((child for child in props if child.tag in following), None)
        if next_node is None:
            props.append(elem)
        else:
            next_node.addprevious(elem)
    elem.set(qn("w:val"), "clear")
    elem.set(qn("w:fill"), fill)


def project_word_fills(before, after, ops, signature):
    """Project only the authorised cell shading onto the *old* protected tree.

    Existing tables keep their original sequence and cell properties.
    """
    _, name = split_text_design(ops)
    if not name or design_scope(ops):
        return
    old = list(before.iter(qn("w:tc")))
    new = list(after.iter(qn("w:tc")))
    check(len(new) == len(old), "Tabellenzellen unerwartet verändert", 409)
    allowed = {props: fill for _, props, fill, _ in _table_colors(before, PALETTES[name])}
    for cell, current in zip(old, new, strict=True):
        source = cell.findall(qn("w:tcPr"))
        output = current.findall(qn("w:tcPr"))
        check(len(source) == len(output), "Tabelleneigenschaften fehlen", 409)
        if not source:
            continue
        for props, saved in zip(source, output, strict=True):
            if signature(props) == signature(saved):
                continue
            if props in allowed:
                _shade(props, allowed[props])
            check(signature(props) == signature(saved), "Geschützte Tabelleneigenschaften verändert", 409)


def _rule(props, side, color):
    border = props.find(qn("w:pBdr"))
    if border is None:
        border = OxmlElement("w:pBdr")
        props.insert_element_before(
            border,
            "w:shd",
            "w:tabs",
            "w:spacing",
            "w:ind",
            "w:contextualSpacing",
            "w:jc",
            "w:outlineLvl",
            "w:rPr",
            "w:sectPr",
            "w:pPrChange",
        )
    edge = border.find(qn("w:" + side))
    if edge is None:
        edge = OxmlElement("w:" + side)
        border.append(edge)
    for key, value in {
        "val": "single",
        "sz": "14" if side == "bottom" else "24",
        "space": "6",
        "color": color,
    }.items():
        edge.set(qn("w:" + key), value)


def _word_role(paragraph):
    key = paragraph.style.style_id if paragraph.style else "Normal"
    if key in {"Title", "Subtitle", "Quote", "IntenseQuote"}:
        return key
    if match := re.fullmatch(r"Heading([1-9])", key):
        return "heading" if match[1] == "1" else "subheading"
    if key.startswith(("ListBullet", "ListNumber", "ListParagraph")):
        return "list"
    return "body" if key in {"Normal", "BodyText", "NoSpacing"} else None


def _word_text(p, colors, first):
    role = _word_role(p)
    if not role or not p.text.strip() or any(n.tag in _SKIP_WORD for n in p._p.iter()):
        return False
    if p._p.xpath("./w:pPr/w:shd|./w:pPr/w:framePr|.//w:rPr/w:shd|.//w:rPr/w:vertAlign"):
        return False
    # A custom paragraph border may carry semantics. Leave it as authored.
    edges = p._p.xpath("./w:pPr/w:pBdr/*")
    if edges and any(edge.get(qn("w:color")) not in _ACCENTS for edge in edges):
        return False
    runs = [r for r in p.runs if r.text.strip()]
    if not runs or any(
        (r.font.name or "").lower() in {"courier", "courier new", "consolas", "symbol", "wingdings"}
        for r in runs
    ):
        return False
    # Keep run boundaries, hyperlinks, emphasis, comments, lists, indents,
    # section breaks and the shared style definitions.
    lead = first and role == "body"
    ink, size, before, after = {
        "Title": (colors.header, 27, 0, 15),
        "Subtitle": (colors.accent, 15, 2, 11),
        "heading": (colors.header, 18, 15, 7),
        "subheading": (colors.accent, 14, 11, 5),
        "Quote": (colors.accent, 12, 8, 8),
        "IntenseQuote": (colors.accent, 12, 8, 8),
        "list": (colors.header if first else INK, 11, 1, 4),
        "body": (colors.header if lead else INK, 12 if lead else 11, 0, 7),
    }[role]
    fmt = p.paragraph_format
    fmt.space_before, fmt.space_after = WordPt(before), WordPt(after)
    fmt.line_spacing = 1.12 if role in {"Title", "heading", "subheading"} else 1.2
    if role in {"Title", "heading", "subheading"}:
        fmt.keep_with_next = True
    if role == "Title":
        _rule(p._p.get_or_add_pPr(), "bottom", colors.accent)
    elif lead or role in {"heading", "Quote", "IntenseQuote"}:
        _rule(p._p.get_or_add_pPr(), "left", colors.accent)
    for r in runs:
        r.font.size = WordPt(size)
        r.font.color.rgb = WordRGB.from_string(ink)
    return True


def _word_mark(p, key, scope, colors):
    """Split only ordinary text runs, retaining the text and all other run attributes."""
    _, text, start, end = selected_text(scope, "document", [{"anchor": key, "raw": p.text}])
    check(text[start:end].strip(), "Text markieren", 422)
    for run in selection(p, {"start": start, "end": end, "before": text[start:end]}):
        props = run._r.get_or_add_rPr()
        shade = props.find(qn("w:shd"))
        check(
            not run._r.xpath(".//w:highlight|.//w:vanish|.//w:webHidden")
            and (shade is None or shade.get(qn("w:fill")) in _STRIPES and set(shade.attrib) <= _PLAIN),
            "Bestehende Hervorhebung in Word prüfen.",
            422,
        )
        if shade is None:
            shade = OxmlElement("w:shd")
            props.insert_element_before(
                shade, "w:fitText", "w:vertAlign", "w:rtl", "w:cs", "w:em", "w:lang", "w:rPrChange"
            )
        shade.set(qn("w:val"), "clear")
        shade.set(qn("w:fill"), colors.stripe)
        run.font.color.rgb = WordRGB.from_string(colors.header)


def word_marks(p):
    if not p._p.xpath("./w:r/w:rPr/w:shd"):
        return []
    marks, start = [], 0
    for run in p.iter_inner_content():
        end = start + len(run.text)
        if isinstance(run, Run) and start < end:
            shade = run._r.find("./" + qn("w:rPr") + "/" + qn("w:shd"))
            fill = _value(shade, "w:fill")
            ink = _value(run._r.find("./" + qn("w:rPr") + "/" + qn("w:color")))
            if fill in _STRIPES and ink in _HEADERS:
                if (
                    marks
                    and marks[-1]["end"] == start
                    and (marks[-1]["ink"], marks[-1]["fill"]) == (ink, fill)
                ):
                    marks[-1]["end"] = end
                else:
                    marks.append({"start": start, "end": end, "ink": ink, "fill": fill})
        start = end
    return marks


def word(doc, name, scope=None):
    colors = PALETTES[name]
    changed = False
    for key, p, kind, _ in parts(doc):
        if scope:
            if key != scope.partition(" · ")[0]:
                continue
            if scope != key and kind in ("paragraph", "table"):
                _word_mark(p, key, scope, colors)
                return
            if kind == "paragraph" and _word_text(p, colors, True):
                return
            break
        if kind == "paragraph" and _word_text(p, colors, not changed):
            changed = True
    check(not scope, "Einen einfachen Absatz oder Text im Dokument markieren.", 422)
    for cell, props, fill, ink in _table_colors(doc._element, colors):
        _shade(props, fill)
        for node in cell.iter(qn("w:r")):
            run = Run(node, None)
            if run.text:
                run.font.color.rgb = WordRGB.from_string(ink)
        changed = True
    check(changed, "Keine sicher formatierbaren Absätze oder Tabellen", 422)


def _value(node, field="w:val"):
    return node.get(qn(field)) if node is not None else None


def word_preview(p, table):
    """Read literal values only. Keep the metadata separate from text anchors."""
    props = p._p.find(qn("w:pPr"))
    # The ink of a highlighted prefix belongs to that run, not the paragraph.
    run = next(iter(p._p.xpath("./w:r/w:rPr[not(w:shd)]")), None)
    ink = _value(run.find(qn("w:color"))) if run is not None else None
    if table:
        cell = p._p.getparent()
        fill = _value(cell.find("./" + qn("w:tcPr") + "/" + qn("w:shd")), "w:fill")
        if fill in _HEADERS or fill in _LIGHT and ink == INK:
            return {"fill": fill, "ink": WHITE if fill in _HEADERS else INK}
        return None
    if ink not in _TEXT or props is None or run is None:
        return None
    spacing = props.find(qn("w:spacing"))
    size = _value(run.find(qn("w:sz")))
    if spacing is None or size not in {"22", "24", "28", "30", "36", "54"}:
        return None
    item = {"ink": ink, "size": int(size) // 2}
    for key in ("before", "after"):
        val = _value(spacing, "w:" + key)
        if val and re.fullmatch(r"[0-9]{1,3}", val):
            item[key] = min(16, int(val) // 20)
    for edge in ("bottom", "left"):
        color = _value(props.find("./" + qn("w:pBdr") + "/" + qn("w:" + edge)), "w:color")
        if color in _ACCENTS:
            item[edge] = color
    return item


def insert_word_text(p, text):
    """Keep contrast on subsequent edits of an empty designed paragraph."""
    paint = word_preview(p, p._p.getparent().tag == qn("w:tc"))
    if paint:
        for existing in p.runs:
            if len(existing._r) == 1 and existing._r[0].tag == qn("w:rPr"):
                existing.text = text
                existing.font.color.rgb = WordRGB.from_string(paint["ink"])
                return
    run = p.add_run(text)
    if paint:
        run.font.color.rgb = WordRGB.from_string(paint["ink"])
        if size := paint.get("size"):
            run.font.size = WordPt(size)


def _paint(node):
    """Distinguish a flat colour/no fill from an inherited theme or artwork."""
    if node is None:
        return None
    for child in node:
        if child.tag in {pqn("a:gradFill"), pqn("a:blipFill"), pqn("a:pattFill"), pqn("a:grpFill")}:
            return False
        if child.tag == pqn("a:solidFill"):
            if len(child) == 1 and child[0].tag == pqn("a:srgbClr") and not len(child[0]):
                return child[0].get("val") or False
            return False
    return None


def _background(slide):
    # Reading slide.background.fill via python-pptx would detach the master.
    for source in (slide, slide.slide_layout, slide.slide_layout.slide_master):
        bg = source._element.find("./" + pqn("p:cSld") + "/" + pqn("p:bg"))
        if bg is None:
            continue
        direct = bg.find(pqn("p:bgPr"))
        if direct is not None:
            return _paint(direct)
        ref = bg.find(pqn("p:bgRef"))
        if ref is not None and ref.get("idx") == "1001" and len(ref) == 1 and ref[0].get("val") == "bg1":
            return None
        return False
    return None


def _bare(shape):
    return (
        shape.has_text_frame
        and shape.shape_type in {MSO_SHAPE_TYPE.TEXT_BOX, MSO_SHAPE_TYPE.PLACEHOLDER}
        and bool(shape.text.strip())
    )


def _plain_content(node):
    return not node.xpath(
        ".//a:fld|.//a:hlinkClick|.//a:hlinkMouseOver|.//a:highlight|.//a:blip"
        "|.//a:gradFill|.//a:pattFill|.//a:blipFill|.//a:alpha|.//a:prstTxWarp"
    )


def _flat(fill, color):
    fill.solid()
    fill.fore_color.rgb = RGBColor.from_string(color)


def _write_text(frame, color, size=None):
    value = RGBColor.from_string(color)
    for p in frame.paragraphs:
        p.font.color.rgb = value
        # Keep imported paragraph spacing, bullets, soft breaks and all
        # individual font sizes. Bound defaults for unformatted placeholders.
        for r in p.runs:
            if r.text:
                r.font.color.rgb = value
                if size and r.font.size is None:
                    r.font.size = Pt(size)


def new_slide_paragraph(frame, paragraph):
    # A paragraph appended after design has no preceding run from which it
    # can inherit white text on a dark title or column header.
    parent = frame._txBody.getparent()
    props = "a:tcPr" if parent.tag == pqn("a:tc") else "p:spPr"
    if _paint(parent.find(pqn(props))) in _HEADERS:
        paragraph.font.color.rgb = RGBColor.from_string(WHITE)


def insert_slide_text(p, text):
    """Keep the original run on re-entry after clearing a styled text box."""
    fmt = p._p.find("./" + pqn("a:pPr") + "/" + pqn("a:defRPr"))
    if _paint(fmt) in _TEXT | {WHITE} and _plain_content(p._p):
        for run in p.runs:
            if not run.text and _paint(run._r.find(pqn("a:rPr"))) in _TEXT | {WHITE}:
                run.text = text
                return
    p.text = text


def _slide_table(obj, colors):
    table = obj.table
    check(len(table.rows) * len(table.columns) <= 10000, "Folientabelle zu groß", 413)
    if not _plain_content(obj._element) or any(
        c.is_merge_origin or c.is_spanned for row in table.rows for c in row.cells
    ):
        return False
    for i, row in enumerate(table.rows):
        fill, ink = _row(colors, i)
        for cell in row.cells:
            _flat(cell.fill, fill)
            _write_text(cell.text_frame, ink)
    return True


def _slide_text(obj, title, colors):
    if not _bare(obj) or not _plain_content(obj._element):
        return False
    fill = _paint(obj._element.find(pqn("p:spPr")))
    if fill is False or fill and fill not in _LIGHT | _HEADERS:
        return False
    frame = obj.text_frame
    if title:
        _flat(obj.fill, colors.header)
        _write_text(frame, WHITE, 32)
    else:
        if fill in _HEADERS:
            return False
        # Existing emphasis and a bottom folio stay distinct from body text.
        first = next((r for p in frame.paragraphs for r in p.runs if r.text), None)
        if not first:
            return False
        if fill in _STRIPES:
            _flat(obj.fill, colors.stripe)
        _write_text(frame, colors.accent if first.font.bold else INK, 22)
    return True


def _rect(obj):
    left, top, width, height = obj.left, obj.top, obj.width, obj.height
    if None in (left, top, width, height) or obj.rotation:
        return None
    return left, top, left + width, top + height


def _over_artwork(obj, artwork):
    if not artwork:
        return False
    box = _rect(obj)
    if box is None:
        return True
    x, y, right, bottom = box
    return any(x < r and y < b and right > l and bottom > t for l, t, r, b in artwork)


def slides(deck, name, scope=None):
    colors = PALETTES[name]
    changed = False
    for slide in deck.slides:
        sid = "S" + str(slide.slide_id)
        if scope and scope.partition(".")[0] != sid:
            continue
        background = _background(slide)
        if background is False or background and background not in _LIGHT | {"F8FAFC"}:
            continue
        # A photograph can be a full-bleed graphic behind a transparent
        # placeholder, even when the slide itself has a plain background.
        artwork = [
            _rect(shape)
            for layer in (slide, slide.slide_layout, slide.slide_layout.slide_master)
            for shape in layer.shapes
            if shape._element.xpath(".//a:blip")
        ]
        if None in artwork or len(artwork) > 250:
            continue
        painted = False
        title = slide.shapes.title
        for obj in slide.shapes:
            if scope and scope != f"{sid}.{obj.shape_id}":
                continue
            if _over_artwork(obj, artwork):
                continue
            if scope:
                if _slide_text(obj, obj == title, colors):
                    if obj != title:
                        _flat(obj.fill, colors.stripe)
                        _write_text(obj.text_frame, colors.header)
                    return
                break
            if obj.has_table:
                painted |= _slide_table(obj, colors)
            elif _slide_text(obj, obj == title, colors):
                painted = True
        if painted:
            _flat(slide.background.fill, colors.stripe)
            changed = True
    check(changed, "Keine sicher formatierbaren Folientexte oder Tabellen", 422)


def slide_preview(slide, key, appearance):
    fill = _background(slide)
    if fill in _STRIPES:
        appearance[key] = {"fill": fill}


def shape_preview(obj, item, appearance):
    key = item["id"]
    if obj.has_table:
        for i, row in enumerate(obj.table.rows):
            if not row.cells:
                continue
            fill = _paint(row.cells[0]._tc.find(pqn("a:tcPr")))
            if fill not in _HEADERS | _LIGHT or any(
                _paint(cell._tc.find(pqn("a:tcPr"))) != fill for cell in row.cells
            ):
                continue
            appearance[f"{key}.r{i + 1}"] = {"fill": fill, "ink": WHITE if fill in _HEADERS else INK}
        return
    if not obj.has_text_frame:
        return
    props = obj._element.find(pqn("p:spPr"))
    fill = _paint(props)
    run = obj._element.find("./" + "/".join(pqn(t) for t in ("p:txBody", "a:p", "a:r", "a:rPr")))
    ink = _paint(run)
    if ink is None and fill in _HEADERS:
        defaults = obj._element.find(
            "./" + "/".join(pqn(t) for t in ("p:txBody", "a:p", "a:pPr", "a:defRPr"))
        )
        ink = _paint(defaults)
    if ink in _TEXT or ink == WHITE and fill in _HEADERS:
        style = {"ink": ink}
        if fill in _HEADERS | _LIGHT:
            style["fill"] = fill
        appearance[key] = style


def verified_ops(before, after, ops):
    """Require evidence of the requested palette in the independently reopened view."""
    edits, name = split_text_design(ops)
    if name:
        colors = PALETTES[name]
        scope = design_scope(ops)
        appearance = after.get("appearance", {})
        if scope:
            key = scope.partition(" · ")[0]
            old = before.get("appearance", {})
            check(
                all(old.get(k) == appearance.get(k) for k in old.keys() | appearance.keys() if k != key),
                "Gestaltung außerhalb der Auswahl verändert",
                409,
            )
            appearance = {key: appearance.get(key, {})}
            if key != scope:
                _, text, start, end = selected_text(scope, "document", after["anchors"])

                def outside(style):
                    return [
                        (max(a, m["start"]), min(b, m["end"]), m["ink"], m["fill"])
                        for m in style.get("marks", ())
                        for a, b in ((0, start), (end, len(text)))
                        if max(a, m["start"]) < min(b, m["end"])
                    ]

                check(
                    outside(old.get(key, {})) == outside(appearance[key])
                    and any(
                        m["start"] <= start
                        and m["end"] >= end
                        and m["fill"] == colors.stripe
                        and m["ink"] == colors.header
                        for m in appearance[key].get("marks", ())
                    ),
                    "Hervorhebung der Textstelle konnte nicht bestätigt werden",
                    409,
                )
                return edits
        check(
            any(
                style.get("ink") in {colors.header, colors.accent}
                or style.get("fill") in {colors.stripe, colors.header}
                for style in appearance.values()
            ),
            "Angefordertes Design konnte nicht bestätigt werden",
            409,
        )
    return edits
