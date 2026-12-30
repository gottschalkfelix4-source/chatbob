"""Offline maintenance CLI for one server. Never routes secrets through the browser."""

from __future__ import annotations

import argparse
import getpass
import json
import os
import shutil
import sqlite3
import sys
import tempfile
from contextlib import closing, contextmanager
from pathlib import Path
from typing import BinaryIO

from cryptography.exceptions import InvalidTag
from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from cryptography.hazmat.primitives.kdf.argon2 import Argon2id

from .db import (
    SCHEMA_VERSION,
    SUPPORTED_SCHEMAS,
    Conn,
    db,
    decode,
    digest,
    encode,
    folder,
    install_schema,
    now,
    schema_problem,
)

DB = "chatbob.sqlite"
VAULT = "vault.key"
MAGIC = b"Chatbob\x01"
ARCHIVE = b"db"
VAULT_ARCHIVE = b"vk"
POLICY = b"ac"
BLOCK = 1024 * 1024
HEADER_SIZE = len(MAGIC) + 2 + 16 + 12
TAG_SIZE = 16


class RecoveryError(Exception):
    """Sanitized operator-facing failure."""


def must(ok, message: str):
    if not ok:
        raise RecoveryError(message)


def password(prompt: str, *, confirm=False, stdin=False) -> bytes:
    def read(label):
        if stdin:
            return sys.stdin.buffer.readline().rstrip(b"\r\n")
        must(sys.stdin.isatty(), "Terminal oder --stdin nötig.")
        return getpass.getpass(label).encode("utf-8")

    key = read(prompt)
    must(16 <= len(key) <= 1024, "Passwort muss 16–1024 UTF-8-Bytes umfassen.")
    if confirm and not stdin:
        must(key == read("Wiederholen: "), "Passwörter stimmen nicht überein.")
    return key


def key_for(passphrase: bytes, salt: bytes) -> bytes:
    must(16 <= len(passphrase) <= 1024, "Passwort zu kurz oder zu lang.")
    return Argon2id(salt=salt, length=32, iterations=3, lanes=4, memory_cost=65536).derive(passphrase)


@contextmanager
def output(path: Path):
    """O_EXCL for files and symlinks. Never overwrite an earlier archive."""
    stream = path.open("xb")
    try:
        with stream:
            path.chmod(0o600)
            yield stream
            stream.flush()
            os.fsync(stream.fileno())
    except BaseException:
        path.unlink(missing_ok=True)
        raise


def encrypt(source: BinaryIO, target: Path, kind: bytes, passphrase: bytes):
    # Fixed version, KDF parameters and domain. Authenticate the clear header too.
    salt = os.urandom(16)
    iv = os.urandom(12)
    header = MAGIC + kind + salt + iv
    ctx = Cipher(algorithms.AES256(key_for(passphrase, salt)), modes.GCM(iv)).encryptor()
    ctx.authenticate_additional_data(header)
    with output(target) as sink:
        sink.write(header)
        while chunk := source.read(BLOCK):
            sink.write(ctx.update(chunk))
        sink.write(ctx.finalize())
        sink.write(ctx.tag)


def decrypt(archive: Path, target: Path, kind: bytes, passphrase: bytes):
    # No parser or app may see the temporary output before authentication succeeds.
    with archive.open("rb") as stream:
        header = stream.read(HEADER_SIZE)
        must(len(header) == HEADER_SIZE and header.startswith(MAGIC + kind), "Ungültiger Archivtyp.")
        length = stream.seek(0, os.SEEK_END) - HEADER_SIZE - TAG_SIZE
        must(length > 0, "Archiv ist unvollständig.")
        stream.seek(-TAG_SIZE, os.SEEK_END)
        tag = stream.read(TAG_SIZE)
        stream.seek(HEADER_SIZE)
        key = key_for(passphrase, header[-28:-12])
        ctx = Cipher(algorithms.AES256(key), modes.GCM(header[-12:], tag)).decryptor()
        ctx.authenticate_additional_data(header)
        with output(target) as sink:
            while length:
                chunk = stream.read(min(BLOCK, length))
                must(chunk, "Archiv ist unvollständig.")
                sink.write(ctx.update(chunk))
                length -= len(chunk)
            try:
                sink.write(ctx.finalize())
            except InvalidTag:
                raise RecoveryError("Passwort falsch oder Archiv beschädigt.") from None


def readonly(path: Path):
    must(path.is_file(), "Datenbank fehlt.")
    c = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=15)
    c.execute("PRAGMA trusted_schema=OFF")
    c.execute("PRAGMA query_only=ON")
    return c


def staging(path: Path):
    c = sqlite3.connect(path.resolve().as_uri(), timeout=15, uri=True, factory=Conn)
    c.execute("PRAGMA trusted_schema=OFF")
    c.execute("PRAGMA foreign_keys=ON")
    c.execute("PRAGMA secure_delete=ON")
    c.execute("PRAGMA temp_store=MEMORY")
    return c


