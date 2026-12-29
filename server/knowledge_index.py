"""Version-bound lexical search over authorized, server-extracted document anchors."""

from __future__ import annotations

import math
import re
import unicodedata
import zlib
from collections import defaultdict

from fastapi import HTTPException

from .db import check, decode, digest, encode, now
from .policy import allowed, require

VERSION = "source-sections-2"
MAX_CACHE = 48 * 1024 * 1024
SHEET = re.compile(r"^(.+)!([A-Z]+)(\d+)$")
TABLE = re.compile(r"^(T\d+)\.R(\d+)C(\d+)\.P\d+$")
TITLE = re.compile(r"^(?:heading|überschrift)\s*(\d)?", re.IGNORECASE)
MARKDOWN = re.compile(r"^(#{1,6})\s+(.+)")
WORD = re.compile(r"[\w]+", re.UNICODE)
FILLER_WORDS = """aber als am an auf aus bei bis bitte das dass dem den der des die diese dieser dieses du ein eine
    einem einen einer er es für gibt hat haben ich im in ist kann kannst laut mit mir nach sind so und
    oder über um vom von vor war was welche welchem welchen welcher welches wie wird wo zu zum zur
    a an and are as at by do does for from how i in is it of on or please the to what where which with
    would you"""
STOP = frozenset(FILLER_WORDS.split())
UMLAUTS = str.maketrans({"ä": "ae", "ö": "oe", "ü": "ue"})


def tokens(value):
    return {t[:100] for t in WORD.findall(value.casefold()) if t}


def window(value, size=1200):
    for text, _, _ in located_windows(value, size):
        yield text


