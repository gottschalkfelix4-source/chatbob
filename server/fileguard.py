"""Validation shared by original uploads, proposed edits and exports."""

import io
import re
from pathlib import PurePosixPath
from urllib.parse import unquote
from zipfile import BadZipFile, ZipFile
from zlib import error as ZlibError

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
ODF = {"odt": "text", "ods": "spreadsheet", "odp": "presentation"}
ODF_OFFICE = "{urn:oasis:names:tc:opendocument:xmlns:office:1.0}"
ODF_MANIFEST = "{urn:oasis:names:tc:opendocument:xmlns:manifest:1.0}"
IMAGES = {"jpg": "JPEG", "jpeg": "JPEG", "png": "PNG", "webp": "WEBP"}
TEXT = {
    "txt",
    "md",
    "markdown",
    "log",
    "ini",
    "toml",
    "yaml",
    "yml",
    "json",
    "jsonl",
    "xml",
    "csv",
    "tsv",
    "py",
    "js",
    "ts",
    "tsx",
    "jsx",
    "rs",
    "go",
    "java",
    "c",
    "cpp",
    "h",
    "cs",
    "css",
    "html",
    "sh",
    "ps1",
    "sql",
    "r",
    "srt",
    "vtt",
}
MIME = {
    **{ext: "application/vnd.oasis.opendocument." + kind for ext, kind in ODF.items()},
    "doc": "application/msword",
    "xls": "application/vnd.ms-excel",
    "ppt": "application/vnd.ms-powerpoint",
    "board": "application/vnd.chatbob.board+json",
    "stl": "model/stl",
    "obj": "model/obj",
    "svg": "image/svg+xml",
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
    check(not re.search(rb"<!\s*(?:DOCTYPE|ENTITY)", data, re.IGNORECASE), "XML-Deklaration gesperrt", 422)
    root = ET.fromstring(
        data,
        parser=ET.XMLParser(
            resolve_entities=False, no_network=True, load_dtd=False, huge_tree=False, recover=False
        ),
    )
    check(not root.getroottree().docinfo.doctype, "XML-Deklaration gesperrt", 422)
    return root


MACRO_NOTICE = "Makrokomponenten gesperrt · bitte eine makrofreie Kopie speichern"
ACTIVE_PARTS = (
    "macroenabled",
    "macro-enabled",
    "macrosheet",
    "vbaproject",
    "vbadata",
    "vnd.sun.star.basic",
    "vnd.sun.star.script",
    "script-libraries",
)


def check_declarations(root, low, ext):
    """Check parsed metadata, including XML character references and UTF-16 parts."""
    manifest = low in ("[content_types].xml", "meta-inf/manifest.xml")
    if manifest or low.endswith(".rels"):
        for node in root.iter():
            for key, value in node.attrib.items():
                value = unquote(value).strip().casefold()
                check(not any(bad in value for bad in ACTIVE_PARTS), MACRO_NOTICE, 422)
                check(
                    not any(bad in value for bad in ("activex", "oleobject", "externallinkpath")),
                    "Aktive oder eingebettete Inhalte gesperrt",
                    422,
                )
                if (
                    key.rsplit("}", 1)[-1].lower() == "target"
                    and node.get("TargetMode", "").casefold() != "external"
                ):
                    check(
                        not re.match(r"[a-z][a-z0-9+.-]*:|//", value) and "\\" not in value,
                        "Externer Datenabruf im Dokument gesperrt",
                        422,
                    )
            if node.get("TargetMode", "").casefold() == "external":
                target = node.get("Target", "")
                check(
                    node.get("Type", "").endswith("/hyperlink")
                    and re.match(r"^https?://", target, re.IGNORECASE),
                    "Externer Datenabruf im Dokument gesperrt",
                    422,
                )
    if ext in ODF:
        for node in root.iter():
            if not isinstance(node.tag, str):
                continue
            kind = node.tag.rsplit("}", 1)[-1].casefold()
            check(
                kind
                not in (
                    "script",
                    "event-listener",
                    "event-listeners",
                    "library-embedded",
                    "applet",
                    "plugin",
                    "object-ole",
                ),
                MACRO_NOTICE,
                422,
            )
            check(kind != "encryption-data", "Geschütztes Dokument · lokal entsperren", 422)
            href = node.get("{http://www.w3.org/1999/xlink}href", "").strip()
            if href and re.match(r"[a-z][a-z0-9+.-]*:|/|\\|\.\./", unquote(href), re.IGNORECASE):
                check(
                    kind == "a" and re.match(r"^https?://", href, re.IGNORECASE),
                    "Externer Datenabruf im Dokument gesperrt",
                    422,
                )


def legacy_office(raw, ext):
    """Preflight CFB header and directory markers before explicit isolated conversion."""
    check(
        raw.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1")
        and len(raw) >= 1024
        and raw[28:30] == b"\xfe\xff"
        and raw[30:32] in (b"\x09\x00", b"\x0c\x00")
        and len(raw) % (1 << raw[30]) == 0,
        "Altformat beschädigt oder nicht erkannt",
        422,
    )
    streams = set()
    # CFB directory entries are sector-aligned blocks of 128 bytes, even in fragmented files.
    for pos in range(1 << raw[30], len(raw), 128):
        length = raw[pos + 64]
        if raw[pos + 66] in (1, 2, 5) and 2 <= length <= 64 and not length % 2:
            name = raw[pos : pos + length].decode("utf-16-le", errors="ignore").rstrip("\0").casefold()
            check(
                name not in ("encryptedpackage", "encryptioninfo"),
                "Geschützte Office-Datei · lokal entsperren",
                422,
            )
            check(
                name not in ("macros", "vba", "projectwm", "objectpool", "vbaproject")
                and not name.startswith("_vba_project"),
                MACRO_NOTICE,
                422,
            )
            streams.add(name)
    expected = {"doc": {"worddocument"}, "xls": {"workbook", "book"}, "ppt": {"powerpoint document"}}
    check(
        "root entry" in streams and streams & expected[ext],
        "Format und Signatur stimmen nicht überein",
        422,
    )


def package(raw, ext, remaining=None):
    # A presentation can contain multiple chart workbooks. Give the complete import
    # one expansion budget, including the unpacked members of every accepted workbook.
    if remaining is None:
        remaining = {"parts": 1800, "bytes": 110 * 1024 * 1024}
    warnings = []
    if raw.startswith(b"\xd0\xcf\x11\xe0"):
        raise HTTPException(422, "Geschützte Office-Datei · vor dem Import lokal entsperren")
    check(raw.startswith(b"PK\x03\x04"), "Office-Datei beschädigt", 422)
    try:
        with ZipFile(io.BytesIO(raw)) as z:
            seen = set()
            body_matches, manifests = False, []
            remaining["parts"] -= len(z.infolist())
            remaining["bytes"] -= sum(e.file_size for e in z.infolist())
            check(min(remaining.values()) >= 0, "Entpacktes Dokument zu groß", 413)
            for e in z.infolist():
                name = e.filename
                low = unquote(name).casefold()
                path = PurePosixPath(low)
                check(not e.flag_bits & 1, "Geschütztes Dokument · lokal entsperren", 422)
                check(
                    low not in seen
                    and name == e.orig_filename
                    and str(path) == low.removesuffix("/")
                    and len(path.parts) < 15
                    and not path.is_absolute()
                    and ".." not in path.parts
                    and not re.search(r"[:\\\x00-\x1f\u202a-\u202e\u2066-\u2069]", low)
                    and e.file_size <= 48 * 1024 * 1024
                    and (e.external_attr >> 16) & 0o170000 != 0o120000,
                    "Ungültiger Dokumentpfad",
                    422,
                )
                seen.add(low)
                check(
                    not any(bad in low for bad in ACTIVE_PARTS)
                    and not {"vba", "basic", "scripts", "macros"} & set(path.parts)
                    and not low.endswith(
                        (".docm", ".dotm", ".xlsm", ".xltm", ".xlam", ".pptm", ".potm", ".ppam")
                    ),
                    MACRO_NOTICE,
                    422,
                )
                check(
                    not any(
                        bad in low
                        for bad in (
                            "activex",
                            "oleobject",
                            "/externallinks/",
                            "/querytables/",
                            "connections.xml",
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
                    package(z.read(e), "xlsx", remaining)
                if "digitalsignature" in low or low.startswith("_xmlsignatures/"):
                    warnings.append("Signiertes Dokument · nur Leseansicht")
                if ext == "xlsx" and any(
                    part in low for part in ("pivot", "slicer", "/diagrams/", "/chartsheets/", "/richdata/")
                ):
                    warnings.append("Komplexes Excel-Objekt · nur Leseansicht")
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
                            rb"INCLUDETEXT|INCLUDEPICTURE|DDEAUTO|<[^>]*:altChunk\b",
                            data,
                            re.IGNORECASE,
                        ),
                        "Aktive Dokumentfelder gesperrt",
                        422,
                    )
                    root = xml(data)
                    check_declarations(root, low, ext)
                    if ext in ODF and name == "content.xml":
                        body = root.find(ODF_OFFICE + "body")
                        parts = [] if body is None else [e.tag for e in body if isinstance(e.tag, str)]
                        body_matches = root.tag == ODF_OFFICE + "document-content" and parts == [
                            ODF_OFFICE + ODF[ext]
                        ]
                    if ext in ODF and name == "META-INF/manifest.xml":
                        manifests = [
                            e.get(ODF_MANIFEST + "media-type")
                            for e in root.findall(ODF_MANIFEST + "file-entry")
                            if e.get(ODF_MANIFEST + "full-path") == "/"
                        ]
                    if ext == "xlsx" and low.startswith("xl/drawings/") and root.findall(".//{*}sp"):
                        warnings.append("Zeichnungsobjekte · nur Leseansicht")
                    if (
                        ext == "xlsx"
                        and low.startswith("xl/worksheets/")
                        and root.find(".//{*}extLst") is not None
                    ):
                        warnings.append("Erweiterte Excel-Funktionen · nur Leseansicht")
                    if ext == "docx" and low == "word/settings.xml":
                        for item in root.iter("{*}documentProtection"):
                            enabled = next(
                                (v for k, v in item.attrib.items() if k.endswith("}enforcement")), ""
                            )
                            if enabled.lower() in ("1", "true", "on"):
                                warnings.append("Dokument mit Bearbeitungsschutz · nur Leseansicht")
                    if ext == "pptx" and root.find(".//{*}timing") is not None:
                        warnings.append("Animationen · nur Leseansicht")
            if ext in OFFICE:
                check(
                    OFFICE[ext] in z.namelist() and "[Content_Types].xml" in z.namelist(),
                    "Format und Signatur stimmen nicht überein",
                    422,
                )
            else:
                check(
                    body_matches
                    and manifests == [MIME[ext]]
                    and "mimetype" in z.namelist()
                    and z.getinfo("mimetype").file_size < 128
                    and z.read("mimetype") == MIME[ext].encode(),
                    "OpenDocument · Typ, Inhalt und Dateiendung müssen übereinstimmen",
                    422,
                )
    except (
        BadZipFile,
        ET.XMLSyntaxError,
        RuntimeError,
        NotImplementedError,
        ValueError,
        ZlibError,
        EOFError,
    ):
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
    if ext in ("board", "obj", "stl"):
        from .board import MAX_BYTES as board_limit
        from .mesh import MAX_BYTES as mesh_limit

        check(
            len(raw) <= (board_limit if ext == "board" else mesh_limit),
            "Zeichnung oder 3D-Datei zu groß",
            413,
        )
        return []  # Strict parsers run next in formats._view before any persistence.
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
        legacy_office(raw, ext)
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