def require_admin(c):
    must(
        c.execute(
            "SELECT id FROM accounts WHERE role='admin' AND state='active' AND password<>'' LIMIT 1"
        ).fetchone(),
        "Kein aktives Administratorkonto vorhanden.",
    )


def check_db(c, vault_key: bytes | None = None):
    schema = c.execute("PRAGMA user_version").fetchone()[0]
    must(schema in SUPPORTED_SCHEMAS, "Schema passt nicht zu dieser Programmversion.")
    if problem := schema_problem(c, schema):
        raise RecoveryError(problem)
    must(c.execute("PRAGMA integrity_check").fetchall() == [("ok",)], "SQLite-Integritätsfehler.")
    must(not c.execute("PRAGMA foreign_key_check").fetchone(), "Fehlerhafte Datenverknüpfungen.")
    require_admin(c)
    # Foreign keys can detect orphaned secrets, not a missing secret for a
    # configured service. Never accept a silent change to unauthenticated use.
    missing = "Zu einem aktiven Dienst fehlt ein Tresoreintrag."
    must(
        not c.execute("""SELECT 1 FROM resources r LEFT JOIN vault v ON r.id=v.id
                         WHERE r.kind='connection' AND r.deleted IS NULL
                           AND json_extract(r.meta,'$.internal')=0
                           AND json_extract(r.meta,'$.active')=1 AND v.id IS NULL LIMIT 1""").fetchone(),
        missing,
    )
    for kind, setting_key, flag, reference in (
        ("oidc", "oidc", "confidential", "ref"),
        ("task_vapid", "task_delivery", "push", "vapid"),
    ):
        cfg = setting(c, setting_key) or {}
        must(isinstance(cfg, dict), "Ungültige Dienstkonfiguration.")
        if cfg.get(flag):
            must(
                isinstance(cfg.get(reference), str)
                and c.execute(
                    "SELECT 1 FROM resources r JOIN vault v ON v.id=r.id WHERE r.id=? AND r.kind=? AND r.deleted IS NULL",
                    (cfg[reference], kind),
                ).fetchone(),
                missing,
            )
    if vault_key:
        try:
            vault = Fernet(vault_key)
            must(vault.decrypt(setting(c, "vault_check")) == b"chatbob", "Falscher Tresorschlüssel.")
            for (record,) in c.execute(
                "SELECT secret FROM vault UNION ALL SELECT totp FROM accounts WHERE totp IS NOT NULL"
            ):
                must(vault.decrypt(record), "Leerer Tresoreintrag.")
        except (InvalidToken, ValueError, TypeError):
            raise RecoveryError("Tresor oder zugehöriger Schlüssel ungültig.") from None


def setting(c, key):
    row = c.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return decode(row[0]) if row else None


def set_value(c, key, value):
    c.execute("INSERT OR REPLACE INTO settings VALUES(?,?)", (key, encode(value)))


def log_event(c, action, archive, stamp, result="ok"):
    event = {"at": now(), "snapshot": stamp, "bytes": archive.stat().st_size}
    if result == "ok" and action != "key":
        set_value(c, "ops." + action, event)
    c.execute("INSERT INTO audit(at,action,result) VALUES(?,?,?)", (event["at"], "ops." + action, result))
    return event


def load_key() -> bytes:
    raw = os.getenv("CHATBOB_MASTER_KEY")
    return raw.encode() if raw else (folder() / VAULT).read_bytes().strip()


def retire_memories(c, condition: str, *args):
    """Apply the same context exclusions as explicit forgetting before dropping old records."""
    from .personal import retire

    removed = c.execute("SELECT id,owner,source FROM memories WHERE " + condition, args).fetchall()
    for mid, owner, source in removed:
        retire(c, {"id": mid, "owner": owner, "source": source})
    c.executemany("DELETE FROM memories WHERE id=?", ((mid,) for mid, *_ in removed))


