"""Typed, read-only summaries of reviewed CSV and TSV rows. No file or job is created."""

from __future__ import annotations

import itertools
from collections import Counter
from decimal import Decimal, localcontext
from typing import Literal

from fastapi import HTTPException
from openpyxl.chart.label import DataLabelList
from openpyxl.chart.legend import Legend
from openpyxl.utils import get_column_letter
from pydantic import BaseModel, ConfigDict, Field

from .analysis import STATS, aggregate
from .db import check, db, digest, encode
from .documents import read, response
from .formats import render
from .policy import allowed, current, require
from .sheets import (
    add_chart,
    csv_export_rows,
    csv_kind,
    csv_options,
    csv_rows,
    csv_value,
    csv_workbook,
    save,
)


class CsvSelection(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    rev: int = Field(ge=1, lt=2**53)
    rows: list[int] | None = Field(default=None, max_length=50000)
    metric: str = Field(default="", pattern="^[A-Z]{0,2}$")
    group: str = Field(default="", pattern="^[A-Z]{0,2}$")
    aggregate: Literal["sum", "avg", "median", "min", "max", "count"] = "count"
    chart: Literal["bar", "line", "pie"] = "bar"
    output: Literal["summary", "rows"] = "summary"
    format: Literal["preview", "xlsx", "csv", "tsv"] = "preview"
    ifMatch: str | None = Field(default=None, pattern="^[a-f0-9]{64}$")


def lookup(c, p, oid, spec):
    user = current(c, p.session)
    user.need("office")
    require(c, user, oid, "file", "view")
    file, row = read(c, user, oid, spec.rev, "use")
    check(file["meta"]["ext"] in ("csv", "tsv"), "CSV oder TSV wählen", 422)
    may_export = "export" in user.rights and allowed(c, user, file, "download")
    if spec.format != "preview":
        user.need("export")
        require(c, user, oid, "file", "download")
    opts = file["meta"].get("options", {})
    stamp = digest(
        encode(
            [
                user.session,
                oid,
                row["rev"],
                row["hash"],
                file["project"],
                file["local"],
                file["meta"]["ext"],
                opts,
            ]
        )
    )
    return row["data"], file["meta"]["ext"], csv_options(opts), stamp, may_export


def decimal_text(v):
    text = format(v, "f") if isinstance(v, Decimal) else str(v)
    return text.rstrip("0").rstrip(".") if "." in text else text


def summarize(rows, config, spec):
    header = int(config["headers"])
    width = max(map(len, rows))
    columns = {get_column_letter(i + 1): i for i in range(width)}
    check(
        (spec.metric in columns or not spec.metric and spec.aggregate == "count")
        and (not spec.group or spec.group in columns),
        "Spalten der Auswahl prüfen",
        422,
    )
    selected = range(header + 1, len(rows) + 1) if spec.rows is None else spec.rows
    check(
        all(header < i <= len(rows) for i in selected)
        and all(a < b for a, b in itertools.pairwise(selected)),
        "Datenzeilen aufsteigend ohne Kopfzeile und Wiederholungen wählen",
        422,
    )

    def title(col):
        if not col:
            return ""
        idx = columns[col]
        label = rows[0][idx].strip()[:100] if header and idx < len(rows[0]) else ""
        return label or "Spalte " + col

    def typed(row, col):
        j = columns[col]
        raw = row[j] if j < len(row) else ""
        if not raw.strip():
            return "empty", ""
        return csv_value(raw, csv_kind(config, 2, j + 1), config["decimal"])

    groups = {}
    labels = set()
    skipped = Counter()
    examples = []
    values = []
    for number in selected:
        row = rows[number - 1]
        kind, parsed = typed(row, spec.metric) if spec.metric else ("number", 1)
        if not any(cell.strip() for cell in row) or kind == "empty":
            reason = "empty"
        elif kind != "number" and spec.aggregate != "count":
            reason = kind
        else:
            reason = None
        if reason:
            skipped[reason] += 1
            if len(examples) < 6:
                examples.append((spec.metric or "A") + str(number))
            continue
        key = typed(row, spec.group) if spec.group else ("all", "Gesamt")
        if key not in groups:
            check(len(groups) < 1000, "Maximal 1.000 Gruppen · andere Spalte oder Filter wählen", 413)
            label = str(key[1]) if key[0] != "empty" else "(leer)"
            if key[0] == "boolean":
                label = "Wahr" if key[1] else "Falsch"
            if key[0] == "number":
                label = decimal_text(Decimal(str(key[1]))).replace(".", config["decimal"])
            check(len(label) <= 300, "Gruppenname zu lang · eine andere Spalte wählen", 422)
            original = label
            serial = 1
            while label in labels:
                serial += 1
                label = f"{original} · {serial}"
            labels.add(label)
            groups[key] = (label, [])
        value = Decimal(1) if spec.aggregate == "count" else Decimal(str(parsed))
        groups[key][1].append(value)
        values.append(value)

    def measure(data):
        # Up to 15 digits on either side of the mark in a mixed column, plus
        # 50,000 rows. Don't lose a small amount next to a large integer.
        with localcontext(prec=50):
            result = aggregate(data, spec.aggregate)
        # Bound the precision of means for interchange.
        if spec.aggregate == "avg":
            result = Decimal(format(result, ".15g"))
        return decimal_text(result)

    points = [
        {"name": label, "exact": measure(items), "count": len(items)} for label, items in groups.values()
    ]
    data = {
        "points": points,
        "used": len(values),
        "selected": len(selected),
        "skipped": dict(skipped),
        "examples": examples,
        "total": measure(values) if values else None,
        "metric": STATS[spec.aggregate] + " · " + (title(spec.metric) or "Zeilen"),
        "group": title(spec.group) or "Bereich",
        "canPie": 0 < len(points) <= 40
        and all(Decimal(item["exact"]) >= 0 for item in points)
        and any(Decimal(item["exact"]) > 0 for item in points),
    }
    return data, [*rows[:header], *(rows[i - 1] for i in selected)]


def export(review, selected, config, delimiter, spec):
    if spec.output == "rows":
        check(review["selected"], "Keine Datenzeilen in der Auswahl", 422)
        if spec.format != "xlsx":
            return csv_export_rows(selected, delimiter, config, spec.format)
        book = csv_workbook(selected, config)
    else:
        points = review["points"]
        check(points, "Keine passenden Werte", 422)
        table = [[review["group"], review["metric"], "Einträge"]]
        for item in points:
            table.append([item["name"], item["exact"].replace(".", config["decimal"]), str(item["count"])])
        if spec.format != "xlsx":
            return csv_export_rows(table, delimiter, config, spec.format)
        check(
            spec.chart != "pie" or review["canPie"],
            "Kreisdiagramm benötigt bis zu 40 nichtnegative Werte mit positiver Summe",
            422,
        )
        book = csv_workbook(table, csv_options({"infer": False}))
        sheet = book.active
        sheet.title = "Auswertung"
        for i, item in enumerate(points, 2):
            val = Decimal(item["exact"])
            check(
                len(val.as_tuple().digits) <= 15 and abs(val) < Decimal("1e15"),
                "Ergebnis überschreitet die XLSX-Genauigkeit · CSV oder TSV wählen",
                422,
            )
            for column, number in [(2, float(val)), (3, item["count"])]:
                cell = sheet.cell(i, column)
                cell.value = number
                cell.number_format = "#,##0" if int(number) == number else "#,##0.00#############"
        add_chart(sheet, f"A1:B{len(table)}", spec.chart, review["metric"], "E2")
        if spec.chart == "pie":
            pie = sheet._charts[0]
            pie.legend = Legend(legendPos="r")
            pie.dataLabels = DataLabelList(showPercent=True, showLeaderLines=True)

    try:
        raw = save(book)
        verified = render(raw, "xlsx")
        check(len(verified["sheets"]) == 1, "Arbeitsmappe prüfen", 409)
        if spec.output == "summary":
            charts = verified["sheets"][0]["charts"]
            check(
                len(charts) == 1 and len(charts[0]["data"]) == len(review["points"]),
                "Diagramm konnte nicht geprüft werden",
                409,
            )
        return raw
    except HTTPException:
        raise
    except Exception:  # noqa: BLE001 - prevent exposing user content in parser messages
        raise HTTPException(422, "XLSX-Ausgabe nicht möglich · CSV oder TSV wählen") from None


def run(p, oid, spec):
    with db() as c:
        raw, ext, config, stamp, _ = lookup(c, p, oid, spec)
    rows, delimiter, _ = csv_rows(raw, ext, config)
    review, selected = summarize(rows, config, spec)
    review["proof"] = digest(
        encode([stamp, spec.model_dump(exclude={"ifMatch", "format", "output", "chart"}), review])
    )
    if spec.format != "preview":
        check(spec.ifMatch == review["proof"], "Auswahl geändert · erneut auswerten", 409)
        result = export(review, selected, config, delimiter, spec)
    with db() as c:
        *_, fresh, can_download = lookup(c, p, oid, spec)
        check(fresh == stamp, "Datei geändert · Auswahl erneut öffnen", 409)
    if spec.format == "preview":
        return {**review, "canDownload": can_download}
    title = "Auswertung" if spec.output == "summary" else "Datenzeilen"
    return response(result, f"{title}-v{spec.rev}.{spec.format}")
