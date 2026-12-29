"""User-requested files. Output formats are selected before contacting the model."""

import re

from fastapi import HTTPException

from .db import check
from .policy import info, make, policy_local, require

_FORMATS = {
    "xlsx": r"xlsx|excel(?:[\s-]?(?:datei|(?:vergleichs)?tabelle|mappe|sheet|liste|vorlage|arbeitsmappe))?|arbeitsmappe|spreadsheet|workbook",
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
    r"\b(?:keine?[nmsr]? (?:neue? )?(?:datei(?:en)?|download)|ohne datei(?:en)?|"
    r"nur (?:den )?(?:text|code|im chat)|no files?|text only|"
    r"wie (?:kann|erstelle|erstellt|mache|schreibe|baue|generiere|exportiere) (?:ich|man|wir)|"
    r"wie (?:man|ich|wir)|how (?:to|do i|can i)|(?:python|javascript|vba)[ -]?(?:code|skript|script)|"
    r"(?:code|skript|script|makro|macro|anleitung|tutorial|formel|formula|prompt) (?:für|zur|zum|der|das|mit|um|in|to|for))\b",
    re.IGNORECASE,
)
_EXAMPLES = re.compile(
    r"(?ms)^\s*>[^\n]*|~~~.*?(?:~~~|$)|\x60{3}.*?(?:\x60{3}|$)|\x60[^\x60]*\x60"
    r"|(?:https?://|www\.)\S+|\b[\w-]+\.(?:xlsx|pptx?|docx|pdf)\b"
    r'|"[^"]*"|„[^“”]*[“”]|“[^”]*”|«[^»]*»|»[^«]*«|‘[^’]*’|‚[^‘]*‘|(?<!\w)\'[^\']*\'(?!\w)',
    re.IGNORECASE,
)
_SOURCE = re.compile(
    r"\b(?:aus|von|anhand|mithilfe|mittels|auf basis|basierend auf|mit hilfe|from|using|based on|"
    r"anhang|vorliegend\w*|beigefügt\w*|angehängt\w*|hochgeladen\w*|bestehend\w*|attached|provided|"
    r"nimm|nutz\w*|verwende\w*|use|analysier\w*|prüf\w*|erklär\w*|lese?|lies|fasse|zusammenfassung|zusammenfassen|vergleich(?:e|en|t)?|über|"
    r"explain|read|summari[sz]e|debug|fix|analy[sz]e|compare|about|mein(?:e[nrms]?)?|diese[rnsm]?|this|my)\b"
)
_TARGET = re.compile(r"\b(?:als|as|into|nach|to|zu[rm]?|in)\s+(?:(?:an?|ein(?:e[nsrm]?)?)\s+)?\.?$")
_NEGATIVE = re.compile(
    r"\b(?:kein(?:e[nrms]?)?|ohne|nicht(?! nur\b)|weder|statt|anstatt|never|no|without|"
    r"not(?! only\b)|don't|don’t|neither|instead of|rather than)\b"
)
_RESET = re.compile(r"\b(?:sondern|aber|nur|stattdessen|jedoch|dafür|but|only|instead(?! of\b)|however)\b")
_CONVERT = re.compile(
    r"\b(?:export\w*|konvertier\w*|wandel\w*|wandle|verwandle|convert\w*|transform|turn|save|speicher\w*|gib mir (?:das|die|den))\b"
)


def requested_files(text: str) -> list[str]:
    """Recognize user-requested outputs in order. Never inspect attachments or the reply."""
    q = _EXAMPLES.sub(" ", text[:8000]).casefold()
    q = " ".join(q.split())
    if not q or _NO_FILE.search(q):
        return []
    matches = list(_FORMAT.finditer(q))
    task = _TASK.search(q)
    # In a conversion the operands before "in/as/into ..." are sources even
    # without an article ("convert PDF and Word to Excel").
    conversion = _CONVERT.search(q)
    first_target = next(
        (m.start() for m in matches if _TARGET.search(q[max(0, m.start() - 40) : m.start()])), None
    )
    output = []
    pos = 0
    mode = ""
    for index, match in enumerate(matches):
        gap = q[pos : match.start()]
        pos = match.end()
        ext = match.lastgroup
        direction = _TARGET.search(gap)
        new_task = _TASK.search(gap)
        reset = _RESET.search(gap)
        if reset:
            gap = gap[reset.end() :]
            mode = "out" if task or output or "bitte" in q or "please" in q else ""
        if new_task:
            mode = "out"
        if _NEGATIVE.search(re.split(r"\b(?:und|and|sowie|bitte|please)\b", gap)[-1]):
            mode = "no"
        elif (
            direction
            and (task or direction[0].startswith(("als ", "as ", "into ")))
            or re.search(r"\b(?:bitte|please)\s+(?:eine? |an? )?\.?$", gap)
            or (
                mode == "out"
                and re.search(r"\b(?:und|and|sowie) (?:eine? |an? )$", gap)
                and re.search(r"\b(?:über|about)\b", gap)
            )
        ):
            mode = "out"
        elif _SOURCE.search(gap[new_task.end() if new_task and not reset else 0 :]):
            mode = "source"
        elif (
            re.search(r"\b(?:download|herunterladen)\b", gap)
            or (
                mode == "source"
                and task
                and task.start() < match.start()
                and re.search(r"\b(?:ein(?:e[nms]?)?|an?)\s+$", gap)
            )
            or not mode
            and task
            and (not conversion or first_target is None)
        ):
            mode = "out"
        if (
            conversion
            and first_target is not None
            and match.start() < first_target
            and conversion.start() <= first_target
        ) and (conversion.start() < match.start() or not new_task):
            continue
        if index + 1 < len(matches) and not direction:
            between = q[pos : matches[index + 1].start()].lstrip()
            if (conversion or between.startswith(("as ", "als ", "into "))) and _TARGET.fullmatch(between):
                continue
        if mode == "no" or re.match(
            r"\s+(?:bitte )?nicht (?:erstellen|speichern|ausgeben|erzeugen|generieren)\b", q[pos:]
        ):
            if ext in output:
                output.remove(ext)
            continue
        if mode == "out" and ext not in output:
            output.append(ext)
    if (
        not output
        and task
        and re.search(r"\b(?:ein(?:es)?|neues|a|an) (?:dokument|document)\b", q)
        and not _NEGATIVE.search(q)
    ):
        return ["docx"]
    return output


def requested_file(text: str) -> str | None:
    return next(iter(requested_files(text)), None)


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
            "charts": sum(len(sheet.get("charts", [])) for sheet in sheets),
            "rows": max(0, first["rows"] - row),
        }
    if parsed["type"] == "slides":
        return {
            "slides": len(parsed["slides"]),
            "charts": sum(
                1 for slide in parsed["slides"] for shape in slide["shapes"] if shape.get("chart")
            ),
        }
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