def scrub(c):
    """A backup is never a way to resume sessions or pending external actions."""
    from . import task_events

    task_events.scrub(c)
    stamp = now()
    for table in ("sessions", "tickets", "approvals", "edits", "drafts"):
        c.execute(f"DELETE FROM {table}")
    # A restore must not reinstate pre-approved reads revoked after the snapshot.
    c.execute("DELETE FROM resources WHERE kind='toolrule'")
    # A restore never republishes a public capability, including one revoked after capture.
    if c.execute("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='public_links'").fetchone():
        c.execute("DELETE FROM public_links")
    # A restored version requires fresh review before returning to the directory.
    if c.execute("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='extension_releases'").fetchone():
        c.execute("DELETE FROM extension_releases")
    # Derived indexes and personal recent-file lists never travel with a backup.
    for cache in ("knowledge_index", "library_visits"):
        if c.execute("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?", (cache,)).fetchone():
            c.execute(f"DELETE FROM {cache}")
    # Generated files are retained as versioned resources. Never replay a media request.
    if c.execute("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='media_jobs'").fetchone():
        c.execute("DELETE FROM media_jobs")
    # Never carry device or mailbox bindings or pending channel deliveries into a restore.
    for channel_table in ("task_outbox", "task_channels"):
        if c.execute(
            "SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?", (channel_table,)
        ).fetchone():
            c.execute(f"DELETE FROM {channel_table}")
    c.execute("DELETE FROM resources WHERE expires IS NOT NULL OR deleted IS NOT NULL")
    c.execute("DELETE FROM grants WHERE expires<=?", (stamp,))
    retire_memories(c, "expires<=?", stamp)
    # A pending offer is never an instruction to save information after a restore.
    c.execute("""
        UPDATE messages SET meta=json_set(json_remove(meta,'$.memoryOffer','$.memoryOfferBase'),
            '$.noHistory',1,'$.accountOnly',1)
        WHERE json_extract(meta,'$.memoryOffer') IS NOT NULL
    """)
    c.execute(
        "DELETE FROM notifications WHERE source IS NOT NULL AND source NOT IN (SELECT id FROM resources)"
    )
    c.execute("UPDATE jobs SET session=''")
    c.execute("UPDATE jobs SET state='interrupted' WHERE state IN ('waiting','running')")
    c.execute("UPDATE messages SET state='interrupted',seq=seq+1 WHERE state IN ('waiting','running')")
    c.execute("UPDATE runs SET state='unknown' WHERE state='running'")
    c.execute("DELETE FROM settings WHERE key LIKE 'ops.%'")
    # Triggers on messages and resources may have updated membership during cleanup.
    # Leave this derived index empty until the next regular startup.
    if c.execute("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='history_index'").fetchone():
        c.execute("DELETE FROM history_index")


def standalone(c):
    c.commit()
    must(
        c.execute("PRAGMA journal_mode=DELETE").fetchone()[0].lower() == "delete",
        "Snapshot nicht abgeschlossen.",
    )
    c.execute("VACUUM")


def remember_watch_versions(c: sqlite3.Connection):
    """Keep only the identity of revisions used by file watches in the policy copy."""
    c.execute("""
        CREATE TABLE recovery_watch_versions(
            object TEXT NOT NULL, rev INTEGER NOT NULL, created INTEGER NOT NULL, hash TEXT NOT NULL,
            PRIMARY KEY(object,rev)
        ) WITHOUT ROWID
    """)
    c.execute("""
        INSERT OR IGNORE INTO recovery_watch_versions
        SELECT v.object,v.rev,v.created,v.hash FROM tasks t JOIN versions v ON v.object=t.source
        WHERE (json_extract(t.schedule,'$.anchor') IS NOT NULL OR json_extract(t.schedule,'$.repeat')='event')
        AND t.detail IN ('file:'||v.object||':'||v.rev,'initial:'||v.rev)
    """)
    if c.execute("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='task_versions'").fetchone():
        c.execute("""
            INSERT OR IGNORE INTO recovery_watch_versions
            SELECT v.object,v.rev,v.created,v.hash FROM runs r
            JOIN task_versions t ON t.task=r.task AND t.rev=r.rev
            JOIN versions v ON v.object=json_extract(t.snapshot,'$.source')
              AND v.rev IN (json_extract(r.detail,'$.sourceRev'),json_extract(r.detail,'$.comparedRev'))
            WHERE json_extract(r.detail,'$.scoped')=1
        """)


def snapshot(source: Path, output_db: Path, policy=False) -> int:
    with closing(readonly(source)) as live, closing(staging(output_db)) as copy:
        # Keep a read transaction at one SQLite snapshot, including pages still in WAL.
        live.execute("BEGIN")
        require_admin(live)
        stamp = now()
        live.backup(copy, pages=512)
        live.rollback()
        scrub(copy)
        set_value(copy, "snapshot.at", stamp)
        if policy:
            # Small independent recovery state. No file contents or chat transcripts.
            for table in ("team_notes", "team_receipts"):
                if copy.execute(
                    "SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?", (table,)
                ).fetchone():
                    copy.execute(f"DELETE FROM {table}")
            remember_watch_versions(copy)
            copy.execute("DELETE FROM versions")
            copy.execute("DELETE FROM jobs")
            copy.execute("DELETE FROM audit")
            copy.execute("""
                UPDATE messages SET text='',meta=json_object(
                  'omitFromContext', json_extract(meta,'$.omitFromContext'),
                  'noHistory', json_extract(meta,'$.noHistory'),
                  'accountOnly', json_extract(meta,'$.accountOnly'),
                  'memoryRef', coalesce(json_extract(meta,'$.memorySource'),json_extract(meta,'$.memorySaved')))
            """)
            copy.execute("UPDATE notifications SET text=''")
            copy.execute(
                "UPDATE resources SET name='',meta=json_object('exclude', json_extract(meta,'$.exclude'), "
                "'noPersonal', json_extract(meta,'$.noPersonal'), "
                "'archive', CASE WHEN kind='project' THEN json_extract(meta,'$.archive') END) "
                "WHERE kind NOT IN ('model','connection','tool','oidc','task_vapid')"
            )
            copy.create_function("text_digest", 1, digest)
            copy.execute("UPDATE memories SET text=text_digest(text)")
        standalone(copy)
        check_db(copy, load_key())
        return stamp


