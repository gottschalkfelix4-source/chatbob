"""Read-only, bounded text excerpts for an in-progress Office job.

No raw model JSON, binary document, embedded image, link, or edit handle is
returned. Only documents.ai_draft can persist a proposal after the stream ends.
"""

from __future__ import annotations

import csv
import json
import math
import re

from fastapi import HTTPException
from openpyxl.utils import get_column_letter, range_boundaries

from . import documents
from .chat_files import fill_operations
from .db import db
from .formula import split_ref
from .office_generation import DEFAULT, UNSAFE, _cells, _parse, _plain
from .policy import current, require

_ROWS = 10
_COLS = 8
_LINES = 10
_SLIDES = 3
_CHANGES = 12
_EDITABLE = {"docx", "xlsx", "pptx", "csv", "tsv", "txt", "md"}
_FENCE = re.compile(r"^(?:\x60{3}|~~~)(?:markdown|md|text|csv|tsv)?[ \t]*\r?\n", re.IGNORECASE)


class _Excerpt:
    def __init__(self, mode, formats, title):
        self.data = {
            "mode": mode,
            "formats": formats,
            "title": "",
            "headers": [],
            "rows": [],
            "sheet": "",
            "headerRow": 0,
            "rowStart": 1,
            "colStart": 1,
            "rowCount": 0,
            "lines": [],
            "latestLine": 0,
            "slides": [],
            "changes": [],
            "changeCount": 0,
            "truncated": False,
        }
        self.data["title"] = self.text(title, 140)

    def text(self, value, limit=140):
        """No HTML, bidi overrides, C0 controls or malformed Unicode in the wire representation."""
        if value is None:
            return ""
        if isinstance(value, float) and value.is_integer() and abs(value) < 1e16:
            value = int(value)
        s = str(value)
        # Limit the amount examined per cell even for large uploaded files.
        part = UNSAFE.sub("", s[: limit * 4])
        part = " ".join(part.split()).replace("<", "‹").replace(">", "›")
        if len(part) > limit or len(s) > limit * 4:
            self.data["truncated"] = True
            return part[: limit - 1] + "…"
        return part

    def tail(self, items, count):
        if len(items) > count:
            self.data["truncated"] = True
        return items[-count:]

    def slide(self, title, lines):
        self.data["slides"].append(
            {
                "title": self.text(title, 100),
                "lines": [self.text(line, 110) for line in self.tail(lines, 5)],
            }
        )

    def table(self, name, headers, rows, *, header=1, start=2, column=1, total=None):
        total = len(rows) if total is None else total
        if total > len(rows) or len(headers) > _COLS or column > 1:
            self.data["truncated"] = True
        self.data.update(
            sheet=self.text(name, 80),
            headers=[self.text(v, 54) for v in headers[:_COLS]],
            rows=[[self.text(v, 54) for v in row[:_COLS]] for row in self.tail(rows, _ROWS)],
            rowStart=start + max(0, len(rows) - _ROWS),
            colStart=column,
            headerRow=header,
            rowCount=total,
        )


def _show_calculation(out, spec, names, values, n, amount, unit, chart):
    from .calculated_sheet import grand_total, product

    col = spec["result"]
    out.data["calculation"] = {
        "result": col,
        "price": spec["price"],
        "unit": unit,
        "total": amount if spec["summary"] else None,
        "footer": n + 1 if spec["summary"] else 0,
        "link": out.text(spec["report"], 32),
        "formula": grand_total(col, n) if spec["summary"] else product(spec["quantity"], spec["price"], n),
        "chart": [{"label": out.text(name, 40), "value": v} for name, v in zip(names[-6:], values[-6:])]
        if chart
        else [],
        "partial": bool(chart and len(values) > 6),
        "direction": chart or "",
    }


def _preview_plan(out, section, table, plan, request, final):
    from .calculated_sheet import layout
    from .office_generation import charts_requested

    if not plan or len(table) < 2:
        return False
    try:
        spec = layout(table, plan)
    except HTTPException:
        # A partial line or ambiguous input is never a computed result.
        return False
    if not spec:
        return False
    out.table(plan.sheet or section, spec.rows[0], spec.display_rows())
    _show_calculation(
        out,
        {
            "result": spec.result,
            "quantity": spec.quantity,
            "price": spec.price,
            "summary": plan.summary,
            "report": plan.report,
        },
        [r[0] for r in spec.rows[1:]],
        spec.values,
        len(spec.rows),
        spec.total,
        spec.unit,
        plan.chart_type(len(spec.inputs)) if charts_requested(request) else "",
    )
    out.data["calculation"]["pending"] = not final
    return True


