"""Preview untrusted exports in memory. Persist only explicitly selected private text."""

import asyncio
import json
import re
import stat
import struct
import threading
import zlib
from collections import Counter
from dataclasses import dataclass, field
from io import BytesIO
from typing import Literal
from zipfile import ZIP_DEFLATED, ZIP_STORED, BadZipFile, ZipFile

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from python_multipart.exceptions import MultipartParseError
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from . import assistant_templates, assistants
from .auth import User
from .chat import confirm, message
from .db import check, cipher, db, digest, encode
from .policy import current, make
from .workspace import version_item

router = APIRouter(prefix="/api/imports")
MAX_BYTES = 16 * 1024**2
MAX_ENTRIES = 500
MAX_LINKS = 500
MAX_NODES = 12000
MAX_FILE_PART = 128 * 1024
SLOTS = threading.BoundedSemaphore(2)
INVALID = "Bitte einen gültigen Chat- oder Vorlagenexport im JSON- oder ZIP-Format wählen."


class ImportParser(MultiPartParser):
    # The entire request is bounded, including multipart headers. Never spool export data to disk.
    spool_max_size = MAX_BYTES + 2 * MAX_FILE_PART


class Selection(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    approval: str = Field(max_length=1024)
    selected: list[int] = Field(min_length=1, max_length=MAX_ENTRIES)
    links: dict[str, str] = Field(default_factory=dict, max_length=MAX_LINKS)
    conflicts: Literal["rename", "skip"] = "rename"
    local: bool = True
    context: bool = False


@dataclass
class Entry:
    source: str
    name: str
    local: bool = False
    kind: str = "chat"
    rows: list[dict] = field(default_factory=list)
    leaf: int | None = None
    attachments: list[dict] = field(default_factory=list)
    ignored: int = 0
    settings: dict = field(default_factory=dict)
    omitted: int = 0

    def stamp(self, owner):
        # Preserve duplicate detection for existing imports without extra fields.
        values = [owner, self.kind, self.name, self.rows, self.leaf, self.attachments]
        if self.settings:
            values.append(self.settings)
        return digest(encode(values))

    def credentials(self):
        # Screen only visible, transferable values, never import private metadata.
        return (
            assistants.CREDENTIAL.search(self.name)
            or any(assistants.CREDENTIAL.search(row["text"]) for row in self.rows)
            or any(assistants.CREDENTIAL.search(f["name"]) for f in self.attachments)
            or assistants.CREDENTIAL.search(encode(self.settings))
        )


def permissions(p):
    p.need("chat")
    p.need("upload")
    check(p.scope is None, "Anmeldung im Browser erforderlich")


async def upload(req, commit):
    async def stream():
        length = 0
        async for part in req.stream():
            length += len(part)
            check(length <= ImportParser.spool_max_size, "Export zu groß", 413)
            yield part

    check(req.headers.get("content-type", "").lower().startswith("multipart/form-data;"), INVALID, 422)
    try:
        form = await ImportParser(
            req.headers, stream(), max_files=1, max_fields=int(commit), max_part_size=MAX_FILE_PART
        ).parse()
    except (MultiPartException, MultipartParseError, ValueError, LookupError):
        raise HTTPException(422, INVALID) from None
    try:
        f = form.get("file")
        check(isinstance(f, UploadFile), INVALID, 422)
        raw = await f.read(MAX_BYTES + 1)
        check(len(raw) <= MAX_BYTES, "Export größer als 16 MiB", 413)
        check(raw, INVALID, 422)
        choices = None
        if commit:
            data = form.get("choices")
            check(isinstance(data, str), "Zuerst private Vorschau prüfen", 428)
            try:
                choices = Selection.model_validate_json(data)
            except ValidationError:
                raise HTTPException(422, "Importauswahl prüfen") from None
        return raw, choices
    finally:
        await form.close()


def _unique(pairs):
    result = dict(pairs)
    check(len(result) == len(pairs), "Doppelte JSON-Schlüssel", 422)
    return result


def _invalid_constant(_):
    raise ValueError()


def _load(raw):
    # Bound pathological arrays of tiny values before allocating a large Python object tree.
    check(raw.count(b",") + raw.count(b"{") + raw.count(b"[") <= 700000, "Export zu komplex", 413)
    return json.loads(raw.decode("utf-8-sig"), object_pairs_hook=_unique, parse_constant=_invalid_constant)


def _records(data):
    if isinstance(data, dict):
        for key in ("chats", "conversations", "prompts"):
            if isinstance(data.get(key), list) and not any(
                k in data for k in ("chat", "messages", "mapping")
            ):
                data = data[key]
                break
    for row in data if isinstance(data, list) else [data]:
        yield row, None


def _read_json(archive, file):
    # A corrupt ZIP directory can understate the size. Bound the inflater too.
    with archive.open(file) as source:
        raw = source.read(file.file_size + 1)
        check(len(raw) == file.file_size, "Unvollständiger ZIP-Eintrag", 422)
        return _load(raw)


def _archive(raw):
    """Read only allowlisted JSON entries, without extracting anything to a path."""
    check(raw.count(b"PK\x01\x02") <= 2000, "Zu viele ZIP-Einträge", 413)
    with ZipFile(BytesIO(raw)) as archive:
        names = set()
        files = []
        size = 0
        index = {}
        for file in archive.infolist():
            name = file.filename
            check(
                name == file.orig_filename
                and name not in names
                and "\\" not in name
                and ":" not in name
                and not name.startswith("/")
                and not {".", ".."}.intersection(name.split("/"))
                and not stat.S_ISLNK(file.external_attr >> 16)
                and not file.flag_bits & 1,
                "Unsichere oder verschlüsselte ZIP-Einträge",
                422,
            )
            names.add(name)
            if not re.fullmatch(
                r"(?:index|conversations(?:-\d+)?|chats|prompts|"
                r"(?:chat|snapshot|template)/[A-Za-z0-9_-]{1,128})\.json",
                name,
            ):
                continue
            check(
                file.compress_type in (ZIP_STORED, ZIP_DEFLATED), "ZIP-Kompression nicht unterstützt", 422
            )
            size += file.file_size
            check(size <= MAX_BYTES, "Entpackte JSON-Dateien größer als 16 MiB", 413)
            files.append(file)
        for file in files:
            if file.filename == "index.json":
                manifest = _read_json(archive, file)
                if isinstance(manifest, dict) and manifest.get("format") == "chatbob-profile/1":
                    rows = manifest.get("entries")
                    check(isinstance(rows, list) and len(rows) <= 2000, INVALID, 422)
                    index = {
                        x["path"]: x for x in rows if isinstance(x, dict) and isinstance(x.get("path"), str)
                    }
        for file in files:
            if file.filename == "index.json":
                continue
            data = _read_json(archive, file)
            if file.filename.startswith("template/"):
                yield data, index.get(file.filename[:-5], {})
            else:
                yield from _records(data)


def _clean(text):
    if not isinstance(text, str):
        return ""
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ud800-\udfff]", "", text)


