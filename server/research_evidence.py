"""Bind references to fetched evidence and locate literal overlaps, without another model call.

The review is a reading aid. It does not infer that text entails a claim. Only counts
are persisted in message metadata. Sentence and excerpt pairs are rebuilt on demand.
"""

from __future__ import annotations

import re
from collections.abc import Iterator
from dataclasses import dataclass, field

from .knowledge_index import STOP

CITATION = re.compile(r"\[([1-9]\d?)\]\(#source-\1\)")
FENCE = re.compile(r"^ {0,3}([~]{3,}|[\x60]{3,})")
CODE = re.compile(r"(?<!\x60)(\x60{1,3})(?!\x60)[^\n]{1,8192}?(?<!\x60)\1(?!\x60)")
# Bounds and non-overlapping alternatives matter for untrusted model output.
TOKEN = re.compile(
    r"(?P<link>!?\[(?P<label>[^\[\]\n]{0,512})\]\((?P<target>(?:[^()\s]|\([^()\n]{0,180}\)){1,3072})\))"
    r"|(?P<url>https?://[^\s<>\"'\]\x60|]+)"
    r"|(?<!\\)\[(?:(?:quellen?|sources?|refs?)[ \t]+)?(?P<group>[ \t]*[0-9][0-9 \t,;–—-]{0,66})\]",
    re.IGNORECASE,
)
LIMIT = 160
TEXT_LIMIT = 180_000
COMMON = (
    "laut etwa sowie rund angaben berichtet wurden wird dieser jedoch bereits dort beträgt "
    "sagt liegt nach mehr könnte ihrer durch this also their from says there been with into than said "
    "have will about according figure roughly percent prozent euro"
)
STOPWORDS = STOP | frozenset(COMMON.split())
NUMERIC = re.compile(
    r"(?<!\w)(?:(?P<prefix>eur(?:o)?|usd|chf|[$€])[ \t\u00a0]*)?"
    r"(?P<amount>[+\-−]?(?:[0-9]{1,3}(?:['’][0-9]{3}){1,4}|[0-9]{1,16})"
    r"(?:[.,][0-9]{1,10}){0,3})(?![0-9])"
    r"(?:[ \t\u00a0]*(?P<unit>%|€|\$|(?:prozent(?:punkt(?:en?)?)?|percent|percentage points?|"
    r"eur(?:o)?|usd|chf|km|cm|kg|mw|kw|mwh|kwh|tagen?|days?)\b))?",
    re.IGNORECASE,
)
UNITS = {
    "prozent": "%",
    "percent": "%",
    "prozentpunkt": "pp",
    "prozentpunkte": "pp",
    "prozentpunkten": "pp",
    "percentage point": "pp",
    "percentage points": "pp",
    "eur": "€",
    "euro": "€",
    "usd": "$",
    "tage": "days",
    "tagen": "days",
    "day": "days",
}
PUNCT = re.compile(r"[.?!…]+[”’“»\"')]*\s+|\s+…\s+")
PREFIX = re.compile(r"^(?:(?:\s*(?:>|[-+*#]+|\d{1,5}[.)]))\s+)+")
WORD = re.compile(r"[^\W\d_]{3,}")


def lines(text: str) -> Iterator[tuple[str, bool]]:
    """Do not turn examples, code fences or array indexes into source links."""
    fence = None
    for line in text.splitlines(keepends=True):
        match = FENCE.match(line)
        if fence:
            if (
                match
                and match[1][0] == fence[0]
                and len(match[1]) >= len(fence)
                and not line[match.end() :].strip()
            ):
                fence = None
            yield line, False
        elif match:
            fence = match[1]
            yield line, False
        else:
            yield line, True


def prose(line: str) -> Iterator[tuple[str, bool]]:
    start = 0
    for hit in CODE.finditer(line):
        yield line[start : hit.start()], True
        yield hit[0], False
        start = hit.end()
    yield line[start:], True


def _numbers(group, count):
    selected = []
    for token in re.split("[,;]", group):
        parts = re.split("[–—-]", token.strip())
        if len(parts) > 2 or not all(v.strip().isdigit() for v in parts):
            return []
        a, b = int(parts[0]), int(parts[-1])
        if not 1 <= a <= b <= count:
            return []
        selected.extend(range(a, b + 1))
    return list(dict.fromkeys(selected))


