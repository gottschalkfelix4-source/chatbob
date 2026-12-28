"""Revocable public capabilities for an explicitly reviewed, immutable plain-text selection.

Keep only a token digest, message references and a fingerprint. There is no public file or
resource API and no independent copy of the conversation to rediscover after a deletion.
"""

from __future__ import annotations

import hmac
import os
import re
import secrets
import unicodedata
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field

from .auth import User, cookie_path
from .context import path
from .db import check, db, decode, digest, encode, ident, now
from .policy import current, policy_local, principal, require
from .provenance import private as from_private_source

router = APIRouter(prefix="/api/links")
OFF = "Öffentliche Textlinks sind für dieses Konto oder diese Instanz gesperrt."
SOURCE = "Nur eigene dauerhafte Einzelchats ohne lokale Bindung können veröffentlicht werden."
STALE = "Auswahl oder Vorschau ist veraltet. Erneut prüfen."
GONE = "Link ist ungültig oder abgelaufen."
REQUIRED = {"chat", "share", "export", "public"}
MessageId = Annotated[str, Field(pattern=r"^[a-f0-9]{32}$")]
PREVIEW = "links.preview"
TOKEN_RE = re.compile(r"[A-Za-z0-9_-]{43}")
CONFIDENTIAL = re.compile(
    r"(?i)@|(?:https?|file|ftp|data|javascript|mailto|tel|blob):|www\.|[/\\]{2}|\\|\]\(|[<>]"
    r"|(?:^|\s)/[a-z0-9._-]+/|#(?:chat|shared)/|(?:^|[\s(])(?:\d{1,3}\.){3}\d{1,3}\b"
    r"|\b(?:api[ _-]?key|token|key|credential|secret|passw[oö]r[td]|kennwort|private.key|bearer|authorization|t[oa]tp|otp|geheimnis|cookie)\b"
    r"|\b(?:sk[-_]|cb_|gh[pousr]_|github_pat_|AKIA|ssh-(?:rsa|ed25519))"
    r"|\b[a-f0-9]{20,}|\b[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}"
    r"|\d[\s\d().+-]{6,40}\d|[a-z0-9_+=-]{40}"
)