def _name(value, fallback):
    return " ".join(_clean(value).split())[:240] or fallback


def _template(data, title, source, local):
    text = _clean(data)
    if not text.strip():
        return None
    check(
        len(text) <= 95000 and len(re.findall(r"\{\{[^{}]+\}\}", text)) <= 100,
        "Vorlage zu lang oder zu viele Felder",
        413,
    )
    return Entry(
        source,
        _name(title, "Importierte Vorlage"),
        local,
        "template",
        [{"role": "template", "text": text, "parent": None}],
    )


def _native_template(raw, index):
    """Parse an explicit portable template or a version-one profile archive entry."""
    portable = raw.get("format") == "chatbob-template/1"
    if (
        not portable
        and isinstance(raw.get("format"), str)
        and raw["format"].startswith("chatbob-template/")
    ):
        return None
    info = index or {}
    item = _template(
        raw.get("text"),
        info.get("name") or (raw.get("name") if portable else None),
        "Chatbob",
        info.get("local") is True or raw.get("local") is True,
    )
    if not item:
        return None
    # Keep every transferable instruction in the visible preview. Unknown
    # attributes, paths, model IDs and commands must never become settings.
    for key, value in (
        ("description", raw.get("description")),
        ("format", raw.get("output" if portable else "format")),
    ):
        cleaned = _clean(value)
        check(len(cleaned) <= 2000, "Beschreibung oder Ausgabeformat zu lang", 422)
        if cleaned:
            item.settings[key] = cleaned
    source = raw.get("fields")
    if isinstance(source, dict):
        mode = source.get("mode", "standard")
        check(mode in ("standard", "learn", "write", "copy"), "Vorlagenmodus prüfen", 422)
        fields = {}
        if mode != "standard":
            fields["mode"] = mode
        for key in ("tone", "audience", "length", "correction"):
            cleaned = _clean(source.get(key))
            check(len(cleaned) <= 360, "Vorlagenfeld zu lang", 422)
            if cleaned:
                fields[key] = cleaned
        if fields:
            item.settings["fields"] = fields
    if portable:
        _attachments(item, raw)
        if type(raw.get("omitted")) is int and 0 <= raw["omitted"] <= 25:
            item.omitted = raw["omitted"]
    return item