def workspace():
    # Keep temporary plaintext on the same protected filesystem as live data.
    return tempfile.TemporaryDirectory(prefix=".chatbob-stage-", dir=os.getenv("CHATBOB_TEMP") or folder())


def backup(path: Path, passphrase: bytes, *, policy=False) -> dict:
    with workspace() as work:
        source = Path(work) / DB
        stamp = snapshot(folder() / DB, source, policy=policy)
        with source.open("rb") as stream:
            encrypt(stream, path, POLICY if policy else ARCHIVE, passphrase)
    with db(True) as c:
        return log_event(c, "policy" if policy else "backup", path, stamp)


def backup_vault(path: Path, passphrase: bytes) -> dict:
    from io import BytesIO

    secret = load_key()
    with closing(readonly(folder() / DB)) as c:
        check_db(c, secret)
    encrypt(BytesIO(secret), path, VAULT_ARCHIVE, passphrase)
    with db(True) as c:
        return log_event(c, "key", path, now())


def verify(path: Path, passphrase: bytes, *, policy=False) -> dict:
    with workspace() as work:
        target = Path(work) / DB
        decrypt(path, target, POLICY if policy else ARCHIVE, passphrase)
        with closing(readonly(target)) as verified:
            check_db(verified, load_key())
            stamp = setting(verified, "snapshot.at")
            must(type(stamp) is int, "Zeitstempel des Archivs fehlt.")
            with db(True) as live:
                must(
                    live.setting("vault_check") == setting(verified, "vault_check"),
                    "Fremder Arbeitsbereich.",
                )
                return log_event(live, "policy_verify" if policy else "verify", path, stamp)


def reconcile_file_watches(c: sqlite3.Connection):
    """Keep the execution ledger without reusing missing document revisions.

    The permissions checkpoint can be newer than the file backup. A new edit
    in the restored slot may later reuse a missing number. Detach the link
    now, while we can still tell the two histories apart. After two restores
    the archive can even contain the same revision in a different history.
    """
    c.execute("""CREATE TEMP TABLE verified_watch_versions(
        object TEXT NOT NULL, rev INTEGER NOT NULL, PRIMARY KEY(object,rev)
    ) WITHOUT ROWID""")
    if c.execute("""
        SELECT 1 FROM fresh.sqlite_schema WHERE type='table' AND name='recovery_watch_versions'
    """).fetchone():
        c.execute("""
            INSERT INTO verified_watch_versions
            SELECT v.object,v.rev FROM fresh.recovery_watch_versions w
            JOIN main.versions v USING(object,rev,created,hash)
        """)
    # Older standalone checkpoints have no proof. Do not silently link a
    # checked occurrence to an unrelated version with the same number.
    c.execute("""
        UPDATE runs SET detail=json_set(
            json_remove(detail,'$.scoped','$.sourceRev','$.comparedRev'),
            '$.reason','Dateistand bei der Wiederherstellung nicht verfügbar.')
        WHERE json_extract(detail,'$.scoped')=1 AND NOT EXISTS (
            SELECT 1 FROM task_versions t JOIN verified_watch_versions v ON
              v.object=json_extract(t.snapshot,'$.source') AND v.rev=json_extract(runs.detail,'$.sourceRev')
            WHERE t.task=runs.task AND t.rev=runs.rev AND (
              json_extract(runs.detail,'$.comparedRev') IS NULL OR EXISTS (
                SELECT 1 FROM verified_watch_versions b WHERE b.object=v.object
                  AND b.rev=json_extract(runs.detail,'$.comparedRev')
              )
            )
        )
    """)
    # Resuming is an explicit choice of a new baseline. A restored file must
    # neither trigger an event by itself nor suppress the next real edit.
    c.execute("""
        UPDATE tasks SET state=CASE WHEN state='active' THEN 'paused' ELSE state END,
                         next=NULL,detail=NULL
        WHERE source IS NOT NULL AND detail IS NOT NULL AND (
          json_extract(schedule,'$.anchor') IS NOT NULL OR json_extract(schedule,'$.repeat')='event'
        ) AND NOT EXISTS (
          SELECT 1 FROM verified_watch_versions v WHERE v.object=tasks.source
            AND tasks.detail IN ('file:'||v.object||':'||v.rev,'initial:'||v.rev)
        )
    """)


