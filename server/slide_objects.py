"""Small, native PowerPoint objects with predictable read/write round trips."""

from __future__ import annotations

import math
import re

from pptx.chart.data import ChartData
from pptx.enum.chart import XL_CHART_TYPE

from .db import check


def geometry(prs, y_fraction, h_fraction):
    w, h = prs.slide_width, prs.slide_height
    return (w // 10, round(h * y_fraction), 8 * w // 10, round(h * h_fraction))


def label(s):
    # Embedded workbooks are written by XlsxWriter. Permit literal labels only.
    check(
        isinstance(s, str)
        and 0 < len(s.strip()) <= 80
        and not re.search(r"[\x00-\x1f]|^(?:=|\{=|[a-z][a-z0-9+.-]*:)", s.strip(), re.IGNORECASE),
        "Kurze Bezeichnungen ohne Formeln oder Links verwenden",
        422,
    )
    return s.strip()


def add_chart(slide, prs, data):
    check(
        isinstance(data, dict)
        and set(data) == {"names", "values", "title"}
        and isinstance(data["names"], list)
        and isinstance(data["values"], list)
        and 1 <= len(data["names"]) == len(data["values"]) <= 12,
        "Eine Bezeichnung und ein Wert je Balken, höchstens zwölf",
        422,
    )
    labels = [label(s) for s in data["names"]]
    values = data["values"]
    check(
        all(type(n) in (float, int) and -1e15 < n < 1e15 and math.isfinite(n) for n in values),
        "Diagrammwerte als endliche Zahlen angeben",
        422,
    )
    title = label(data["title"])
    chart = ChartData()
    chart.categories = labels
    chart.add_series(title, values)
    frame = slide.shapes.add_chart(XL_CHART_TYPE.BAR_CLUSTERED, *geometry(prs, 0.26, 0.61), chart)
    plot = frame.chart.plots[0]
    plot.has_data_labels = True
    frame.chart.has_title = True
    frame.chart.chart_title.text_frame.text = title


def add_table(slide, prs, data):
    check(
        isinstance(data, list)
        and 1 <= len(data) <= 24
        and isinstance(data[0], list)
        and 1 <= len(data[0]) <= 12
        and all(isinstance(row, list) and len(row) == len(data[0]) for row in data)
        and all(isinstance(s, str) and len(s) <= 2000 for row in data for s in row),
        "Rechteckige Tabelle mit maximal 24 Zeilen und 12 Spalten verwenden",
        422,
    )
    shape = slide.shapes.add_table(
        len(data), len(data[0]), *geometry(prs, 0.26, min(0.61, 0.1 * len(data)))
    )
    for y, row in enumerate(data):
        for x, text in enumerate(row):
            shape.table.cell(y, x).text = text


def table_view(shape, item, anchors, slide_number):
    table = shape.table
    check(len(table.rows) * len(table.columns) <= 10000, "Folientabelle zu groß", 413)
    item["table"] = []
    item["spanned"] = []
    for y, row in enumerate(table.rows, 1):
        texts = []
        for x, cell in enumerate(row.cells, 1):
            texts.append(cell.text)
            key = f"{item['id']}.r{y}c{x}"
            if cell.is_spanned:
                item["spanned"].append(key)
                continue
            anchors.append(
                {
                    "anchor": key,
                    "text": f"Folie {slide_number} · {shape.name} · Zeile {y} Spalte {x}: {cell.text}",
                    "raw": cell.text,
                    "tableCell": True,
                }
            )
        item["table"].append(texts)


def table_cell(shape, key):
    match = re.fullmatch(r"r([1-9]\d{0,4})c([1-9]\d{0,4})", key)
    check(match and shape.has_table, "Tabellenzelle fehlt", 422)
    y, x = map(int, match.groups())
    table = shape.table
    check(y <= len(table.rows) and x <= len(table.columns), "Zelle außerhalb der Tabelle", 422)
    cell = table.cell(y - 1, x - 1)
    check(not cell.is_spanned, "Die erste Zelle des verbundenen Bereichs auswählen", 422)
    return cell


def position(shape, prs, values):
    allowed = {"left", "top", "width", "height"}
    check(
        isinstance(values, dict)
        and values
        and values.keys() <= allowed
        and all(type(n) is int for n in values.values()),
        "Position und Größe prüfen",
        422,
    )
    x, y, w, h = (values.get(k, getattr(shape, k) or 0) for k in ("left", "top", "width", "height"))
    check(
        x >= 0 and y >= 0 and w > 0 and h > 0 and x + w <= prs.slide_width and y + h <= prs.slide_height,
        "Das Objekt muss vollständig auf der Folie liegen",
        422,
    )
    for prop, n in values.items():
        setattr(shape, prop, n)
