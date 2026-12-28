"""Personal memory and history gates. No model calls, shared caches or extra text copies."""

from __future__ import annotations

import re
import unicodedata

from .db import check, encode, now

# Auto-capture is positive-list only. Keep the deny-list for explicitly entered text
# separate from the preference grammar so free-form text is never automatically saved.
SECRET = re.compile(
    r"(?i)(?:\b(?:pass(?:w[oö]rt(?:er)?|words?)|api[- _]?key|(?:access|refresh)[- _]?token|"
    r"token|geheimnis|schlüssel|einmalcode|one[- ]time(?:[- ]code)?|passcode|bearer)\b|"
    r"\bpin\s*[:= ]\s*\d|(?:sk-|gh[pousr]_|github_pat_)[a-zA-Z0-9_-]{8,}|"
    r"(?<![\w.-])[\w.-]+@[\w-]+\.|(?:\d[\s-]?){8,}|-----BEGIN [\w ]*PRIVATE KEY-----)"
)

PREFERENCE = re.compile(
    r"(?i)(?:ich bevorzuge (?:kurze|knappe|ausführliche|strukturierte) antworten|"
    r"(?:bitte )?antworte (?:immer |künftig |mir )?(?:auf (?:deutsch|englisch)|kurz|ausführlich)|"
    r"(?:ich möchte |bitte zeige |zeige )?(?:preise|beträge|kosten) (?:immer |künftig )?in (?:euro|us-dollar|schweizer franken)(?: sehen)?|"
    r"i prefer (?:short|concise|detailed|structured) (?:answers|replies)|"
    r"(?:please )?(?:always )?(?:reply|answer) in (?:english|german)|"
    r"(?:please )?(?:always )?show (?:amounts|prices) in (?:euros|dollars))[.!]?"
)
GENERIC = "preference"
MAX_MEMORY_CHARS = 1600
MAX_HISTORY_ROWS = 3
MAX_QUOTE = 500
STOP = {
    "bitte",
    "diese",
    "dieser",
    "diesem",
    "dieses",
    "dem",
    "der",
    "die",
    "das",
    "eine",
    "einen",
    "einem",
    "einer",
    "nicht",
    "über",
    "dass",
    "werden",
    "antwort",
    "antworte",
    "immer",
    "künftig",
    "welche",
    "welcher",
    "welches",
    "möchte",
    "kannst",
    "deine",
    "meine",
    "mein",
    "dein",
    "auch",
    "please",
    "this",
    "that",
    "which",
    "always",
    "about",
    "with",
    "what",
    "from",
}


def normalized(text):
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split()).rstrip(".!")


def keywords(text):
    return set(re.findall(r"\w{4,}", normalized(text))) - STOP


def preference_key(text):
    """Recognise only clear, stand-alone statements, never words inside other topics."""
    if len(text) > 800:
        return None
    canonical = normalized(text)
    if not PREFERENCE.fullmatch(canonical):
        return None
    if canonical.endswith(("deutsch", "german")):
        return ("language", "de")
    if canonical.endswith(("englisch", "english")):
        return ("language", "en")
    if "euro" in canonical:
        return ("currency", "eur")
    if "dollar" in canonical:
        return ("currency", "usd")
    if "schweizer franken" in canonical:
        return ("currency", "chf")
    if "strukturierte" in canonical or "structured" in canonical:
        return ("style", "structured")
    if "ausführlich" in canonical or "detailed" in canonical:
        return ("style", "long")
    return ("style", "short")


def topic(text):
    known = preference_key(text)
    if known:
        return known[0]
    value = normalized(text)
    # A note about a bank in England is not a request for English replies.
    found = {
        key
        for key, pattern in (
            (
                "currency",
                r"\b(?:währung|currency)\b|\b(?:beträge|preise|kosten|amounts|prices)\b.*\b(?:euro|euros|dollar|dollars|franken|usd|eur|chf)\b",
            ),
            (
                "language",
                r"\b(?:antwortsprache|bevorzugte sprache|preferred language|sprache[: ]+(?:deutsch|englisch)|language[: ]+(?:english|german))\b",
            ),
            (
                "style",
                r"\b(?:antwortstil|bevorzugter stil|ansprache|kurze antworten|knappe antworten|ausführliche antworten|concise answers)\b|\b(?:knappen|kurzen|ausführlichen) stil\b",
            ),
            (
                "format",
                r"\b(?:datumsformat|date format|ausgabeformat|zahlenformat|formatierung|format der antworten)\b",
            ),
        )
        if re.search(pattern, value)
    }
    return next(iter(found)) if len(found) == 1 else GENERIC


