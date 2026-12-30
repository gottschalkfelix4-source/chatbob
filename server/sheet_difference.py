"""Verify individual and combined changes in a locally calculated sum of products."""

from __future__ import annotations

import re
from decimal import Decimal, localcontext

_QUESTION = re.compile(
    r"\b(?:warum|wieso|weshalb|wodurch|unterschied\w*|differenz\w*|verändert|geändert|"
    r"why|difference|changed|explain the change)\b",
    re.IGNORECASE,
)
_TOTAL = re.compile(r"=SUM\(\$?([A-Z]{1,2})\$?([1-9]\d{0,4}):\$?\1\$?([1-9]\d{0,4})\)", re.IGNORECASE)
_PRODUCT = re.compile(r"=\$?([A-Z]{1,2})\$?([1-9]\d{0,4})\*\$?([A-Z]{1,2})\$?\2", re.IGNORECASE)
_DELTA = re.compile(
    r"\b(?:mehr|weniger|höher|teurer|billiger|niedriger|gestiegen|gesunken|"
    r"anstieg|rückgang|differenz|more|less|higher|lower|increas(?:e|ed)|decreas(?:e|ed)|difference)\b",
    re.IGNORECASE,
)
_OTHER = re.compile(
    r"\b(?:außerdem|zusätzlich|auch|alle|jed\w*|weitere\w*|andere\w*|gesamte\w*|"
    r"liste(?:n)?|vergleiche?|diagramm\w*|also|all|each|other|every|entire|full|list|compare|chart)\b",
    re.IGNORECASE,
)


def focused_cells(question, proof, selection, cells):
    """Keep the operands of an isolated delta question, after verifying the whole sum."""
    if not proof or proof.get("lines") or not _DELTA.search(question) or _OTHER.search(question):
        return []
    addresses = {proof[key] for key in ("target", "factor", "product", "total")}
    if selection and selection not in addresses:
        return []
    if re.search(r"\b[A-Za-z]{1,3}\$?\d{1,5}\b|!", question):
        # A question pointing to another location may need the surrounding data.
        return []
    # Keep the original excerpt for questions mentioning a different named item.
    product_rows = set()
    for cell in cells:
        if cell["anchor"] == proof["product"] or not _PRODUCT.fullmatch(str(cell.get("raw"))):
            continue
        sheet, _, key = cell["anchor"].rpartition("!")
        if match := re.fullmatch(r"[A-Z]{1,3}(\d+)", key):
            product_rows.add((sheet, match[1]))
    folded = question.casefold()
    for cell in cells:
        value = cell.get("raw")
        if not isinstance(value, str) or value.startswith("=") or len(value.strip()) < 3:
            continue
        sheet, _, key = cell["anchor"].rpartition("!")
        match = re.fullmatch(r"[A-Z]{1,3}(\d+)", key)
        if match and (sheet, match[1]) in product_rows and value.strip().casefold() in folded:
            return []
    return [cell for cell in cells if cell["anchor"] in addresses]


def equation(proof):
    def amount(value, with_unit):
        return value + (" " + proof["unit"] if with_unit and proof["unit"] else "")

    fixed = proof["unitOnFactor"]
    factor = amount(proof["constant"], fixed)
    old, new = (amount(proof[key], not fixed) for key in ("old", "new"))
    return f"{factor} × ({new} − {old}) = {amount(proof['difference'], True)}"


def describe(proof, question):
    """Use only the verified decimals and whitelisted unit, never document text."""
    english = bool(
        re.search(r"\b(?:why|difference|changed|higher|lower|more|less)\b", question, re.IGNORECASE)
    )
    unit = " " + proof["unit"] if proof["unit"] else ""

    def show(key, money=False):
        value = format(Decimal(proof[key]), "f")
        if "." in value:
            value = value.rstrip("0").rstrip(".")
        return (value if english else value.replace(".", ",")) + (unit if money else "")

    fixed = proof["unitOnFactor"]
    before, after = show("old", not fixed), show("new", not fixed)
    factor, change = show("constant", fixed), show("difference", True)
    if not unit:
        return equation(proof)
    if english:
        if fixed:
            return f"At {factor} per unit, changing the quantity from {before} to {after} changes the total by {change}."
        return f"For {factor} units, the price change from {before} to {after} per unit changes the total by {change}."
    if fixed:
        return f"Bei {factor} pro Einheit ergibt die Mengenänderung von {before} auf {after} eine Differenz von {change}."
    return (
        f"Die Änderung des Einzelpreises von {before} auf {after} ergibt bei unverändert "
        f"{factor} Einheiten desselben Postens eine Differenz von {change}."
    )