def _plain_answer(text):
    # Some exports inline hidden traces, tool events and private scratch work in assistant text.
    # Discard those blocks. An unclosed opener also discards its untrusted remainder.
    out, start, depth = [], 0, 0
    for tag in re.finditer(
        r"<(/?)(?:details|think|analysis|reasoning)\b[^>]{0,16384}>", text, re.IGNORECASE
    ):
        if not depth:
            out.append(text[start : tag.start()])
        depth = max(0, depth - 1) if tag.group(1) else depth + 1
        start = tag.end()
    if not depth:
        out.append(text[start:])
    return "".join(out)


def _visible_text(row, source):
    """Never copy provider messages, reasoning traces, tool instructions or multimodal objects."""
    if not isinstance(row, dict):
        return None
    meta = row.get("metadata")
    if (
        row.get("channel") not in (None, "final")
        or row.get("recipient") not in (None, "all")
        or row.get("tool_calls")
        or row.get("function_call")
        or row.get("hidden")
        or (
            isinstance(meta, dict)
            and (meta.get("is_visually_hidden_from_conversation") or meta.get("is_user_system_message"))
        )
    ):
        return None
    if source == "ChatGPT":
        author, content = row.get("author"), row.get("content")
        role = author.get("role") if isinstance(author, dict) else None
        if not isinstance(content, dict) or content.get("content_type") not in ("text", "multimodal_text"):
            return None
        value = content.get("parts")
    else:
        role = row.get("role")
        value = row.get("text" if source == "Chatbob" else "content")
    if role not in ("user", "assistant") or row.get("state") in ("restricted", "waiting", "running"):
        return None
    if isinstance(value, list):
        parts = []
        for part in value:
            if isinstance(part, dict) and part.get("type") == "text":
                part = part.get("text")
            if isinstance(part, str):
                parts.append(part)
        value = "\n".join(parts)
    text = _clean(value)
    if role == "assistant":
        text = _plain_answer(text)
    if not text.strip():
        return None
    check(len(text) <= 300000, "Einzelne Nachricht länger als 300.000 Zeichen", 413)
    return role, text


def _node_id(value):
    check(isinstance(value, str) and 0 < len(value) <= 256, "Ungültige Nachrichten-ID", 422)
    return value


def _graph(rows, source):
    """Reconstruct parents from identifiers within this entry only. Never resolve a supplied ID in SQL."""
    check(isinstance(rows, (dict, list)), INVALID, 422)
    check(len(rows) <= 3000, "Zu viele Knoten in einem Chat", 413)
    graph = {}
    previous = None
    for key, row in rows.items() if isinstance(rows, dict) else enumerate(rows):
        check(isinstance(row, dict), INVALID, 422)
        if isinstance(rows, dict):
            mid = _node_id(key)
            check(row.get("id", mid) == mid, "Nachrichten-ID passt nicht zum Schlüssel", 422)
            parent = row.get("parent" if source == "ChatGPT" else "parentId")
        else:
            mid = _node_id(row.get("id", f"@{key}"))
            parent = row.get("parent" if source == "Chatbob" else "parentId", previous)
        check(mid not in graph, "Doppelte Nachrichten-ID", 422)
        graph[mid] = (
            None if parent is None else _node_id(parent),
            row.get("message") if source == "ChatGPT" else row,
        )
        previous = mid
    return graph


