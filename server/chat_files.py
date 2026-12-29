"""User-requested files. Output formats are selected before contacting the model."""

import math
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


_NAMED_OUTPUT = re.compile(
    r"\b(?:erstelle?|erzeuge?|generiere?|schreibe?|mache?|bau[e]?|speichere?|exportiere?|"
    r"create|generate|make|build|save|export)"
    r"(?:\s+(?:mir|uns|mal|bitte|doch|eine?|ein(?:e[nsrm]?)?|neue[nsrm]?|neues|"
    r"datei|arbeitsmappe|dokument|excel(?:-datei)?|tabelle|textdokument|präsentation|"
    r"namens|mit dem namen|als|me|an?|new|file|workbook|spreadsheet|called|named|as)){0,9}\s+$",
    re.IGNORECASE,
)


def _intent(text: str):
    """Quoted examples and input file names stay inert. Permit an explicit output name."""
    names = {}
    source = text[:8000]

    def replace(match):
        name = match[0].strip("\"„“”«»‘’‚'")
        m = re.fullmatch(r"([\w][\w -]{0,80})\.(xlsx|docx|pptx|pdf)", name, re.IGNORECASE)
        prefix = source[max(0, match.start() - 180) : match.start()]
        converted = re.search(
            r"\b(?:erstelle?|mache?|erzeuge?|wande?le?|konvertiere?|convert|export)"
            r"\s+(?:mir\s+)?(?:aus\s+)?[„“«»\"'‘]?[\w -]{1,80}\.(?:xlsx|docx|pptx|pdf)"
            r"[“”«»\"'’]?\s+(?:eine?|als|in|to|into)\s+$",
            prefix,
            re.IGNORECASE,
        )
        if m and (_NAMED_OUTPUT.search(prefix) or converted):
            ext = m[2].lower()
            names.setdefault(ext, m[1])
            return (" als " if converted else " ") + ext + " "
        return " "

    return _EXAMPLES.sub(replace, source), names


def requested_name(text: str, ext: str):
    return _intent(text)[1].get(ext)


