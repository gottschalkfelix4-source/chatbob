"""Position-safe Word selections and a read-only description of the existing layout."""

import re
from copy import deepcopy
from itertools import pairwise
from urllib.parse import urlsplit

from docx.enum.text import WD_ALIGN_PARAGRAPH as Align
from docx.opc.constants import RELATIONSHIP_TYPE as RT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.table import Table
from docx.text.hyperlink import Hyperlink
from docx.text.paragraph import Paragraph
from docx.text.run import Run

from .db import check

ALIGN = {"left": Align.LEFT, "center": Align.CENTER, "right": Align.RIGHT, "justify": Align.JUSTIFY}
MARKS = ("bold", "italic", "underline")


def _cells(table, number):
    rows, cols = len(table.rows), len(table.columns)
    check(rows * cols <= 5000 and rows <= 5000 and cols <= 512, "Tabelle zu groß", 413)
    # Word repeats the origin cell at every merged grid coordinate. Emit its
    # paragraphs once, with enough information to lay out the rectangle.
    cells = {}
    for i, row in enumerate(table.rows, 1):
        for j, cell in enumerate(row.cells, 1):
            col = j + row.grid_cols_before
            if cell._tc in cells:
                _, _, geom = cells[cell._tc]
                geom["rowSpan"] = max(geom["rowSpan"], i - geom["row"] + 1)
                geom["colSpan"] = max(geom["colSpan"], col - geom["col"] + 1)
            else:
                geom = {
                    "index": number,
                    "row": i,
                    "col": col,
                    "rows": rows,
                    "cols": cols,
                    "rowSpan": 1,
                    "colSpan": 1,
                }
                # Keep the location IDs used by the earlier extraction, also
                # on tables with unoccupied leading grid positions.
                cells[cell._tc] = (f"T{number}.R{i}C{j}", cell, geom)
    for key, cell, geom in cells.values():
        for k, paragraph in enumerate(cell.paragraphs, 1):
            yield f"{key}.P{k}", paragraph, "table", {"cell": geom}


def parts(doc):
    i = j = 0
    for block in doc.iter_inner_content():
        if isinstance(block, Paragraph):
            i += 1
            yield f"P{i}", block, "paragraph", {}
        elif isinstance(block, Table):
            j += 1
            yield from _cells(block, j)
    for idx, sec in enumerate(doc.sections, 1):
        for kind in ("header", "footer"):
            for prefix in ("", "first_page_", "even_page_"):
                part = getattr(sec, prefix + kind)
                if not part.is_linked_to_previous:
                    for n, p in enumerate(part.paragraphs, 1):
                        yield f"{prefix}{kind}{idx}.P{n}", p, kind, {}


def metadata(p):
    runs = []
    pos = 0
    for item in p.iter_inner_content():
        linked = isinstance(item, Hyperlink)
        for run in item.runs if linked else [item]:
            val = run.text
            if not val:
                continue
            flags = "".join(k[0] for k in MARKS if getattr(run, k)) + ("a" if linked else "")
            if flags:
                if runs and runs[-1]["end"] == pos and runs[-1]["style"] == flags:
                    runs[-1]["end"] += len(val)
                else:
                    runs.append({"start": pos, "end": pos + len(val), "style": flags})
            pos += len(val)
    result = {
        "runs": runs,
        "align": next((k for k, v in ALIGN.items() if p.alignment == v), ""),
    }
    if p._p.xpath(".//w:br[@w:type='page']") or p.paragraph_format.page_break_before:
        result["break"] = True
    if p._p.xpath(".//w:fldSimple|.//w:instrText|.//w:fldChar|.//w:sdt"):
        result["field"] = True
    return result


