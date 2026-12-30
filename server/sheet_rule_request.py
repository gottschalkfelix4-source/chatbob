"""Bind a single numeric rule to an explicitly selected XLSX range.

Only the current instruction is inspected. No cell values or arbitrary model
expressions are needed to create or preview a conditional format.
"""

import re
from decimal import Decimal

from .db import check
from .sheet_rules import COLORS, canonical_threshold
from .spoken_amount import spoken_amount

_HELP = "Für bedingte Formatierung einen Bereich markieren und eine einzelne Zahl mit Vergleich nennen."
_INVALID = "Die vorgeschlagene Regel passt nicht zum Auftrag. Die Datei ist unverändert."
_APPEARANCE = re.compile(
    r"\b(?:markier(?:e|en)?|hervorheb\w*|hebe?\b.*\bhervor|(?:ein)?f(?:ä|ae)rb\w*|färbung|"
    r"formatier\w*|highlight\w*|colou?r|format\w*)\b"
)
_COLORS = {
    "grün": "green",
    "gruen": "green",
    "green": "green",
    "blau": "blue",
    "blue": "blue",
    "orange": "orange",
    "rot": "red",
    "red": "red",
}
_OPERATORS = {
    ">=": r"gr(?:ö|oe)sser (?:(?:als )?oder )?gleich|mindestens|ab|at least|greater than or equal to",
    "<=": r"kleiner (?:(?:als )?oder )?gleich|h(?:ö|oe)chstens|maximal|at most|less than or equal to",
    "<>": r"ungleich|not equal to",
    ">": r"(?:ü|ue)ber|gr(?:ö|oe)sser als|mehr als|above|over|greater than|more than",
    "<": r"unter|kleiner als|weniger als|below|under|less than",
    "=": r"gleich|genau|equal to|exactly",
}
_COMPARE = re.compile(
    "|".join(rf"(?P<op{i}>\b(?:{words})\b)" for i, words in enumerate(_OPERATORS.values()))
    + r"|>=|<=|<>|!=|≥|≤|≠|[<>=]"
)
_COLOR = re.compile(r"\b(" + "|".join(_COLORS) + r")\b")
_SYMBOLS = {"≥": ">=", "≤": "<=", "≠": "<>", "!=": "<>"}
_NUMBER = re.compile(r"\s*([+-]?\d+(?:[.,]\d+)*)(?:\s*(%|prozent\b|percent\b|eur(?:o)?\b|€))?(?!\w|[.,]\w)")
_SPOKEN = re.compile(
    r"\s*([\wäöüß -]+?)(?:\s*(%|prozent|percent|euros?|€))?"
    r"(?:\s+(?:in\s+)?(?:" + "|".join(_COLORS) + r"))?(?:\s+hervor)?[ .,!]*$"
)


def _amount(raw, german):
    if match := _NUMBER.match(raw):
        token, unit = match.groups()
        check(len(token) <= 38, _HELP, 422)
        if re.fullmatch(r"[+-]?[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?", token) and (german or "," in token):
            token = token.replace(".", "")
        elif re.fullmatch(r"[+-]?[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?", token) and (
            not german or "." in token
        ):
            token = token.replace(",", "")
        check(re.fullmatch(r"[+-]?\d+(?:[.,]\d+)?", token), _HELP, 422)
        n = Decimal(token.replace(",", "."))
        check(len(n.as_tuple().digits) <= 27, _HELP, 422)
        if unit in ("%", "prozent", "percent"):
            n /= 100
        return canonical_threshold(format(n, "f")), match.end()
    check(len(raw) <= 150, _HELP, 422)
    match = _SPOKEN.fullmatch(raw)
    check(match, _HELP, 422)
    number = spoken_amount(match[1].strip(), german)
    check(number is not None, _HELP, 422)
    if match[2] in ("%", "prozent", "percent"):
        number /= 100
    return canonical_threshold(format(number, "f")), match.end(2 if match[2] else 1)


