"""Short atomic database units. Never hold a transaction over I/O."""

import hashlib
import json
import os
import secrets
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path

from cryptography.fernet import Fernet
from fastapi import HTTPException

ROOT = Path(__file__).resolve().parents[1]
SCHEMA_VERSION = 3
SUPPORTED_SCHEMAS = (1, 2, SCHEMA_VERSION)
FEATURES = [
    "chat",
    "personal",
    "web",
    "research",
    "tools",
    "code",
    "upload",
    "office",
    "voice",
    "media",
    "knowledge",
    "memory",
    "tasks",
    "share",
    "public",
    "api",
    "export",
    "delete",
]
GENERAL = ["chat", "upload", "office", "voice", "knowledge", "memory", "tasks", "share", "export", "delete"]
ACTIONS = ["view", "use", "comment", "edit", "download", "share", "manage", "delete"]
KINDS = [
    "project",
    "file",
    "chat",
    "model",
    "connection",
    "assistant",
    "template",
    "tool",
    "collection",
    "snapshot",
]


def folder():
    return Path(os.getenv("CHATBOB_DATA", ROOT / ".data")).resolve()


def now():
    return time.time_ns() // 1_000_000


def ident():
    return secrets.token_hex(16)


def digest(value):
    return hashlib.sha256(value.encode() if isinstance(value, str) else value).hexdigest()


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def decode(value):
    return json.loads(value) if value else {}


def check(condition, message="Kein Zugriff", status=403):
    if not condition:
        raise HTTPException(status, message)


def valid(text, length=160):
    check(
        isinstance(text, str) and 0 < len(text.strip()) <= length and "\x00" not in text,
        "Eingabe prüfen",
        422,
    )
    return text.strip()


def secret_file(name, generate):
    p = folder() / name
    if not p.exists():
        with p.open("xb") as h:
            p.chmod(0o600)
            h.write(generate())
    return p.read_bytes().strip()


def cipher():
    key = os.getenv("CHATBOB_MASTER_KEY")
    return Fernet(key.encode() if key else (folder() / "vault.key").read_bytes().strip())


def seal(text):
    return cipher().encrypt(text.encode()).decode()


def unseal(text):
    return cipher().decrypt(text.encode()).decode()


def _row(cursor, row):
    return dict(zip((c[0] for c in cursor.description), row, strict=True))


class Conn(sqlite3.Connection):
    def one(self, sql, *params):
        return self.execute(sql, params).fetchone()

    def all(self, sql, *params):
        return self.execute(sql, params).fetchall()

    def run(self, sql, *params):
        return self.execute(sql, params).rowcount

    def audit(self, actor, action, target=None, result="ok", code=None):
        self.run(
            "INSERT INTO audit(at,actor,action,target,result,code) VALUES(?,?,?,?,?,?)",
            now(),
            actor,
            action,
            target,
            result,
            code,
        )

    def setting(self, key, default=None):
        row = self.one("SELECT value FROM settings WHERE key=?", key)
        return decode(row["value"]) if row else default

    def set(self, key, value):
        self.run("INSERT OR REPLACE INTO settings VALUES(?,?)", key, encode(value))


@contextmanager
def db(write=False):
    conn = sqlite3.connect(folder() / "chatbob.sqlite", timeout=10, isolation_level=None, factory=Conn)
    conn.row_factory = _row
    try:
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute("PRAGMA secure_delete=ON")
        conn.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        yield conn
        conn.commit()
    except BaseException:
        conn.rollback()
        raise
    finally:
        conn.close()


def setup_code():
    return (
        os.environ.get("CHATBOB_SETUP_CODE")
        or secret_file("setup.txt", lambda: secrets.token_urlsafe(20).encode()).decode()
    )


def schema_problem(c, version):
    """Do not silently replace missing privacy or team history tables with empty ones."""

    def present(table):
        return c.execute("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?", (table,)).fetchone()

    if version >= 2 and not present("memory_flags"):
        return "Datenschutzstatus der Erinnerungen fehlt. Sicherung prüfen."
    if version >= 3 and not all(
        present(name)
        for name in (
            "team_notes",
            "team_receipts",
            "task_event_sources",
            "task_event_history",
            "task_event_log",
            "extension_releases",
        )
    ):
        return "Schema 3 ist unvollständig. Sicherung prüfen."
    return None


