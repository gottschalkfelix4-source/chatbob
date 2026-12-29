"""Carry resource gates across conversations without copying grants or attachment content."""

from fastapi import HTTPException

from .db import check
from .policy import require

# These resources can occur in untrusted historical metadata. Derive action and
# resource kind here, never from an imported permission string.
ACTIONS = {
    "file": "use",
    "project": "view",
    "assistant": "use",
    "collection": "use",
    "chat": "view",
    "snapshot": "use",
}
PERSONAL = {"memory", "preferences", "history", "connector"}
PRIVATE_FIELDS = (
    "context",
    "files",
    "inherited",
    "edit",
    "generate",
    "generated",
    "outputs",
    "events",
    "proposal",
    "memoryOffer",
    "memorySource",
    "memorySaved",
    "omitFromContext",
    "sources",
    "tool",
    "tools",
    "research",
    "private",
    "local",
    "accountOnly",
)


def private(meta):
    """A public text link cannot include this message or a reply derived from it."""
    return any(meta.get(k) for k in PRIVATE_FIELDS)


def display_text(role, text, state, meta):
    """Keep author input and ordinary answers. File builders produce data, not chat text."""
    if role != "assistant":
        return text
    if meta.get("edit") or meta.get("proposal"):
        if state != "done":
            return ""
        return {
            "accepted": "Änderungen gespeichert.",
            "copied": "Änderungen als Kopie gespeichert.",
            "rejected": "Vorschlag verworfen.",
            "obsolete": "Vorschlag überholt.",
        }.get(meta.get("proposalState"), "Änderung vorgeschlagen.")
    if meta.get("generate") or meta.get("generated") or meta.get("outputs"):
        if state != "done" or not (meta.get("generated") or meta.get("outputs")):
            return ""
        outputs = meta.get("outputs") or [meta["generated"]]
        if all(x.get("blocked") for x in outputs):
            return "Datei nicht verfügbar."
        return "Dateien erstellt." if len(outputs) > 1 else "Datei erstellt."
    return text


def account_only(meta):
    return (
        any(meta.get(k) for k in ("accountOnly", "memoryOffer", "memorySource", "memorySaved"))
        or any(x.get("kind") in PERSONAL for x in meta.get("context", ()))
        or any(x.get("personal") or x.get("history") for x in meta.get("inherited", ()))
    )


def source(kind, oid, *, copied=False, history=False, personal=False, anchor=None):
    check(kind in ACTIONS and isinstance(oid, str) and oid, "Ungültiger Quellenbezug", 409)
    ref = {"id": oid, "kind": kind, "action": ACTIONS[kind]}
    if copied:
        ref["copied"] = True
        if kind in {"snapshot", "chat"}:
            ref["action"] = "use"
    if kind == "collection":
        ref["feature"] = "knowledge"
    if history:
        ref["history"] = True
        if anchor:
            check(isinstance(anchor, str) and len(anchor) <= 128, "Ungültiger Verlaufsbezug", 409)
            ref["anchor"] = anchor
    if personal:
        ref["personal"] = True
    return ref


def key(ref):
    return tuple(ref.get(k) for k in ("id", "kind", "copied", "history", "personal", "anchor"))


def references(meta):
    """Only keep opaque, typed references. Strip titles, snippets and tool configuration."""
    for item in meta.get("files", ()):
        yield source("file", item.get("id"))
    for item in meta.get("context", ()):
        kind = item.get("kind")
        if kind == "history":
            yield source("chat", item.get("id"), history=True, anchor=item.get("anchor"))
        elif kind in {"file", "assistant", "project", "collection"}:
            yield source(kind, item.get("id"))
    for item in meta.get("inherited", ()):
        kind = item.get("kind")
        copied, personal = bool(item.get("copied")), bool(item.get("personal"))
        # Older chat references were produced exclusively by personal history search.
        history = bool(item.get("history")) or (kind == "chat" and not copied and not personal)
        yield source(
            kind,
            item.get("id"),
            copied=copied,
            history=history,
            personal=personal,
            anchor=item.get("anchor"),
        )


def verify(c, p, ref, *, exporting=False):
    if ref.get("feature"):
        p.need(ref["feature"])
    obj = require(c, p, ref["id"], ref["kind"], ref["action"])
    if ref.get("history"):
        check(
            obj["kind"] == "chat"
            and obj["owner"] == p.id
            and not obj["project"]
            and not obj["expires"]
            and not obj["meta"].get("exclude"),
            "Verlaufsquelle nicht mehr verfügbar",
        )
    if exporting and ref.get("copied"):
        require(c, p, ref["id"], ref["kind"], "download")
    return obj


def readable(c, p, msg, meta):
    """Check current rights even if an earlier read or preview already succeeded."""
    if msg["owner"] != p.id and account_only(meta):
        return False
    try:
        for ref in references(meta):
            verify(c, p, ref)
    except HTTPException:
        return False
    return True