def reconcile(c: sqlite3.Connection, policy_db: Path, *, offline=False):
    """Apply the newer authority to an older data snapshot, never to the live database."""
    c.create_function("text_digest", 1, digest)
    c.execute("ATTACH DATABASE ? AS fresh", (policy_db.resolve().as_uri() + "?mode=ro",))
    try:
        # Keep prior ids for version authors. An account no longer present becomes inert.
        c.execute("""
            UPDATE accounts SET email='removed-' || id || '@removed.invalid', name='Entfernt',
            role='user', state='archived', password='', seen=NULL, prefs='{}', limits='{}', totp=NULL,
            recovery='[]', identity=NULL, last_otp=NULL
        """)
        fields = "email,name,password,role,state,created,seen,prefs,limits,totp,recovery,identity,last_otp"
        c.execute(f"""
            UPDATE accounts SET ({fields}) = (SELECT {fields} FROM fresh.accounts a WHERE a.id=accounts.id)
            WHERE id IN (SELECT id FROM fresh.accounts)
        """)
        # A current administrator may have joined after the archive was taken. Keep the
        # current identities and credentials even when there were no older files for them.
        c.execute(f"""
            INSERT INTO accounts (id,{fields}) SELECT id,{fields} FROM fresh.accounts
            WHERE id NOT IN (SELECT id FROM main.accounts)
        """)
        # Team notes keep their revision history. A later account erasure must also
        # anonymize the historical revision, including when a tombstone still exists.
        c.execute("""
            UPDATE team_notes SET author=NULL WHERE author IS NOT NULL AND author NOT IN (
                SELECT id FROM fresh.accounts WHERE email!='removed-' || id || '@removed.invalid'
            )
        """)
        c.execute("DELETE FROM members")
        c.execute("DELETE FROM groups")
        c.execute("INSERT INTO groups SELECT * FROM fresh.groups")
        c.execute(
            "INSERT INTO members SELECT * FROM fresh.members WHERE owner IN (SELECT id FROM main.accounts)"
        )
        # Removed or moved objects cannot resurface with their old ownership or project ACL.
        c.execute("""
            DELETE FROM resources WHERE NOT EXISTS (
                SELECT 1 FROM fresh.resources r WHERE r.id=resources.id AND r.owner=resources.owner
                AND r.kind=resources.kind AND r.project IS resources.project
            ) OR owner NOT IN (SELECT id FROM fresh.accounts)
        """)
        c.execute("""
            UPDATE resources SET local=1 WHERE id IN (SELECT id FROM fresh.resources WHERE local=1)
        """)
        # An archived project blocks personal reminders and their historic file links.
        c.execute("""
            UPDATE resources SET meta=json_set(meta,'$.archive',json('true')) WHERE kind='project'
            AND id IN (SELECT id FROM fresh.resources WHERE kind='project' AND json_extract(meta,'$.archive')=1)
        """)
        c.execute("""
            UPDATE resources SET meta=json_set(meta,'$.exclude',1) WHERE kind='chat'
            AND id IN (SELECT id FROM fresh.resources WHERE json_extract(meta,'$.exclude')=1)
        """)
        c.execute("""
            UPDATE resources SET meta=json_set(meta,'$.noPersonal',1) WHERE kind='chat'
            AND id IN (SELECT id FROM fresh.resources WHERE json_extract(meta,'$.noPersonal')=1)
        """)
        c.execute("""
            UPDATE resources SET (name,meta,updated,rev,local)=(
                SELECT name,meta,updated,rev,local FROM fresh.resources r WHERE r.id=resources.id
            ) WHERE kind IN ('connection','model','tool','oidc','task_vapid')
        """)
        # Instance-wide identity and push settings have separate, encrypted vault references.
        c.execute("""
            INSERT INTO resources SELECT * FROM fresh.resources WHERE kind IN ('oidc','task_vapid')
            AND owner IN (SELECT id FROM main.accounts) AND id NOT IN (SELECT id FROM main.resources)
        """)
        c.execute("DELETE FROM grants")
        c.execute("""
            INSERT INTO grants SELECT * FROM fresh.grants WHERE object IN (SELECT id FROM main.resources)
            AND (audience!='user' OR target IN (SELECT id FROM main.accounts))
        """)
        c.execute("DELETE FROM vault")
        c.execute("INSERT INTO vault SELECT * FROM fresh.vault WHERE id IN (SELECT id FROM main.resources)")
        c.execute("DELETE FROM settings WHERE key NOT IN ('snapshot.at')")
        c.execute(
            "INSERT INTO settings SELECT * FROM fresh.settings WHERE key!='snapshot.at' AND key NOT LIKE 'ops.%'"
        )
        c.execute("""
            DELETE FROM settings WHERE key='oidc' AND NOT EXISTS (
              SELECT 1 FROM resources r WHERE r.kind='oidc' AND r.id=json_extract(settings.value, '$.ref')
            )
        """)
        services = setting(c, "services")
        if services:
            kept = {
                kind: service
                for kind, service in services.items()
                if c.execute(
                    "SELECT 1 FROM resources WHERE id=? AND kind='connection'", (service.get("connection"),)
                ).fetchone()
            }
            set_value(c, "services", kept)
        delivery = setting(c, "task_delivery")
        if delivery:
            if (
                delivery.get("push")
                and not c.execute(
                    "SELECT 1 FROM resources WHERE id=? AND kind='task_vapid'", (delivery.get("vapid"),)
                ).fetchone()
            ):
                delivery.pop("vapid", None)
                delivery.update(push=False, contact="", pushPrice=None)
            if (
                delivery.get("email")
                and not c.execute(
                    "SELECT 1 FROM resources WHERE id=? AND kind='connection'", (delivery["email"],)
                ).fetchone()
            ):
                delivery.update(email=None, emailRev=None, sender="", emailPrice=None)
            set_value(c, "task_delivery", delivery)
        c.execute("""
            DELETE FROM messages WHERE NOT EXISTS (SELECT 1 FROM fresh.messages m
            WHERE m.id=messages.id AND m.chat=messages.chat AND m.owner=messages.owner)
        """)
        # A memory may have been accepted and forgotten entirely between both snapshots.
        # In this case only the newer per-message privacy flags can witness the removal.
        c.execute("""
            UPDATE messages SET meta=json_set(json_remove(meta,'$.memorySaved','$.memorySavedBase',
                '$.memorySource','$.memoryOffer','$.memoryOfferBase'),
                '$.omitFromContext',1,'$.accountOnly',1,'$.noHistory',1)
            WHERE EXISTS (SELECT 1 FROM fresh.messages m WHERE m.id=messages.id AND (
                json_extract(m.meta,'$.omitFromContext')=1 OR (
                json_extract(m.meta,'$.memoryRef') IS NOT NULL AND
                json_extract(m.meta,'$.memoryRef') IS NOT coalesce(
                  json_extract(messages.meta,'$.memorySource'),json_extract(messages.meta,'$.memorySaved')))))
        """)
        for marker in ("accountOnly", "noHistory"):
            c.execute(f"""
                UPDATE messages SET meta=json_set(meta,'$.{marker}',1)
                WHERE id IN (SELECT id FROM fresh.messages WHERE json_extract(meta,'$.{marker}')=1)
            """)
        retire_memories(
            c,
            """
            NOT EXISTS (SELECT 1 FROM fresh.memories m
              WHERE m.id=memories.id AND m.owner=memories.owner AND m.updated=memories.updated
              AND m.text=text_digest(memories.text))
        """,
        )
        # A pause does not change content or its revision. Keep the newer decision
        # for matching entries, with the strongest local-only restriction.
        if c.execute(
            "SELECT 1 FROM fresh.sqlite_schema WHERE type='table' AND name='memory_flags'"
        ).fetchone():
            c.execute("""
                UPDATE memory_flags SET (paused,local,automatic)=(
                    SELECT f.paused,max(f.local,memory_flags.local),f.automatic
                    FROM fresh.memory_flags f WHERE f.memory=memory_flags.memory)
                WHERE memory IN (SELECT memory FROM fresh.memory_flags)
            """)
        c.execute("""
            DELETE FROM notifications WHERE id NOT IN (SELECT id FROM fresh.notifications)
        """)
        c.execute("""
            UPDATE notifications SET read=(SELECT n.read FROM fresh.notifications n WHERE n.id=notifications.id)
        """)
        # A previous backup must not make an already executed occurrence due again.
        c.execute("""
            DELETE FROM tasks WHERE NOT EXISTS (
              SELECT 1 FROM fresh.tasks t WHERE t.id=tasks.id AND t.owner=tasks.owner
            )
        """)
        attrs = "title,schedule,source,state,next,last,rev,detail"
        c.execute(f"""
            UPDATE tasks SET ({attrs})=(SELECT {attrs} FROM fresh.tasks t WHERE t.id=tasks.id)
        """)
        c.execute("DELETE FROM runs")
        c.execute("INSERT INTO runs SELECT * FROM fresh.runs WHERE task IN (SELECT id FROM main.tasks)")
        if c.execute(
            "SELECT 1 FROM fresh.sqlite_schema WHERE type='table' AND name='task_versions'"
        ).fetchone():
            c.execute("DELETE FROM task_versions")
            c.execute(
                "INSERT INTO task_versions SELECT * FROM fresh.task_versions WHERE task IN (SELECT id FROM main.tasks)"
            )
        c.execute("""
            UPDATE tasks SET state='failed',next=NULL,detail=NULL
            WHERE source IS NOT NULL AND source NOT IN (SELECT id FROM main.resources)
        """)
        reconcile_file_watches(c)
        c.execute("""
            UPDATE tasks SET state='failed',next=NULL,detail=NULL
            WHERE json_extract(schedule,'$.project') IS NOT NULL AND NOT EXISTS (
              SELECT 1 FROM main.resources p WHERE p.id=json_extract(tasks.schedule,'$.project')
              AND p.kind='project' AND NOT coalesce(json_extract(p.meta,'$.archive'),0)
              AND (tasks.source IS NULL OR EXISTS (SELECT 1 FROM main.resources f
                WHERE f.id=tasks.source AND f.project=p.id AND f.kind='file'))
            )
        """)
        if offline:
            # Offline checkpoints cannot prove no external deliveries occurred after capture.
            c.execute("UPDATE tasks SET state='paused',next=NULL WHERE state='active'")
        else:
            # Device channels are intentionally absent. Require a newly verified destination.
            c.execute("""UPDATE tasks SET state='paused',next=NULL WHERE state='active'
                         AND json_extract(schedule,'$.channel') IN ('email','push')""")
        c.execute("DELETE FROM usage")
        c.execute(
            "INSERT INTO usage SELECT * FROM fresh.usage WHERE owner IN (SELECT id FROM main.accounts)"
        )
        scrub(c)
        c.commit()
    except Exception:
        c.rollback()
        raise
    finally:
        c.execute("DETACH DATABASE fresh")