def located_windows(value, size=1200):
    """Prefer paragraph, sentence and word boundaries with a small overlap."""
    origin = len(value) - len(value.lstrip())
    text = value.strip()
    offset = 0
    while offset < len(text):
        end = min(offset + size, len(text))
        if end < len(text):
            for token in ("\n\n", "\n", ". ", " "):
                cut = text.rfind(token, offset + size // 2, end)
                if cut >= 0:
                    end = cut + len(token)
                    break
        item = text[offset:end]
        start = origin + offset + len(item) - len(item.lstrip())
        part = item.strip()
        if part:
            yield part, start, start + len(part)
        if end == len(text):
            break
        overlap = text.find(" ", end - 96, end - 50)
        offset = overlap + 1 if overlap >= 0 else end


def table_cell(anchor):
    if match := SHEET.match(anchor):
        return match[1], int(match[3]), match[2]
    if match := TABLE.match(anchor):
        return match[1], int(match[2]), match[3]
    return None


def sections(anchors, headers=True):
    """Attach the surrounding heading path and row/column labels to each hit."""
    headings = {}
    labels = {}
    row_names = {}
    title_rows = {}
    widths = defaultdict(int)
    for entry in anchors:
        found = table_cell(entry["anchor"])
        if not found:
            continue
        sheet, row, col = found
        raw = entry.get("raw")
        label = str(raw if raw is not None else entry["text"]).strip()[:130]
        if not label:
            continue
        if col in ("A", "1"):
            row_names[sheet, row] = label
        if headers and row <= 12:
            labels.setdefault((sheet, row, col), label)
            widths[sheet, row] += 1
    for (sheet, row), count in sorted(widths.items()):
        if count > 1:
            title_rows.setdefault(sheet, row)
    for entry in anchors:
        key = entry["anchor"]
        text = entry["text"].strip()
        if not text:
            continue
        found = table_cell(key)
        prefix = []
        level = None
        heading = text
        if not found and len(text) <= 180:
            style = TITLE.match(entry.get("style", ""))
            md = MARKDOWN.match(text)
            if style:
                level = int(style[1] or "1")
            elif md:
                level = len(md[1])
                heading = md[2]
            elif text.endswith(":") or (len(text) < 70 and text.isupper() and len(text) > 3):
                level = 2
        if level is not None:
            headings = {k: v for k, v in headings.items() if k < level}
            headings[level] = heading[:140]
        path = " / ".join(t for t in headings.values() if t != heading)
        if path:
            prefix.append(path[-255:])
        if found:
            sheet, row, col = found
            first = title_rows.get(sheet)
            caption = labels.get((sheet, first, col))
            name = row_names.get((sheet, row))
            if first and first < row and caption:
                prefix.append("Kopf · " + caption)
            if name and col not in ("A", "1"):
                prefix.append("Zeile · " + name)
        context = " | ".join(prefix)[:420]
        for n, (chunk, start, stop) in enumerate(located_windows(entry["text"])):
            part = {"anchor": key, "text": chunk}
            if (
                len(text) > 1200
                and entry.get("raw") == entry["text"]
                and re.fullmatch(r"L\d+|P\d+|(?:header|footer)\d+\.P\d+|T\d+\.R\d+C\d+\.P\d+", key)
            ):
                part["location"] = f"{key} · {start + 1}–{stop}"
            if context:
                part["section"] = context
            if n:
                part["segment"] = n + 1
            if entry.get("ocr"):
                part["ocr"] = True
            yield part


def content(part):
    return (part["section"] + "\n" if part.get("section") else "") + part["text"]


def fingerprint(row):
    return digest(VERSION + "\n" + row["anchors"])


def load_cache(c, p, fid, rev, kind, token, profile=""):
    row = c.one(
        """SELECT * FROM knowledge_index WHERE owner=? AND file=? AND rev=? AND kind=?
        AND fingerprint=? AND profile=?""",
        p.id,
        fid,
        rev,
        kind,
        token,
        profile,
    )
    if not row:
        return None
    try:
        stream = zlib.decompressobj()
        body = stream.decompress(row["data"], MAX_CACHE + 1)
        if len(body) <= MAX_CACHE and stream.eof:
            return decode(body)
    except (zlib.error, UnicodeError, ValueError, TypeError, RecursionError):
        return None
    return None


def compressed(data):
    raw = encode(data).encode()
    check(len(raw) <= MAX_CACHE, "Index zu groß · kleinere Datei oder eingeschränkte Suche wählen", 413)
    return zlib.compress(raw, 3)


def store_cache(c, p, fid, rev, kind, token, profile, count, blob):
    c.run(
        """INSERT OR REPLACE INTO knowledge_index
        (owner,file,rev,kind,fingerprint,profile,created,count,data) VALUES(?,?,?,?,?,?,?,?,?)""",
        p.id,
        fid,
        rev,
        kind,
        token,
        profile,
        now(),
        count,
        blob,
    )


def build_index(f, anchors):
    check(len(anchors) <= 120000, "Zu viele Fundstellen · kleinere Quelle auswählen", 413)
    parts = list(sections(anchors, f["meta"].get("options", {}).get("headers", True)))
    positions = defaultdict(list)
    for i, part in enumerate(parts):
        for word in sorted(tokens(content(part))):
            positions[word].append(i)
        check(len(positions) <= 250000, "Zu viele unterschiedliche Begriffe · Teildokument wählen", 413)
    return {"parts": parts, "positions": positions}


def local_index(c, p, f, rev, anchors=None, token=None):
    if token is None:
        row = c.one("SELECT anchors FROM versions WHERE object=? AND rev=?", f["id"], rev)
        check(row, "Dateiversion nicht verfügbar", 404)
        token = fingerprint(row)
        if anchors is None:
            anchors = decode(row["anchors"])
    cached = load_cache(c, p, f["id"], rev, "lexical", token)
    return cached if cached else build_index(f, anchors or [])


def _fold(word):
    return unicodedata.normalize("NFC", word).translate(UMLAUTS)


def _words(query, mode):
    asked = tokens(unicodedata.normalize("NFC", query))
    if mode == "any":
        asked = asked - STOP or asked
    return sorted(asked, key=lambda t: (-len(t), t))


def _postings(positions, asked):
    """Look up literal tokens first, then a bounded number of German compound variants."""
    alternatives = {term: _fold(term) for term in asked if len(term) >= 4 and term.isalpha()}
    # Exact hits should also match a compound in a second passage, e.g. 'Frist' /
    # 'Lieferfrist'. Limit the vocabulary walk for long prompts and large tables.
    fuzzy = list(alternatives.items())[:8]
    matches = {term: {} for term, _ in fuzzy}
    if fuzzy:
        for word, rows in positions.items():
            if len(word) < 3 or not word.isalpha():
                continue
            folded = _fold(word)
            for term, spelling in fuzzy:
                if term == word:
                    continue
                if spelling == folded:
                    credit = 0.96
                elif spelling in folded:
                    credit = 0.63
                elif (
                    len(folded) >= 4
                    and spelling.startswith(folded)
                    and spelling[len(folded) :] in ("e", "en", "n", "s", "er", "es")
                ):
                    credit = 0.72
                else:
                    continue
                alt = matches[term]
                for i in rows:
                    alt[i] = max(alt.get(i, 0), credit)
    for term in asked:
        found = matches.pop(term, {})
        for i in positions.get(term, ()):
            found[i] = 1.0
        yield found


def _phrase(text):
    return " ".join(unicodedata.normalize("NFC", text).casefold().split())


def ranked(index, query, selection="", include_all=False, *, mode="any"):
    """Return stable passage numbers. Strict modes remain filters with optional services."""
    parts, positions = index["parts"], index["positions"]
    asked = _words(query, mode)
    if mode == "all":
        check(asked and len(asked) <= 60, "Zwischen 1 und 60 Suchbegriffe eingeben", 422)
    asked = asked[:60]
    scores = defaultdict(float)
    occurrences = defaultdict(int)
    total = 0.0
    longest = max(len(parts), 1)
    for matches in _postings(positions, asked):
        weight = math.log1p(longest / (1 + len(matches)))
        total += weight
        for idx, credit in matches.items():
            scores[idx] += weight * credit
            if mode == "all":
                occurrences[idx] += 1
    phrase = _phrase(query)
    if selection:
        for i, part in enumerate(parts):
            if part["anchor"] == selection or part.get("location") == selection:
                scores[i] += max(total, 1) * 2
    if (include_all and mode == "any") or mode == "phrase":
        for i in range(len(parts)):
            scores.setdefault(i, 0.0)
    if mode == "phrase":
        literal = re.compile(
            (r"(?<!\w)" if phrase and phrase[0].isalnum() else "")
            + re.escape(phrase)
            + (r"(?!\w)" if phrase and phrase[-1].isalnum() else "")
        )
    out = []
    for i, weight in scores.items():
        if mode == "all" and occurrences[i] != len(asked):
            continue
        if mode == "phrase":
            part = parts[i]
            if not any(literal.search(_phrase(text)) for text in (part["text"], part.get("section", ""))):
                continue
        score = weight / (total or 1)
        if phrase and phrase in _phrase(parts[i]["text"]):
            score += 0.24
        elif mode == "phrase":
            score += 0.12
        out.append((min(score, 3.0), i))
    return sorted(out, key=lambda item: (-item[0], item[1]))


def members(c, p, col):
    p.need("knowledge")
    seen = set()
    for ref in col["meta"].get("files", []):
        if ref["id"] in seen:
            continue
        seen.add(ref["id"])
        try:
            f = require(c, p, ref["id"], "file", "use")
        except HTTPException as e:
            if e.status_code not in (403, 404):
                raise
            continue
        if f["expires"] or (col["project"] and col["project"] != f["project"]) or not allowed(c, p, f):
            continue
        yield f, ref


def visible_collection(c, p, obj):
    """Return a response copy. Raw references, including anchors, are private to authorized readers."""
    if obj["kind"] != "collection" or "files" not in obj["meta"]:
        return obj
    files = []
    if "knowledge" in p.rights and allowed(c, p, obj, "use"):
        files = [ref for _, ref in members(c, p, obj)]
    return {**obj, "meta": {**obj["meta"], "files": files}}


def update_collection(c, p, obj, meta, *, restore=False):
    """Avoid losing inaccessible members during an edit based on a filtered response."""
    p.need("knowledge")
    original = obj["meta"].get("files", [])
    visible = visible_collection(c, p, obj)["meta"].get("files", [])
    proposed = meta.get("files", [])
    if not restore and proposed == original:
        return meta
    if restore:
        source = {**obj, "meta": meta}
        accessible = visible_collection(c, p, source)["meta"].get("files", [])
        check(
            visible == original and accessible == proposed,
            "Wiederherstellung nicht möglich · Zugriffsrechte der Quellen prüfen",
            409,
        )
        return meta
    check(allowed(c, p, obj, "use"), "Zum Ändern der Quellen wird das Nutzungsrecht benötigt")
    if visible == original:
        return meta
    # Metadata-only edits from the UI resend the displayed list.
    if proposed == visible:
        return {**meta, "files": original}
    known = {ref["id"] for ref in visible}
    merged = proposed + [ref for ref in original if ref["id"] not in known]
    check(len(merged) <= 25, "Auswahl zu groß · weniger Quellen wählen", 422)
    return {**meta, "files": merged}


def collection_refs(c, p, col, query):
    """Chat always uses confirmed current revisions. Historical retrieval is explicit."""
    collection = require(c, p, col["id"], "collection", "use")
    chosen = []
    for f, ref in members(c, p, collection):
        index = local_index(c, p, f, f["rev"])
        if not index["parts"]:
            continue
        preferred = ref.get("anchor", "") if ref.get("rev") in (None, f["rev"]) else ""
        hits = ranked(index, query, preferred)
        score = hits[0][0] if hits else 0
        anchor = index["parts"][hits[0][1]]["anchor"] if hits else ""
        chosen.append((score, {"id": f["id"], "rev": f["rev"], "anchor": anchor, "retrieved": True}))
    check(chosen, "Keine freigegebenen, lesbaren Quellen in dieser Sammlung", 422)
    chosen.sort(key=lambda pair: -pair[0])
    return [ref for score, ref in chosen[:8] if score > 0 or not chosen[0][0]]


def _focused(part, terms, size):
    """Keep the matching words, including when a shared context budget cuts the last sentence."""
    text = part["text"]
    if len(text) <= size:
        return part
    offset = 0
    if terms:
        hits = []
        needles = {_fold(term) for term in terms}
        for match in WORD.finditer(text):
            token = _fold(match[0].casefold())
            if token in needles or any(len(term) >= 4 and term in token for term in needles):
                hits.append((match.start(), token))
        # Prefer passages covering several different terms rather than repeated headers.
        if hits:
            length = max(1, size * 3 // 4)
            left = 0
            counts = defaultdict(int)
            best = 0
            for position, token in hits:
                counts[token] += 1
                while hits[left][0] < position - length:
                    old = hits[left][1]
                    counts[old] -= 1
                    if not counts[old]:
                        del counts[old]
                    left += 1
                if len(counts) > best:
                    best = len(counts)
                    offset = max(0, min(len(text) - size, hits[left][0] - size // 8))
    return excerpt(part, offset, size)


def excerpt(part, offset, size):
    item = {**part, "text": part["text"][offset : offset + size]}
    if item.get("location"):
        start = _first(part) + offset
        item["location"] = f"{part['anchor']} · {start}–{start + len(item['text']) - 1}"
    return item


def passages(c, p, f, base, anchors, query, selection="", limit=8, budget=9000, *, positions=None):
    require(c, p, f["id"], "file", "use")
    index = local_index(c, p, f, base, anchors)
    hits = ranked(index, query, selection)
    chosen = []
    terms = _words(query, "any")[:60]
    for _, i in (hits or [(0, i) for i in range(min(limit, len(index["parts"])))])[:limit]:
        part = index["parts"][i]
        remaining = budget - len(encode({**part, "text": ""})) - 8
        if remaining < 30:
            break
        item = _focused(part, terms, remaining)
        while len(encode(item)) > budget and remaining > 30:
            remaining = max(30, remaining * 3 // 4)
            item = _focused(part, terms, remaining)
        if len(encode(item)) > budget:
            break
        chosen.append(item)
        if positions is not None:
            if part.get("location"):
                offset = _first(item) - _first(part)
            else:
                # In a repeated, identical stretch the source anchor and excerpt remain the same.
                offset = part["text"].find(item["text"])
            positions.append([i, offset, len(item["text"])])
        budget -= len(encode(item))
    return chosen


def _first(part):
    return int(part["location"].rsplit("–", 1)[0].rsplit(" ", 1)[1])


def passage_stamp(row, chosen):
    """Bind the final cuts, including heading, OCR and locator, to the exact extraction."""
    return digest(fingerprint(row) + "\n" + encode(chosen))
