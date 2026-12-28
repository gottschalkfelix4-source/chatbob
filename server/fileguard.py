"""Validation shared by original uploads, proposed edits and exports."""

import io
import re
from pathlib import PurePosixPath
from zipfile import BadZipFile, ZipFile

from fastapi import HTTPException
from lxml import etree as ET
from PIL import Image, ImageOps

from .db import check

LIMIT = 32 * 1024 * 1024


def webm_video(raw):
    """Read only Segment/Tracks/TrackEntry/TrackType, never search arbitrary media payloads."""
    remaining = 2048

    def integer(pos, end, size=False):
        if pos >= end or not raw[pos]:
            raise ValueError
        width = 9 - raw[pos].bit_length()
        if width > (8 if size else 4) or pos + width > end:
            raise ValueError
        value = int.from_bytes(raw[pos : pos + width], "big")
        if size:
            mask = (1 << (7 * width)) - 1
            value = value & mask
            if value == mask:
                value = None
        return value, pos + width

    def walk(pos, end, depth):
        nonlocal remaining
        wanted = (0x18538067, 0x1654AE6B, 0xAE, 0x83)[depth]
        while pos < end and remaining > 0 and pos < 2**20:
            remaining -= 1
            tag, pos = integer(pos, end)
            n, pos = integer(pos, end, True)
            if n is None and tag != 0x18538067:
                break
            nxt = end if n is None else pos + n
            if nxt > end:
                break
            if tag == wanted:
                if depth == 3:
                    if 0 < n <= 8 and int.from_bytes(raw[pos:nxt], "big") == 1:
                        return True
                elif walk(pos, nxt, depth + 1):
                    return True
            pos = nxt
        return False

    try:
        return walk(0, len(raw), 0)
    except ValueError:
        return False


def media_type(raw, ext):
    return "video/webm" if ext == "webm" and webm_video(raw) else MIME.get(ext, "application/octet-stream")


OFFICE = {"xlsx": "xl/workbook.xml", "docx": "word/document.xml", "pptx": "ppt/presentation.xml"}
CONVERT = {"odt": "docx", "ods": "xlsx", "odp": "pptx", "doc": "docx", "xls": "xlsx", "ppt": "pptx"}
IMAGES = {"jpg": "JPEG", "jpeg": "JPEG", "png": "PNG", "webp": "WEBP"}
TEXT = set(
    "txt md markdown log ini toml yaml yml json jsonl xml csv tsv py js ts tsx jsx rs go java c cpp h cs css html sh ps1 sql r srt vtt".split()
)
MIME = {
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "csv": "text/csv",
    "tsv": "text/tab-separated-values",
    "pdf": "application/pdf",
    "txt": "text/plain",
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "webp": "image/webp",
    "wav": "audio/wav",
    "mp3": "audio/mpeg",
    "webm": "audio/webm",
    "mp4": "video/mp4",
    "ogg": "audio/ogg",
    "md": "text/markdown",
}


def filename(name):
    check(
        name
        and 0 < len(name) <= 200
        and "." in name
        and not re.search(r'[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]', name)
        and not name.startswith(".")
        and not name.endswith((" ", ".")),
        "Dateinamen prüfen",
        422,
    )
    return name.rsplit(".", 1)[-1].lower()


def xml(data):
    check(not re.search(rb"<!\s*(?:DOCTYPE|ENTITY)", data, re.I), "XML-Deklaration gesperrt", 422)
    root = ET.fromstring(
        data,
        parser=ET.XMLParser(
            resolve_entities=False, no_network=True, load_dtd=False, huge_tree=False, recover=False
        ),
    )
    check(not root.getroottree().docinfo.doctype, "XML-Deklaration gesperrt", 422)
    return root