def restore(
    path: Path,
    passphrase: bytes,
    target: Path,
    *,
    policy: Path | None = None,
    vault: Path | None = None,
    vault_passphrase: bytes | None = None,
) -> dict:
    """Restore only to a new directory on a trusted filesystem. Existing data remains untouched."""
    return _restore(
        path,
        passphrase,
        target,
        policy=policy,
        vault=vault,
        vault_passphrase=vault_passphrase,
        rehearsal=False,
    )


def _restore(path, passphrase, target, *, policy, vault, vault_passphrase, rehearsal):
    must(not target.is_symlink() and not target.exists(), "Das Ziel muss ein neues Verzeichnis sein.")
    must(target.parent.is_dir(), "Übergeordnetes Zielverzeichnis fehlt.")
    live = folder() / DB
    must(
        not live.is_file() or policy is None or rehearsal,
        "Aktuelle Datenbank vorhanden. Ohne --policy wiederherstellen, um neueste Widerrufe zu beachten.",
    )
    must(
        live.is_file() or policy,
        "Ohne aktuelle Datenbank wird ein aktueller Rechte- und Löschstand benötigt.",
    )
    with tempfile.TemporaryDirectory(prefix=".chatbob-recovery-", dir=target.parent) as tmp:
        stage = Path(tmp)
        new_data = stage / "new"
        new_data.mkdir(mode=0o700)
        key_path = new_data / VAULT
        if vault:
            must(vault_passphrase, "Passwort des Schlüsselarchivs erforderlich.")
            decrypt(vault, key_path, VAULT_ARCHIVE, vault_passphrase)
        else:
            with output(key_path) as f:
                f.write(load_key())
        key = key_path.read_bytes()
        new_db = new_data / DB
        decrypt(path, new_db, ARCHIVE, passphrase)
        authority = stage / "policy.sqlite"
        if policy:
            decrypt(policy, authority, POLICY, passphrase)
        else:
            snapshot(live, authority, policy=True)
        with closing(readonly(authority)) as current:
            check_db(current, key)
            authority_schema = current.execute("PRAGMA user_version").fetchone()[0]
            latest = setting(current, "snapshot.at")
            workspace_id = setting(current, "vault_check")
        with closing(staging(new_db)) as c:
            check_db(c, key)
            must(
                c.execute("PRAGMA user_version").fetchone()[0] <= authority_schema,
                "Der Rechtestand verwendet ein älteres Schema als die Datensicherung.",
            )
            # Upgrade only the isolated copy, never the source or the authenticated archive.
            install_schema(c)
            must(c.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION, "Migration fehlt.")
            stamp = setting(c, "snapshot.at")
            must(workspace_id == setting(c, "vault_check"), "Rechtestand gehört zu einer anderen Instanz.")
            must(
                type(stamp) is int and type(latest) is int and latest >= stamp,
                "Rechtestand muss mindestens so aktuell sein wie die Sicherung.",
            )
            counts = {
                table: c.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
                for table in ("resources", "memories", "tasks", "grants")
            }
            reconcile(c, authority, offline=policy is not None)
            event = log_event(c, "restore", path, stamp)
            event["policy"] = latest
            event["offline"] = policy is not None
            event["removed"] = {
                name: max(0, before - c.execute(f"SELECT count(*) FROM {name}").fetchone()[0])
                for name, before in counts.items()
            }
            standalone(c)
            check_db(c, key)
        # Recheck before promoting the isolated staging directory. Never replace a live slot.
        must(not target.exists() and not target.is_symlink(), "Das Ziel ist inzwischen belegt.")
        new_data.rename(target)
    return event


