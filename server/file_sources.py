"""Text-only draft excerpts and source lists for chat-generated documents."""

import csv
import re

from fastapi import HTTPException

from .office_generation import DEFAULT, UNSAFE, Block, _parse

_REFERENCE = re.compile(r"\[(\d+)\]\(#source-\1\)")


def preview(text: str, ext: str) -> dict:
    """Parse only completed lines; no Office conversion, links or new stored copies."""
    if ext not in DEFAULT:
        return {}
    sample = text[:8192].rpartition("\n")[0]
    if not sample.strip():
        return {}
    try:
        title, blocks = _parse(ext, _REFERENCE.sub(r"[\1]", sample))
    except (HTTPException, csv.Error, ValueError):
        return {}
    excerpt = {}
    if title != DEFAULT[ext]:
        excerpt["title"] = title[:100]
    lines = []
    for block in blocks:
        if block.rows and "rows" not in excerpt:
            excerpt["rows"] = [[v[:60] for v in row[:5]] for row in block.rows[:6]]
        if block.kind not in ("code", "break") and block.text and len(lines) < 4:
            lines.append(block.text[:150])
    if lines:
        excerpt["lines"] = lines
    return excerpt


def for_export(ext: str, text: str, meta: dict) -> tuple[str, list[Block]]:
    """Append actual search results as data blocks, never as model-authored Markdown."""
    if not meta.get("sources"):
        return text, []
    rows = [["Nr.", "Quelle", "Adresse"]]
    for n, source in enumerate(meta["sources"], 1):
        # Search validates public URLs before retrieval. Keep text inert, including in Excel.
        title = source.get("title") or source["origin"]
        title = " ".join(UNSAFE.sub(" ", title).split())[:145]
        rows.append([f"[{n}]", title, source.get("url") or "Interner Auszug"])
    blocks = [Block("heading", "Quellen")]
    if ext == "xlsx":
        blocks.append(Block("table", rows=rows))
    else:
        blocks.extend(Block("bullet", f"{n} {name} · {url}") for n, name, url in rows[1:])
    if meta.get("uncited"):
        warning = "Quellenangaben unvollständig. Einzelne Aussagen vor der Verwendung prüfen."
        if ext == "xlsx":
            rows.append(["", "Hinweis", warning])
        else:
            blocks.append(Block("body", warning))
    return _REFERENCE.sub(r"[\1]", text), blocks
