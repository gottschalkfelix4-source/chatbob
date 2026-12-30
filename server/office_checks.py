"""Reopen and compare invariant parts, rather than counting ZIP entries.

Inputs have already passed fileguard. No model or office bridge participates in
these checks. File names of images can change on export, their bytes must not.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from io import BytesIO
from zipfile import ZipFile

from lxml import etree

from .db import check, digest
from .fileguard import xml
from .office_design import project_word_fills, verified_ops
from .slide_data import TARGET, approved_updates, literal


def signature(node):
    return digest(etree.tostring(node, method="c14n", exclusive=True, with_comments=False))


def package(z, ext, overrides=None):
    overrides = overrides or {}
    immutable = Counter()
    for name in z.namelist():
        if name.endswith("/"):
            continue
        if "/media/" in name:
            immutable["media", digest(z.read(name))] += 1
        if ext == "pptx" and name.startswith("ppt/embeddings/"):
            immutable["data", digest(overrides.get(name) or z.read(name))] += 1
        if (
            name.endswith(".xml")
            and ext != "xlsx"
            and (
                name.startswith(("ppt/slideMasters/", "ppt/slideLayouts/", "ppt/notesMasters/"))
                or name in ("word/numbering.xml", "word/styles.xml")
                or "/theme/" in name
                or "/diagrams/" in name
                or "/charts/" in name
            )
        ):
            immutable[name, signature(xml(overrides.get(name) or z.read(name)))] += 1
    return immutable


def protected_content(raw, updated, ext, ops=()):
    approved = approved_updates(raw, ops) if ext == "pptx" else {}
    with ZipFile(BytesIO(raw)) as src, ZipFile(BytesIO(updated)) as dest:
        check(
            package(src, ext, approved) <= package(dest, ext),
            "Ein Bild, Diagramm oder eine Formatvorlage hat sich unerwartet verändert",
            409,
        )
        if ext != "docx":
            return
        main = "word/document.xml"
        before, after = xml(src.read(main)), xml(dest.read(main))
        project_word_fills(before, after, ops, signature)
        for kind in ("sectPr", "tblGrid", "trPr", "tcPr", "numPr", "fldSimple", "instrText"):
            expected = Counter(signature(node) for node in before.iter("{*}" + kind))
            actual = Counter(signature(node) for node in after.iter("{*}" + kind))
            check(expected <= actual, "Seiteneinstellungen, Tabelle, Nummerierung oder Feld verändert", 409)
        for tag in ("tbl", "tr", "tc"):
            check(
                len(list(before.iter("{*}" + tag))) <= len(list(after.iter("{*}" + tag))),
                "Tabellenstruktur verändert",
                409,
            )


_MARK = {"b": 1, "i": 2, "u": 4, "a": 8}


def _styles(block):
    styles = bytearray(len(block["text"]))
    for r in block.get("runs", []):
        flags = sum(_MARK[c] for c in r["style"])
        styles[r["start"] : r["end"]] = bytes([flags]) * (r["end"] - r["start"])
    return styles


def _update_styles(row, op, attrs):
    kind, value = op.get("op", "set"), op.get("value", "")
    start, end = 0, len(row["text"])
    if "span" in op:
        start, end = op["span"]["start"], op["span"]["end"]
    if kind == "set":
        value = str(value)
        old = row["text"]
        while start < min(len(value), len(old)) and old[start] == value[start]:
            start += 1
        n = 0
        while n < min(len(value), len(old)) - start and old[-n - 1] == value[-n - 1]:
            n += 1
        # A replacement inherits the formatting of its insertion point.
        # Check the precise character styles outside the changed span.
        attrs[start : len(old) - n] = bytes([240]) * (len(value) - start - n)
        row["text"] = value
    elif kind == "link" and "span" not in op:
        text = op.get("label") or value
        row["text"] += text
        attrs.extend([8] * len(text))
    else:
        flag = _MARK["a" if kind == "link" else kind[0]]
        for i in range(start, end):
            if "span" not in op and attrs[i] & 8:
                continue
            attrs[i] &= 255 - (flag << 4)
            if value:
                attrs[i] |= flag
            else:
                attrs[i] &= 255 - flag


def document(before, after, ops):
    ops = verified_ops(before, after, ops)
    expected = {b["id"]: dict(b) for b in before["blocks"]}
    changed = defaultdict(set)
    marks = {}
    links = defaultdict(list)
    paragraph = sum(1 for b in expected.values() if b["kind"] == "paragraph")
    table = max((b.get("cell", {}).get("index", 0) for b in expected.values()), default=0)
    for op in ops:
        k = op.get("op", "set")
        target = op["target"]
        if k in ("append", "pageBreak"):
            paragraph += 1
            expected[f"P{paragraph}"] = {
                "text": str(op.get("value", "")) if k == "append" else "",
                **({"break": True} if k == "pageBreak" else {}),
            }
            continue
        if k == "table":
            table += 1
            value = op["value"]
            pasted = isinstance(value[0], list)
            nr, nc = (len(value), len(value[0])) if pasted else value
            for i in range(nr):
                for j in range(nc):
                    text = value[i][j] if pasted else ""
                    expected[f"T{table}.R{i + 1}C{j + 1}.P1"] = {
                        "text": text,
                        "runs": [{"start": 0, "end": len(text), "style": "b"}]
                        if pasted and i == 0 and text
                        else [],
                    }
            continue
        if target not in expected:
            continue
        row = expected[target]
        if k in ("set", "bold", "italic", "underline", "link"):
            if target not in marks:
                marks[target] = _styles(row)
            _update_styles(row, op, marks[target])
            changed[target].update({"bold", "runs"})
            if k == "link":
                links[target].append(op["value"])
                changed[target].add("links")
        elif k == "style":
            row["style"] = op["value"]
        elif k == "align":
            row["align"] = op["value"]
        elif k == "image":
            changed[target].add("images")
    actual = {b["id"]: b for b in after["blocks"]}
    check(actual.keys() == expected.keys(), "Absatz- oder Tabellenstruktur verändert", 409)
    for key, block in expected.items():
        check(
            key in actual
            and all(
                actual[key].get(attribute) == v
                for attribute, v in block.items()
                if attribute not in changed[key]
            ),
            f"Absatz {key} oder seine Formatierung weicht von der geplanten Änderung ab",
            409,
        )
        if key in marks:
            actual_styles = _styles(actual[key])
            check(
                len(actual_styles) == len(marks[key])
                and all(
                    ((planned ^ seen) & 15 & ~(planned >> 4)) == 0
                    for planned, seen in zip(marks[key], actual_styles, strict=True)
                ),
                f"Zeichenformatierung in {key} verändert",
                409,
            )
        if key in links:
            check(
                Counter(actual[key].get("links", [])) == Counter(block.get("links", []) + links[key]),
                "Linkziel verändert",
                409,
            )
    notes = {c["id"]: c for c in after["comments"]}
    check(
        all(c == notes.get(c["id"]) for c in before["comments"])
        and Counter((n["anchor"], n["text"]) for n in notes.values())
        == Counter((n["anchor"], n["text"]) for n in before["comments"])
        + Counter((op["target"], op["value"]) for op in ops if op.get("op") == "comment"),
        "Kommentare nicht vollständig erhalten",
        409,
    )


def slides(before, after, ops):
    ops = verified_ops(before, after, ops)
    check(
        before["width"] == after["width"] and before["height"] == after["height"],
        "Foliengröße verändert",
        409,
    )
    expected = {s["id"]: s for s in before["slides"]}
    order = list(expected)
    actual = {s["id"]: s for s in after["slides"]}
    # PowerPoint allocates the next free slide ID on creation. The order in
    # the output may have changed again inside this very draft.
    added = iter(sorted(set(actual) - set(expected), key=lambda key: int(key[1:])))
    allowed = defaultdict(set)
    changed = {}
    positions = defaultdict(dict)
    layouts = {key: (s.get("master"), s.get("layoutRef")) for key, s in expected.items()}
    tables = {
        obj["id"]: [row[:] for row in obj["table"]]
        for slide in expected.values()
        for obj in slide["shapes"]
        if "table" in obj
    }
    counts = {key: len(slide["shapes"]) for key, slide in expected.items()}
    notes = {key: slide["notes"] for key, slide in expected.items()}
    for op in ops:
        target = op["target"]
        sid, _, obj = target.partition(".")
        k = op.get("op", "set")
        if k in ("addSlide", "duplicate"):
            new = next(added, None)
            check(new and sid in layouts, "Neue Folie fehlt", 409)
            order.append(new)
            master, layout = layouts[sid]
            if k == "addSlide":
                choices = before["layouts"][master]
                layout = choices[op.get("layout", min(1, len(choices) - 1))]["ref"]
            layouts[new] = master, layout
            notes[new] = notes[sid] if k == "duplicate" else ""
        elif k in ("chart", "addTable", "addText", "addPicture"):
            if sid in counts:
                counts[sid] += 1
        elif k == "moveSlide":
            order.remove(sid)
            order.insert(int(op["value"]), sid)
        elif k == "set":
            if obj == "notes":
                notes[sid] = str(op["value"])
            elif match := TARGET.fullmatch(target):
                allowed[match[1]].add("chart")
                changed[target] = literal(op["value"])
            elif "." in obj:
                key, pos = target.rsplit(".", 1)
                y, x = map(int, pos[1:].split("c"))
                if key in tables:
                    tables[key][y - 1][x - 1] = str(op["value"])
                changed[target] = str(op["value"])
            else:
                changed[target] = str(op["value"])
                allowed[target].update(("text", "font", "bold"))
        elif k == "position":
            allowed[target].update(("x", "y", "w", "h"))
            coords = {"left": "x", "top": "y", "width": "w", "height": "h"}
            positions[target].update({coords[p]: n for p, n in op["value"].items()})
        elif k == "picture":
            allowed[target].add("image")
        elif k == "font":
            allowed[target].add("font")
    check(order == [s["id"] for s in after["slides"]], "Unerwartete Folienreihenfolge", 409)
    for sid, (master, layout) in layouts.items():
        current = actual[sid]
        check(
            (current.get("master"), current.get("layoutRef")) == (master, layout)
            and notes[sid] == current["notes"]
            and counts.get(sid, len(current["shapes"])) == len(current["shapes"]),
            "Layout, Master, Objektzahl oder Notizen unerwartet verändert",
            409,
        )
        for obj in current["shapes"]:
            key = obj["id"]
            check(
                (key not in tables or tables[key] == obj.get("table"))
                and all(obj[k] == n for k, n in positions[key].items()),
                "Objektposition oder Tabelle unvollständig",
                409,
            )
    for sid, slide in expected.items():
        current = actual[sid]
        check(
            slide["layout"] == current["layout"]
            and slide.get("master") == current.get("master")
            and notes[sid] == current["notes"],
            "Layout, Master oder Notizen unerwartet verändert",
            409,
        )
        shapes = {x["id"]: x for x in current["shapes"]}
        check(len(shapes) == len(current["shapes"]), "Mehrdeutige Objektkennung", 409)
        for shape in slide["shapes"]:
            key = shape["id"]
            check(
                key in shapes
                and all(
                    shapes[key].get(a) == v
                    for a, v in shape.items()
                    if a not in allowed[key] and a != "table"
                ),
                f"Objekt {key} unerwartet verändert",
                409,
            )
    saved = {sh["id"]: sh["text"] for slide in after["slides"] for sh in slide["shapes"]}
    saved.update(
        {a["anchor"]: a["raw"] for a in after["anchors"] if a.get("tableCell") or a.get("chartPoint")}
    )
    check(all(saved.get(k) == v for k, v in changed.items()), "Folientext unvollständig", 409)


def workbook(before, after, ops):
    from .document_sources import selection_cells
    from .sheet_design import PALETTES, WHITE, design_scope, split_sheet_design
    from .sheet_structure import Insertion, validate_formulas
    from .table_growth import expected_growth, longer_reference

    edits, design = split_sheet_design(ops)
    scope = design_scope(ops)
    ops = edits
    names = [s["name"] for s in before["sheets"]]
    if scope:
        selected = set(selection_cells(scope, set(names), edit=True))
        painted = False
        for original, updated in zip(before["sheets"], after["sheets"], strict=True):
            check(
                all(
                    original.get(k) == updated.get(k)
                    for k in ("tabColor", "gridLines", "widths", "heights", "filter", "freeze", "merged")
                ),
                "Blattlayout außerhalb der Auswahl verändert",
                409,
            )
            for address in original["cells"].keys() | updated["cells"].keys():
                old = original["cells"].get(address, {})
                cell = updated["cells"].get(address, {})
                target = updated["name"] + "!" + address
                if target in selected and cell.get("raw") is not None:
                    check(
                        cell.get("ink") == WHITE
                        and cell.get("fill") == PALETTES[design].header
                        and cell["bold"],
                        "Formatierung der Auswahl konnte nicht bestätigt werden",
                        409,
                    )
                    painted = True
                elif target not in selected:
                    check(
                        all(
                            old.get(k) == cell.get(k)
                            for k in (
                                "raw",
                                "format",
                                "ink",
                                "fill",
                                "bold",
                                "size",
                                "align",
                                "wrap",
                                "type",
                            )
                        ),
                        "Zelle außerhalb der Auswahl verändert",
                        409,
                    )
        check(painted, "Markierte Zellen konnten nicht gestaltet werden", 409)
    names.extend(op["value"] for op in ops if op.get("op") == "addSheet")
    check(names == [s["name"] for s in after["sheets"]], "Blattname oder Reihenfolge verändert", 409)
    validate_formulas(before, after, ops)
    titles = {op["target"]: op.get("value") for op in ops if op.get("op", "set") == "set"}
    insertions = [Insertion.from_op(op, names[0]) for op in ops if op.get("op") in ("addRow", "addColumn")]
    for original, updated in zip(before["sheets"], after["sheets"]):
        if design and not ops:
            invariant = ("rows", "cols", "charts", "filter", "freeze", "merged", "choices")
            check(
                all(original.get(k) == updated.get(k) for k in invariant)
                and original["cells"].keys() == updated["cells"].keys()
                and all(
                    cell.get(k) == updated["cells"][address].get(k)
                    for address, cell in original["cells"].items()
                    for k in ("raw", "value", "type", "format", "state")
                ),
                "Werte, Formate oder Tabellenaufbau beim Gestalten verändert",
                409,
            )

        def sources(chart):
            return chart["kind"], chart["title"], chart["range"], chart["categories"]

        actual = Counter(sources(c) for c in updated["charts"])
        growth = 0 if insertions else expected_growth(original, updated, ops)
        for chart in original["charts"]:
            kind, title, values, labels = sources(chart)
            title = titles.get(chart.get("anchor"), title)
            for move in insertions:
                values = move.reference(values, original["name"])
                labels = move.reference(labels, original["name"])
            if growth:

                def longer(ref, more=growth):
                    return longer_reference(ref, int(ref.rsplit("$", 1)[1]) + more)

                values, labels = longer(values), longer(labels)
                col, row = chart["position"]
                check(
                    any(
                        c["anchor"] == chart["anchor"] and c["position"] == [col, row + growth]
                        for c in updated["charts"]
                    ),
                    "Diagramm liegt im neuen Datenbereich",
                    409,
                )
            key = kind, title, values, labels
            check(actual[key] > 0, "Datenbereich des Diagramms verändert", 409)
            actual[key] -= 1


def verify(original, updated, ext, before, after, ops):
    protected_content(original, updated, ext, ops)
    {"docx": document, "pptx": slides, "xlsx": workbook}[ext](before, after, ops)


def verify_cells(planned, saved):
    """Compare the workbook in memory with the actual bytes read back from disk."""
    from openpyxl.cell.cell import MergedCell

    from .sheet_rules import rules_signature

    def metadata(s):
        return (
            s.title,
            s.sheet_state,
            s.freeze_panes,
            s.auto_filter.ref,
            frozenset(str(r) for r in s.merged_cells.ranges),
            sorted((key, s.tables[key].ref) for key in s.tables),
            sorted(
                (str(d.sqref), d.type, d.formula1, d.formula2) for d in s.data_validations.dataValidation
            ),
            rules_signature(s),
            len(s._images),
            len(s._charts),
        )

    def cells(sheet):
        return {
            k: c
            for k, c in sheet._cells.items()
            if not isinstance(c, MergedCell)
            and (c.value is not None or c.comment or c.hyperlink or c.has_style)
        }

    def note(cell):
        return (cell.comment.author, cell.comment.text) if cell.comment else None

    def link(cell):
        return (cell.hyperlink.target, cell.hyperlink.location) if cell.hyperlink else None

    check(planned.sheetnames == saved.sheetnames, "Arbeitsblätter unvollständig", 409)
    for left, right in zip(planned.worksheets, saved.worksheets, strict=True):
        check(metadata(left) == metadata(right), "Blattaufbau oder Auswahlliste verändert", 409)
        before, after = cells(left), cells(right)
        check(before.keys() == after.keys(), "Zelle fehlt oder wurde unerwartet ergänzt", 409)
        for key, cell in before.items():
            value = after[key]
            check(
                cell.value == value.value
                and cell.data_type == value.data_type
                and cell.number_format == value.number_format
                and cell._style == value._style
                and note(cell) == note(value)
                and link(cell) == link(value),
                f"{left.title}!{cell.coordinate} · Inhalt, Genauigkeit oder Format unerwartet verändert",
                409,
            )