def drill(path: Path, passphrase: bytes, *, policy: Path, vault: Path, vault_passphrase: bytes) -> dict:
    """Prove offline recoverability without promoting an out-of-date checkpoint to a usable slot."""
    must(policy and vault and vault_passphrase, "Rechtestand und Schlüsselarchiv erforderlich.")
    with closing(readonly(folder() / DB)) as source:
        require_admin(source)
        workspace_id = setting(source, "vault_check")
    # No caller-supplied target or environment change. Never boot a web server or scheduler here.
    with workspace() as work:
        destination = Path(work) / "probe"
        result = _restore(
            path,
            passphrase,
            destination,
            policy=policy,
            vault=vault,
            vault_passphrase=vault_passphrase,
            rehearsal=True,
        )
        with closing(readonly(destination / DB)) as recovered:
            must(workspace_id == setting(recovered, "vault_check"), "Fremder Arbeitsbereich.")
            check_db(recovered, (destination / VAULT).read_bytes())
            if recovered.execute(
                "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='library_visits'"
            ).fetchone():
                must(
                    not recovered.execute("SELECT 1 FROM library_visits LIMIT 1").fetchone(),
                    "Unerwartete Datei-Zugriffshistorie in der Probe.",
                )
            for table in (
                "sessions",
                "tickets",
                "approvals",
                "public_links",
                "task_channels",
                "task_outbox",
                "media_jobs",
                "knowledge_index",
                "history_index",
                "task_event_sources",
                "task_event_history",
                "task_event_log",
                "extension_releases",
            ):
                must(
                    not recovered.execute(f"SELECT 1 FROM {table} LIMIT 1").fetchone(),
                    "Unerwartete aktive Daten in der Probe.",
                )
            must(
                not recovered.execute("SELECT id FROM tasks WHERE state='active' LIMIT 1").fetchone(),
                "Aktiver Zeitplan in der Offline-Probe.",
            )
    with db(True) as live:
        require_admin(live)
        must(workspace_id == live.setting("vault_check"), "Arbeitsbereich während der Probe geändert.")
        event = log_event(live, "drill", path, result["snapshot"])
        event["policy"] = result["policy"]
        live.set("ops.drill", event)
        return event


