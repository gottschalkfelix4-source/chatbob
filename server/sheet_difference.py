"""A proof of one changed factor in a locally calculated sum of products."""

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


def number(value):
    if type(value) not in (int, float) or not abs(value) < 1e15:
        return None
    d = Decimal(str(value))
    return d if d.as_tuple().exponent >= -8 else None


def evidence(previous, current, question):
    """Use only the already authorized source cells, never sample the rest of the file."""
    if len(question) > 500 or not _QUESTION.search(question) or len(current) > 4000:
        return None
    after = {a["anchor"]: a for a in current if "raw" in a and not a.get("chart")}
    before = {k: previous[k] for k in after if k in previous and "raw" in previous[k]}
    if not before or before.keys() != after.keys():
        return None
    changed = [k for k in after if after[k]["raw"] != before[k]["raw"]]
    if len(changed) != 1:
        return None
    target = changed[0]
    old = number(before[target]["raw"])
    new = number(after[target]["raw"])
    if old is None or new is None or old == new:
        return None
    sheet, _, cell = target.rpartition("!")
    if not sheet or not re.fullmatch(r"[A-Z]{1,2}[1-9]\d{0,4}", cell):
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
    details = None
    with localcontext() as ctx:
        ctx.prec = 55
        totals = []
        for cells in (before, after):
            acc = Decimal(0)
            for i in range(first, last + 1):
                key = f"{prefix}{column}{i}"
                row = cells.get(key, {})
                formula = _PRODUCT.fullmatch(str(row.get("raw", "")))
                if not formula or int(formula[2]) != i or row.get("unit", "") != unit:
                    return None
                keys = [prefix + formula[n].upper() + str(i) for n in (1, 3)]
                a, b = (cells.get(k, {}) for k in keys)
                units = [a.get("unit", ""), b.get("unit", "")]
                if keys[0] == keys[1] or units not in (["", unit], [unit, ""]):
                    return None
                x, y = number(a.get("raw")), number(b.get("raw"))
                if x is None or y is None or number(row.get("numeric")) != x * y:
                    return None
                if target in keys:
                    other = 1 - keys.index(target)
                    info = (keys[other], (x, y)[other], units[other], key)
                    if details is not None and info != details:
                        return None
                    details = info
                acc += x * y
            if cells[total].get("unit", "") != unit or number(cells[total].get("numeric")) != acc:
                return None
            totals.append(acc)
        if not details or totals[1] == totals[0] or (new - old) * details[1] != totals[1] - totals[0]:
            return None
        return {
            "target": target,
            "old": str(old),
            "new": str(new),
            "unit": unit,
            "factor": details[0],
            "constant": str(details[1]),
            "unitOnFactor": bool(details[2]),
            "product": details[3],
            "total": total,
            "before": str(totals[0]),
            "after": str(totals[1]),
            "difference": str(totals[1] - totals[0]),
        }