def _attachments(item, row):
    files = row.get("files")
    if item.source == "ChatGPT" and isinstance(row.get("metadata"), dict):
        files = row["metadata"].get("attachments")
    if not isinstance(files, list):
        return
    check(len(files) <= 25, "Zu viele Anhänge an einer Nachricht", 413)
    for file in files:
        if not isinstance(file, dict):
            continue
        sha = file.get("hash")
        trusted_format = (
            item.source == "Chatbob" and isinstance(sha, str) and re.fullmatch("[a-f0-9]{64}", sha)
        )
        item.attachments.append(
            {
                "row": len(item.rows) - 1,
                "name": _name(file.get("name"), "Anhang"),
                "hash": sha if trusted_format else None,
            }
        )


def _linearize(item, graph, leaf):
    mapping = {}
    depths = {None: 0}
    for child in graph:
        pending, seen = [], set()
        node = child
        while node is not None and node not in mapping:
            check(node in graph and node not in seen, "Ungültige oder zyklische Chatverzweigung", 422)
            seen.add(node)
            pending.append(node)
            node = graph[node][0]
        parent = mapping.get(node)
        for mid in reversed(pending):
            row = graph[mid][1]
            visible = _visible_text(row, item.source)
            if visible:
                role, text = visible
                item.rows.append({"role": role, "text": text, "parent": parent})
                depths[len(item.rows) - 1] = depths[parent] + 1
                check(depths[len(item.rows) - 1] <= 850, "Ein Gesprächszweig ist zu lang", 413)
                parent = len(item.rows) - 1
                _attachments(item, row)
            elif row is not None:
                item.ignored += 1
            mapping[mid] = parent
    if not item.rows:
        return None
    if leaf is not None:
        check(_node_id(leaf) in mapping, "Aktiver Zweig fehlt", 422)
        item.leaf = mapping[leaf]
    if item.leaf is None:
        item.leaf = len(item.rows) - 1
    return item


def _entry(raw, template):
    if not isinstance(raw, dict):
        return None
    if template is not None or raw.get("format") == "chatbob-template/1":
        return _native_template(raw, template)
    if "format" not in raw and isinstance(raw.get("command"), str) and isinstance(raw.get("content"), str):
        return _template(raw["content"], raw.get("title") or raw["command"], "Open WebUI", False)
    fallback = "Importierter Chat"
    if raw.get("format") == "chatbob/1":
        item = Entry("Chatbob", _name(raw.get("name"), fallback), raw.get("local") is True)
        rows, leaf = raw.get("messages"), raw.get("leaf")
        check(isinstance(rows, list), INVALID, 422)
    elif "format" in raw:
        return None
    elif isinstance(raw.get("mapping"), dict):
        item = Entry("ChatGPT", _name(raw.get("title"), fallback))
        rows, leaf = raw["mapping"], raw.get("current_node")
    else:
        chat = raw.get("chat", raw)
        if not isinstance(chat, dict):
            return None
        history = chat.get("history")
        if isinstance(history, dict) and isinstance(history.get("messages"), dict) and history["messages"]:
            rows, leaf = history["messages"], history.get("currentId")
        elif isinstance(chat.get("messages"), list):
            rows, leaf = chat["messages"], None
        else:
            return None
        item = Entry("Open WebUI", _name(chat.get("title") or raw.get("title"), fallback))
    return _linearize(item, _graph(rows, item.source), leaf)


def parse_export(raw):
    try:
        items = []
        skipped = links = nodes = protected = 0
        records = _archive(raw) if raw.startswith(b"PK\x03\x04") else _records(_load(raw))
        for n, (value, template) in enumerate(records, 1):
            check(n <= MAX_ENTRIES, "Höchstens 500 Einträge je Import", 413)
            item = _entry(value, template)
            if not item:
                skipped += 1
                continue
            if item.credentials():
                protected += 1
                continue
            nodes += len(item.rows)
            links += len(item.attachments)
            check(nodes <= MAX_NODES and links <= MAX_LINKS, "Zu viele Nachrichten oder Anhänge", 413)
            items.append(item)
        if not items and protected:
            raise HTTPException(422, "Mögliche Zugangsdaten erkannt · vor dem Import entfernen")
        check(items, "Keine lesbaren Chats oder Vorlagen im unterstützten Format gefunden", 422)
        return items, skipped, protected
    except (
        BadZipFile,
        EOFError,
        RecursionError,
        ValueError,
        OSError,
        RuntimeError,
        OverflowError,
        struct.error,
        zlib.error,
        NotImplementedError,
    ):
        raise HTTPException(422, INVALID) from None