def condition_request(clean, command, areas, anchor):
    tests = list(_COMPARE.finditer(command))
    # "Mach ein Diagramm über die Ausgaben" is not a request for a rule.
    paint = _APPEARANCE.search(command) or (
        _COLOR.search(command) and re.search(r"\b(?:mach\w*|make)\b", command)
    )
    if not (paint and tests) and not re.search(
        r"\b(?:bedingte\w* formatierung|conditional formatting)\b", command
    ):
        return None
    check(
        len(tests) == 1
        and anchor
        and re.fullmatch(r".+![A-Z]{1,3}[1-9]\d{0,4}(?::[A-Z]{1,3}[1-9]\d{0,4})?", anchor)
        and len(areas) <= 1
        and not re.search(r"!\s*[a-z]+\d", clean)
        and all(":".join(filter(None, area)).upper() == anchor.rpartition("!")[2] for area in areas)
        and not re.search(
            r"\b(?:nicht|kein\w*|ohne|never|don't|not(?! equal to)|delete|remove|lösch\w*|entfern\w*|ersetze?|ändere?|setze?|change|replace|set)\b",
            command,
        ),
        _HELP,
        422,
    )
    test = tests[0]
    comparison = list(_OPERATORS)[test.lastindex - 1] if test.lastindex else _SYMBOLS.get(test[0], test[0])
    german = bool(
        re.search(
            r"\b(?:f(?:ä|ae)rb\w*|rot|grün|gruen|blau|wert\w*|zelle\w*|markier\w*|hervor|bereich|über|ueber|unter|mehr|höchstens|hoechstens|mindestens|als|ab)\b",
            command,
        )
    )
    amount, end = _amount(command[test.end() :], german)
    tail = command[test.end() + end :]
    # Refuse abbreviated magnitudes, currency suffixes and per-mille signs.
    # Ignoring a single "k" could otherwise change the threshold by 1000x.
    check(
        not re.search(
            r"[‰‱]|\b(?:[kmbt]|tsd|mrd|mio|t€|teur|meur|milli?ons?|billions?|thousands?|hundred|hundert|kilo|percentages?|promille)\b",
            tail,
        ),
        _HELP,
        422,
    )
    check(not any(spoken_amount(word, german) is not None for word in re.findall(r"\w+", tail)), _HELP, 422)
    rest = command[: test.start()] + " " + tail
    colors = _COLOR.findall(rest)
    check(
        len(colors) <= 1
        and not re.search(
            r"\d|[%€$£]|\b(?:oder|und|sowie|and|or|zwischen|between|violett|lila|gelb|grau|schwarz|yellow|purple|grey|gray|black|million\w*|milliard\w*|mio|tausend|thousand|komma|point|cent\w*|prozent|percent|euro\w*|dollar\w*)\b",
            rest,
        ),
        _HELP,
        422,
    )
    condition = {"comparison": comparison, "threshold": amount}
    if colors:
        condition["tone"] = _COLORS[colors[0]]
    return {"only": True, "scope": anchor, "condition": condition}


def condition_prompt(design):
    rule = design["condition"]
    palette = rule.get("tone") or "red, orange, green or blue"
    return (
        'Return only JSON {"comparison":"...","threshold":"...","tone":"..."}. '
        f'Create one numeric conditional formatting rule. Use comparison "{rule["comparison"]}", '
        f'threshold "{rule["threshold"]}" (normalized decimal) and tone {palette}. '
        "The server binds the selected cells. Do not output an address, formulas, changes or other fields."
    )


def condition_op(decoded, design):
    expected = design["condition"]
    check(
        isinstance(decoded, dict)
        and set(decoded) == {"comparison", "threshold", "tone"}
        and isinstance(decoded["tone"], str)
        and decoded["tone"] in COLORS
        and decoded["comparison"] == expected["comparison"]
        and decoded["tone"] == expected.get("tone", decoded["tone"])
        and canonical_threshold(decoded["threshold"]) == expected["threshold"],
        _INVALID,
        422,
    )
    return {
        "op": "conditional",
        "target": design["scope"],
        "comparison": expected["comparison"],
        "value": expected["threshold"],
        "tone": decoded["tone"],
    }