def doctor():
    with closing(readonly(folder() / DB)) as c:
        check_db(c, load_key())
        return {
            "schema": c.execute("PRAGMA user_version").fetchone()[0],
            "sqlite": sqlite3.sqlite_version,
            "integrity": "ok",
            "references": "ok",
            "vault": "ok",
            "free": shutil.disk_usage(folder()).free,
            "backup": setting(c, "ops.backup"),
            "verify": setting(c, "ops.verify"),
            "drill": setting(c, "ops.drill"),
            "restore": setting(c, "ops.restore"),
        }


def setup_only():
    # Deliberately only accessible on the local console.
    with closing(readonly(folder() / DB)) as c:
        must(not c.execute("SELECT 1 FROM accounts LIMIT 1").fetchone(), "Bereits eingerichtet.")
    if os.getenv("CHATBOB_SETUP_CODE"):
        raise RecoveryError("Einrichtungscode wurde extern vorgegeben.")
    return (folder() / "setup.txt").read_text(encoding="utf-8").strip()


def cli(argv=None):
    cli = argparse.ArgumentParser(description="Chatbob · Serverwartung")
    sub = cli.add_subparsers(dest="command", required=True)
    for name in ("setup-code", "doctor"):
        sub.add_parser(name)
    for name in ("backup", "key-backup", "checkpoint", "verify", "restore", "drill"):
        parser = sub.add_parser(name)
        parser.add_argument("archive", type=Path)
        parser.add_argument("--stdin", action="store_true", help="Passwortzeile aus sicherer Pipe lesen")
        if name == "verify":
            parser.add_argument("--policy", action="store_true")
        if name == "restore":
            parser.add_argument("--to", required=True, type=Path)
        if name in ("restore", "drill"):
            parser.add_argument(
                "--policy",
                required=name == "drill",
                type=Path,
                help="Verschlüsselter letzter Rechte- und Löschstand",
            )
            parser.add_argument(
                "--vault",
                required=name == "drill",
                type=Path,
                help="Separates verschlüsseltes Schlüsselarchiv",
            )
    args = cli.parse_args(argv)
    cmd = args.command
    if cmd == "setup-code":
        print(setup_only())
        return
    if cmd == "doctor":
        result = doctor()
    else:
        pw = password(
            "Archivpasswort: ", confirm=cmd in ("backup", "key-backup", "checkpoint"), stdin=args.stdin
        )
        if cmd in ("backup", "checkpoint"):
            result = backup(args.archive, pw, policy=cmd == "checkpoint")
        elif cmd == "key-backup":
            result = backup_vault(args.archive, pw)
        elif cmd == "verify":
            result = verify(args.archive, pw, policy=args.policy)
        elif cmd == "drill":
            key_pw = password("Passwort des Schlüsselarchivs: ", stdin=args.stdin)
            result = drill(args.archive, pw, policy=args.policy, vault=args.vault, vault_passphrase=key_pw)
        else:
            key_pw = password("Passwort des Schlüsselarchivs: ", stdin=args.stdin) if args.vault else None
            result = restore(
                args.archive, pw, args.to, policy=args.policy, vault=args.vault, vault_passphrase=key_pw
            )
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        cli()
    except RecoveryError as exc:
        sys.exit(str(exc))
    except FileExistsError:
        sys.exit("Datei oder Verzeichnis bereits vorhanden. Neues Ziel wählen.")
    except FileNotFoundError:
        sys.exit("Datenbank, Datei, Schlüssel oder übergeordnetes Verzeichnis fehlt.")
    except (OSError, sqlite3.Error, ValueError, EOFError) as exc:
        sys.exit(
            f"Wartung abgebrochen ({type(exc).__name__}). Speicherplatz, Format und Berechtigungen prüfen."
        )