def package(raw, ext):
    warnings = []
    if raw.startswith(b"\xd0\xcf\x11\xe0"):
        raise HTTPException(422, "Geschützte Office-Datei · vor dem Import lokal entsperren")
    check(raw.startswith(b"PK\x03\x04"), "Office-Datei beschädigt", 422)
    try:
        with ZipFile(io.BytesIO(raw)) as z:
            seen = set()
            check(
                len(z.infolist()) <= 1800 and sum(e.file_size for e in z.infolist()) <= 110 * 1024 * 1024,
                "Entpacktes Dokument zu groß",
                413,
            )
            for e in z.infolist():
                name = e.filename
                low = name.casefold()
                path = PurePosixPath(name)
                check(not e.flag_bits & 1, "Geschütztes Dokument · lokal entsperren", 422)
                check(
                    low not in seen
                    and len(path.parts) < 15
                    and not path.is_absolute()
                    and ".." not in path.parts
                    and ":" not in name
                    and "\\" not in name
                    and e.file_size <= 48 * 1024 * 1024
                    and (e.external_attr >> 16) & 0o170000 != 0o120000,
                    "Ungültiger Dokumentpfad",
                    422,
                )
                seen.add(low)
                check(
                    not any(
                        bad in low
                        for bad in (
                            "vbaproject",
                            "activex",
                            "oleobject",
                            "/externallinks/",
                            "/querytables/",
                            "connections.xml",
                            "/macrosheets/",
                            "/scripts/",
                            "vba/",
                            "basic/",
                            "script-libraries",
                        )
                    )
                    and not low.endswith(
                        (".exe", ".dll", ".vbs", ".hta", ".js", ".zip", ".com", ".bat", ".cmd", ".html")
                    )
                    and (
                        not low.endswith(".bin")
                        or re.fullmatch(r"(?:word|ppt|xl)/printersettings/printersettings\d+\.bin", low)
                    ),
                    "Aktive oder eingebettete Inhalte gesperrt",
                    422,
                )
                if "/embeddings/" in low and not name.endswith("/"):
                    check(
                        ext == "pptx" and low.endswith(".xlsx") and e.file_size < 5000000,
                        "Eingebettete Datei gesperrt",
                        422,
                    )
                    package(z.read(e), "xlsx")
                if any(
                    k in low
                    for k in (
                        "pivot",
                        "slicer",
                        "/diagrams/",
                        "/chartsheets/",
                        "signature",
                        "vml",
                        "/ctrlprops/",
                    )
                ):
                    warnings.append("Erweiterte Office-Objekte · Formattreue vor Freigabe prüfen")
                if low.endswith((".xml", ".rels")):
                    data = z.read(e)
                    check(
                        not re.search(
                            rb"macroEnabled|vbaProject|INCLUDETEXT|INCLUDEPICTURE|DDEAUTO|<[^>]*:altChunk\b",
                            data,
                            re.I,
                        ),
                        "Aktive Dokumentfelder gesperrt",
                        422,
                    )
                    root = xml(data)
                    if low.endswith(".rels"):
                        for el in root:
                            if el.get("TargetMode", "").lower() == "external":
                                target = el.get("Target", "")
                                check(
                                    el.get("Type", "").endswith("/hyperlink")
                                    and re.match(r"^https?://", target, re.I),
                                    "Externer Datenabruf im Dokument gesperrt",
                                    422,
                                )
                    if ext == "xlsx" and low.startswith("xl/drawings/") and root.findall(".//{*}sp"):
                        warnings.append("Zeichnungsobjekte · nur Leseansicht")
                    if ext == "pptx" and root.find(".//{*}timing") is not None:
                        warnings.append("Animationen · vor Freigabe in Office prüfen")
            if ext in OFFICE:
                check(
                    OFFICE[ext] in z.namelist() and "[Content_Types].xml" in z.namelist(),
                    "Format und Signatur stimmen nicht überein",
                    422,
                )
            else:
                check("content.xml" in z.namelist(), "Ungültiges OpenDocument", 422)
    except (BadZipFile, ET.XMLSyntaxError, RuntimeError, NotImplementedError):
        raise HTTPException(422, "Datei beschädigt oder geschützt") from None
    return list(dict.fromkeys(warnings))


def picture(raw, ext=None, thumb=0):
    try:
        with Image.open(io.BytesIO(raw)) as im:
            check(
                im.format in IMAGES.values()
                and (not ext or im.format == IMAGES[ext])
                and im.width * im.height < 32000000,
                "Bildformat oder Abmessungen nicht zulässig",
                422,
            )
            if not thumb:
                im.verify()
                return
            copy = ImageOps.exif_transpose(im).convert("RGB")
            copy.thumbnail((thumb, thumb))
            result = io.BytesIO()
            copy.save(result, "PNG")
            return result.getvalue()
    except (OSError, ValueError, Image.DecompressionBombError):
        raise HTTPException(422, "Bild beschädigt oder zu groß") from None


def inspect(raw, ext):
    check(0 < len(raw) <= LIMIT, "Leere Datei oder größer als 32 MiB", 413)
    if ext in OFFICE or ext in ("odt", "ods", "odp"):
        return package(raw, ext)
    if ext in IMAGES:
        picture(raw, ext)
    elif ext == "pdf":
        check(raw.startswith(b"%PDF-") and b"%%EOF" in raw[-4096:], "PDF beschädigt", 422)
        check(
            not re.search(rb"/(?:JavaScript|JS|Launch|RichMedia|EmbeddedFile|OpenAction)\b", raw),
            "Aktive PDF-Inhalte gesperrt",
            422,
        )
    elif ext in ("xls", "doc", "ppt"):
        check(raw.startswith(b"\xd0\xcf\x11\xe0"), "Ungültiges Altformat", 422)
    elif ext in TEXT:
        check(
            len(raw) <= 4 * 1024 * 1024
            and b"\0" not in raw
            and not raw.startswith((b"MZ", b"PK\x03\x04", b"%PDF-")),
            "Keine unterstützte Textdatei",
            422,
        )
    elif ext in ("webm", "wav", "mp3", "ogg", "mp4"):
        check(
            {
                "wav": raw.startswith(b"RIFF") and raw[8:12] == b"WAVE",
                "webm": raw.startswith(b"\x1aE\xdf\xa3"),
                "mp3": raw.startswith((b"ID3", b"\xff\xfb", b"\xff\xf3", b"\xff\xf2")),
                "ogg": raw.startswith(b"OggS"),
                "mp4": raw[4:8] == b"ftyp",
            }[ext],
            "Medienformat stimmt nicht überein",
            422,
        )
    else:
        raise HTTPException(415, "Makros oder Dateiformat nicht unterstützt")
    return []
