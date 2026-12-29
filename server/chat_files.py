"""User-requested files. Output formats are selected before contacting the model."""

import re

from fastapi import HTTPException

from .db import check
from .policy import info, make, policy_local, require

_FORMATS = {
    "xlsx": r"xlsx|excel(?:[\s-]?(?:datei|tabelle|mappe|sheet|liste|vorlage|arbeitsmappe))?|arbeitsmappe|spreadsheet|workbook",
    "pptx": r"pptx?|power[\s-]?point(?:[\s-]?(?:datei|präsentation|folien|presentation))?|präsentation|praesentation|foliensatz|folien|presentation|slide deck|slideshow",
    "pdf": r"pdf(?:[\s-]?(?:datei|dokument))?",
    "docx": r"docx|word(?:[\s-]?(?:datei|dokument|vorlage|document))?|textdokument|wordprocessing",
}
_FORMAT = re.compile(
    r"\b(?:" + "|".join(f"(?P<{k}>{v})" for k, v in _FORMATS.items()) + r")\b", re.IGNORECASE
)
_TASK = re.compile(
    r"\b(?:erstell\w*|erzeug\w*|generier\w*|schreib\w*|gestalt\w*|mach(?:e|en)?|bau(?:e|en)?|"
    r"liefer\w*|exportier\w*|speicher\w*|wandel\w*|wandle|verwandle|konvertier\w*|entwirf|gib|"
    r"brauch(?:e)?|möchte|hätte gern|create|generate|write|produce|build|make|export|convert|prepare|design|save|give me)\b",
    re.IGNORECASE,
)
_NO_FILE = re.compile(
    r"\b(?:keine?[nmsr]? (?:neue? )?(?:datei|excel|word|powerpoint|pdf|xlsx|docx|pptx|präsentation)|"
    r"ohne datei|kein download|nur (?:den )?(?:text|code|im chat)|nicht (?:erstellen|speichern|als)|"
    r"do not|don't|no file|text only|wie (?:kann|erstelle|erstellt|mache|schreibe|baue|generiere|exportiere) (?:ich|man|wir)|"
    r"how (?:to|do i|can i)|(?:python|javascript|vba)[ -]?(?:code|skript|script)|"
    r"(?:code|skript|script|makro|macro|anleitung|tutorial|formel|formula|prompt) (?:für|zur|zum|der|das|mit|um|in|to|for))\b",
    re.IGNORECASE,
)


def requested_file(text):
    # Ignore quoted examples, code and URLs. Attachments and model output never trigger writes.
    text = re.sub(
        r"(?s)\x60\x60\x60.*?(?:\x60\x60\x60|$)|\x60[^\x60]*\x60|https?://\S+|(?m:^>.*?$)", " ", text[:4000]
    ).strip()
    if not text or _NO_FILE.search(text):
        return None
    task = _TASK.search(text)
    for candidate in _FORMAT.finditer(text):
        prefix = text[: candidate.start()]
        if re.search(
            r"\b(?:als|as|into|to)\s+(?:(?:an?|ein(?:e[nsrm]?)?)\s+)?\.?$", prefix, re.IGNORECASE
        ) or (task and re.search(r"\bin\s+(?:ein(?:e[nsrm]?)?\s+)?\.?$", prefix, re.IGNORECASE)):
            return candidate.lastgroup
    if re.search(
        r"\b(?:erklär\w*|analysier\w*|fasse|zusammenfassen|lese?|lies|explain|read|summari[sz]e|debug|fix)\b",
        text,
        re.IGNORECASE,
    ):
        return None
    match = _FORMAT.search(text)
    if not match:
        # A document without a specified format defaults to an editable Word file.
        if task and re.search(r"\b(?:ein(?:es)?|neues|a|an) (?:dokument|document)\b", text, re.IGNORECASE):
            return "docx"
        return None
    if (
        task
        or re.search(r"\b(?:download|herunterladen)\b", text, re.IGNORECASE)
        or re.fullmatch(r"(?:bitte|please)\s+(?:eine? |an? )?", text[: match.start()], re.IGNORECASE)
    ):
        return match.lastgroup
    return None