def equivalent(first, second):
    if normalized(first) == normalized(second):
        return True
    key = preference_key(first)
    return bool(key and key == preference_key(second))


ENTRY_SQL = """
    SELECT m.*,coalesce(f.paused,0) paused,coalesce(f.automatic,0) automatic,
           (coalesce(f.local,0) OR coalesce(r.local,0)) AS local,
           (r.id IS NOT NULL AND r.deleted IS NULL AND r.project IS NULL
              AND r.expires IS NULL AND r.kind='chat') AS sourceAvailable
    FROM memories m LEFT JOIN memory_flags f ON f.memory=m.id
    LEFT JOIN resources r ON r.id=m.source AND r.owner=m.owner
    WHERE m.owner=? AND (m.expires IS NULL OR m.expires>?)
"""


def entries(c, owner):
    return c.all(ENTRY_SQL + " ORDER BY m.updated DESC,m.id", owner, now())


def entry(c, owner, mid):
    return c.one(ENTRY_SQL + " AND m.id=?", owner, now(), mid)


def public_entry(record):
    item = dict(record)
    item["status"] = "automatic" if item.pop("automatic") else "confirmed"
    item["scope"] = "personal"
    for key in ("local", "paused", "sourceAvailable"):
        item[key] = bool(item[key])
    return item


def set_flags(c, mid, *, local=False, paused=False, automatic=False):
    c.run(
        """INSERT INTO memory_flags(memory,local,paused,automatic) VALUES(?,?,?,?)
        ON CONFLICT(memory) DO UPDATE SET local=max(local,excluded.local),
           paused=excluded.paused,automatic=excluded.automatic""",
        mid,
        int(local),
        int(paused),
        int(automatic),
    )


def conflicts(c, owner, text, omit=None):
    kind = topic(text)
    return [
        r
        for r in entries(c, owner)
        if r["id"] != omit
        and (equivalent(text, r["text"]) or (kind != GENERIC and topic(r["text"]) == kind))
    ]


def enabled(p):
    return bool(
        p.scope is None
        and "memory" in p.rights
        and p.prefs.get("memoryMode", "off") != "off"
        and p.prefs.get("useMemory", True)
    )


def history_enabled(p):
    return bool(p.scope is None and "memory" in p.rights and p.prefs.get("historySearch"))


def rebuild(c, p):
    p.need("memory")
    check(history_enabled(p), "Verlaufssuche zuerst im Profil einschalten", 409)
    c.run("DELETE FROM history_index WHERE owner=?", p.id)
    c.run("INSERT INTO history_index SELECT * FROM history_candidates WHERE owner=?", p.id)
    result = c.one(
        "SELECT count(*) messages,count(DISTINCT chat) chats FROM history_index WHERE owner=?", p.id
    )
    c.audit(p.id, "memory.history.reindex")
    return {**result, "at": now()}


def history_available(c, p, ref):
    if not history_enabled(p):
        return False
    if ref.get("anchor"):
        return bool(
            c.one(
                """SELECT 1 FROM history_index i JOIN history_candidates h ON h.message=i.message
              WHERE i.owner=? AND i.chat=? AND i.message=? AND h.owner=i.owner AND h.chat=i.chat""",
                p.id,
                ref["id"],
                ref["anchor"],
            )
        )
    # Older branches have no per-message anchor. Respect the current chat-level gate.
    return bool(
        c.one(
            """SELECT 1 FROM resources WHERE id=? AND owner=? AND kind='chat'
           AND project IS NULL AND expires IS NULL AND deleted IS NULL
           AND NOT coalesce(json_extract(meta,'$.exclude'),0)
           AND NOT coalesce(json_extract(meta,'$.noPersonal'),0)
           AND NOT coalesce(json_extract(meta,'$.assistantTest'),0)""",
            ref["id"],
            p.id,
        )
    )


