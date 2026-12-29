"""Version-bound tabular analysis. All transformations are finite, typed operations."""

from __future__ import annotations

import math
import re
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from statistics import median
from typing import Literal

from fastapi import APIRouter
from openpyxl.utils import coordinate_to_tuple, get_column_letter
from pydantic import BaseModel, ConfigDict, Field

from .auth import User
from .db import check, db, digest, encode, valid
from .documents import read, store, view
from .fileguard import MIME, filename
from .formats import render
from .policy import allowed, current, listing, make, policy_local, require

router = APIRouter(prefix="/api")
SUPPORTED = {"csv", "tsv", "xlsx"}
FILTERS = {
    "eq": "=",
    "ne": "≠",
    "gt": ">",
    "ge": "≥",
    "lt": "<",
    "le": "≤",
    "contains": "enthält",
    "empty": "leer",
    "present": "befüllt",
}
STATS = {
    "sum": "Summe",
    "avg": "Mittelwert",
    "median": "Median",
    "min": "Minimum",
    "max": "Maximum",
    "count": "Anzahl",
}
MAX_CELLS = 160000
MAX_GROUPS = 1000
PAGE = 50


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Source(Strict):
    id: str = Field(min_length=1, max_length=64)
    rev: int = Field(ge=1)
    sheet: str = Field(default="", max_length=120)
    header: int = Field(default=1, ge=1, le=50000)
    labels: bool = True
    decimal: Literal[",", "."] = ","


class Join(Strict):
    source: Source
    left: str
    right: str
    how: Literal["inner", "left"] = "left"
    fold: bool = False


class Filter(Strict):
    column: str
    op: Literal["eq", "ne", "gt", "ge", "lt", "le", "contains", "empty", "present"]
    value: str = Field(default="", max_length=500)


class Calculation(Strict):
    left: str
    op: Literal["+", "-", "*", "/"]
    right: str = ""
    constant: str = Field(default="", max_length=60)
    label: str = Field(default="Berechnet", max_length=120)


class Plan(Strict):
    source: Source
    join: Join | None = None
    calculation: Calculation | None = None
    filters: list[Filter] = Field(default=[], max_length=6)
    trim: bool = True
    unique: bool = False
    excludeTotals: bool = True
    dropMissing: list[str] = Field(default=[], max_length=32)
    group: str = ""
    metric: str = ""
    aggregate: Literal["sum", "avg", "median", "min", "max", "count"] = "count"
    order: Literal["original", "label", "asc", "desc"] = "original"
    chart: Literal["bar", "line", "pie"] = "bar"
    local: bool = False
    temporary: bool = False


class Request(Strict):
    plan: Plan
    offset: int = Field(default=0, ge=0, le=MAX_CELLS)


class Details(Request):
    """A point number refers to the signed, sorted list, not to an arbitrary column query."""

    signature: str = Field(pattern=r"^[a-f0-9]{64}$")
    point: int | None = Field(default=None, ge=0, lt=MAX_GROUPS)
    reason: Literal["", "empty", "totals", "duplicates", "join", "missing", "filtered", "invalid"] = ""


class Export(Strict):
    plan: Plan
    signature: str = Field(min_length=64, max_length=64)
    format: Literal["docx", "xlsx"]
    name: str = Field(min_length=1, max_length=175)


@dataclass
class Row:
    index: int
    values: dict
    right: int | None = None
    bucket: str | None = None
    measure: int | float | None = None


@dataclass
class Frame:
    details: dict
    columns: dict
    rows: list[Row]
    decimal: str
    sheets: list[str]
    warnings: list[str]


def blank(value):
    return value is None or (isinstance(value, str) and not value.strip())