def creation(text: str, formats: list[str], final: bool = False, *, request="") -> dict | None:
    """Parse only completed lines, using the same Markdown grammar as build()."""
    if (
        not isinstance(text, str)
        or len(text) > 130000
        or not isinstance(formats, list)
        or not 1 <= len(formats) <= 4
    ):
        return None
    if not all(isinstance(ext, str) and ext in DEFAULT for ext in formats):
        return None
    if not final:
        text = text[: max(text.rfind("\n"), text.rfind("\r")) + 1]
    if not text.strip():
        return None
    # A model may wrap the complete Markdown in one fence. While streaming,
    # its closing delimiter is not available to the regular document parser.
    text = _FENCE.sub("", text.lstrip(), count=1)
    ext = "xlsx" if "xlsx" in formats else formats[0]
    plan = None
    if ext == "xlsx" and request:
        from .calculated_sheet import intent
        from .chat_files import requested_name
        from .office_generation import _template

        if not _template(request):
            plan = intent(request)
    try:
        title, blocks = _parse(ext, text, calculating=bool(plan))
    except (HTTPException, ValueError, csv.Error):
        return None
    out = _Excerpt("create", list(dict.fromkeys(formats)), title)
    if ext == "xlsx" and request and (label := requested_name(request, ext)):
        out.data["title"] = out.text(label, 82)
    section = title
    lines = []
    slides = []
    slide_lines = []
    tables = 0
    for b in blocks:
        if b.kind in ("heading", "break"):
            if slide_lines:
                slides.append((section, slide_lines))
                slide_lines = []
            section = b.text if b.kind == "heading" else title
            if b.kind == "heading":
                lines.append(section)
            continue
        table = b.rows
        if b.kind == "body" and b.text.startswith("|") and b.text.endswith("|"):
            # Show the header as soon as its line is closed, before the divider arrives.
            header = _cells(b.text)
            if 1 < len(header) <= 64:
                table = [header]
        if table:
            tables += 1
            if not _preview_plan(out, section, table, plan, request, final):
                out.data.pop("calculation", None)
                out.table(section, table[0], table[1:])
            if "pptx" in formats:
                if slide_lines:
                    slides.append((section, slide_lines))
                    slide_lines = []
                slides.append((section, [" · ".join(row[:_COLS]) for row in table[:5]]))
                if len(table) > 5:
                    out.data["truncated"] = True
            continue
        value = _plain(b.text) if b.kind != "code" else b.text
        if value:
            lines.append("• " + value if b.kind == "bullet" else value)
            slide_lines.append(value)
    if tables > 1:
        out.data["truncated"] = True
    out.data["lines"] = [out.text(line, 170) for line in out.tail(lines, _LINES)]
    if "pptx" in formats:
        if slide_lines or not slides or (blocks and blocks[-1].kind == "heading"):
            slides.append((section, slide_lines))
        for heading, content in out.tail(slides, _SLIDES):
            out.slide(heading, content)
    return out.data


def _unique(items):
    result = dict(items)
    if len(result) != len(items):
        raise ValueError("Duplicate JSON key")
    return result


def _invalid_constant(_):
    raise ValueError("Invalid JSON number")


def _incomplete(exc, text):
    # JSONDecoder reports an unfinished string at its opening quote.
    rest = text[exc.pos :]
    return (
        not rest
        or exc.msg.startswith("Unterminated string")
        or exc.msg.startswith("Invalid \\u")
        and re.fullmatch(r"u[0-9a-fA-F]{0,4}", rest)
        or exc.msg == "Expecting value"
        and any(v.startswith(rest) for v in ("null", "false", "true", "-"))
        or exc.msg == "Expecting ',' delimiter"
        and re.fullmatch(r"(?:\.|[eE][+-]?)", rest)
    )


