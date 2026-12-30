"""Exact German and English number words for reviewed numeric thresholds."""

import re
from decimal import Decimal
from functools import cache


@cache
def _names(german):
    # Precompute complete words, so unrecognized syllables cannot silently
    # shorten a threshold. Accept both compounds and separated STT tokens.
    if german:
        small = (
            "null",
            "eins",
            "zwei",
            "drei",
            "vier",
            "fünf",
            "sechs",
            "sieben",
            "acht",
            "neun",
            "zehn",
            "elf",
            "zwölf",
            "dreizehn",
            "vierzehn",
            "fünfzehn",
            "sechzehn",
            "siebzehn",
            "achtzehn",
            "neunzehn",
        )
        tens = ("zwanzig", "dreißig", "vierzig", "fünfzig", "sechzig", "siebzig", "achtzig", "neunzig")
    else:
        small = (
            "zero",
            "one",
            "two",
            "three",
            "four",
            "five",
            "six",
            "seven",
            "eight",
            "nine",
            "ten",
            "eleven",
            "twelve",
            "thirteen",
            "fourteen",
            "fifteen",
            "sixteen",
            "seventeen",
            "eighteen",
            "nineteen",
        )
        tens = ("twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety")
    prefix = ("", "ein" if german else "one", *small[2:10])
    units = list(small)
    for ten in tens:
        units.append(ten)
        units.extend(word + "und" + ten if german else ten + word for word in prefix[1:])
    names = {word.casefold(): n for n, word in enumerate(units)}
    for digit in range(1, 10):
        start = prefix[digit] + ("hundert" if german else "hundred")
        for rest, word in enumerate(units):
            names[(start + (word if rest else "")).casefold()] = digit * 100 + rest
    return names


def spoken_amount(raw, german):
    if not raw or len(raw) > 100 or raw.startswith("-") or raw.endswith("-"):
        return None
    names = _names(german)
    pieces = re.split(r"\s+(?:komma|point)\s+", raw.casefold())
    if len(pieces) > 2:
        return None

    def compact(value):
        return re.sub(r"[\s-]", "", value)

    whole = compact(pieces[0])
    if german and whole.startswith("hundert"):
        whole = "ein" + whole
    if not german:
        whole = whole.replace("hundredand", "hundred")
    if whole not in names:
        return None
    result = str(names[whole])
    if len(pieces) == 2:
        fraction = pieces[1].split()
        if len(fraction) == 2 and all(names.get(word, 10) < 10 for word in fraction):
            digits = "".join(str(names[word]) for word in fraction)
        else:
            amount = names.get(compact(pieces[1]))
            if amount is None or amount >= 100:
                return None
            digits = str(amount)
        result += "." + digits
    return Decimal(result)
