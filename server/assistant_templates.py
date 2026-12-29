"""Fill explicitly marked DOCX/PPTX text in a new copy. No inference and no caller-supplied operations."""

from __future__ import annotations

import re
from base64 import urlsafe_b64decode
from collections import Counter
from datetime import date
from io import BytesIO
from zipfile import ZipFile

from fastapi import APIRouter, HTTPException
from lxml import etree as ET
from pydantic import BaseModel, ConfigDict, Field

from . import extension_directory
from .auth import User
from .db import check, db, decode, digest, encode, now, seal
from .fileguard import filename, inspect, xml
from .policy import current, make, policy_local, require

router = APIRouter()
REQUIRED = ("chat", "office", "upload", "export")
TOKEN = re.compile(r"\{\{[^{}\r\n]{1,250}\}\}")
BAD_FIELD = "Ungültiger Platzhalter · Text, Zahl, Datum, Zeitraum oder Auswahl prüfen"
UNSUPPORTED = "Platzhalter nur zusammenhängend im Absatz, in einer Word-Tabellenzelle oder im Textfeld einer Folie einsetzen"
CHANGED = "Datei, Freigabe oder Zielbereich geändert · neu prüfen"
STYLE = "Text oder Formatierung konnte nicht vollständig erhalten werden. Kopie verworfen."
DAY = r"\d{4}-\d{2}-\d{2}"