class Selection(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    leaf: MessageId
    messages: list[MessageId] = Field(min_length=1, max_length=25)
    hours: Literal[1, 24, 168]


class Publication(Selection):
    ticket: str = Field(min_length=43, max_length=43, repr=False)
    audience: Literal["public"]
    confirm: bool


def address():
    """Never derive a capability URL from an incoming Host/Forwarded header."""
    origin = os.getenv("CHATBOB_ORIGIN", "").rstrip("/")
    path_prefix = cookie_path()
    if (
        os.getenv("CHATBOB_HTTPS") != "1"
        or not re.fullmatch(r"https://[A-Za-z0-9.-]+(?::[0-9]{1,5})?", origin)
        or not re.fullmatch(r"(?:/[A-Za-z0-9_-]+)*/", path_prefix)
    ):
        return ""
    return origin + path_prefix + "#shared/"


def permitted(c, person):
    return bool(
        address()
        and c.setting("allowPublic", False) is True
        and person.scope is None
        and person.account["state"] == "active"
        and REQUIRED <= person.rights
    )


def policy_changed(c, uid=None):
    """Call in the same writer transaction as account, group or instance-policy changes."""
    if uid:
        c.run(
            "DELETE FROM tickets WHERE kind=? AND email=(SELECT email FROM accounts WHERE id=?)",
            PREVIEW,
            uid,
        )
    else:
        c.run("DELETE FROM tickets WHERE kind=?", PREVIEW)
    if not c.setting("allowPublic", False) or not address():
        c.run("DELETE FROM public_links")
        return
    owners = [{"owner": uid}] if uid else c.all("SELECT DISTINCT owner FROM public_links")
    for entry in owners:
        if not permitted(c, principal(c, entry["owner"], allow_inactive=True)):
            c.run("DELETE FROM public_links WHERE owner=?", entry["owner"])


def owner(c, actor, chat):
    obj = require(c, actor, chat, "chat", action="share")
    check(obj["owner"] == actor.id and actor.scope is None, "Chat nicht verfügbar", 404)
    return obj


def publishable(c, obj):
    return not (
        obj["expires"]
        or obj["project"]
        or policy_local(c, obj)
        or obj["meta"].get("exclude")
        or obj["meta"].get("sourceRestricted")
    )


def sanitize(person, text):
    """Conservative line redaction supplements, never replaces, human review."""
    if len(text) > 16384:
        return ""
    result = []
    display_name = person.account["name"].strip().casefold()
    removed = False
    for line in unicodedata.normalize("NFKC", text).splitlines():
        # Drop control, surrogate and invisible formatting characters before scanning.
        value = "".join(
            ch for ch in line if ch == "\t" or not unicodedata.category(ch).startswith("C")
        ).rstrip()
        if CONFIDENTIAL.search(value) or len(display_name) >= 3 and display_name in value.casefold():
            if not removed:
                result.append("[…]")
            removed = True
        else:
            result.append(value)
            removed = False
    value = "\n".join(result).strip()
    return value if value.replace("[…]", "").strip() else ""


def candidates(c, person, chat, leaf):
    """Do not publish text derived from private sources, another author, or a failed turn."""
    check(re.fullmatch(r"[a-f0-9]{32}", leaf), "Zweig auswählen", 422)
    tainted = False
    rows = []
    for msg in path(c, chat, leaf):
        meta = msg["meta"]
        own = msg["role"] in ("user", "assistant") and msg["owner"] == person.id and msg["state"] == "done"
        private = not own or from_private_source(meta)
        tainted = tainted or private
        if private or msg["role"] == "assistant" and tainted:
            continue
        text = sanitize(person, msg["text"])
        if text:
            rows.append({"id": msg["id"], "role": msg["role"], "text": text})
    return rows


def transcript(c, person, chat, leaf, selected, expires):
    check(permitted(c, person), OFF)
    check(publishable(c, owner(c, person, chat)), SOURCE)
    chosen = set(selected)
    rows = [row for row in candidates(c, person, chat, leaf) if row["id"] in chosen]
    check(
        [row["id"] for row in rows] == selected, "Nur verfügbare Nachrichten dieses Zweigs auswählen", 422
    )
    # Strictly project the two public fields, even if a future authenticated view adds more.
    data = [{"role": row["role"], "text": row["text"]} for row in rows]
    check(sum(len(row["text"]) for row in data) <= 48000, "Höchstens 48.000 Zeichen freigeben", 413)
    signature = digest(encode([person.id, chat, leaf, selected, address(), expires, data]))
    return {"messages": data, "expires": expires}, signature


@router.get("/{chat}")
def status(chat: str, leaf: str, p: User):
    with db() as c:
        actor = current(c, p.session)
        obj = owner(c, actor, chat)
        entries = c.all(
            "SELECT id,created,expires FROM public_links WHERE owner=? AND source=? AND expires>? ORDER BY created DESC",
            actor.id,
            chat,
            now(),
        )
        enabled = permitted(c, actor)
        available = publishable(c, obj)
        choices = []
        if enabled and available:
            choices = [
                {**m, "text": m["text"][:256], "length": len(m["text"])}
                for m in candidates(c, actor, chat, leaf)
            ]
        return {"enabled": enabled, "available": available, "entries": entries, "choices": choices}


def binding(person, signature, hours):
    return digest(encode([person.id, person.session, signature, hours]))


@router.post("/{chat}/preview")
def preview(chat: str, body: Selection, p: User):
    with db(True) as c:
        actor = current(c, p.session)
        actor.recent()
        expiry = now() + body.hours * 3600000
        data, fingerprint = transcript(c, actor, chat, body.leaf, body.messages, expiry)
        token = secrets.token_urlsafe(32)
        # One outstanding public preview per account. A fresh preview invalidates its predecessor.
        c.run("DELETE FROM tickets WHERE kind=? AND email=?", PREVIEW, actor.account["email"])
        c.run(
            "INSERT INTO tickets VALUES(?,?,?,?,?)",
            digest(token),
            PREVIEW,
            actor.account["email"],
            now() + 300000,
            encode({"expires": expiry, "proof": binding(actor, fingerprint, body.hours)}),
        )
        return {**data, "ticket": token}


@router.post("/{chat}/publish")
def publish(chat: str, body: Publication, p: User):
    with db(True) as c:
        actor = current(c, p.session)
        actor.recent()
        check(body.confirm, "Öffentliche Freigabe bestätigen", 422)
        ticket = digest(body.ticket)
        row = c.one(
            "SELECT data FROM tickets WHERE token=? AND kind=? AND email=? AND expires>?",
            ticket,
            PREVIEW,
            actor.account["email"],
            now(),
        )
        check(row, STALE, 409)
        receipt = decode(row["data"])
        expiry = receipt["expires"]
        _, fingerprint = transcript(c, actor, chat, body.leaf, body.messages, expiry)
        check(hmac.compare_digest(receipt["proof"], binding(actor, fingerprint, body.hours)), STALE, 409)
        check(
            c.one("SELECT count(*) n FROM public_links WHERE owner=? AND expires>?", actor.id, now())["n"]
            < 50,
            "Zuerst nicht mehr benötigte Links widerrufen",
            409,
        )
        c.run("DELETE FROM tickets WHERE token=?", ticket)
        raw = secrets.token_urlsafe(32)
        key = ident()
        c.run(
            """INSERT INTO public_links(id,token,owner,source,leaf,selection,fingerprint,created,expires)
                  VALUES(?,?,?,?,?,?,?,?,?)""",
            key,
            digest(raw),
            actor.id,
            chat,
            body.leaf,
            encode(body.messages),
            fingerprint,
            now(),
            expiry,
        )
        c.audit(actor.id, "link.publish", key)
        return {"id": key, "url": address() + raw, "expires": expiry}


@router.delete("/{chat}/{key}")
def revoke(chat: str, key: str, p: User):
    with db(True) as c:
        actor = current(c, p.session)
        check(actor.scope is None)
        check(
            c.run("DELETE FROM public_links WHERE id=? AND source=? AND owner=?", key, chat, actor.id),
            GONE,
            404,
        )
        c.audit(actor.id, "link.revoke", key)
        return {"ok": True}


@router.post("/open")
def public_view(body: dict, response: Response):
    """No login, cookies or resource identifier participates in a public read."""
    response.headers["X-Robots-Tag"] = "noindex, nofollow, noarchive"
    response.headers["Cache-Control"] = "private, no-store"
    raw = body.get("token")
    check(set(body) == {"token"} and isinstance(raw, str) and TOKEN_RE.fullmatch(raw), GONE, 404)
    try:
        with db() as c:
            row = c.one("SELECT * FROM public_links WHERE token=? AND expires>?", digest(raw), now())
            check(row, GONE, 404)
            person = principal(c, row["owner"])
            data, fingerprint = transcript(
                c, person, row["source"], row["leaf"], decode(row["selection"]), row["expires"]
            )
            check(hmac.compare_digest(row["fingerprint"], fingerprint), GONE, 404)
            return data
    except HTTPException:
        raise HTTPException(404, GONE) from None