def _file_options(c, p, attachment, signature, key):
    """Match only the current revision of the user's own non-project files. No name-only match."""
    if not attachment["hash"]:
        return []
    matches = c.all(
        """SELECT r.id,r.rev,r.local,r.name FROM resources r JOIN versions v
                       ON v.object=r.id AND v.rev=r.rev WHERE r.owner=? AND r.kind='file'
                       AND r.project IS NULL AND r.deleted IS NULL AND r.expires IS NULL AND v.hash=?
                       ORDER BY r.updated DESC, r.id LIMIT 10""",
        p.id,
        attachment["hash"],
    )
    return [{**f, "token": digest(encode([signature, key, f]))} for f in matches]


def _preview(c, p, entries, skipped, signature, existing, known):
    names = Counter((item.kind, item.name.casefold()) for item in entries)
    result = []
    for i, item in enumerate(entries):
        name = (item.kind, item.name.casefold())
        files = []
        for j, file in enumerate(item.attachments):
            key = f"{i}-{j}"
            choices = _file_options(c, p, file, signature, key)
            files.append(
                {
                    "key": key,
                    "name": file["name"],
                    "row": file["row"],
                    "options": [{k: f[k] for k in ("name", "rev", "local", "token")} for f in choices],
                }
            )
        copy = item.settings.get("fields", {}).get("mode") == "copy"
        result.append(
            {
                "index": i,
                "source": item.source,
                "kind": item.kind,
                "name": item.name,
                "local": item.local,
                "rows": item.rows,
                "leaf": item.leaf,
                "files": files,
                "settings": item.settings,
                "omitted": item.omitted,
                "blocked": copy
                and (
                    len(files) != 1
                    or not files[0]["options"]
                    or not set(assistant_templates.REQUIRED) <= p.rights
                ),
                "ignored": item.ignored,
                "conflict": name in existing or names[name] > 1,
                "duplicate": item.stamp(p.id) in known,
            }
        )
    return {
        "entries": result,
        "skipped": skipped,
        "approval": cipher().encrypt(signature.encode()).decode(),
    }


def _resolve_links(c, p, item, index, choices, signature):
    linked = {}
    local = item.local or choices.local
    for j, attachment in enumerate(item.attachments):
        key = f"{index}-{j}"
        selected = choices.links.get(key)
        if selected is None:
            continue
        options = _file_options(c, p, attachment, signature, key)
        file = next((f for f in options if f["token"] == selected), None)
        check(file, "Datei oder Version geändert · Vorschau erneut prüfen", 409)
        local = local or bool(file["local"])
        files = linked.setdefault(attachment["row"], [])
        check(not any(f["id"] == file["id"] for f in files), "Doppelte Dateizuordnung", 422)
        files.append(
            {"kind": "file", "name": file["name"], "id": file["id"], "rev": file["rev"], "anchor": ""}
        )
    return linked, local


def _insert(c, p, entry, name, stamp, linked, local, context):
    meta = {"importSource": entry.source, "importStamp": stamp}
    if entry.kind == "template":
        draft = {"text": entry.rows[0]["text"], **entry.settings}
        if entry.settings.get("fields", {}).get("mode") == "copy":
            check(len(entry.attachments) == 1, "Genau eine Vorlagendatei auswählen", 422)
        if linked:
            draft["files"] = linked[0]
        # Repeat the same rights, size, credential and Office placeholder
        # checks as the editor, including the mandatory file for copy mode.
        checked = assistants.prepare(c, p, "template", name, draft, local)
        meta.update({key: checked[key] for key in draft})
        check(len(encode(meta)) < 100000, "Vorlage zu lang", 413)
        obj = make(c, p, "template", name, meta, local=local)
        version_item(c, p, obj)
        return obj["id"]
    chat = make(c, p, "chat", name, {**meta, "exclude": True}, local=local)
    ids = {None: None}
    for i, row in enumerate(entry.rows):
        info = {}
        if not context:
            info["omitFromContext"] = 1
        if row["role"] == "assistant":
            info["origin"] = {"model": "Import", "provider": entry.source}
        if i in linked:
            info["files"] = linked[i]
        ids[i] = message(c, chat["id"], ids[row["parent"]], row["role"], p, row["text"], meta=info)
    c.run("UPDATE resources SET meta=json_set(meta,'$.leaf',?) WHERE id=?", ids[entry.leaf], chat["id"])
    return chat["id"]