def _entries(text, fill, final):
    """Decode a strict array prefix without completing or repairing model JSON."""
    if not isinstance(text, str) or len(text) > 250000:
        return None
    clean = text.strip()
    if clean.startswith("\x60" * 3):
        clean = re.sub(r"^\x60{3}(?:json)?\s*", "", clean, flags=re.IGNORECASE)
        clean = re.sub(r"\x60{3}$" if final else r"\x60{1,3}$", "", clean).rstrip()
    key = "rows" if fill else "changes"
    start = re.match(r'\{[ \r\n\t]*"' + key + r'"[ \r\n\t]*:[ \r\n\t]*\[', clean)
    if not start:
        return None
    decoder = json.JSONDecoder(object_pairs_hook=_unique, parse_constant=_invalid_constant)
    whitespace = re.compile(r"[ \r\n\t]*")
    i = whitespace.match(clean, start.end()).end()
    entries = []
    while i < len(clean):
        if len(entries) >= 250 or clean[i] != ("[" if fill else "{"):
            return None
        try:
            item, end = decoder.raw_decode(clean, i)
        except json.JSONDecodeError as exc:
            if not final and _incomplete(exc, clean):
                return entries
            return None
        entries.append(item)
        i = whitespace.match(clean, end).end()
        if i == len(clean):
            break
        if clean[i] == "]":
            rest = clean[whitespace.match(clean, i + 1).end() :]
            return entries if rest == "}" or (not final and not rest) else None
        if clean[i] != ",":
            return None
        i = whitespace.match(clean, i + 1).end()
    return None if final else entries


def _check_file(p, ref):
    # Do not rely on a principal captured before provider streaming started.
    p.need("office")
    with db() as c:
        active = current(c, p.session)
        active.need("office")
        # A chat edit requires both the context permission and the edit grant.
        require(c, active, ref["id"], "file", "use")
        f = require(c, active, ref["id"], "file", "edit")
        if active.id != p.id or f["rev"] != ref["rev"] or f["meta"]["ext"] not in _EDITABLE:
            return None
        return active, f