def number(value, decimal):
    """Parse the selected decimal convention strictly. Numeric Excel cells remain numeric."""
    if decimal is None:
        return None
    if type(value) in (float, int):
        value = Decimal(str(value))
    elif isinstance(value, str):
        raw = value.strip().replace("\u00a0", " ").replace("\u202f", " ")
        if len(raw) > 80 or not raw:
            return None
        raw = re.sub(r"(?i)^(€|EUR|CHF|USD|\$)\s*|\s*(€|EUR|CHF|USD|\$)$", "", raw)
        percent = raw.endswith("%")
        if percent:
            raw = raw[:-1].strip()
        sep = "." if decimal == "," else ","
        groups = re.escape(sep)
        if not re.fullmatch(
            r"[+-]?(?:\d+|\d{1,3}(?:[" + groups + r" ]\d{3})+)(?:" + re.escape(decimal) + r"\d+)?", raw
        ):
            return None
        try:
            value = Decimal(raw.replace(" ", "").replace(sep, "").replace(decimal, "."))
            if percent:
                value /= 100
        except InvalidOperation:
            return None
    if not isinstance(value, Decimal) or not value.is_finite() or abs(value) > Decimal("1e100"):
        return None
    return value


def scalar(value):
    if not isinstance(value, Decimal):
        return value
    if value == value.to_integral_value() and abs(value) < Decimal("1e15"):
        return int(value)
    result = float(value)
    check(math.isfinite(result), "Bereich der Zahl überschritten", 422)
    return result


def display(value):
    if blank(value):
        return ""
    return str(scalar(value))