def requested_files(text: str) -> list[str]:
    """Recognize user-requested outputs in order. Never inspect attachments or the reply."""
    q = _intent(text)[0].casefold()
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
        from .calculated_growth import recognize

        measured = {}
        count = max(0, first["rows"] - row)
        if (calc := recognize(sheets)) and calc["summary"]:
            from openpyxl.utils import get_column_letter, range_boundaries

            bottom = range_boundaries(first["filter"])[3]
            count = bottom - row
            target = f"{get_column_letter(calc['result'])}{bottom + 1}"
            cell = first["cells"][target]
            if (
                not cell.get("state")
                and type(cell["value"]) in (int, float)
                and math.isfinite(cell["value"])
            ):
                measured = {
                    "total": cell["value"],
                    "unit": calc["unit"],
                    "address": first["name"] + "!" + target,
                }
        return {
            "headers": labels[:8],
            "columns": len(labels),
            "sheets": len(sheets),
            "charts": sum(len(sheet.get("charts", [])) for sheet in sheets),
            "rows": count,
            **measured,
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


def entry_table(parsed):
    """Bounds of one unambiguous chat table, derived solely from the current revision."""
    from openpyxl.utils import get_column_letter, range_boundaries

    from .calculated_growth import recognize

    if parsed.get("type") != "sheet" or parsed.get("readonly"):
        return None
    sheet, *extra = parsed["sheets"]
    calc = recognize(parsed["sheets"])
    for other in extra:
        if calc and other["name"] == calc["report"]:
            continue
        # A plain "Label: value" in the answer is emitted as Kennzahlen by
        # office_generation. Only exact, known companion sheets are eligible.
        system = {
            "Notizen": ["Abschnitt", "Inhalt"],
            "Kennzahlen": ["Merkmal", "Wert"],
            "Quellen": ["Nr.", "Quelle", "Adresse"],
        }.get(other["name"])
        if (
            not system
            or other.get("cols") != len(system)
            or [
                other["cells"].get(get_column_letter(j) + "1", {}).get("raw")
                for j in range(1, len(system) + 1)
            ]
            != system
        ):
            return None
    if not sheet.get("filter"):
        return None
    left, header, width, bottom = range_boundaries(sheet["filter"])
    if not (left == 1 and header and bottom and header < bottom <= 50000 and width and width <= 64):
        return None
    if any(range_boundaries(area)[3] >= header for area in sheet.get("merged", ())):
        return None
    cells = sheet["cells"]
    for i in range(1, width + 1):
        label = cells.get(f"{get_column_letter(i)}{header}", {}).get("raw")
        if not isinstance(label, str) or not label.strip():
            return None
    last = header
    for coord, cell in cells.items():
        if cell.get("raw") is not None:
            x, y, _, _ = range_boundaries(coord)
            if calc and calc["summary"] and y == bottom + 1 and x in (1, calc["result"]):
                continue
            if not calc and cell.get("type") == "f":
                # Appending raw values to an unknown computed column would make
                # new positions look plausible while omitting its calculation.
                return None
            if y > bottom or (y >= header and x > width):
                return None
            last = max(last, y)
    # Keep any intentional holes. Only move a chart if it covers this entire
    # table and the drawing starts below it. Rechecked on the actual workbook.
    spare = max(0, 80000 - sum(len(s["cells"]) for s in parsed["sheets"]))
    growth = sheet.get("growthLimit", 0 if sheet.get("charts") else 50000)
    end = min(50000, last + 250 // width, max(bottom, min(growth, bottom + spare // width)))
    if calc:
        return {
            "sheet": sheet["name"],
            "header": header,
            "start": last + 1,
            "end": min(end, 49999),
            "columns": width,
            "calculation": calc,
        }
    return {"sheet": sheet["name"], "header": header, "start": last + 1, "end": end, "columns": width}


def table_position(table, target):
    """Recognize only canonical editor anchors, never expressions, ranges or aliases."""
    from openpyxl.utils import range_boundaries

    name, _, coord = target.rpartition("!")
    if name == table["sheet"] and re.fullmatch(r"[A-Z]{1,2}[1-9]\d{0,4}", coord):
        col, row, _, _ = range_boundaries(coord)
        if col <= table["columns"]:
            return row
    return None


def managed_table(meta):
    """Only native chat tables and recognized personal reimports may grow."""
    return meta.get("ext") == "xlsx" and (
        meta.get("origin") == "chat"
        or (meta.get("origin") == "upload" and bool((meta.get("entryTable") or {}).get("calculation")))
    )


def current_table(c, f):
    meta = f["meta"]
    if not managed_table(meta):
        return None
    if ("entryTable" in meta and meta.get("tableProfile") == 4) or c is None:
        return meta.get("entryTable")
    # Older files may have cached an ambiguous area for a generated summary.
    from .documents import view

    row = c.one("SELECT data FROM versions WHERE object=? AND rev=?", f["id"], f["rev"])
    check(row, "Dateiversion fehlt", 404)
    return entry_table(view(row["data"], f))


def new_column(table, text):
    """Only explicit additions permit writing outside the existing columns."""
    from openpyxl.utils import get_column_letter

    q = " ".join(text.casefold().split())
    if not table or not re.search(r"\b(?:spalte|column)\b", q):
        return None
    if not re.search(
        r"\b(?:einfügen|hinzufüg\w*|hinzufueg\w*|füge?|fuege?|ergänz\w*|ergaenz\w*|erweiter\w*|zusätzliche|neue|weitere|anhängen|append|add|new)\b",
        q,
    ):
        return None
    if re.search(
        r"\b(?:in (?:der |die )?spalte|zelle\w*|links|zwischen|umbenennen|ersetzen|in (?:the )?column|rename|replace)\b",
        q,
    ):
        return None
    check(table["columns"] < 64, "Maximal 64 Spalten pro Tabelle", 422)
    return f"{table['sheet']}!{get_column_letter(table['columns'] + 1)}"


_ROW_NUMBERS = {
    word: n
    for words in (
        "eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn zwanzig",
        "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty",
    )
    for n, word in enumerate(words.split(), 1)
}
_ROW_NUMBERS.update(dict.fromkeys(("eine", "einen", "ein", "einem"), 1))
_COUNT_WORD = re.compile(r"\b(?:" + "|".join(_ROW_NUMBERS) + r")\b")


def fill_plan(f, body, c=None):
    meta = f["meta"]
    if not managed_table(meta):
        return None
    q = " ".join(body.text.casefold().split())
    # Ordinary corrections retain the existing target/before/value contract.
    if re.search(
        r"\b(?:änd\w*|aender\w*|veränd\w*|korrigier\w*|ersetz\w*|lösch\w*|fehlend\w*|bestehend\w*|spalte\w*|zelle\w*|erhöh\w*|senk\w*|reduzier\w*|verdoppel\w*|update|replace|correct|delete|column[s]?|missing|increase|reduce)\b",
        q,
    ):
        return None
    append = bool(
        re.search(
            r"\b(?:hinzufüg\w*|hinzufueg\w*|füg\w*|fueg\w*|ergänz\w*|ergaenz\w*|anhäng\w*|häng\w*|weitere\w*|zusätzlich\w*|mehr|noch|append|add|more|additional)\b",
            q,
        )
    )
    populate = bool(
        re.search(
            r"\b(?:ausfüll\w*|befüll\w*|füll\w*|fuell\w*|trag\w*|beispiel\w*|populate|fill|sample\w*)\b", q
        )
    )
    if not append and not populate:
        return None
    records = re.search(
        r"\b(?:\w*kunden?\w*|einträge|zeilen?|datensätze|kontakte|beispiel\w*|muster\w*|personen|posten|position(?:en)?|artikel|items?|rows?|records?|customers?|samples?|examples?|contacts?)\b",
        q,
    )
    spoken = _COUNT_WORD.sub(lambda m: str(_ROW_NUMBERS[m[0]]), q)
    count = re.search(
        r"\b(\d{1,6})\s+(?:(?:weitere[nr]?|neue[nr]?|zusätzliche[nr]?|fiktive|mehr|more|new|sample|example)\s+){0,3}(?:\w*kunden?\w*|einträge|zeilen?|datensätze|kontakte|beispiel\w*|muster\w*|personen|posten|position(?:en)?|artikel|items?|rows?|records?|customers?|samples?|examples?|contacts?)\b",
        spoken,
    )
    # "Noch 3 mehr" continues an existing table, but "bei Papier 3 mehr"
    # refers to a value in a row. Do not mix the two operations.
    shorthand = re.fullmatch(
        r"(?:(?:und|bitte|noch|jetzt|please)\s+)*(\d{1,6})\s+(?:mehr|weitere|more)(?: bitte)?[.!?]*", spoken
    )
    if shorthand:
        count = records = shorthand
    if not count and re.search(
        r"\b(?:telefon\w*|mobil\w*|anschrift|adresse|plz|postleitzahl|e-?mail\w*|status|notiz\w*|feld\w*|kundennummer|phone|address|field|[a-z]{1,2}\d{1,5})\b",
        q,
    ):
        return None
    table = current_table(c, f)
    if not table:
        check(
            not (append and records),
            "Kein eindeutiger Tabellenbereich zum sicheren Anhängen. Bitte zuerst die Tabelle prüfen.",
            422,
        )
        return meta.get("blankTable") if f["rev"] == 1 and "entryTable" not in meta else None
    if table["start"] > table["header"] + 1:
        if not records and not re.search(r"\b(?:anhängen|append|hinzu|einfügen|hinzufügen)\b", q):
            return None
        if not append and not re.search(
            r"\b(?:beispiel\w*|samples?|examples?|datensätze|zeilen|rows?|records?)\b", q
        ):
            return None
    maximum = table["end"] - table["start"] + 1
    check(maximum > 0, "Kein Platz zum sicheren Anhängen von Zeilen", 422)
    if count:
        check(0 < int(count[1]) <= maximum, f"Bitte zwischen 1 und {maximum} Zeilen anfordern.", 422)
        return {**table, "requested": int(count[1])}
    return table


def fill_operations(table, rows, *, partial=False):
    from openpyxl.utils import get_column_letter

    capacity = min(250 // table["columns"], table["end"] - table["start"] + 1)
    check(
        isinstance(rows, list) and 0 < len(rows) <= capacity,
        "Die Zeilen passen nicht in die Vorlage.",
        422,
    )
    if "requested" in table:
        check(
            len(rows) <= table["requested"] and (partial or len(rows) == table["requested"]),
            "Anzahl der erzeugten Zeilen weicht vom Auftrag ab.",
            422,
        )
    changes = []
    spec = table.get("calculation")
    for i, values in enumerate(rows, table["start"]):
        if spec and spec["quantity"] and isinstance(values, list) and len(values) == table["columns"] - 1:
            values = list(values)
            values.insert(spec["result"] - 1, None)
        check(
            isinstance(values, list) and len(values) == table["columns"],
            "Die Anzahl der Spalten stimmt nicht mit der Vorlage überein.",
            422,
        )
        before = len(changes)
        for j, value in enumerate(values, 1):
            if value is None or isinstance(value, str) and not value.strip():
                continue
            check(
                type(value) in (str, int, float)
                and not str(value).lstrip().startswith("=")
                and (type(value) is not float or math.isfinite(value)),
                "Ungültiger Zellwert in der Vorlage",
                422,
            )
            target = f"{table['sheet']}!{get_column_letter(j)}{i}"
            if spec:
                from .calculated_growth import input_value

                value = input_value(spec, j, value)
            changes.append({"target": target, "before": None, "value": value})
        check(len(changes) > before, "Vollständig leere Datensätze sind nicht zulässig", 422)
    if spec:
        from .calculated_growth import validate_rows

        changes = [dict(change, op="appendRow") for change in changes]
        validate_rows(table, changes)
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
    # Keep the card pinned to the generated version. Follow-up edits use the
    # current revision, which is checked again by pick_context before sending.
    return {**ref, "actions": info(c, p, f)["actions"], "currentRev": f["rev"]}