def _sheet(out, view, focus, filled):
    name, coord = split_ref(focus, view["sheets"][0]["name"])
    sheet = next(s for s in view["sheets"] if s["name"] == name)
    chart = next((ch for ch in sheet["charts"] if ch.get("anchor") == focus), None)
    if chart:
        out.table(
            chart["title"],
            ["Kategorie", "Wert"],
            [[d["name"], d["value"]] for d in chart["data"][:_ROWS]],
            total=len(chart["data"]),
        )
        return
    x, y, _, _ = range_boundaries(coord)
    header = 0
    if sheet.get("filter"):
        header = range_boundaries(sheet["filter"])[1]
    elif view.get("options", {}).get("headers"):
        header = 1
    if header > y:
        header = 0
    # Keep the latest edited cell visible, including in wide/long documents.
    left = max(1, min(x - _COLS // 2, sheet["cols"] - _COLS + 1))
    top = header + 1
    last = filled if filled else max(y, sheet["rows"])
    start = max(top, min(y - _ROWS // 2, last - _ROWS + 1))
    columns = [get_column_letter(j) for j in range(left, min(left + _COLS, sheet["cols"] + 1))]

    def row(n):
        return [sheet["cells"].get(f"{col}{n}", {}).get("value") for col in columns]

    out.table(
        name,
        row(header) if header else [],
        [row(i) for i in range(start, min(last + 1, start + _ROWS))],
        header=header,
        start=start,
        column=left,
        total=max(0, last - header),
    )
    if sheet["cols"] > len(columns) or len(view["sheets"]) > 1:
        out.data["truncated"] = True
    if sheet is view["sheets"][0] and header == 1 and sheet.get("filter"):
        from .calculated_growth import recognize
        from .table_math import unit

        if spec := recognize(view["sheets"]):
            end = range_boundaries(sheet["filter"])[3]
            result = get_column_letter(spec["result"])
            cells = sheet["cells"]
            values = [cells.get(result + str(i), {}).get("value") for i in range(2, end + 1)]
            total = cells.get(result + str(end + 1), {}).get("value")
            if all(type(v) in (float, int) and math.isfinite(v) for v in values) and (
                not spec["summary"] or type(total) in (float, int)
            ):
                names = [cells.get(f"A{i}", {}).get("value") for i in range(2, end + 1)]
                from .table_growth import source_column

                chart = next(
                    (
                        c["direction"]
                        for c in sheet["charts"]
                        if c.get("direction") in ("col", "bar")
                        and source_column(c.get("range"), name, 2, end) == spec["result"]
                    ),
                    "",
                )
                _show_calculation(
                    out, spec, names, values, end, total, unit(cells[result + "2"]["format"]) or "", chart
                )


def _document(out, view, focus):
    anchors = view["anchors"]
    index = next((i for i, a in enumerate(anchors) if a["anchor"] == focus), 0)
    start = max(0, min(index - _LINES // 2, len(anchors) - _LINES))
    excerpt = anchors[start : start + _LINES]
    out.data["lines"] = [out.text(a["text"], 170) for a in excerpt]
    if excerpt and anchors[index]["anchor"] == focus:
        out.data["latestLine"] = index - start + 1
    if len(anchors) > _LINES:
        out.data["truncated"] = True


def _presentation(out, view, targets):
    by_id = {s["id"]: s for s in view["slides"]}
    affected = list(dict.fromkeys(t.partition(".")[0] for t in reversed(targets)))
    if len(affected) < len(by_id) or len(affected) > _SLIDES:
        out.data["truncated"] = True
    for sid in affected[:_SLIDES]:
        slide = by_id[sid]
        title = next((s["text"] for s in slide["shapes"] if s["title"]), "")
        changed = {}
        lines = []
        for shape in slide["shapes"]:
            if not shape["title"] and shape["text"]:
                if shape["id"] in targets:
                    changed[shape["id"]] = shape["text"]
                else:
                    lines.append(shape["text"])
        if sid + ".notes" in targets:
            changed[sid + ".notes"] = slide["notes"]
        for a in view.get("anchors", ()):
            if (
                (a.get("tableCell") or a.get("chartPoint"))
                and a["anchor"] in targets
                and a["anchor"].startswith(sid + ".")
            ):
                changed[a["anchor"]] = a["text"]
        out.slide(title, lines + [changed[t] for t in targets if t in changed])
        if sid == affected[0] and targets[-1] in changed:
            out.data["latestLine"] = len(out.data["slides"][0]["lines"])


def _edit(p, ref, text, fill, final):
    if fill is not None and (not isinstance(fill, dict) or not fill):
        return None
    items = _entries(text, fill, final)
    if not items:
        return None
    ops = fill_operations(fill, items, partial=not final) if fill else items
    if not ops or len(ops) > 250:
        return None
    for op in ops:
        fields = (
            {"target", "before", "value", "op"}
            if fill and fill.get("calculation")
            else {"target", "before", "value"}
        )
        if set(op) != fields or not isinstance(op["target"], str):
            return None
        for atom in (op["before"], op["value"]):
            if (
                type(atom) not in (str, int, float, bool, type(None))
                or type(atom) is float
                and not math.isfinite(atom)
            ):
                return None
    access = _check_file(p, ref)
    if not access:
        return None
    active, f = access
    normalized = []
    _, view, changes = documents.prepare(
        active,
        ref["id"],
        ref["rev"],
        ops,
        ref.get("anchor", ""),
        True,
        fill=fill,
        column=ref.get("addColumn"),
        normalized=normalized,
    )
    if not changes:
        return None
    out = _Excerpt("edit", [f["meta"]["ext"]], f["name"])
    out.data["changeCount"] = len(changes)
    direct = {c["target"]: c for c in changes if c["direct"]}
    targets = [op["target"] for op in normalized if op["target"] in direct]
    if not targets:
        return None
    focus = targets[-1]
    recent = out.tail(targets, _CHANGES)
    shown = [direct[t] for t in recent]
    if len(shown) < _CHANGES:
        for c in changes:
            if not c["direct"]:
                shown.append(c)
                if len(shown) == _CHANGES:
                    break
    if len(changes) > len(shown):
        out.data["truncated"] = True
    for c in shown:
        out.data["changes"].append(
            {
                "target": out.text(c["target"], 80),
                "before": out.text(c["before"] if c["direct"] else c.get("old")),
                "value": out.text(c["value"] if c["direct"] else c.get("new")),
                "direct": bool(c["direct"]),
            }
        )
    if view["type"] == "sheet":
        _sheet(out, view, focus, fill["start"] + len(items) - 1 if fill else 0)
    elif view["type"] in ("document", "text"):
        _document(out, view, focus)
    elif view["type"] == "slides":
        _presentation(out, view, targets)
    else:
        return None
    if not _check_file(p, ref):
        return None
    return out.data


def edit(p, ref, text: str, fill=None, final: bool = False) -> dict | None:
    """Dry run the cumulative complete batch against the current authorized base."""
    try:
        return _edit(p, ref, text, fill, final)
    except (
        HTTPException,
        ValueError,
        TypeError,
        KeyError,
        IndexError,
        OverflowError,
        RecursionError,
        StopIteration,
    ):
        # The final proposal path reports its own error. A preview must not leak
        # validation details, data from another file, or a stale partial result.
        return None