def _save(c, p, entries, skipped, signature, existing, known, choices):
    selected = set(choices.selected)
    check(
        len(selected) == len(choices.selected) and selected <= set(range(len(entries))),
        "Importauswahl prüfen",
        422,
    )
    valid_links = {f"{i}-{j}" for i in selected for j in range(len(entries[i].attachments))}
    check(set(choices.links) <= valid_links, "Dateizuordnung prüfen", 422)
    results = []
    for i in sorted(selected):
        item = entries[i]
        stamp = item.stamp(p.id)
        name = item.name
        key = (item.kind, name.casefold())
        row = {
            "kind": item.kind,
            "name": name,
            "source": item.source,
            "ignored": item.ignored,
            "files": len(item.attachments),
            "linked": 0,
            "rows": len(item.rows),
        }
        results.append(row)
        if stamp in known:
            row["status"] = "duplicate"
            continue
        if key in existing and choices.conflicts == "skip":
            row["status"] = "conflict"
            continue
        counter = 1
        while key in existing:
            counter += 1
            suffix = f" ({counter})"
            name = item.name[: 240 - len(suffix)] + suffix
            key = (item.kind, name.casefold())
        linked, local = _resolve_links(c, p, item, i, choices, signature)
        oid = _insert(c, p, item, name, stamp, linked, local, choices.context)
        existing.add(key)
        known.add(stamp)
        row.update(
            id=oid,
            name=name,
            local=local,
            linked=sum(map(len, linked.values())),
            status="created" if name == item.name else "renamed",
        )
    count = sum("id" in row for row in results)
    c.audit(p.id, "import.private", result=f"{count}/{len(results)}")
    return {
        "entries": results,
        "created": count,
        "skipped": skipped,
        "unselected": len(entries) - len(selected),
    }


def process(raw, session, choices):
    # Older previews did not display a template's output fields or attachment
    # options. An upgrade requires a new review before importing those values.
    signature = digest(encode(["private-import/2", session, digest(raw)]))
    if choices:
        confirm(signature, choices.approval)
    entries, skipped, protected = parse_export(raw)
    with db(choices is not None) as c:
        p = current(c, session)
        permissions(p)
        resources = c.all(
            """SELECT kind,name,json_extract(meta,'$.importStamp') AS stamp FROM resources
                         WHERE owner=? AND kind IN ('template','chat') AND deleted IS NULL
                         AND project IS NULL AND expires IS NULL""",
            p.id,
        )
        existing = {(r["kind"], r["name"].casefold()) for r in resources}
        known = {r["stamp"] for r in resources if r["stamp"]}
        if choices is None:
            result = _preview(c, p, entries, skipped, signature, existing, known)
        else:
            result = _save(c, p, entries, skipped, signature, existing, known, choices)
        return {**result, "protected": protected}


async def _handle(req, p, commit):
    permissions(p)
    check(SLOTS.acquire(blocking=False), "Andere Importe laufen · gleich erneut versuchen", 429)
    try:
        try:
            async with asyncio.timeout(60):
                data, selection = await upload(req, commit)
        except TimeoutError:
            raise HTTPException(408, "Dateiübertragung dauerte zu lange") from None
        return await run_in_threadpool(process, data, p.session, selection)
    finally:
        SLOTS.release()


@router.post("/preview")
async def preview(req: Request, p: User):
    return await _handle(req, p, False)


@router.post("/apply")
async def apply_import(req: Request, p: User):
    return await _handle(req, p, True)
