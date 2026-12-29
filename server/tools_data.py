"""Small, opt-in indexes over an owner's unexpired read results.

The index lives in the sealed approval payload, separately from its sealed
result. It contains word positions but no copy of an excerpt. It cannot
outlive that approval and is never part of a backup or a provider request.
"""

from __future__ import annotations

import re
import unicodedata

from pydantic import BaseModel, ConfigDict, Field

from .db import check, encode, ident, now
from .memory import SECRET

WIDTH = 1000
STRIDE = 880
MAX_TERMS = 6000
MAX_POSITIONS = 16000
MAX_INDEX_BYTES = 192 * 1024
SELECTOR = re.compile(r"([a-f0-9]{32})(?:\.([a-f0-9]{16})\.(\d{1,4}))?")


class SourceFilter(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    project: str | None = None
    chat: str | None = None
    temporary: bool = False
    local: bool = False
    query: str = Field(default="", max_length=160)
    inspect: str = Field(default="", max_length=64)


def repeatable(spec, body):
    """No wildcard, recipient, contact/secret-bearing input or inherently private mailbox feeds."""
    if (
        body.temporary
        or spec["protocol"] != "openapi"
        or spec["method"] != "GET"
        or spec["price"] != 0
        or spec["risk"] != "read"
        or spec.get("recipient")
        or spec["source"] in ("email", "calendar")
    ):
        return False
    value = encode(body.args)
    return not (
        len(value) > 4096
        or SECRET.search(value)
        or re.search(
            r"(?i)(?:api.?key|secret|password|passwort|bearer|auth(?:orization)?|token|session|signature|cookie|https?://|\*)",
            value,
        )
    )


def terms(value):
    return set(re.findall(r"\w{2,}", unicodedata.normalize("NFKC", value).casefold()))


def build_index(data):
    text = encode(data)
    lookup = {}
    count = 0
    for part in range(1 + (max(0, len(text) - WIDTH) + STRIDE - 1) // STRIDE):
        for word in sorted(terms(excerpt(text, part))):
            if len(word) > 60:
                continue
            lookup.setdefault(word, []).append(part)
            count += 1
            check(
                len(lookup) <= MAX_TERMS and count <= MAX_POSITIONS,
                "Suchindex zu groß. Abfrage eingrenzen.",
                413,
            )
    check(count, "Keine durchsuchbaren Wörter", 422)
    check(len(encode(lookup).encode()) <= MAX_INDEX_BYTES, "Suchindex zu groß. Abfrage eingrenzen.", 413)
    return {"stamp": ident()[:16], "created": now(), "lookup": lookup}


def match(index, query):
    """Return one deterministic best match; even a matching term cannot expand permissions."""
    words = terms(query)
    check(
        0 < len(words) <= 12 and all(len(w) <= 60 for w in words),
        "1 bis 12 Suchwörter mit 2 bis 60 Zeichen eingeben",
        422,
    )
    sets = [set(index["lookup"].get(w, ())) for w in words]
    return min(set.intersection(*sets), default=None)


def excerpt(text, part):
    start = part * STRIDE
    check(0 <= start < len(text), "Ausschnitt nicht verfügbar", 409)
    return text[start : start + WIDTH]


def split_selection(selector):
    found = SELECTOR.fullmatch(selector)
    check(found, "Ungültige Quellenauswahl", 422)
    return found[1], found[2], int(found[3]) if found[3] else None


def select_part(payload, result, stamp, part):
    if stamp is None:
        return encode(result)[:1200]
    index = payload.get("index")
    check(index and index["stamp"] == stamp, "Suchindex ist nicht mehr verfügbar", 409)
    check(any(part in positions for positions in index["lookup"].values()), "Ungültiger Ausschnitt", 409)
    return excerpt(encode(result), part)
