"""Edit one literal chart value and the corresponding embedded Excel cell in tandem."""

from __future__ import annotations

import math
import re
from io import BytesIO
from zipfile import BadZipFile, ZipFile

from lxml import etree
from pptx import Presentation
from pptx.enum.chart import XL_CHART_TYPE

from .db import check
from .fileguard import xml

SHEET = "xl/worksheets/sheet1.xml"
TARGET = re.compile(r"(S\d+\.\d+)\.v([1-9]\d?)")


def literal(value):
    if isinstance(value, str) and re.fullmatch(r"[+-]?(?:\d+(?:[,.]\d+)?|[.,]\d+)", value.strip()):
        value = float(value.strip().replace(",", "."))
    check(
        type(value) in (float, int)
        and -1e15 < value < 1e15
        and math.isfinite(value)
        and float(format(value, ".15g")) == value,
        "Einen Zahlenwert mit höchstens 15 signifikanten Stellen eingeben",
        422,
    )
    return value


def _values(shape):
    part = shape.chart_part
    chart = shape.chart
    data = part.chart_workbook.xlsx_part
    if not data or len(data.blob) > 400000 or chart.chart_type != XL_CHART_TYPE.BAR_CLUSTERED:
        return None
    if len(chart.plots) != 1 or len(chart.series) != 1:
        return None
    series = chart.series[0]
    n = len(series.values)
    if not 1 <= n <= 12 or len(chart.plots[0].categories) != n:
        return None
    ref = chart._chartSpace.find(".//{*}ser/{*}val/{*}numRef")
    cat = chart._chartSpace.find(".//{*}ser/{*}cat/{*}strRef")
    if (
        ref is None
        or cat is None
        or ref.findtext("{*}f")
        not in ({f"Sheet1!$B$2:$B${n + 1}"} | ({"Sheet1!$B$2"} if n == 1 else set()))
        or cat.findtext("{*}f")
        not in ({f"Sheet1!$A$2:$A${n + 1}"} | ({"Sheet1!$A$2"} if n == 1 else set()))
    ):
        return None
    pts = ref.findall("{*}numCache/{*}pt")
    if len(pts) != n or any(pt.get("idx") != str(i) for i, pt in enumerate(pts)):
        return None
    with ZipFile(BytesIO(data.blob)) as package:
        # Keep complex, shared, protected or formula-based workbooks view-only.
        if sum(entry.file_size for entry in package.infolist()) > 1_000_000 or any(
            name.startswith(("xl/worksheets/", "xl/tables/", "_xmlsignatures/", "xl/pivot"))
            and name != SHEET
            for name in package.namelist()
        ):
            return None
        book = xml(package.read("xl/workbook.xml"))
        sheet = xml(package.read(SHEET))
        strings = xml(package.read("xl/sharedStrings.xml"))
        related = xml(package.read("xl/_rels/workbook.xml.rels"))
    tabs = book.findall("{*}sheets/{*}sheet")
    if (
        len(tabs) != 1
        or tabs[0].get("name") != "Sheet1"
        or not any(
            link.get("Id")
            == tabs[0].get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id")
            and link.get("Target") in ("worksheets/sheet1.xml", "/xl/worksheets/sheet1.xml")
            for link in related
        )
        or any(book.find(".//{*}" + tag) is not None for tag in ("workbookProtection", "definedName"))
        or any(
            sheet.find(".//{*}" + tag) is not None
            for tag in ("sheetProtection", "f", "mergeCells", "extLst", "dataValidations")
        )
    ):
        return None
    cells = sheet.findall(".//{*}c")
    index = {c.get("r"): c for c in cells}
    if len(index) != len(cells) or set(index) != {
        "B1",
        *(f"{col}{i + 2}" for col in "AB" for i in range(n)),
    }:
        return None
    items = strings.findall("{*}si")
    pairs = []
    for i, pt in enumerate(pts):
        cached = pt.find("{*}v")
        label = index[f"A{i + 2}"]
        number = index[f"B{i + 2}"]
        current = number.find("{*}v")
        if (
            current is None
            or cached is None
            or number.get("t", "n") != "n"
            or label.get("t") != "s"
            or not str(label.findtext("{*}v")).isdigit()
            or items[int(label.findtext("{*}v"))].findtext("{*}t")
            != str(chart.plots[0].categories[i].label)
            or not math.isfinite(float(current.text))
            or float(current.text) != float(cached.text)
        ):
            return None
        pairs.append((cached, current))
    return data, sheet, pairs


def values(shape):
    try:
        return _values(shape)
    except (
        ValueError,
        KeyError,
        TypeError,
        IndexError,
        AttributeError,
        BadZipFile,
        NotImplementedError,
        OverflowError,
    ):
        return None


def write_value(shape, i, value):
    nums = values(shape)
    check(nums and 0 <= i < len(nums[-1]), "Dieses Diagramm kann nur angezeigt werden", 422)
    data, sheet, pairs = nums
    cached, cell = pairs[i]
    cached.text = cell.text = format(literal(value), ".15g")
    output = BytesIO()
    with ZipFile(BytesIO(data.blob)) as src, ZipFile(output, "w") as dest:
        for info in src.infolist():
            content = (
                etree.tostring(sheet, encoding="UTF-8", xml_declaration=True, standalone=True)
                if info.filename == SHEET
                else src.read(info)
            )
            dest.writestr(info, content)
    data.blob = output.getvalue()


def approved_updates(raw, ops):
    """Derive expected chart parts only from the original plus explicitly requested points."""
    changes = [
        (match, op["value"])
        for op in ops
        if op.get("op", "set") == "set" and (match := TARGET.fullmatch(op["target"]))
    ]
    if not changes:
        return {}
    prs = Presentation(BytesIO(raw))
    objects = {f"S{s.slide_id}.{o.shape_id}": o for s in prs.slides for o in s.shapes if o.has_chart}
    approved = {}
    for match, value in changes:
        key, index = match.groups()
        if key not in objects:
            continue  # Newly inserted charts have no protected predecessor.
        obj = objects[key]
        write_value(obj, int(index) - 1, value)
        chart = obj.chart_part
        data = chart.chart_workbook.xlsx_part
        approved[str(chart.partname).lstrip("/")] = chart.blob
        approved[str(data.partname).lstrip("/")] = data.blob
    return approved
