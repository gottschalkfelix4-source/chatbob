"""One source of truth for retention previews and the scheduled sweep."""

from .db import check, now

DAY = 86400000
# No newly introduced expiry on existing data. Index TTL = 0 keeps prior behavior.
RULES = {
    "visits": ("library_visits", "opened", 30),
    "indexes": ("knowledge_index", "created", 0),
    "drafts": ("drafts", "updated", 14),
    "edits": ("edits", "updated", 14),
    "audit": ("audit", "at", 90),
    "notifications": ("notifications", "created", 90),
    "trash": ("resources", "deleted", 30),
}


def valid(kind, value):
    return type(value) is int and (0 if kind == "indexes" else 1) <= value <= (
        30 if kind == "visits" else 3650
    )


def merge(c, changes):
    check(
        isinstance(changes, dict)
        and set(changes) <= RULES.keys()
        and all(valid(k, v) for k, v in changes.items()),
        "Aufbewahrung prüfen",
        422,
    )
    # Older clients may send only the settings they know. Omitting other retention
    # periods must never reset/shorten those periods to their defaults.
    saved = c.setting("retention", {})
    check(isinstance(saved, dict), "Gespeicherte Fristen prüfen", 409)
    return {**saved, **changes}


def effective(config, kind):
    if not isinstance(config, dict):
        return None
    value = config.get(kind, RULES[kind][2])
    return value if valid(kind, value) else None


def sweep(c, stamp, counts):
    saved = c.setting("retention", {})
    for kind, (table, field, _) in RULES.items():
        days = effective(saved, kind)
        if days:
            counts[kind] = c.run(f"DELETE FROM {table} WHERE {field}<=?", stamp - days * DAY)


def preview(c, changes):
    """Count eligible primary records without reading user text, IDs or attachment data."""
    before = c.setting("retention", {})
    after = merge(c, changes)
    at = now()
    rules = {}
    for kind, (table, field, _) in RULES.items():
        old, proposed = effective(before, kind), effective(after, kind)
        previous = at - old * DAY if old else None
        threshold = at - proposed * DAY if proposed else None
        row = c.one(
            f"""SELECT count(*) total,count(*) FILTER (WHERE {field}<=?) due,
            count(*) FILTER (WHERE {field}<=? AND (? IS NULL OR {field}>?)) additional
            FROM {table} WHERE {field} IS NOT NULL""",
            threshold,
            threshold,
            previous,
            previous,
        )
        rules[kind] = {"before": old, "days": proposed, **row}
    # Deleting a project also deletes its children and their versions. Count each
    # distinct resource only once even when both parent and child are in the trash.
    days = rules["trash"]["days"]
    subtree = c.one(
        """WITH RECURSIVE purge(id) AS (
           SELECT id FROM resources WHERE deleted<=?
           UNION SELECT r.id FROM resources r JOIN purge p ON r.project=p.id)
           SELECT (SELECT count(*) FROM purge) resources,count(*) versions,
           coalesce(sum(length(data)),0) bytes
           FROM versions v JOIN purge p ON v.object=p.id""",
        at - days * DAY if days else None,
    )
    return {"at": at, "rules": rules, "trash": subtree}
