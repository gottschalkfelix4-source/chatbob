"""A bounded interpreter for the arithmetic subset of OOXML formula tokens.
It never calls Python eval, starts external applications, or resolves names/URLs.
"""

import math
import operator
import re
from datetime import date

from openpyxl.formula.tokenizer import Tokenizer
from openpyxl.utils import get_column_letter, range_boundaries
from openpyxl.utils.datetime import to_excel

from .db import check

DANGEROUS = re.compile(
    r"(?i)(?:WEBSERVICE|HYPERLINK|FILTERXML|RTD|CALL|REGISTER(?:\.ID)?|EXEC|DDE|IMAGE|SQL\.REQUEST|IMPORT\w*|PY|STOCKHISTORY)\s*\(|(?:https?|file|ftp):|\\\\|\[|\]|[|]"
)
OPS = {
    "+": operator.add,
    "-": operator.sub,
    "*": operator.mul,
    "/": operator.truediv,
    "^": math.pow,
    "=": operator.eq,
    ">": operator.gt,
    "<": operator.lt,
    ">=": operator.ge,
    "<=": operator.le,
    "<>": operator.ne,
    "&": lambda a, b: str(a) + str(b),
}
PRECEDENCE = {
    "=": 1,
    ">": 1,
    "<": 1,
    ">=": 1,
    "<=": 1,
    "<>": 1,
    "&": 2,
    "+": 3,
    "-": 3,
    "*": 4,
    "/": 4,
    "^": 5,
}


def safe(formula):
    check(
        len(formula) <= 8192 and not DANGEROUS.search(formula), "Externe oder aktive Formel gesperrt", 422
    )


def bounds(value):
    parts = range_boundaries(value.replace("$", ""))
    if (
        not all(parts)
        or parts[2] < parts[0]
        or parts[3] < parts[1]
        or (parts[2] - parts[0] + 1) * (parts[3] - parts[1] + 1) > 50000
        or parts[2] > 16384
        or parts[3] > 1048576
    ):
        raise ValueError()
    return parts


def split_ref(ref, default):
    if "!" in ref:
        sheet, coord = ref.rsplit("!", 1)
        if sheet.startswith("'") and sheet.endswith("'"):
            sheet = sheet[1:-1].replace("''", "'")
        return sheet, coord.replace("$", "").upper()
    return default, ref.replace("$", "").upper()


def addresses(ref, default):
    sheet, rng = split_ref(ref, default)
    a, b, c, d = bounds(rng)
    return [
        (sheet, get_column_letter(col) + str(row)) for row in range(b, d + 1) for col in range(a, c + 1)
    ]


def numeric(v):
    if v is None or v == "":
        return 0
    if isinstance(v, date):
        return to_excel(v)
    return float(v)


def function(name, args):
    flat = [x for arg in args for x in (arg if isinstance(arg, list) else [arg])]
    nums = [v for v in flat if type(v) in (float, int)]
    if name == "SUM":
        return sum(nums)
    if name == "PRODUCT":
        return math.prod(nums)
    if name == "AVERAGE":
        return sum(nums) / len(nums)
    if name == "MAX":
        return max(nums, default=0)
    if name == "MIN":
        return min(nums, default=0)
    if name == "COUNT":
        return len(nums)
    if name == "COUNTA":
        return sum(v is not None for v in flat)
    if name == "ABS":
        return abs(numeric(args[0]))
    if name == "ROUND":
        from decimal import ROUND_HALF_UP, Decimal

        digits = int(args[1])
        if abs(digits) > 24:
            raise ValueError()
        return float(Decimal(str(args[0])).quantize(Decimal(1).scaleb(-digits), rounding=ROUND_HALF_UP))
    if name == "IF":
        return args[1] if args[0] else (args[2] if len(args) > 2 else False)
    raise ValueError("function")


class FormulaParser:
    def __init__(self, expression, lookup):
        self.parts = [t for t in Tokenizer(expression).items if t.type != "WHITE-SPACE"]
        self.pos = 0
        self.lookup = lookup
        if not self.parts or len(self.parts) > 1000:
            raise ValueError()

    def pop(self):
        item = self.parts[self.pos]
        self.pos += 1
        return item

    def parse(self, level=0):
        tok = self.pop()
        if tok.type == "OPERAND":
            if tok.subtype == "RANGE":
                v = self.lookup(tok.value)
            elif tok.subtype == "NUMBER":
                v = float(tok.value)
            elif tok.subtype == "LOGICAL":
                v = tok.value == "TRUE"
            elif tok.subtype == "TEXT":
                v = tok.value[1:-1].replace('""', '"')
            else:
                raise ValueError()
        elif tok.type == "OPERATOR-PREFIX":
            v = (-1 if tok.value == "-" else 1) * numeric(self.parse(6))
        elif tok.subtype == "OPEN":
            args = [self.parse()]
            while self.parts[self.pos].type == "SEP":
                self.pop()
                args.append(self.parse())
            if self.pop().subtype != "CLOSE":
                raise ValueError()
            v = function(tok.value[:-1].upper(), args) if tok.type == "FUNC" else args[0]
        else:
            raise ValueError()
        while self.pos < len(self.parts):
            nxt = self.parts[self.pos]
            if nxt.type == "OPERATOR-POSTFIX" and nxt.value == "%":
                self.pop()
                v = numeric(v) / 100
                continue
            if nxt.type != "OPERATOR-INFIX" or PRECEDENCE.get(nxt.value, -1) < level:
                break
            op = self.pop().value
            right = self.parse(PRECEDENCE[op] + 1)
            if op in ("+", "-", "*", "/", "^"):
                v, right = numeric(v), numeric(right)
            if op == "&" and len(str(v)) + len(str(right)) > 32767:
                raise ValueError()
            v = OPS[op](v, right)
        return v

    def result(self):
        out = self.parse()
        if (
            self.pos != len(self.parts)
            or isinstance(out, list)
            or isinstance(out, float)
            and not math.isfinite(out)
        ):
            raise ValueError()
        return out


class Calculator:
    def __init__(self, book, *, trace=False):
        self.book = book
        self.cache = {}
        self.visiting = set()
        self.steps = 0
        self.inputs = {} if trace else None
        self.remaining = 50000

    def at(self, sheet, coordinate):
        key = (sheet, coordinate)
        if key in self.cache:
            return self.cache[key]
        if key in self.visiting or len(self.visiting) >= 50 or self.steps >= 300000:
            raise ValueError("loop")
        cell = self.book[sheet][coordinate]
        value = cell.value
        if cell.data_type == "e":
            raise ValueError()
        if cell.data_type == "f":
            safe(value)
            self.visiting.add(key)
            used = {}
            try:

                def lookup(ref):
                    addrs = addresses(ref, sheet)
                    self.steps += len(addrs)
                    if self.steps > 300000:
                        raise ValueError()
                    values = [self.at(*a) for a in addrs]
                    # Preserve the references actually read by the calculator.
                    # One rectangular range remains one address, never thousands
                    # of cells in the client or in a serialized document view.
                    if self.inputs is not None and self.remaining and len(used) < 65:
                        first, last = addrs[0], addrs[-1]
                        if first[0] == last[0]:
                            coord = first[1] + (":" + last[1] if first != last else "")
                            used[f"{first[0]}!{coord}"] = None
                    return values if ":" in ref else values[0]

                value = FormulaParser(value, lookup).result()
                if self.inputs is not None and used and len(used) <= min(self.remaining, 64):
                    self.inputs[key] = list(used)
                    self.remaining -= len(used)
            finally:
                self.visiting.discard(key)
        self.cache[key] = value
        return value