@dataclass
class Citations:
    count: int
    urls: dict[str, int]
    found: set[int] = field(default_factory=set)
    invalid: bool = False
    remaining: int = 4096

    def replace(self, hit):
        label = tail = ""
        if hit["link"]:
            target = hit["target"]
            raw = hit["label"].strip()
            internal = re.fullmatch(r"#source-([1-9]\d?)", target)
            index = int(internal[1]) if internal else self.urls.get(target)
            # Do not let a label impersonate a different source or retain an unreviewed URL.
            if raw.isdigit() and (len(raw) > 2 or not raw.isascii() or int(raw) != index):
                index = None
            elif raw and not raw.isdigit() and not re.search(r"(?i)https?://", raw):
                label = raw + " "
            numbers = [index] if index and index <= self.count else []
        elif hit["url"]:
            raw = hit["url"]
            target = raw.rstrip(".,;:!?")
            excess = min(len(target) - len(target.rstrip(")")), target.count(")") - target.count("("))
            if excess > 0:
                target = target[:-excess]
            tail = raw[len(target) :]
            numbers = [self.urls[target]] if target in self.urls else []
        else:
            numbers = _numbers(hit["group"], self.count)
        if not numbers or len(numbers) > self.remaining:
            self.invalid = True
            return label + ("(Beleg fehlt)" if hit["group"] else "(unbestätigter Link entfernt)") + tail
        self.remaining -= len(numbers)
        self.found.update(numbers)
        return label + " ".join(f"[{n}](#source-{n})" for n in numbers) + tail


def check_citations(text, extra):
    """No model-supplied link destinations survive in active references."""
    sources = extra["sources"]
    urls = {x["url"]: i for i, x in enumerate(sources, 1) if x.get("url")}
    state = Citations(len(sources), urls)
    output = []
    for line, active in lines(text):
        if not active or not ("[" in line or "http" in line.lower()):
            output.append(line)
            continue
        for part, enabled in prose(line):
            output.append(TOKEN.sub(state.replace, part) if enabled else part)
    result = "".join(output)
    counts = review(result, sources)["counts"]
    incomplete = any(not excerpt(sources[n - 1]) for n in state.found)
    extra["uncited"] = bool(state.invalid or not state.found or counts["unlinked"] or incomplete)
    extra["citations"] = sorted(state.found)
    extra["citationReview"] = counts
    return result


def _values(text):
    """Literal amounts including common unit synonyms. No conversion, arithmetic or tolerances."""
    result = {}
    for hit in NUMERIC.finditer(text):
        if len(result) >= 48:
            break
        units = [v.lower() for v in (hit["prefix"], hit["unit"]) if v]
        unit = "/".join(dict.fromkeys(UNITS.get(v, v) for v in units))
        amount = hit["amount"].replace("−", "-").replace("'", "").replace("’", "").lstrip("+")
        if "." in amount and "," in amount:
            group = "," if amount.rfind(".") > amount.rfind(",") else "."
            amount = amount.replace(group, "")
        elif len(re.findall("[.,]", amount)) > 1:
            # Dates and release versions are kept literal.
            result[(amount, unit)] = hit[0]
            continue
        amount = amount.replace(",", ".")
        if "." in amount and len(amount.rpartition(".")[2]) != 3:
            amount = amount.rstrip("0").rstrip(".")
        result[(amount, unit)] = hit[0]
    return result


def _words(text):
    return {w for w in WORD.findall(text.casefold()) if w not in STOPWORDS}


def _sentences(text):
    """Split at sentence punctuation, keeping trailing [n] markers with their sentence."""
    start = 0
    for hit in PUNCT.finditer(text):
        if hit.start() < start:
            continue
        boundary = hit.end()
        if hit[0].startswith(".") and re.search(
            r"(?i)(?:\b[A-Z]|\b(?:ca|dr|prof|bzw|inkl|vs|e\.g|i\.e|nr|rd|mio|mrd|mr|mrs|ms))$",
            text[max(0, hit.start() - 6) : hit.start()],
        ):
            continue
        if (
            hit[0].startswith(".")
            and re.search(r"\b\d{1,2}$", text[max(0, hit.start() - 3) : hit.start()])
            and re.match(
                r"(?i)(?:januar|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember)\b",
                text[boundary : boundary + 12],
            )
        ):
            continue
        # A supplied number can follow the period instead of preceding it.
        while ref := CITATION.match(text, boundary):
            boundary = ref.end()
            while boundary < len(text) and text[boundary] in " \t,;":
                boundary += 1
        yield start, boundary
        start = boundary
    if start < len(text):
        yield start, len(text)