def cell_type(value, decimal):
    if blank(value):
        return "empty"
    if type(value) is bool:
        return "boolean"
    if isinstance(value, str):
        s = value.strip()
        if re.fullmatch(r"0\d+", s):
            return "text"
        if re.match(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", s):
            try:
                datetime.fromisoformat(s)
                return "date"
            except ValueError:
                pass
        if re.fullmatch(r"\d{1,2}\.\d{1,2}\.\d{4}", s):
            try:
                day, month, year = map(int, s.split("."))
                date(year, month, day)
                return "date"
            except ValueError:
                pass
        if s.lower() in ("true", "false", "wahr", "falsch"):
            return "boolean"
    return "number" if number(value, decimal) is not None else "text"


def locked_text(frame, col):
    hints = frame.details.get("options", {}).get("infer")
    return isinstance(hints, dict) and hints.get(col, hints.get("*")) == "text"


def profile(frame):
    result = []
    for col, name in frame.columns.items():
        values = [row.values.get(col) for row in frame.rows]
        types = defaultdict(int)
        examples = []
        distinct = set()
        for v in values:
            category = "text" if locked_text(frame, col) and not blank(v) else cell_type(v, frame.decimal)
            types[category] += 1
            if category != "empty":
                sample = display(v)
                distinct.add(sample)
                if len(examples) < 3 and sample[:80] not in examples:
                    examples.append(sample[:80])
        missing = types.pop("empty", 0)
        kind = next(iter(types)) if len(types) == 1 else "mixed" if types else "empty"
        result.append(
            {
                "id": col,
                "label": name,
                "type": kind,
                "counts": dict(types),
                "missing": missing,
                "unique": len(distinct),
                "examples": examples,
            }
        )
    return result


def source_info(c, p, source, saving=False):
    p.need("office")
    obj, row = read(c, p, source.id, source.rev, "use")
    check(obj["meta"]["ext"] in SUPPORTED, "Unterstützt werden XLSX, CSV und TSV", 422)
    if saving:
        p.need("export")
        p.need("upload")
        require(c, p, obj["id"], "file", "download")
        if obj["project"]:
            require(c, p, obj["project"], "project", "edit")
    can_save = allowed(c, p, obj, "download") and {"export", "upload"} <= p.rights
    if obj["project"] and can_save:
        can_save = allowed(c, p, require(c, p, obj["project"], "project"), "edit")
    detail = {
        "id": obj["id"],
        "name": obj["name"],
        "rev": row["rev"],
        "currentRev": obj["rev"],
        "project": obj["project"],
        "local": policy_local(c, obj),
        "expires": obj["expires"],
        "hash": row["hash"],
        "options": obj["meta"].get("options", {}),
        "canView": allowed(c, p, obj, "view"),
        "canSave": can_save,
    }
    return detail, obj, row


def load(p, source):
    with db() as c:
        details, obj, row = source_info(c, current(c, p.session), source)
    if obj["meta"]["ext"] in ("csv", "tsv"):
        opts = details["options"]
        if "decimal" not in source.model_fields_set:
            source.decimal = opts.get("decimal", ",")
        if "labels" not in source.model_fields_set:
            source.labels = opts.get("headers", True)
        obj["meta"]["options"] = {
            **opts,
            "decimal": source.decimal,
            "headers": source.labels and source.header == 1,
        }
    parsed = view(row["data"], obj)
    sheets = parsed["sheets"]
    selected = source.sheet or sheets[0]["name"]
    sheet = next((x for x in sheets if x["name"] == selected), None)
    check(sheet, "Tabellenblatt nicht verfügbar", 404)
    locations = defaultdict(dict)
    skipped = 0
    for coord, cell in sheet["cells"].items():
        y, x = coordinate_to_tuple(coord)
        if y < source.header:
            continue
        if cell.get("state") in ("cached", "unknown") or cell.get("type") == "e":
            skipped += 1
            value = None
        else:
            value = cell["value"]
        if value is not None or cell.get("raw") is not None:
            locations[y][get_column_letter(x)] = value
    check(locations, "Keine Daten ab der gewählten Zeile", 422)
    width = max(
        (coordinate_to_tuple(col + "1")[1] for vals in locations.values() for col in vals), default=0
    )
    end = max(locations)
    check(
        width > 0 and width * (end - source.header + 1) <= MAX_CELLS,
        "Ausschnitt zu groß · höchstens 160.000 Felder einschließlich Leerstellen",
        413,
    )
    names = locations.get(source.header, {}) if source.labels else {}
    columns = {}
    for i in range(1, width + 1):
        col = get_column_letter(i)
        columns[col] = display(names.get(col)).strip()[:150] or "Spalte " + col
    rows = [Row(i, locations.get(i, {})) for i in range(source.header + int(source.labels), end + 1)]
    warnings = list(parsed["warnings"])
    if skipped:
        warnings.append(
            f"{skipped} Fehlerzellen oder nicht selbst berechenbare Formeln als leer behandelt."
        )
    details["sheet"] = selected
    return Frame(details, columns, rows, source.decimal, [s["name"] for s in sheets], warnings)


def ensure(c, p, frames, plan, saving=False):
    user = current(c, p.session)
    sources = [plan.source] if not plan.join else [plan.source, plan.join.source]
    for frame, source in zip(frames, sources, strict=True):
        info, _, _ = source_info(c, user, source, saving)
        check(
            {**info, "sheet": frame.details["sheet"]} == frame.details,
            "Quelldatei geändert · Analyse aktualisieren",
            409,
        )
    return user


def key(value, fold):
    if blank(value):
        return None
    text = display(value)
    return text.casefold() if fold else text


def matches(rule, value, decimal):
    op = rule.op
    if op in ("empty", "present"):
        return blank(value) == (op == "empty")
    if op == "contains":
        return rule.value.casefold() in display(value).casefold()
    if op in ("eq", "ne"):
        return (display(value).casefold() == rule.value.casefold()) == (op == "eq")
    target = number(rule.value, decimal)
    check(target is not None, "Zahlenfilter und Dezimalzeichen prüfen", 422)
    numeric = number(value, decimal)
    if numeric is None:
        return False
    return {
        "lt": numeric < target,
        "gt": numeric > target,
        "ge": numeric >= target,
        "le": numeric <= target,
    }[op]


def calculate(a, b, op):
    if a is None or b is None or (op == "/" and b == 0):
        return None
    if op == "+":
        value = a + b
    elif op == "-":
        value = a - b
    elif op == "*":
        value = a * b
    else:
        value = a / b
    return number(value, ".")


def aggregate(values, stat):
    if stat == "count":
        return len(values)
    if stat == "sum":
        return sum(values)
    if stat == "avg":
        return sum(values) / len(values)
    if stat == "median":
        return median(values)
    return min(values) if stat == "min" else max(values)


def summarize(p, plan, *, on_exclusion=None):
    main = load(p, plan.source)
    frames = [main]
    columns = main.columns.copy()
    decimals = {k: None if locked_text(main, k) else main.decimal for k in columns}
    counts = defaultdict(int)
    counts["input"] = len(main.rows)
    rows = []
    samples = []
    trace = [
        f"{main.details['name']} · v{main.details['rev']} · {main.details['sheet']} · ab Zeile {plan.source.header + int(plan.source.labels)}"
    ]
    seen = set()
    lookup = {}
    join = plan.join

    def clean(values):
        return {k: v.strip() if plan.trim and isinstance(v, str) else v for k, v in values.items()}

    def label(col):
        if col == "result":
            return columns[col]
        return f"{col} ({columns[col]})"

    def explain(row, reason, value="", column=""):
        counts[reason] += 1
        if len(samples) < 30:
            samples.append({"row": row.index, "reason": reason, "value": display(value)[:100]})
        if on_exclusion is not None:
            on_exclusion(Row(row.index, values, other_index), reason, column)

    if plan.trim:
        trace.append("Leerzeichen am Anfang und Ende von Textfeldern entfernt.")
    if plan.unique:
        trace.append("Doppelte Datensätze in der ersten Tabelle entfernt.")
    if plan.excludeTotals:
        trace.append("Summen- und Gesamtzeilen anhand der ersten Spalte entfernt.")
    if join:
        other = load(p, join.source)
        frames.append(other)
        check(
            main.details["project"] == other.details["project"],
            "Nur Tabellen desselben Arbeitsbereichs verbinden",
        )
        check(join.left in columns and join.right in other.columns, "Schlüsselspalten prüfen", 422)
        for item in other.rows:
            fields = clean(item.values)
            token = key(fields.get(join.right), join.fold)
            if token is not None:
                check(
                    token not in lookup,
                    f"Doppelter Schlüssel in Zeile {item.index} der zweiten Tabelle · eindeutige Spalte wählen",
                    422,
                )
                lookup[token] = (item.index, {"R." + k: v for k, v in fields.items()})
        columns.update({"R." + k: "↳ " + v for k, v in other.columns.items()})
        decimals.update({"R." + k: None if locked_text(other, k) else other.decimal for k in other.columns})
        trace.append(
            f"{'Linke' if join.how == 'left' else 'Innere'} Verknüpfung mit {other.details['name']} · v{other.details['rev']} · {other.details['sheet']} über {label(join.left)} = {label('R.' + join.right)}."
        )
        if join.fold:
            trace.append("Beim Abgleich Groß- und Kleinschreibung ignoriert.")
    check(len(columns) * len(main.rows) <= MAX_CELLS, "Verknüpfung überschreitet das Feldlimit", 413)
    calc = plan.calculation
    constant = None
    if calc:
        check(
            calc.left in columns and (not calc.right or calc.right in columns), "Rechenspalten prüfen", 422
        )
        if not calc.right:
            constant = number(calc.constant, main.decimal)
            check(constant is not None, "Konstante und Dezimalzeichen prüfen", 422)
        columns["result"] = valid(calc.label)
        decimals["result"] = main.decimal
        trace.append(
            f"{calc.label} = {label(calc.left)} {calc.op} "
            + (label(calc.right) if calc.right else calc.constant)
        )
    check(
        (not plan.group or plan.group in columns)
        and (plan.metric in columns or not plan.metric and plan.aggregate == "count"),
        "Spalten der Auswertung prüfen",
        422,
    )
    check(set(plan.dropMissing) <= set(columns), "Spalten zum Bereinigen prüfen", 422)
    if plan.dropMissing:
        trace.append("Leere Pflichtfelder ausgeschlossen · " + ", ".join(map(label, plan.dropMissing)))
    for rule in plan.filters:
        check(rule.column in columns, "Filterspalte prüfen", 422)
        if rule.op not in ("empty", "present"):
            check(rule.value.strip(), "Filterwert angeben", 422)
        matches(rule, None, decimals[rule.column])
        trace.append(f"Filter · {label(rule.column)} {FILTERS[rule.op]} {rule.value}")
    metric = label(plan.metric) if plan.metric else "Zeilen"
    measure = STATS[plan.aggregate] + " · " + metric
    group = label(plan.group) if plan.group else "Alle Zeilen"
    trace.append(measure + " nach " + group)
    groups = defaultdict(list)
    text_size = 0
    for row in main.rows:
        values = clean(row.values)
        other_index = None
        if not any(not blank(v) for v in values.values()):
            explain(row, "empty")
            continue
        if plan.excludeTotals and display(values.get("A")).strip().casefold() in (
            "summe",
            "gesamt",
            "gesamtsumme",
            "total",
            "grand total",
            "subtotal",
            "zwischensumme",
        ):
            explain(row, "totals", values.get("A"), "A")
            continue
        if plan.unique:
            signature = tuple(values.get(k) for k in main.columns)
            if signature in seen:
                explain(row, "duplicates")
                continue
            seen.add(signature)
        if join:
            match = lookup.get(key(values.get(join.left), join.fold))
            if match:
                other_index, fields = match
                values.update(fields)
                counts["matched"] += 1
            else:
                counts["unmatched"] += 1
                if join.how == "inner":
                    explain(row, "join", values.get(join.left), join.left)
                    continue
        if calc:
            a = number(values.get(calc.left), decimals[calc.left])
            b = number(values.get(calc.right), decimals[calc.right]) if calc.right else constant
            values["result"] = calculate(a, b, calc.op)
            if values["result"] is None:
                counts["calculationErrors"] += 1
        missing = next((k for k in plan.dropMissing if blank(values.get(k))), None)
        if missing:
            explain(row, "missing", label(missing), missing)
            continue
        failed = next(
            (f for f in plan.filters if not matches(f, values.get(f.column), decimals[f.column])), None
        )
        if failed:
            explain(row, "filtered", values.get(failed.column), failed.column)
            continue
        text_size += sum(len(v) for v in values.values() if isinstance(v, str))
        check(text_size <= 4000000, "Zu viele Textdaten · Auswahl oder Verknüpfung eingrenzen", 413)
        rows.append(Row(row.index, values, other_index))
        value = values.get(plan.metric) if plan.metric else 1
        numeric = number(value, decimals.get(plan.metric, main.decimal))
        if blank(value) or plan.aggregate != "count" and numeric is None:
            explain(row, "invalid", value, plan.metric)
            continue
        name = display(values.get(plan.group)) if plan.group else "Gesamt"
        check(len(name) <= 300, "Gruppenname zu lang · andere Spalte wählen", 422)
        measurement = numeric if plan.aggregate != "count" else 1
        groups[name].append(measurement)
        rows[-1].bucket = name
        rows[-1].measure = scalar(measurement)
        check(
            len(groups) <= MAX_GROUPS, "Mehr als 1.000 Gruppen · Filter oder kleinere Kategorie wählen", 413
        )
    # Never merge a genuine "(leer)" value with the empty group.
    empty_label = "(leer)"
    if "" in groups:
        suffix = 1
        while empty_label in groups:
            suffix += 1
            empty_label = f"(leer) · {suffix}"
        for row in rows:
            if row.bucket == "":
                row.bucket = empty_label
    grouped = [
        {"label": k or empty_label, "value": scalar(aggregate(v, plan.aggregate)), "count": len(v)}
        for k, v in groups.items()
    ]
    if plan.order != "original":
        grouped.sort(
            key=lambda x: x["label"].casefold() if plan.order == "label" else x["value"],
            reverse=plan.order == "desc",
        )
    all_values = [n for nums in groups.values() for n in nums]
    counts.update(cleaned=len(rows), used=len(all_values), excluded=len(main.rows) - len(all_values))
    if plan.chart == "pie" and grouped:
        check(
            len(grouped) <= 24, "Für mehr als 24 Gruppen bitte ein Linien- oder Säulendiagramm wählen", 422
        )
        check(
            all(x["value"] >= 0 for x in grouped) and any(x["value"] > 0 for x in grouped),
            "Kreisdiagramm erfordert nichtnegative Werte mit positiver Summe",
            422,
        )
    data = {
        "files": [f.details for f in frames],
        "columns": [{"id": k, "label": v, "asText": decimals[k] is None} for k, v in columns.items()],
        "warnings": list(dict.fromkeys(w for f in frames for w in f.warnings)),
        "counts": dict(counts),
        "excluded": samples,
        "groups": grouped,
        "measure": measure,
        "group": group,
        "trace": trace,
        "total": scalar(aggregate(all_values, plan.aggregate)) if all_values else None,
        "canSave": all(f.details["canSave"] for f in frames) and bool(rows),
    }
    data["signature"] = digest(encode([p.session, plan.model_dump(), data]))
    return frames, data, rows


@router.get("/analysis/files")
def files(p: User, project: str | None = None):
    p.need("office")
    with db() as c:
        if project is not None:
            require(c, p, project, "project", "view")
        return [
            {
                "id": x["id"],
                "name": x["name"],
                "rev": x["rev"],
                "project": x["project"],
                "temporary": bool(x["expires"]),
                "options": x["meta"].get("options", {}),
                "local": policy_local(c, x),
            }
            for x in listing(c, p, "file", "use", temp=True)
            if x["meta"]["ext"] in SUPPORTED and (project is None or x["project"] == project)
        ]


@router.post("/analysis/inspect")
def inspect_table(source: Source, p: User):
    frame = load(p, source)
    columns = profile(frame)
    with db() as c:
        ensure(c, p, [frame], Plan(source=source))
    return {
        "file": frame.details,
        "sheets": frame.sheets,
        "rows": len(frame.rows),
        "columns": columns,
        "warnings": frame.warnings,
    }


def sample_row(data, row):
    return {
        "row": row.index,
        "right": row.right,
        "values": [display(row.values.get(col["id"]))[:300] for col in data["columns"]],
    }


@router.post("/analysis/run")
def run(body: Request, p: User):
    frames, data, rows = summarize(p, body.plan)
    with db() as c:
        ensure(c, p, frames, body.plan)
    sample = [sample_row(data, row) for row in rows[body.offset : body.offset + PAGE]]
    return {**data, "rows": sample, "offset": body.offset, "page": PAGE}


@router.post("/analysis/details")
def details(body: Details, p: User):
    """Recompute the original analysis. Keep at most one page of excluded rows."""
    check(body.point is None or not body.reason, "Gruppe oder Ausschlussgrund wählen", 422)
    excluded = []
    count = 0

    def collect(row, reason, column):
        nonlocal count
        if body.reason and reason != body.reason:
            return
        if body.offset <= count < body.offset + PAGE:
            excluded.append((row, reason, column))
        count += 1

    frames, data, rows = summarize(p, body.plan, on_exclusion=collect if body.point is None else None)
    check(body.signature == data["signature"], "Analyse geändert · erneut auswerten", 409)
    if body.point is not None:
        check(body.point < len(data["groups"]), "Datenpunkt nicht vorhanden", 422)
        point = data["groups"][body.point]
        count = point["count"]
        selected = [r for r in rows if r.bucket == point["label"]]
        sample = [
            {**sample_row(data, row), "measure": row.measure}
            for row in selected[body.offset : body.offset + PAGE]
        ]
    else:
        sample = [
            {**sample_row(data, row), "reason": reason, "column": column}
            for row, reason, column in excluded
        ]
    with db() as c:
        ensure(c, p, frames, body.plan)
    return {"rows": sample, "offset": body.offset, "page": PAGE, "count": count}


@router.post("/analysis/save")
def save(body: Export, p: User):
    from .analysis_export import build

    name = body.name.strip()
    if not name.lower().endswith("." + body.format):
        name += "." + body.format
    filename(name)
    with db() as c:
        person = current(c, p.session)
        source_info(c, person, body.plan.source, True)
        if body.plan.join:
            source_info(c, person, body.plan.join.source, True)
    frames, data, rows = summarize(p, body.plan)
    check(body.signature == data["signature"], "Analyse geändert · Vorschau erneut berechnen", 409)
    check(data["canSave"], "Keine speicherbaren Daten", 422)
    raw = build(body.format, body.plan, data, rows)
    parsed = render(raw, body.format)
    local = body.plan.local or any(f.details["local"] for f in frames)
    expiry = [f.details["expires"] for f in frames if f.details["expires"]]
    temporary = body.plan.temporary or bool(expiry)
    project = frames[0].details["project"]
    with db(True) as c:
        person = ensure(c, p, frames, body.plan, True)
        meta = {"ext": body.format, "mime": MIME[body.format], "options": {}}
        obj = make(c, person, "file", name, meta, project, local, temporary)
        if expiry:
            c.run("UPDATE resources SET expires=MIN(expires,?) WHERE id=?", min(expiry), obj["id"])
        return store(c, person, obj, raw, parsed, "Tabellenanalyse", origin="analysis")
