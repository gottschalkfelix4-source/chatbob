"""Version-bound lexical search over authorized, server-extracted document anchors."""

from __future__ import annotations

import math
import re
import zlib
from collections import defaultdict

from fastapi import HTTPException

from .db import check, decode, digest, encode, now
from .policy import require

VERSION = "source-sections-1"
MAX_CACHE = 48 * 1024 * 1024
SHEET = re.compile(r"^(.+)!([A-Z]+)(\d+)$")
TABLE = re.compile(r"^(T\d+)\.R(\d+)C(\d+)\.P\d+$")
TITLE = re.compile(r"^(?:heading|überschrift)\s*(\d)?", re.IGNORECASE)
MARKDOWN = re.compile(r"^(#{1,6})\s+(.+)")
WORD = re.compile(r"[\w]+", re.UNICODE)


def tokens(value):
    return {t[:100] for t in WORD.findall(value.casefold()) if t}


def window(value, size=1200):
    """Prefer paragraph, sentence and word boundaries with a small overlap."""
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
        yield text[offset:end].strip()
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
        for n, chunk in enumerate(window(text)):
            part = {"anchor": key, "text": chunk}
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


def ranked(index, query, selection="", include_all=False):
    """Return scores and stable passage numbers, favouring exact terms and phrases."""
    parts, positions = index["parts"], index["positions"]
    asked = sorted(tokens(query), key=lambda t: (-len(t), t))[:60]
    scores = defaultdict(float)
    total = 0.0
    longest = max(len(parts), 1)
    for term in asked:
        matches = positions.get(term, [])
        weight = math.log1p(longest / (1 + len(matches)))
        total += weight
        for idx in matches:
            scores[idx] += weight
    if not scores:
        stems = [word for word in asked if len(word) >= 4][:8]
        if stems:
            for word, rows in positions.items():
                if any(term in word for term in stems):
                    for idx in rows:
                        scores[idx] = max(scores[idx], 0.25)
            total = 1.0
    phrase = query.casefold().strip()
    if selection:
        for i, part in enumerate(parts):
            if part["anchor"] == selection:
                scores[i] += max(total, 1) * 2
    if include_all:
        for i in range(len(parts)):
            scores.setdefault(i, 0.0)
    out = []
    for i, weight in scores.items():
        score = weight / (total or 1)
        if phrase and phrase in parts[i]["text"].casefold():
            score += 0.24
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
        if f["expires"] or col["project"] and col["project"] != f["project"]:
            continue
        yield f, ref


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
        chosen.append((score, {"id": f["id"], "rev": f["rev"], "anchor": anchor}))
    check(chosen, "Keine freigegebenen, lesbaren Quellen in dieser Sammlung", 422)
    chosen.sort(key=lambda pair: -pair[0])
    return [ref for score, ref in chosen[:8] if score > 0 or not chosen[0][0]]


def passages(c, p, f, base, anchors, query, selection="", limit=8, budget=9000):
    require(c, p, f["id"], "file", "use")
    index = local_index(c, p, f, base, anchors)
    hits = ranked(index, query, selection)
    chosen = []
    for _, i in (hits or [(0, i) for i in range(min(limit, len(index["parts"])))])[:limit]:
        part = index["parts"][i]
        remaining = budget - len(part.get("section", "")) - len(part["anchor"]) - 40
        if remaining < 30:
            break
        item = {**part, "text": part["text"][:remaining]}
        chosen.append(item)
        budget -= len(encode(item))
    return chosen