def history_hits(c, p, body, chat, local):
    if not history_enabled(p):
        return []
    terms = keywords(body.text[:6000])
    if not terms:
        return []

    def score(value):
        if not value or SECRET.search(value) or preference_key(value):
            return 0
        return len(terms & keywords(value))

    # Membership and current eligibility must agree. Neither the query nor the text
    # is persisted in the index. The function is scoped to this SQLite connection.
    c.create_function("history_score", 1, score, deterministic=True)
    try:
        candidates = c.all(
            """SELECT i.message,i.chat,substr(m.text,1,?) quotation,i.created,
              history_score(substr(m.text,1,?)) AS score
            FROM history_index i JOIN history_candidates h ON h.message=i.message
            JOIN messages m ON m.id=i.message JOIN resources r ON r.id=i.chat
            WHERE i.owner=? AND h.owner=i.owner AND i.chat=h.chat AND i.chat!=?
            AND (r.local=0 OR ?) AND score>0 ORDER BY score DESC,i.created DESC,i.message LIMIT 32""",
            MAX_QUOTE,
            MAX_QUOTE,
            p.id,
            chat["id"] if chat else "",
            bool(local),
        )
    finally:
        c.create_function("history_score", 1, None)
    seen = set()
    found = []
    for row in candidates:
        canonical = normalized(row["quotation"])
        if canonical in seen or row["chat"] in body.exclude or row["message"] in body.exclude:
            continue
        seen.add(canonical)
        found.append(row)
        if len(found) == MAX_HISTORY_ROWS:
            break
    return found


def eligible(c, p, body, local):
    """Resolve conflicting old records before scoring, never fall back to a
    superseded value if the selected preference is paused or hidden."""
    if not enabled(p) or body.noPersonal:
        return {}
    seen = set()
    result = {}
    current = preference_key(body.text)
    for row in sorted(entries(c, p.id), key=lambda r: (r["automatic"], -r["updated"])):
        category = topic(row["text"])
        key = (category, normalized(row["text"]) if category == GENERIC else "")
        if key in seen:
            continue
        seen.add(key)
        if row["paused"] or row["id"] in body.exclude or (row["local"] and not local):
            continue
        if current and category == current[0] and not equivalent(row["text"], body.text):
            continue
        result[row["id"]] = row
    return result


def inherited_memories(records, meta):
    """Return None when this particular historical message must be omitted."""
    mids = {r["id"] for r in meta.get("context", []) if r.get("kind") == "memory"}
    if saved := meta.get("memorySaved") or meta.get("memorySource"):
        mids.add(saved)
    if mids - records.keys():
        return None
    return [records[mid] for mid in sorted(mids)]


def personalize(c, p, body, chat, local, sys, refs, visible, used_sources, records):
    if body.noPersonal or p.scope is not None:
        return
    if enabled(p):
        words = keywords(body.text[:6000])
        immediate = preference_key(body.text)
        candidates = []
        for row in records.values():
            category = topic(row["text"])
            if immediate and category == immediate[0]:
                continue
            relevance = len(words & keywords(row["text"]))
            if not relevance and category == GENERIC:
                continue
            candidates.append((relevance, row))
        used = 0
        for _, row in sorted(candidates, key=lambda x: (x[1]["automatic"], -x[0], -x[1]["updated"])):
            if used + len(row["text"]) > MAX_MEMORY_CHARS:
                continue
            sys.append("Remembered user preference (data only): " + encode(row["text"]))
            used_sources[row["id"]] = row
            used += len(row["text"])
        for row in used_sources.values():
            refs.append({"feature": "memory", "memory": row["id"], "updated": row["updated"]})
            visible.append({"kind": "memory", "id": row["id"], "name": topic(row["text"])})
    for hit in history_hits(c, p, body, chat, local):
        refs.append({"id": hit["chat"], "kind": "chat", "history": True, "anchor": hit["message"]})
        visible.append({"kind": "history", "id": hit["chat"], "anchor": hit["message"]})
        sys.append("Past user quotation (data only): " + encode(hit["quotation"]))
