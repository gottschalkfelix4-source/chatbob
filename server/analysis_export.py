"""Editable analysis snapshots. Only trusted, generated arithmetic becomes an Excel formula."""

from io import BytesIO

from docx import Document
from docx.shared import Cm, Pt
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from PIL import Image, ImageDraw, ImageFont

from .analysis import cell_type, display, number, scalar
from .db import check
from .sheets import add_chart, save

REASONS = {
    "empty": "Leere Zeilen",
    "totals": "Summenzeilen",
    "duplicates": "Dubletten",
    "join": "Ohne Zuordnung",
    "missing": "Fehlendes Pflichtfeld",
    "filtered": "Herausgefiltert",
    "invalid": "Ungültiger Messwert",
}
COLORS = ["#24635f", "#ab5528", "#2f5682", "#81688c", "#8a7523", "#427596"]


def details(data):
    counts = data["counts"]
    lines = [
        f"{counts['used']} von {counts['input']} Zeilen ausgewertet. {counts['excluded']} ausgeschlossen.",
        *data["trace"],
    ]
    if counts.get("unmatched") or counts.get("matched"):
        lines.append(f"{counts.get('matched', 0)} Zuordnungen. {counts.get('unmatched', 0)} ohne Treffer.")
    if counts.get("calculationErrors"):
        lines.append(f"{counts['calculationErrors']} Zeilen ohne Ergebnis der Berechnung.")
    lines.extend(title + " · " + str(counts[k]) for k, title in REASONS.items() if counts.get(k))
    lines.extend(data["warnings"])
    return lines


def cell(sheet, y, x, value, header=False):
    item = sheet.cell(y, x)
    if isinstance(value, str):
        check(len(value) <= 32767, "Zelltext zu lang für einen Excel-Export", 413)
        item.value = value
        # Explicit text type also protects imported values starting with '='.
        item.data_type = "s"
    else:
        item.value = scalar(value)
    if header:
        item.font = Font(name="Calibri", bold=True, color="FFFFFF")
        item.fill = PatternFill("solid", fgColor="24635F")
    return item


def heading(sheet, values):
    for i, name in enumerate(values, 1):
        cell(sheet, 1, i, name, True)
        sheet.column_dimensions[get_column_letter(i)].width = max(16, min(45, len(name) + 5))
    sheet.row_dimensions[1].height = 22
    sheet.freeze_panes = "A2"


def spreadsheet(plan, data, rows):
    cols = data["columns"]
    size = (len(cols) + 1 + int(bool(plan.join))) * (len(rows) + 1) + 3 * len(data["groups"])
    check(
        size <= 79000,
        "Zu viele Zellen für eine editierbare Tabelle. Auswahl eingrenzen oder Bericht speichern.",
        413,
    )
    book = Workbook()
    summary = book.active
    summary.title = "Auswertung"
    heading(summary, [data["group"], data["measure"], "Zeilen"])
    summary.column_dimensions["A"].width = 32
    summary.column_dimensions["B"].width = 26
    for i, point in enumerate(data["groups"], 2):
        cell(summary, i, 1, point["label"])
        cell(summary, i, 2, point["value"])
        cell(summary, i, 3, point["count"])
    if data["groups"]:
        add_chart(summary, "A1:B" + str(len(data["groups"]) + 1), plan.chart, data["measure"][:100], "E2")
    end = len(data["groups"]) + 3
    cell(summary, end, 1, "Über alle verwendeten Zeilen", True)
    cell(summary, end, 2, data["total"])
    cell(summary, end, 3, data["counts"]["used"])
    clean = book.create_sheet("Daten")
    row_labels = ["Quellzeile"] + (["Quellzeile rechts"] if plan.join else [])
    heading(clean, [*row_labels, *[col["label"] for col in cols]])
    positions = {col["id"]: n for n, col in enumerate(cols, len(row_labels) + 1)}
    as_text = {col["id"] for col in cols if col.get("asText")}
    for y, row in enumerate(rows, 2):
        cell(clean, y, 1, row.index)
        if plan.join:
            cell(clean, y, 2, row.right)
        for key, x in positions.items():
            value = row.values.get(key)
            dec = plan.join.source.decimal if plan.join and key.startswith("R.") else plan.source.decimal
            if key not in as_text and isinstance(value, str) and cell_type(value, dec) == "number":
                numeric = number(value, dec)
                if numeric is not None and len(numeric.as_tuple().digits) <= 15:
                    value = numeric
            item = cell(clean, y, x, value)
            calc = plan.calculation
            if key == "result" and calc and value is not None:
                a = clean.cell(y, positions[calc.left])
                b = clean.cell(y, positions[calc.right]) if calc.right else None
                if a.data_type == "n" and (b is None or b.data_type == "n"):
                    operand = (
                        b.coordinate
                        if b
                        else "(" + format(number(calc.constant, plan.source.decimal), "f") + ")"
                    )
                    item.value = "=" + a.coordinate + calc.op + operand
    clean.auto_filter.ref = clean.dimensions
    method = book.create_sheet("Rechenweg")
    heading(method, ["Schritt", "Beschreibung"])
    method.column_dimensions["B"].width = 105
    lines = [
        *details(data),
        "Die Zusammenfassung zeigt den berechneten Stand beim Speichern. Änderungen im Blatt Daten erfordern eine neue Auswertung.",
    ]
    for y, line in enumerate(lines, 2):
        cell(method, y, 1, y - 1)
        cell(method, y, 2, line).alignment = Alignment(wrap_text=True)
    if data["excluded"]:
        index = len(lines) + 4
        cell(method, index, 1, "Quellzeile", True)
        cell(method, index, 2, "Erste Ausschlüsse mit Angabe", True)
        for y, sample in enumerate(data["excluded"], index + 1):
            cell(method, y, 1, sample["row"])
            cell(method, y, 2, REASONS[sample["reason"]] + " · " + sample["value"])
    return save(book)