def selection(p, span):
    check(
        isinstance(span, dict)
        and set(span) == {"start", "end", "before"}
        and type(span["start"]) is int
        and type(span["end"]) is int
        and 0 <= span["start"] < span["end"] <= len(p.text),
        "Text markieren",
        422,
    )
    start, end = span["start"], span["end"]
    check(p.text[start:end] == span["before"], "Markierter Text wurde geändert", 409)
    check(not metadata(p).get("field"), "Feld im Absatz geschützt", 422)
    cursor = 0
    selected = []
    for run in list(p.iter_inner_content()):
        value = run.text
        offset = cursor
        cursor += len(value)
        if not value or offset >= end or cursor <= start:
            continue
        check(not isinstance(run, Hyperlink), "Hyperlink im Absatz geschützt", 422)
        check(
            all(x.tag in (qn("w:t"), qn("w:rPr"), qn("w:tab"), qn("w:cr"), qn("w:br")) for x in run._r)
            and not run._r.xpath(".//w:br[@w:type='column' or @w:type='page']"),
            "Absatz mit eingebettetem Feld geschützt",
            422,
        )
        a, b = max(0, start - offset), min(len(value), end - offset)
        if a > 0:
            previous = Run(deepcopy(run._r), p)
            previous.text = value[:a]
            run._r.addprevious(previous._r)
        if b < len(value):
            following = Run(deepcopy(run._r), p)
            following.text = value[b:]
            run._r.addnext(following._r)
        run.text = value[a:b]
        selected.append(run)
    check(selected and "".join(r.text for r in selected) == span["before"], "Markierung prüfen", 409)
    return selected


def change_paragraph(doc, p, op):
    kind = op["op"]
    value = op.get("value")
    span = op.get("span")
    if kind == "align":
        check(isinstance(value, str) and value in ALIGN and span is None, "Ausrichtung prüfen", 422)
        p.alignment = ALIGN[value]
        return
    selected = selection(p, span) if span is not None else p.runs
    if kind in MARKS:
        check(isinstance(value, bool) and selected, "Text auswählen", 422)
        for run in selected:
            setattr(run, kind, value)
    elif kind == "comment":
        check(
            selected and isinstance(value, str) and 0 < len(value.strip()) <= 4000 and p.part is doc.part,
            "Kommentar mit bis zu 4.000 Zeichen im Haupttext oder einer Tabelle erstellen",
            422,
        )
        doc.add_comment(runs=selected, text=value, author="Chatbob", initials="CB")
    elif kind == "link":
        check(
            isinstance(value, str) and re.fullmatch(r"https?://[^\s\\\x00-\x1f]{1,2048}", value),
            "Webadresse prüfen",
            422,
        )
        try:
            url = urlsplit(value)
            check(
                url.hostname and not url.username and not url.password and url.port != 0,
                "Webadresse ohne Anmeldedaten wählen",
                422,
            )
        except ValueError:
            check(False, "Webadresse prüfen", 422)
        rid = p.part.relate_to(value, RT.HYPERLINK, is_external=True)
        link = OxmlElement("w:hyperlink")
        link.set(qn("r:id"), rid)
        if span is None:
            label = op.get("label") or value
            check(isinstance(label, str) and 0 < len(label) <= 2048, "Linktext prüfen", 422)
            selected = [p.add_run(label)]
        # Do not move bookmarks, comment anchors or objects inside the link.
        check(
            all(a._r.getnext() is b._r for a, b in pairwise(selected)),
            "Die Markierung überschneidet eine geschützte Verknüpfung",
            422,
        )
        selected[0]._r.addprevious(link)
        for run in selected:
            link.append(run._r)


def insert_table(doc, value):
    check(isinstance(value, list) and value, "Tabellenmaße prüfen", 422)
    pasted = isinstance(value[0], list)
    if pasted:
        rows, cols = len(value), len(value[0])
        check(
            all(
                isinstance(row, list)
                and len(row) == cols
                and all(isinstance(s, str) and len(s) <= 5000 for s in row)
                for row in value
            ),
            "Alle Tabellenzeilen müssen gleich viele Felder haben",
            422,
        )
    else:
        check(len(value) == 2 and all(type(n) is int for n in value), "Tabellenmaße prüfen", 422)
        rows, cols = value
    check(1 <= rows <= 100 and 1 <= cols <= 30, "Tabellenmaße prüfen", 422)
    table = doc.add_table(rows, cols)
    if "Table Grid" in doc.styles:
        table.style = "Table Grid"
    if pasted:
        for i, row in enumerate(table.rows):
            for j, cell in enumerate(row.cells):
                run = cell.paragraphs[0].add_run(value[i][j])
                if i == 0:
                    run.bold = True