class Version(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    rev: int = Field(ge=1, le=2**53)
    release: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")


class Fill(Version):
    values: dict[str, str] = Field(min_length=1, max_length=50)
    stamp: str = Field(pattern=r"^[a-f0-9]{64}$")
    name: str = Field(min_length=1, max_length=150)


class Decision(Fill):
    approval: str = Field(min_length=1, max_length=1024)
    reviewed: bool
    ack: bool = False


def source(c, p, ref):
    check(p.scope is None)
    check(type(ref.get("rev")) is int and 1 <= ref["rev"] <= 2**53, "Dateiversion prüfen", 422)
    for right in REQUIRED:
        p.need(right)
    f = require(c, p, ref["id"], "file", "use")
    require(c, p, f["id"], "file", "edit")
    require(c, p, f["id"], "file", "download")
    check(
        not f["expires"] and f["meta"]["ext"] in ("docx", "pptx") and not ref.get("anchor"),
        "Eine dauerhaft gespeicherte DOCX- oder PPTX-Datei wählen",
        422,
    )
    project = require(c, p, f["project"], "project", "edit") if f["project"] else None
    r = c.one("SELECT hash,anchors FROM versions WHERE object=? AND rev=?", f["id"], ref["rev"])
    check(r, "Vorlagendatei fehlt", 404)
    return {
        "id": f["id"],
        "name": f["name"],
        "rev": ref["rev"],
        "current": f["rev"],
        "ext": f["meta"]["ext"],
        "hash": r["hash"],
        "local": policy_local(c, f),
        "project": f["project"],
        "projectName": project["name"] if project else None,
    }, r["anchors"]


def _audience(c, project):
    """Bind the destination owner's, grantees' and effective nested groups' identities privately."""
    if not project:
        return None
    grants = c.all(
        """SELECT audience,target,actions,expires FROM grants
        WHERE object=? AND (expires IS NULL OR expires>?) ORDER BY audience,target""",
        project,
        now(),
    )
    groups = {r["target"] for r in grants if r["audience"] == "group"}
    members = []
    if "all" in groups:
        members = c.all("SELECT id FROM accounts WHERE state='active' ORDER BY id")
    elif groups:
        members = c.all(
            """WITH RECURSIVE linked(gid) AS (
            SELECT value FROM json_each(?)
            UNION SELECT g.id FROM groups g,json_each(g.parents) parent JOIN linked ON parent.value=linked.gid
        )
        SELECT DISTINCT m.owner FROM members m JOIN accounts a ON m.owner=a.id
        WHERE a.state='active' AND m.gid IN linked ORDER BY m.owner""",
            encode(sorted(groups)),
        )
    return [c.one("SELECT owner,rev FROM resources WHERE id=?", project), grants, members]


def _tokens(text):
    rest = TOKEN.sub("", text)
    check("{{" not in rest and "}}" not in rest, BAD_FIELD, 422)
    return TOKEN.findall(text)


def fields(anchors):
    labels = {}
    occurrences = []
    items = {}
    for a in anchors:
        for key in _tokens(a["raw"]):
            check(
                not a["anchor"].endswith(".notes") and not a["anchor"].startswith(("header", "footer")),
                UNSUPPORTED,
                422,
            )
            occurrences.append(key)
            check(len(occurrences) <= 100, "Höchstens 100 Platzhalter", 413)
            if key in items:
                continue
            label, sep, definition = key[2:-2].partition(":")
            label = label.strip()
            kind, *options = [part.strip() for part in definition.split("|")] if sep else ["text"]
            check(
                re.fullmatch(r"[\w][\w .()/%-]{0,59}", label) and label.casefold() not in labels,
                BAD_FIELD,
                422,
            )
            labels[label.casefold()] = key
            if kind == "choice":
                check(
                    2 <= len(set(options)) == len(options) <= 16 and all(0 < len(s) <= 60 for s in options),
                    BAD_FIELD,
                    422,
                )
            else:
                check(not options and kind in ("text", "number", "date", "period"), BAD_FIELD, 422)
            items[key] = {"key": key, "name": label, "type": kind, "options": options}
    check(items, "Keine ausfüllbaren Felder gefunden. Zum Beispiel {{Thema}} im Dokument einfügen.", 422)
    check(len(items) <= 50, "Höchstens 50 verschiedene Felder", 413)
    return list(items.values()), Counter(occurrences)


def _markup(raw, ext, occurrences, values=None, output=None):
    """Match actual text nodes to editor anchors. Reject hidden fields and run/style changes."""
    counters = Counter()
    permitted = re.compile(r"word/document\.xml" if ext == "docx" else r"ppt/slides/slide[0-9]+\.xml")
    expected = {}
    with ZipFile(BytesIO(raw)) as archive:
        for path in archive.namelist():
            part = archive.read(path)
            if not path.lower().endswith((".xml", ".rels")):
                if output is not None:
                    expected[path] = (False, digest(part))
                continue
            # This scan also catches braces split over multiple runs or encoded as XML references.
            if b"{" not in part and b"}" not in part and b"&#" not in part and b"\0" not in part:
                continue
            root = xml(part)
            joined = "".join(root.itertext())
            nodes = Counter()
            for node in root.iter():
                if any("{{" in v or "}}" in v for v in node.attrib.values()):
                    raise HTTPException(422, UNSUPPORTED)
                if not node.text or not ("{{" in node.text or "}}" in node.text):
                    continue
                check(
                    permitted.fullmatch(path) and isinstance(node.tag, str) and node.tag.endswith("}t"),
                    UNSUPPORTED,
                    422,
                )
                check(
                    not node.xpath(
                        "ancestor::*[local-name()='tbl' or local-name()='hlinkClick' or local-name()='fld' or local-name()='hyperlink' or local-name()='txbxContent']"
                    )
                    if ext == "pptx"
                    else not node.xpath(
                        "ancestor::*[local-name()='hyperlink' or local-name()='txbxContent' or local-name()='fldSimple']"
                    ),
                    UNSUPPORTED,
                    422,
                )
                if ext == "pptx":
                    check(
                        not node.getparent().xpath(
                            ".//*[local-name()='hlinkClick' or local-name()='hlinkMouseOver']"
                        ),
                        UNSUPPORTED,
                        422,
                    )
                nodes.update(_tokens(node.text))
                if values is not None:
                    node.text = TOKEN.sub(lambda m: values.get(m[0], m[0]), node.text)
            check(nodes == Counter(_tokens(joined)), UNSUPPORTED, 422)
            counters.update(nodes)
            if nodes and output is not None:
                expected[path] = (True, _fingerprint(root))
    check(counters == occurrences, UNSUPPORTED, 422)
    if output is not None:
        with ZipFile(BytesIO(output)) as after:
            for path, (markup, fingerprint) in expected.items():
                check(path in after.namelist(), STYLE, 409)
                actual = after.read(path)
                check(
                    (_fingerprint(xml(actual)) if markup else digest(actual)) == fingerprint,
                    STYLE,
                    409,
                )


def _fingerprint(root):
    try:
        return digest(ET.tostring(root, method="c14n"))
    except ET.C14NError:
        raise HTTPException(422, STYLE) from None


def _values(specs, values):
    check({f["key"] for f in specs} == set(values), BAD_FIELD, 422)
    for field in specs:
        value = values[field["key"]]
        check(
            value.strip()
            and len(value) <= 600
            and not re.search(r"[\x00-\x1f\u202a-\u202e\u2066-\u2069]|\{\{|\}\}", value),
            "Feldinhalt prüfen",
            422,
        )
        kind = field["type"]
        if kind == "number":
            check(re.fullmatch(r"[+-]?[0-9]{1,24}(?:[.,][0-9]{1,12})?", value), "Zahl prüfen", 422)
        elif kind == "choice":
            check(value in field["options"], "Auswahl prüfen", 422)
        elif kind in ("date", "period"):
            parts = value.split(" – ")
            check(
                len(parts) == (2 if kind == "period" else 1) and all(re.fullmatch(DAY, d) for d in parts),
                "Datum prüfen",
                422,
            )
            try:
                days = [date.fromisoformat(d) for d in parts]
            except ValueError:
                raise HTTPException(422, "Datum prüfen") from None
            check(days[0] <= days[-1], "Zeitraum prüfen", 422)


def _state(c, p, oid, body):
    user = current(c, p.session)
    check(user.scope is None)
    obj = require(c, user, oid, "template", "use")
    if body.release:
        extension_directory.check_release(c, user, body.release, oid, "template")
    meta = obj["meta"]
    check(
        obj["rev"] == body.rev
        and meta.get("fields", {}).get("mode") == "copy"
        and len(meta.get("files", [])) == 1,
        CHANGED,
        409,
    )
    info, anchors = source(c, user, meta["files"][0])
    info["local"] = bool(info["local"] or policy_local(c, obj))
    stamp = digest(
        encode([p.session, user.id, oid, body.rev, body.release, info, _audience(c, info["project"])])
    )
    return user, info, anchors, stamp


def _data(c, info):
    row = c.one("SELECT data FROM versions WHERE object=? AND rev=?", info["id"], info["rev"])
    check(row and digest(row["data"]) == info["hash"], CHANGED, 409)
    return row["data"]


def _schema(raw, info, anchors):
    inspect(raw, info["ext"])
    rows = decode(anchors)
    specs, occurrences = fields(rows)
    _markup(raw, info["ext"], occurrences)
    return rows, specs, occurrences


@router.get("/document-fields/{fid}")
def probe(fid: str, rev: int, p: User):
    with db() as c:
        user = current(c, p.session)
        info, anchors = source(c, user, {"id": fid, "rev": rev})
        raw = _data(c, info)
    _, specs, _ = _schema(raw, info, anchors)
    with db() as c:
        check(source(c, current(c, p.session), {"id": fid, "rev": rev})[0] == info, CHANGED, 409)
    return {"fields": specs}


@router.post("/{oid}/document-fields")
def form(oid: str, body: Version, p: User):
    with db() as c:
        _, info, anchors, stamp = _state(c, p, oid, body)
        raw = _data(c, info)
    _, specs, _ = _schema(raw, info, anchors)
    with db() as c:
        check(_state(c, p, oid, body)[3] == stamp, CHANGED, 409)
    return {"fields": specs, "source": info, "stamp": stamp}


def _prepare(oid, p, body):
    from .documents import prepare

    with db() as c:
        user, info, anchors, stamp = _state(c, p, oid, body)
        check(stamp == body.stamp, CHANGED, 409)
        raw = _data(c, info)
    name = body.name.strip() + "." + info["ext"]
    check(body.name.strip() and name.casefold() != info["name"].casefold(), "Neuen Dateinamen wählen", 422)
    filename(name)
    rows, specs, occurrences = _schema(raw, info, anchors)
    _values(specs, body.values)
    ops = [
        {
            "target": a["anchor"],
            "before": a["raw"],
            "value": TOKEN.sub(lambda m: body.values[m[0]], a["raw"]),
        }
        for a in rows
        if TOKEN.search(a["raw"])
    ]
    result, parsed, changes = prepare(user, info["id"], info["rev"], ops, copying=True)
    _markup(raw, info["ext"], occurrences, body.values, result)
    check(changes == [{**op, "direct": True} for op in ops], STYLE, 409)
    if parsed["type"] == "slides":
        slides = {slide["id"]: i for i, slide in enumerate(parsed["slides"], 1)}
        for change in changes:
            change["slide"] = slides[change["target"].split(".")[0]]
    plan = {"name": name, "source": info, "changes": changes, "warnings": parsed["warnings"]}
    signature = digest(encode(["office-copy-v1", p.session, stamp, plan]))
    return result, parsed, plan, signature


@router.post("/{oid}/preview-copy")
def preview(oid: str, body: Fill, p: User):
    _, _, plan, sig = _prepare(oid, p, body)
    with db() as c:
        check(_state(c, p, oid, body)[3] == body.stamp, CHANGED, 409)
    return {**plan, "approval": seal(sig)}


@router.post("/{oid}/apply-copy")
def apply_copy(oid: str, body: Decision, p: User):
    from .chat import confirm
    from .documents import store
    from .fileguard import media_type

    check(body.reviewed, "Kopie ausdrücklich bestätigen", 428)
    raw, parsed, plan, sig = _prepare(oid, p, body)
    check(not plan["warnings"] or body.ack, "Formathinweise prüfen", 428)
    with db(True) as c:
        user, info, _, stamp = _state(c, p, oid, body)
        check(stamp == body.stamp, CHANGED, 409)
        confirm(sig, body.approval)
        # One reviewed preview can only create one copy, including simultaneous clicks.
        key = digest(b"office-copy-v1:" + urlsafe_b64decode(body.approval))[:32]
        check(not c.one("SELECT 1 FROM resources WHERE id=?", key), "Kopie bereits erstellt", 409)
        ext = info["ext"]
        target = make(
            c,
            user,
            "file",
            plan["name"],
            {"ext": ext, "mime": media_type(raw, ext)},
            info["project"],
            info["local"],
            oid=key,
        )
        copied = store(c, user, target, raw, parsed, "Vorlage ausgefüllt", origin="copy")
        return {"file": copied}