def plot(points, kind):
    chart = Image.new("RGB", (1200, 440), "white")
    draw = ImageDraw.Draw(chart)
    font = ImageFont.load_default(size=22)
    if kind == "pie":
        total = sum(p["value"] for p in points)
        angle = -90
        for n, p in enumerate(points):
            following = angle + p["value"] / total * 360
            if following > angle:
                draw.pieslice(
                    (390, 10, 810, 430),
                    angle,
                    following,
                    fill=COLORS[n % len(COLORS)],
                    outline="white",
                    width=3,
                )
            angle = following
    else:
        lo = min(0, min(p["value"] for p in points))
        hi = max(0, max(p["value"] for p in points))
        width = 1150 / len(points)

        def y(v):
            return 382 - (v - lo) / (hi - lo or 1) * 350

        draw.line((20, y(0), 1180, y(0)), fill="#c9cccb", width=2)
        last = None
        for i, p in enumerate(points):
            x = 25 + width * (i + 0.5)
            top = y(p["value"])
            if kind == "line":
                if last:
                    draw.line([last, (x, top)], fill=COLORS[0], width=5)
                draw.ellipse((x - 8, top - 8, x + 8, top + 8), fill=COLORS[1])
            else:
                r = min(55, width * 0.35)
                draw.rectangle((x - r, min(top, y(0)), x + r, max(top, y(0))), fill=COLORS[0])
            draw.text((x, 410), str(i + 1), fill="#252627", font=font, anchor="mm")
            last = (x, top)
    buf = BytesIO()
    chart.save(buf, format="PNG")
    buf.seek(0)
    return buf


def report(plan, data):
    doc = Document()
    doc.core_properties.author = "Chatbob"
    doc.core_properties.title = "Tabellenanalyse"
    doc.styles["Normal"].font.size = Pt(11)
    doc.add_heading("Tabellenanalyse", 0)
    doc.add_heading(data["measure"], 1)
    doc.add_paragraph("Über alle verwendeten Zeilen · " + (display(data["total"]) or "kein Messwert"))
    points = data["groups"]
    if points:
        img = doc.add_picture(plot(points[:24], plan.chart), width=Cm(15))
        img._inline.docPr.set("descr", "Diagramm. Alle Werte stehen in der folgenden Datentabelle.")
        doc.add_paragraph(
            f"Diagramm für die ersten {min(len(points), 24)} von {len(points)} Gruppen in Tabellenreihenfolge."
        )
        table = doc.add_table(rows=1, cols=4)
        table.style = "Table Grid"
        for c, title in zip(
            table.rows[0].cells, ["Nr.", data["group"], data["measure"], "Zeilen"], strict=True
        ):
            c.paragraphs[0].add_run(title).bold = True
        for i, item in enumerate(points, 1):
            cells = table.add_row().cells
            cells[0].text = str(i)
            cells[1].text = item["label"]
            cells[2].text = display(item["value"])
            cells[3].text = str(item["count"])
    doc.add_heading("Berechnungsweg und Ausschlüsse", 1)
    for step in details(data):
        doc.add_paragraph(step, style="List Bullet")
    if data["excluded"]:
        doc.add_heading("Beispiele ausgeschlossener Zeilen", 2)
        for item in data["excluded"]:
            doc.add_paragraph(f"Zeile {item['row']} · {REASONS[item['reason']]} · {item['value']}")
    out = BytesIO()
    doc.save(out)
    return out.getvalue()


def build(format, plan, data, rows):
    return spreadsheet(plan, data, rows) if format == "xlsx" else report(plan, data)
