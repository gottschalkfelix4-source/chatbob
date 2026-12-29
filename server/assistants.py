"""Private assistant trials, versioned publication and per-visitor dependency checks."""

from __future__ import annotations

import re

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from . import assistant_templates, extension_directory
from .auth import User
from .db import check, db, decode, digest, encode, now
from .policy import allowed, current, make, policy_local, require, resource, unpack
from .providers import external, get_model

router = APIRouter(prefix="/api/assistants")
router.include_router(extension_directory.router)
router.include_router(assistant_templates.router)

# Defense in depth. Neither arbitrary nested settings nor provider credentials are a supported field.
CREDENTIAL = re.compile(
    r"\b(?:sk|rk|ghp|github_pat)[_-][\w-]{12,}|-----BEGIN [\w ]*PRIVATE KEY-----"
    r"|\bbearer\s+\S{8,}|(?:api[_ -]?key|password|passwort|access[_ -]?token)\s*[:=]\s*\S{6,}"
    r"|https?://[^/\s@:]+:[^/\s@]+@",
    re.IGNORECASE,
)
GENERAL = {"favorite", "archive", "section", "tags", "folder", "pinned"}


class Version(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    rev: int = Field(ge=1)


class Test(Version):
    model: str = Field(min_length=1, max_length=128)


class Review(Version):
    reviewed: bool
    trialStamp: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")


class FileRef(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: str = Field(min_length=1, max_length=128)
    rev: int = Field(ge=1, le=2**53)


class Selection(Version):
    files: list[FileRef] = Field(default_factory=list, max_length=25)
    release: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")


def _string(value, size):
    check(
        isinstance(value, str) and len(value) <= size and "\x00" not in value, "Text oder Länge prüfen", 422
    )
    return value


def _strings(value, size, number):
    check(isinstance(value, list) and len(value) <= number, "Anzahl der Einträge prüfen", 422)
    return [_string(x, size) for x in value if x]


def _private_content(name, meta):
    check(
        not CREDENTIAL.search(name + "\n" + encode(meta)),
        "Zugangsdaten entfernen und den vorgesehenen Dienst verwenden",
        422,
    )


def _file(c, p, ref):
    check(isinstance(ref, dict) and isinstance(ref.get("id"), str), "Dateiverweis prüfen", 422)
    try:
        doc = require(c, p, ref["id"], "file", "use")
    except HTTPException:
        raise HTTPException(
            404, "Referenzdatei fehlt oder wurde nicht zur Verwendung freigegeben"
        ) from None
    check(not doc["expires"], "Temporäre Datei zuerst speichern", 422)
    rev = ref.get("rev") if ref.get("rev") is not None else doc["rev"]
    check(
        type(rev) is int
        and 1 <= rev <= 2**53
        and c.one("SELECT 1 FROM versions WHERE object=? AND rev=?", doc["id"], rev),
        "Dateiversion nicht verfügbar",
        409,
    )
    return {
        "id": doc["id"],
        "rev": rev,
        "anchor": _string(ref.get("anchor", ""), 220),
        "name": doc["name"],
        "local": policy_local(c, doc),
        "ext": doc["meta"].get("ext", ""),
    }


def _tool(c, p, ref, local, *, publication=False, credentials=True, keys=None):
    from .tools import get_tool

    if isinstance(ref, str):
        ref = {"id": ref}
    check(isinstance(ref, dict) and isinstance(ref.get("id"), str), "Werkzeugverweis prüfen", 422)
    try:
        item, connection = get_tool(c, p, ref["id"])
    except HTTPException as error:
        raise HTTPException(error.status_code, "Werkzeug, Verbindung oder Funktionsrecht fehlt") from None
    check(ref.get("rev", item["rev"]) == item["rev"], "Werkzeug wurde geändert · erneut auswählen", 409)
    check(not local or not external(connection), "Nur lokal · dieses Werkzeug kann Daten weiterleiten")
    check(not publication or not connection["meta"].get("personal"), "Persönliche Verbindung nicht teilbar")
    if item["meta"]["auth"] == "personal" and credentials:
        # Only check the presence of the visitor's own credential. Never read or decrypt it.
        key = c.one(
            """SELECT r.id FROM resources r JOIN vault v ON r.id=v.id
                    WHERE r.owner=? AND r.kind='toolkey' AND json_extract(meta,'$.tool')=?
                    AND json_extract(meta,'$.rev')=? AND json_extract(meta,'$.connectionRev')=?
                    AND r.deleted IS NULL AND (r.expires IS NULL OR r.expires>?)""",
            p.id,
            item["id"],
            item["rev"],
            connection["rev"],
            now(),
        )
        check(
            key,
            "Eigenen Zugang für das ausgewählte Werkzeug verbinden",
            409,
        )
        if keys is not None:
            keys.append(key["id"])
    return {"id": item["id"], "rev": item["rev"], "name": item["name"], "risk": item["meta"]["risk"]}


def _model(c, p, mid, local, publication=False):
    try:
        model, connection = get_model(c, p, mid, local)
    except HTTPException as error:
        if error.status_code == 404:
            raise HTTPException(404, "Modell fehlt oder wurde nicht zur Verwendung freigegeben") from None
        raise
    check(
        not publication or not connection["meta"]["personal"],
        "Vor der Veröffentlichung ein gemeinsam verwaltetes Modell auswählen",
    )
    return {"model": model["id"], "modelRev": model["rev"], "connectionRev": connection["rev"]}


def _dependencies(c, p, meta, local, *, publication=False, saving=False, keys=None):
    refs = meta.get("files", [])
    check(isinstance(refs, list) and len(refs) <= 25, "Höchstens 25 Referenzdateien", 422)
    files = [_file(c, p, ref) for ref in refs]
    if isinstance(meta.get("fields"), dict) and meta["fields"].get("mode") == "copy":
        check(len(files) == 1, "Genau eine Vorlagendatei auswählen", 422)
        _, anchors = assistant_templates.source(c, p, files[0])
        assistant_templates.fields(decode(anchors))
    check(len({ref["id"] for ref in files}) == len(files), "Datei nur einmal zuordnen", 422)
    local = bool(local or any(f["local"] for f in files))
    refs = meta.get("tools", [])
    check(isinstance(refs, list) and len(refs) <= 16, "Höchstens 16 Werkzeuge", 422)
    tools = [
        _tool(c, p, ref, local, publication=publication, credentials=not saving, keys=keys) for ref in refs
    ]
    check(len({ref["id"] for ref in tools}) == len(tools), "Werkzeug nur einmal zuordnen", 422)
    model = {}
    if meta.get("model"):
        model = _model(c, p, _string(meta["model"], 128), local, publication)
        if not saving:
            check(
                all(meta.get(k, v) == v for k, v in model.items()),
                "Modellprofil oder Verbindung geändert · Entwurf erneut speichern und prüfen",
                409,
            )
    return {"files": files, "tools": tools, "model": model, "local": local}


def _access(c, p, a, local, *, publication=False):
    """Bind the concrete dependencies and the visitor's credential identities to this use."""
    keys = []
    deps = _dependencies(c, p, a["meta"], local, publication=publication, keys=keys)
    return deps, digest(encode([a["id"], a["rev"], deps, keys]))


def verify_access(c, p, a, ref):
    if ref.get("assistantRelease"):
        extension_directory.check_release(c, p, ref["assistantRelease"], a["id"], "assistant")
    _, stamp = _access(c, p, a, policy_local(c, a) or ref["assistantLocal"])
    check(stamp == ref["assistantAccess"], "Abhängigkeiten des Assistenten geändert", 409)


def _issues(c, user, meta, local):
    """Explain *all* missing references by position only, never by inaccessible names or IDs."""
    issues = []
    for pos, ref in enumerate(meta.get("files", []), 1):
        try:
            file = _file(c, user, ref)
            local = local or file["local"]
        except HTTPException as error:
            issues.append({"kind": "file", "number": pos, "reason": error.detail})
    for pos, ref in enumerate(meta.get("tools", []), 1):
        try:
            _tool(c, user, ref, local)
        except HTTPException as error:
            issues.append({"kind": "tool", "number": pos, "reason": error.detail})
    if meta.get("model"):
        try:
            model = _model(c, user, meta["model"], local)
            check(
                all(meta.get(k, v) == v for k, v in model.items()),
                "Modellprofil erneut speichern und prüfen",
                409,
            )
        except HTTPException as error:
            issues.append({"kind": "model", "number": 1, "reason": error.detail})
    return issues


def _definitions(meta, kind):
    data = {"description": _string(meta.get("description", ""), 2000)}
    for key in ("section", "folder"):
        if key in meta:
            data[key] = _string(meta[key], 240)
    for key in ("favorite", "archive", "pinned"):
        if key in meta:
            data[key] = bool(meta[key])
    if "tags" in meta:
        data["tags"] = _strings(meta["tags"], 120, 50)
    if kind == "assistant":
        memory = meta.get("memory", "none")
        check(memory in ("none", "personal"), "Gedächtnisbereich prüfen", 422)
        data.update(memory=memory, starters=_strings(meta.get("starters", []), 600, 12))
        for key, limit in (("instructions", 32000), ("style", 2000), ("icon", 40), ("format", 2000)):
            data[key] = _string(meta.get(key, ""), limit)
    else:
        text = _string(meta.get("text", ""), 95000)
        check(
            text.strip() and len(re.findall(r"\{\{[^{}]+\}\}", text)) <= 100,
            "Vorlagentext oder Anzahl der Felder prüfen",
            422,
        )
        settings = meta.get("fields") or {}
        check(isinstance(settings, dict), "Vorlagenfelder prüfen", 422)
        mode = settings.get("mode", "standard")
        check(mode in ("standard", "learn", "write", "copy"), "Vorlagenmodus prüfen", 422)
        fields = {
            k: _string(settings.get(k, ""), 360) for k in ("tone", "audience", "length", "correction")
        }
        data.update(
            text=text, format=_string(meta.get("format", ""), 2000), fields={**fields, "mode": mode}
        )
    return data


def prepare(c, p, kind, name, meta, local, o=None, *, restoring=False):
    """The sole write boundary for regular creation, editing and version restoration."""
    p.need("chat")
    check(kind in ("assistant", "template") and isinstance(meta, dict), "Definition prüfen", 422)
    check(o is None or o["owner"] == p.id, "Nur Eigentümer können die Definition ändern")
    data = _definitions(meta, kind)
    deps = _dependencies(c, p, meta, local, saving=True)
    data["files"] = [{k: ref[k] for k in ("id", "rev", "anchor")} for ref in deps["files"]]
    if kind == "assistant":
        if o:
            _close_trial(c, o)
        data["tools"] = [{"id": x["id"], "rev": x["rev"]} for x in deps["tools"]]
        data.update(deps["model"])
        # A caller cannot self-certify by supplying draft=false or restoration metadata.
        data["draft"] = True
        if o and not restoring and not o["meta"].get("draft", True):
            unchanged = (
                name == o["name"]
                and bool(local) == bool(o["local"])
                and all(v == o["meta"].get(k) for k, v in data.items() if k not in GENERAL | {"draft"})
                and data.get("model") == o["meta"].get("model")
            )
            if unchanged and o["meta"].get("verifiedRevision") == o["rev"]:
                data.update(draft=False, verifiedRevision=o["rev"] + 1)
        if o and data["draft"]:
            c.run("DELETE FROM grants WHERE object=?", o["id"])
    elif o:
        for key in ("importSource", "importStamp"):
            if key in o["meta"]:
                data[key] = o["meta"][key]
    check(len(encode(data)) < 100000, "Definition zu lang", 413)
    _private_content(_string(name, 240), data)
    return data


def _verified(obj):
    return not obj["meta"].get("draft", True) and obj["meta"].get("verifiedRevision") == obj["rev"]


def share_check(c, p, obj, actions):
    p.need("share")
    check(obj["owner"] == p.id, "Nur Eigentümer können veröffentlichen")
    check(
        isinstance(actions, list) and all(x in ("view", "use", "download") for x in actions),
        "Ansehen, Verwenden oder Herunterladen wählen",
        422,
    )
    if obj["kind"] == "assistant":
        check(_verified(obj), "Zuerst privat testen und veröffentlichen", 409)
    _private_content(obj["name"], obj["meta"])
    _dependencies(c, p, obj["meta"], policy_local(c, obj), publication=True)


def conversation(c, p, body, chat):
    """Called before personal preferences, history, retrieval and model selection."""
    trial = chat["meta"] if chat and chat["meta"].get("assistantTest") else None
    if trial:
        check(
            chat["owner"] == p.id
            and p.scope is None
            and chat["expires"]
            and body.assistant == trial["assistantTest"]
            and not body.project
            and body.noPersonal
            and body.web == "off"
            and body.mode == "auto"
            and body.temporary
            and not body.collection
            and not body.files
            and not body.edit
            and not body.vision
            and not body.regenerate
            and not body.params
            and body.output is None
            and not body.search
            and not body.questions
            and not body.exclude
            and body.teamRevision is None
            and body.teamReply is None
            and len(body.models) == 1
            and body.parent == trial.get("leaf")
            and not body.continueFiles,
            "Testgespräch ausschließlich im privaten Testbereich fortsetzen",
        )
    release = getattr(body, "assistantRelease", None)
    revision = getattr(body, "assistantRevision", None)
    check(revision is None or body.assistant, "Assistent fehlt", 422)
    if release is not None:
        check(body.assistant and not trial, "Verzeichniszuordnung prüfen", 422)
        extension_directory.check_release(c, p, release, body.assistant, "assistant")
    if not body.assistant:
        return {}
    a = require(c, p, body.assistant, "assistant", "use")
    check(revision is None or a["rev"] == revision, "Assistent geändert · erneut auswählen", 409)
    check(a["owner"] == p.id or _verified(a), "Assistent ist ein privater Entwurf")
    if a["meta"].get("memory") != "personal" or trial:
        body.noPersonal = True
    deps, stamp = _access(c, p, a, policy_local(c, a) or body.local or (chat and policy_local(c, chat)))
    body.local = deps["local"]
    if trial:
        check(
            trial["assistantRev"] == a["rev"]
            and trial.get("access") == stamp
            and trial["target"] == _model(c, p, body.models[0], body.local),
            "Testaufbau geändert · Test zurücksetzen",
            409,
        )
    if a["meta"].get("model"):
        check(body.models == [a["meta"]["model"]], "Das Modellprofil des Assistenten auswählen", 409)
    return {"assistantAccess": stamp, "assistantRelease": release, "assistantLocal": body.local}


def _owner(c, p, oid, rev):
    user = current(c, p.session)
    user.need("chat")
    a = require(c, user, oid, "assistant", "edit")
    check(user.scope is None and a["owner"] == user.id, "Nur Eigentümer können Tests verwalten")
    check(a["rev"] == rev, "Assistent wurde geändert · erneut öffnen", 409)
    return user, a


def _trial(c, a):
    row = c.one(
        """SELECT * FROM resources WHERE kind='chat' AND owner=? AND deleted IS NULL
              AND project IS NULL AND expires>? AND json_extract(meta,'$.assistantTest')=?
              AND json_extract(meta,'$.assistantRev')=? ORDER BY created DESC LIMIT 1""",
        a["owner"],
        now(),
        a["id"],
        a["rev"],
    )
    if not row:
        return None
    chat = unpack(row)
    busy = c.one("SELECT 1 FROM messages WHERE chat=? AND state IN ('waiting','running')", chat["id"])
    complete = c.one(
        """SELECT 1 FROM messages m JOIN jobs j ON j.id=m.id
                   WHERE m.chat=? AND m.id=? AND m.owner=? AND j.owner=m.owner AND m.role='assistant'
                   AND m.state='done' AND j.state='done' AND length(trim(m.text))>0
                   AND json_extract(m.meta,'$.error') IS NULL""",
        chat["id"],
        chat["meta"].get("leaf"),
        a["owner"],
    )
    return {
        "id": chat["id"],
        "target": chat["meta"]["target"],
        "stamp": digest(encode([chat["id"], a["rev"], chat["meta"].get("leaf")])),
        "expires": chat["expires"],
        "busy": bool(busy),
        "ready": bool(complete and not busy),
    }


def _close_trial(c, a, expected=None):
    existing = _trial(c, a)
    if expected is not None:
        check(existing and existing["stamp"] == expected, "Testverlauf geändert · erneut prüfen", 409)
    if existing:
        check(not existing["busy"], "Laufenden Test zuerst stoppen", 409)
        c.run("DELETE FROM resources WHERE id=?", existing["id"])


@router.get("/{oid}/status")
def status(oid: str, p: User, release: str | None = None):
    p.need("chat")
    with db() as c:
        p = current(c, p.session)
        obj = require(c, p, oid)
        check(obj["kind"] in ("assistant", "template"))
        if release is not None:
            extension_directory.check_release(c, p, release, oid, obj["kind"])
        owner = obj["owner"] == p.id
        assistant = obj["kind"] == "assistant"
        published = assistant and _verified(obj)
        result = {
            "rev": obj["rev"],
            "published": published,
            "owner": owner,
            "local": policy_local(c, obj),
            "trial": _trial(c, obj) if assistant and owner else None,
            "files": [],
            "tools": [],
        }
        try:
            check(allowed(c, p, obj, "use"), "Freigabe zum Verwenden fehlt")
            check(not assistant or owner or published, "Privater Entwurf")
            deps, stamp = _access(c, p, obj, result["local"])
            result.update(deps)
            if result["trial"]:
                trial_chat = resource(c, result["trial"]["id"], "chat")
                target = result["trial"]["target"]
                check(
                    trial_chat["meta"].get("access") == stamp
                    and target == _model(c, p, target["model"], result["local"]),
                    "Testaufbau geändert · Test zurücksetzen",
                    409,
                )
        except HTTPException as error:
            result["problem"] = error.detail
            if allowed(c, p, obj, "use") and (not assistant or owner or published):
                result["issues"] = _issues(c, p, obj["meta"], result["local"])
            if result["trial"]:
                result["trial"]["ready"] = False
        return result


@router.post("/{oid}/resolve")
def resolve(oid: str, body: Selection, p: User):
    """Check all references again at insertion time. Typed user values stay in the browser."""
    with db() as c:
        user = current(c, p.session)
        user.need("chat")
        obj = require(c, user, oid, "template", "use")
        check(obj["meta"].get("fields", {}).get("mode") != "copy", "Dateivorlage direkt ausfüllen", 422)
        if body.release is not None:
            extension_directory.check_release(c, user, body.release, oid, "template")
        check(obj["rev"] == body.rev, "Vorlage geändert · erneut öffnen", 409)
        fixed = obj["meta"].get("files", [])
        deps = _dependencies(
            c, user, {"files": [*fixed, *(f.model_dump() for f in body.files)]}, policy_local(c, obj)
        )
        return {"files": deps["files"], "local": deps["local"]}


@router.post("/{oid}/trial")
def trial(oid: str, body: Test, p: User):
    """Only creates the private shell. /plan and /send enforce normal consent, cost and ACL checks."""
    with db(True) as c:
        user, a = _owner(c, p, oid, body.rev)
        deps, stamp = _access(c, user, a, policy_local(c, a))
        check(
            not a["meta"].get("model") or a["meta"]["model"] == body.model,
            "Modellprofil des Assistenten auswählen",
            409,
        )
        target = _model(c, user, body.model, deps["local"])
        existing = _trial(c, a)
        if existing:
            check(existing["target"] == target, "Anderes Modellprofil · Test zurücksetzen", 409)
            check(
                resource(c, existing["id"], "chat")["meta"].get("access") == stamp,
                "Testaufbau geändert · Test zurücksetzen",
                409,
            )
            return existing
        make(
            c,
            user,
            "chat",
            "Privater Assistententest",
            {
                "assistantTest": a["id"],
                "assistantRev": a["rev"],
                "target": target,
                "access": stamp,
                "exclude": True,
                "noPersonal": True,
            },
            local=deps["local"],
            temp=True,
        )
        return _trial(c, a)


@router.delete("/{oid}/trial")
def reset(oid: str, rev: int, p: User, ifMatch: str | None = None):
    with db(True) as c:
        _, a = _owner(c, p, oid, rev)
        _close_trial(c, a, ifMatch)
        return {"ok": True}


@router.post("/{oid}/publish")
def publish(oid: str, body: Review, p: User):
    from .workspace import version_item

    with db(True) as c:
        user, a = _owner(c, p, oid, body.rev)
        user.need("share")
        check(not _verified(a), "Diese Version ist bereits veröffentlicht", 409)
        check(body.reviewed, "Definition und Testantwort prüfen", 428)
        _private_content(a["name"], a["meta"])
        check(a["meta"].get("instructions", "").strip(), "Anweisungen ergänzen", 422)
        deps, stamp = _access(c, user, a, policy_local(c, a), publication=True)
        test = _trial(c, a)
        check(test and test["ready"], "Diese Version zuerst erfolgreich testen", 409)
        check(
            resource(c, test["id"], "chat")["meta"].get("access") == stamp,
            "Testaufbau geändert · Test zurücksetzen",
            409,
        )
        target = _model(c, user, test["target"]["model"], deps["local"], publication=True)
        check(test["target"] == target, "Modellprofil geändert · Test zurücksetzen", 409)
        _close_trial(c, a, body.trialStamp)
        meta = {**a["meta"], "draft": False, "verifiedRevision": a["rev"] + 1}
        # Never copy a trial ID, transcript, account secret, or credentials into the definition.
        c.run("UPDATE resources SET rev=rev+1,updated=?,meta=? WHERE id=?", now(), encode(meta), oid)
        result = resource(c, oid, "assistant")
        version_item(c, user, result)
        c.audit(user.id, "assistant.publish", oid)
        return result


@router.post("/{oid}/withdraw")
def withdraw(oid: str, body: Review, p: User):
    from .workspace import version_item

    with db(True) as c:
        user, a = _owner(c, p, oid, body.rev)
        check(body.reviewed, "Rücknahme bestätigen", 428)
        check(_verified(a), "Assistent ist bereits privat", 409)
        _close_trial(c, a)
        meta = {**a["meta"], "draft": True}
        meta.pop("verifiedRevision", None)
        c.run("DELETE FROM grants WHERE object=?", oid)
        c.run("UPDATE resources SET rev=rev+1,updated=?,meta=? WHERE id=?", now(), encode(meta), oid)
        result = resource(c, oid, "assistant")
        version_item(c, user, result)
        c.audit(user.id, "assistant.withdraw", oid)
        return result