def install_schema(c):
    """Run the same transactional schema migration on startup and isolated restores."""
    from . import task_events

    c.executescript(
        "BEGIN IMMEDIATE;\n" + Path(__file__).with_name("schema.sql").read_text(encoding="utf-8")
    )
    task_events.install(c)
    if problem := schema_problem(c, SCHEMA_VERSION):
        raise RuntimeError(problem)


def migrate():
    folder().mkdir(mode=0o700, parents=True, exist_ok=True)
    with db(True) as c:
        ver = c.one("PRAGMA user_version")["user_version"]
        if ver and ver not in SUPPORTED_SCHEMAS:
            raise RuntimeError("Datenbank erfordert neuere Chatbob-Version")
        if problem := schema_problem(c, ver):
            raise RuntimeError(problem)
        c.commit()
        c.execute("PRAGMA journal_mode=WAL")
        install_schema(c)
        if c.one("PRAGMA user_version")["user_version"] != SCHEMA_VERSION:
            raise RuntimeError("Schema und Programmversion stimmen nicht überein")
        if not os.getenv("CHATBOB_MASTER_KEY"):
            if not (folder() / "vault.key").is_file() and c.setting("vault_check"):
                raise RuntimeError("Schlüsseldatei fehlt")
            secret_file("vault.key", Fernet.generate_key)
        if c.setting("vault_check"):
            unseal(c.setting("vault_check"))
        else:
            c.set("vault_check", seal("chatbob"))
        c.run("INSERT OR IGNORE INTO groups(id,name,rights) VALUES('all','Alle',?)", encode(GENERAL))
        if not c.one("SELECT 1 FROM accounts") and len(setup_code()) < 12:
            raise RuntimeError("Einrichtungscode zu kurz")
        c.run("UPDATE messages SET state='interrupted',seq=seq+1 WHERE state IN ('running','waiting')")
        c.run("UPDATE jobs SET state='interrupted' WHERE state IN ('running','waiting')")
        c.run(
            "UPDATE usage SET counters=json_remove(counters,'$._held') WHERE json_extract(counters,'$._held')=1"
        )
        c.run("DELETE FROM usage WHERE id IN (SELECT id FROM media_jobs WHERE state='queued')")
        c.run(
            "UPDATE media_jobs SET state='interrupted',updated=?,error='Dienst neu gestartet. Abrechnung beim Anbieter prüfen.' WHERE state IN ('queued','running')",
            now(),
        )
        c.run("UPDATE approvals SET state='unknown' WHERE state='running'")
        c.run("UPDATE runs SET state='unknown' WHERE state='running'")
        cleanup(c)


def cleanup(c):
    t = now()
    started = time.perf_counter_ns()
    baseline = c.total_changes
    counts = {}
    from .personal import retire

    for rec in c.all("SELECT id,source,owner FROM memories WHERE expires<=?", t):
        retire(c, rec)
    for table in ["sessions", "tickets", "grants", "resources", "memories", "approvals", "public_links"]:
        counts[table] = c.run(f"DELETE FROM {table} WHERE expires<=?", t)
    for table, field, kind, days in [
        ("drafts", "updated", "drafts", 14),
        ("edits", "updated", "edits", 14),
        ("audit", "at", "audit", 90),
        ("notifications", "created", "notifications", 90),
        ("resources", "deleted", "trash", 30),
    ]:
        counts[kind] = c.run(
            f"DELETE FROM {table} WHERE {field}<=?",
            t - c.setting("retention", {}).get(kind, days) * 86400000,
        )
    counts["drafts"] += c.run(
        "DELETE FROM drafts WHERE slot LIKE 'edit:%' AND substr(slot,6) NOT IN (SELECT id FROM resources)"
    )
    # This status commits atomically with the sweep. Count only direct deletes per category.
    # Keep dependent changes separate and never persist names, content, user IDs or paths.
    changed = c.total_changes - baseline
    deleted = sum(counts.values())
    last = c.setting("ops.cleanup", {}).get("last")
    if deleted:
        last = {"at": now(), "total": deleted, "counts": {k: v for k, v in counts.items() if v}}
    c.set(
        "ops.cleanup",
        {
            "at": now(),
            "durationMs": round((time.perf_counter_ns() - started) / 1e6, 2),
            "deleted": deleted,
            "changed": changed,
            "last": last,
        },
    )