def excerpt(source):
    """A title or link alone does not provide evidence for an answer."""
    text = source.get("text")
    return text if isinstance(text, str) and text.strip() else ""


def _source_parts(source):
    text = excerpt(source)
    parts = []
    for a, b in _sentences(text):
        part = text[a:b].strip()
        if part:
            start = a + len(text[a:b]) - len(text[a:b].lstrip())
            parts.append((start, start + len(part), _words(part), _values(part)))
    return parts


def _matches(amounts, values):
    return {
        (number, unit)
        for number, unit in amounts
        if (number, unit) in values or (not unit and any(n == number for n, _ in values))
    }


def _row(text, refs, occurrences, sources, lookup):
    body = CITATION.sub("", text)
    body = re.sub(r"\s+([.!?,;])", r"\1", body).strip(" |")
    body = re.sub(r"\s+", " ", PREFIX.sub("", body)).replace("**", "").strip()
    if not refs and (
        not body
        or body.endswith(("?", ":"))
        or text.lstrip().startswith("#")
        or len(WORD.findall(body)) < 2
        and not (_values(body) and WORD.search(body))
    ):
        return
    if not body or not any(c.isalnum() for c in body):
        return
    values = _values(body)
    words = _words(body)
    seen, highlights = set(), []
    for n in refs:
        top = 0
        span = None
        for start, end, terms, amounts in lookup[n - 1]:
            matches = _matches(values, amounts)
            seen.update(matches)
            score = 5 * len(matches) + min(6, len(terms & words))
            if score > top:
                top, span = score, [start, end]
        if span:
            # Positions refer to code points in the actual transmitted excerpt.
            highlights.append({"number": n, "span": span})
    kinds = {sources[n - 1].get("kind") for n in refs}
    return {
        "text": body[:640] + ("…" if len(body) > 640 else ""),
        **({"truncated": True} if len(body) > 640 else {}),
        "refs": refs,
        "occurrences": occurrences,
        "highlights": highlights,
        "missing": [display for key, display in values.items() if key not in seen][:8] if refs else [],
        "excerptOnly": kinds == {"snippet"},
        "opinionOnly": kinds == {"social"},
    }


def review(text: str, sources: list[dict]) -> dict:
    """Bounded, local and reproducible. The excerpt is the exact input to the model."""
    rows = []
    occurrence = 0
    lookup = [_source_parts(s) for s in sources]
    limited = len(text) > TEXT_LIMIT
    parts = list(lines(text[:TEXT_LIMIT]))
    for idx, (raw, active) in enumerate(parts):
        if len(rows) >= LIMIT or idx >= 5000:
            limited = True
            break
        if not active or not raw.strip():
            continue
        if len(raw.strip()) > 8192:
            limited = True
            break
        # Preserve offsets in the normalized line. Inline code cannot supply evidence.
        line = CODE.sub(lambda hit: " " * len(hit[0]), raw).strip()
        if not line:
            continue
        table = line.count("|") >= 2
        if (
            table
            and idx + 1 < len(parts)
            and re.fullmatch(r"[ \t|:-]+", parts[idx + 1][0].strip())
            and not CITATION.search(line)
        ):
            continue
        spans = [(0, len(line))] if table else _sentences(line)
        for a, b in spans:
            if len(rows) >= LIMIT:
                limited = True
                break
            sentence = line[a:b].strip()
            refs = []
            occurrences = []
            for cite in CITATION.finditer(sentence):
                number = int(cite[1])
                if number <= len(sources):
                    if number not in refs:
                        refs.append(number)
                    occurrences.append(occurrence)
                    occurrence += 1
            if row := _row(sentence, refs, occurrences, sources, lookup):
                rows.append(row)
    counts = {
        "total": len(rows),
        "unlinked": sum(not row["refs"] for row in rows),
        "numbers": sum(bool(row["missing"]) for row in rows),
        "snippet": sum(row["excerptOnly"] for row in rows),
        "opinion": sum(row["opinionOnly"] for row in rows),
        "limited": limited,
    }
    return {"rows": rows, "counts": counts}