def number(value):
    if type(value) not in (int, float) or not abs(value) < 1e15:
        return None
    d = Decimal(str(value))
    return d if d.as_tuple().exponent >= -8 else None


def _line(before, after, key, i, prefix, unit):
    """Prove both products using the same two cells and the same currency."""
    row = after.get(key, {})
    formula = _PRODUCT.fullmatch(str(row.get("raw", "")))
    if not formula or int(formula[2]) != i:
        return None
    keys = [prefix + formula[n].upper() + str(i) for n in (1, 3)]
    if keys[0] == keys[1]:
        return None
    values = []
    for location in keys:
        left, right = before.get(location, {}), after.get(location, {})
        x, y = number(left.get("raw")), number(right.get("raw"))
        if x is None or y is None or left.get("unit", "") != right.get("unit", ""):
            return None
        values.append((location, x, y, right.get("unit", "")))
    if [v[3] for v in values] not in (["", unit], [unit, ""]):
        return None
    products = []
    for j, cells in enumerate((before, after), 1):
        product = values[0][j] * values[1][j]
        if (
            cells[key]["raw"] != row["raw"]
            or cells[key].get("unit", "") != unit
            or number(cells[key].get("numeric")) != product
        ):
            return None
        products.append(product)
    return products, values


def evidence(previous, current, question, *, combined=False):
    """Only explain a complete, verified sum. Never extrapolate from a subset."""
    if len(question) > 500 or not _QUESTION.search(question) or len(current) > 4000:
        return None
    after = {a["anchor"]: a for a in current if "raw" in a and not a.get("chart")}
    before = {k: previous[k] for k in after if k in previous and "raw" in previous[k]}
    if not before or before.keys() != after.keys():
        return None
    changed = {k for k in after if after[k]["raw"] != before[k]["raw"]}
    if not 1 <= len(changed) <= (24 if combined else 1):
        return None
    sheets = {key.rpartition("!")[0] for key in changed}
    if len(sheets) != 1 or not (sheet := sheets.pop()):
        return None
    prefix = sheet + "!"
    sums = []
    for key, item in after.items():
        if key.rpartition("!")[0] != sheet or "numeric" not in item:
            continue
        if m := _TOTAL.fullmatch(str(item["raw"])):
            sums.append((key, m[1].upper(), int(m[2]), int(m[3])))
    if len(sums) != 1:
        return None
    total, column, first, last = sums[0]
    if not 1 <= first <= last <= 50000 or last - first >= len(after):
        return None
    unit = after[total].get("unit", "")
    if unit not in ("€", "EUR", "$", "USD", "£", "GBP", "CHF", ""):
        return None
    lines, explained = [], set()
    with localcontext() as ctx:
        ctx.prec = 55
        totals = [Decimal(0), Decimal(0)]
        for i in range(first, last + 1):
            key = f"{prefix}{column}{i}"
            proof = _line(before, after, key, i, prefix, unit)
            if not proof:
                return None
            products, values = proof
            totals[0] += products[0]
            totals[1] += products[1]
            if any(x != y for _, x, y, _ in values):
                explained.update(k for k, x, y, _ in values if x != y)
                if len(lines) >= 12:
                    return None
                lines.append(
                    {
                        "product": key,
                        "before": str(products[0]),
                        "after": str(products[1]),
                        "difference": str(products[1] - products[0]),
                        "inputs": [
                            {"target": k, "old": str(x), "new": str(y), "money": bool(u)}
                            for k, x, y, u in values
                        ],
                    }
                )
        if changed != explained or not lines:
            return None
        for index, cells in enumerate((before, after)):
            if cells[total].get("unit", "") != unit or number(cells[total].get("numeric")) != totals[index]:
                return None
        difference = totals[1] - totals[0]
        if sum(Decimal(line["difference"]) for line in lines) != difference:
            return None
        result = {
            "unit": unit,
            "total": total,
            "before": str(totals[0]),
            "after": str(totals[1]),
            "difference": str(difference),
        }
        if len(changed) > 1:
            # When both factors move, a single price × quantity delta would
            # double count their interaction. Compare complete row products.
            return {**result, "lines": lines}
        if not difference or len(lines) != 1:
            return None
        line = lines[0]
        inputs = sorted(line["inputs"], key=lambda a: a["target"] not in changed)
        variable, factor = inputs
        return {
            **result,
            "target": variable["target"],
            "old": variable["old"],
            "new": variable["new"],
            "factor": factor["target"],
            "constant": factor["new"],
            "unitOnFactor": factor["money"],
            "product": line["product"],
        }