def outline(parsed):
    """Derive the chat summary from the saved document rather than a model claim."""
    if parsed["type"] == "sheet":
        sheets = parsed["sheets"]
        first = sheets[0]
        row = int(re.search(r"\d+", first.get("filter") or "A1")[0])
        labels = [
            str(cell["value"])[:60]
            for coord, cell in first["cells"].items()
            if re.fullmatch(rf"[A-Z]+{row}", coord) and cell.get("value") is not None
        ]
        return {
            "headers": labels[:8],
            "columns": len(labels),
            "sheets": len(sheets),
            "rows": max(0, first["rows"] - row),
        }
    if parsed["type"] == "slides":
        return {"slides": len(parsed["slides"])}
    if parsed["type"] == "pdf":
        return {"pages": len(parsed["pages"])}
    return {}


def blank_table(parsed):
    """Keep the original template bounds, never derive write targets from model text."""
    if parsed["type"] != "sheet" or len(parsed["sheets"]) != 1:
        return None
    sheet = parsed["sheets"][0]
    area = sheet.get("filter")
    if not area:
        return None
    from openpyxl.utils import range_boundaries

    left, top, right, bottom = range_boundaries(area)
    if not (left == 1 and top and bottom and right and top < bottom and right <= 64):
        return None
    if any(
        v.get("raw") is not None
        for coord, v in sheet["cells"].items()
        if int(re.search(r"\d+", coord)[0]) > top
    ):
        return None
    return {"sheet": sheet["name"], "start": top + 1, "end": bottom, "columns": right}


def fill_plan(f, body):
    table = f["meta"].get("blankTable")
    if (
        f["meta"].get("origin") != "chat"
        or not table
        or f["rev"] != 1
        or not re.search(
            r"\b(?:ausfüll\w*|befüll\w*|füll\w*|fuell\w*|trag\w*|beispiel\w*|populate|fill|sample)\b",
            body.text,
            re.IGNORECASE,
        )
    ):
        return None
    return table


def fill_operations(table, rows):
    from openpyxl.utils import get_column_letter

    check(
        isinstance(rows, list) and 0 < len(rows) <= table["end"] - table["start"] + 1,
        "Die Zeilen passen nicht in die Vorlage.",
        422,
    )
    changes = []
    for i, values in enumerate(rows, table["start"]):
        check(
            isinstance(values, list) and len(values) == table["columns"],
            "Die Anzahl der Spalten stimmt nicht mit der Vorlage überein.",
            422,
        )
        for j, value in enumerate(values, 1):
            if value is None or value == "":
                continue
            check(
                type(value) in (str, int, float) and not str(value).lstrip().startswith("="),
                "Ungültiger Zellwert in der Vorlage",
                422,
            )
            target = f"{table['sheet']}!{get_column_letter(j)}{i}"
            changes.append({"target": target, "before": None, "value": value})
    return changes


def attach(c, p, chat_id, name, raw, parsed):
    """Persist validated output in the job transaction. Never overwrite an input file."""
    from .documents import store
    from .fileguard import filename, media_type

    p.need("office")
    p.need("upload")
    chat = require(c, p, chat_id, "chat", "edit")
    ext = filename(name)
    f = make(
        c,
        p,
        "file",
        name,
        {"ext": ext, "mime": media_type(raw, ext), "blankTable": blank_table(parsed)},
        local=policy_local(c, chat),
        temp=bool(chat["expires"]),
    )
    if chat["expires"]:
        c.run("UPDATE resources SET expires=? WHERE id=?", chat["expires"], f["id"])
    out = store(c, p, f, raw, parsed, "Im Chat erstellt", origin="chat")
    return {
        "id": out["id"],
        "name": name,
        "rev": out["rev"],
        "kind": "file",
        "type": parsed["type"],
        "outline": outline(parsed),
    }


def visible_file(c, p, ref):
    try:
        f = require(c, p, ref["id"], "file")
        check(p.scope is None and f["rev"] >= ref["rev"], "Datei nicht verfügbar")
    except HTTPException:
        return {"blocked": True}
    return {**ref, "actions": info(c, p, f)["actions"]}
