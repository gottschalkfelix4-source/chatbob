"""T27: isolated recovery with real SQLite, two users and synthetic files."""

from __future__ import annotations

from contextlib import closing
from uuid import uuid4

import pytest

from server import maintenance as ops
from server.chat import message
from server.db import db, folder, migrate
from server.personal import tick
from server.policy import grant, make, principal, resource

from .helpers import PASS, account, client, ok, provider, start
from .test_documents import change, get, upload
from .test_personal import task


def sign_in(email):
    test = client()
    ok(test.post("/api/login", json={"email": email, "password": PASS}))
    return test


def test_t27_stale_restore_never_reinstates_deleted_data_or_jobs(tmp_path, monkeypatch):
    a = start()
    uid, lena = account(a)
    uid2, _ben = account(a, name="Ben")
    group = ok(a.post("/api/admin/groups", json={"name": "Lokal", "rights": ["office", "web"]}))["id"]
    ok(a.patch("/api/admin/accounts/" + uid, json={"groups": [group]}))
    _co, m = provider(a, "http://127.0.0.1:18581", groups=[group], key="only-test-records")
    ok(lena.patch("/api/profile", json={"memoryMode": "explicit"}))
    remembered = ok(lena.put("/api/memory/new", json={"text": "Beträge in Euro"}))
    forgotten = ok(lena.put("/api/memory/new", json={"text": "Bevorzugte Sprache Deutsch"}))
    f = upload(lena, "Kosten.xlsx")
    ok(change(lena, f, [{"target": "Planung!B3", "value": 6}]))
    latest = get(lena, f)
    old = get(lena, f, 1)
    discarded = upload(lena, "Bericht.docx")
    with db(True) as c:
        grant(c, resource(c, f["id"]), "user", uid2, ["download"])
        who = principal(c, uid)
        private = make(c, who, "chat", "Persönliches Gespräch")
        first = message(c, private["id"], None, "user", who, "Eingabe", None, {})
        message(c, private["id"], first, "assistant", who, "Antwort", m, {})
        ephemeral = make(c, who, "chat", "Temporäre Eingabe", temp=True)
        message(c, ephemeral["id"], None, "user", who, "Kein Archiv", None, {})
        deleted = make(c, who, "chat", "Gelöschter Verlauf")
        message(c, deleted["id"], None, "user", who, "Verworfen", None, {})
    scheduled = task(lena, f["id"])
    secret = uuid4().hex.encode()
    backup = tmp_path / "before.cba"
    stats = ops.backup(backup, secret)
    assert backup.stat().st_size == stats["bytes"]
    assert b"SQLite format" not in backup.read_bytes()
    assert b"only-test-records" not in backup.read_bytes()
    assert ops.verify(backup, secret)["snapshot"] == stats["snapshot"]
    ok(lena.delete("/api/memory/" + forgotten["id"]))
    prior = ok(lena.get("/api/items/" + discarded["id"] + "/impact"))
    ok(lena.delete("/api/items/" + discarded["id"] + "?impact=" + prior["version"]))
    with db(True) as c:
        grant(c, resource(c, f["id"]), "user", uid2, [])
        c.run("DELETE FROM resources WHERE id=?", deleted["id"])
    tick(scheduled["next"] + 1)
    assert len(ok(lena.get("/api/notifications"))) == 1
    migrate()
    restored = tmp_path / "restored"
    info = ops.restore(backup, secret, restored)
    assert info["removed"]["memories"] == 1
    assert info["removed"]["resources"] == 2
    assert info["removed"]["grants"] == 1
    assert folder() == tmp_path
    assert get(lena, f) == latest
    monkeypatch.setenv("CHATBOB_DATA", str(restored))
    migrate()
    assert ops.doctor()["integrity"] == "ok"
    # Sessions from both the backup and the pre-restore installation are dead.
    assert lena.get("/api/memory").status_code == 401
    fresh = sign_in("Lena@example.test")
    other = sign_in("Ben@example.test")
    assert get(fresh, f) == latest and get(fresh, f, 1) == old
    assert fresh.get("/api/files/" + discarded["id"] + "/view").status_code == 404
    assert not ok(fresh.get("/api/items?kind=file&trash=true"))["items"]
    assert other.get("/api/files/" + f["id"] + "/download").status_code == 404
    assert ok(fresh.get("/api/catalog"))["models"][0]["id"] == m
    assert "web" in ok(fresh.get("/api/boot"))["user"]["rights"]
    assert [r["id"] for r in ok(fresh.get("/api/memory"))] == [remembered["id"]]
    messages = ok(fresh.get("/api/chats/" + private["id"]))["messages"]
    assert [r["text"] for r in messages] == ["Eingabe", "Antwort"]
    assert fresh.get("/api/chats/" + ephemeral["id"]).status_code == 404
    assert fresh.get("/api/chats/" + deleted["id"]).status_code == 404
    assert other.get("/api/chats/" + private["id"]).status_code == 404
    tick(scheduled["next"] + 100)
    assert ok(fresh.get("/api/notifications")) == []
    with db() as c:
        assert len(c.all("SELECT * FROM runs")) == 1
        assert c.one("SELECT count(*) n FROM tasks WHERE state='active'")["n"] == 1
    migrate()
    tick(scheduled["next"] + 86400000 + 1)
    assert len(ok(fresh.get("/api/notifications"))) == 1
    assert not ok(other.get("/api/notifications"))


def test_t27_offline_restore_uses_separate_keys_and_checkpoint(tmp_path, monkeypatch):
    admin = start()
    _uid, b = account(admin)
    f = upload(b, "Kosten.xlsx")
    prev = get(b, f)
    scheduled = task(b)
    pw, key_pw = uuid4().hex.encode(), uuid4().hex.encode()
    archive, key_archive, checkpoint = (
        tmp_path / "snapshot.cba",
        tmp_path / "vault.cvk",
        tmp_path / "latest.cbp",
    )
    ops.backup(archive, pw)
    ops.backup_vault(key_archive, key_pw)
    ops.backup(checkpoint, pw, policy=True)
    assert ops.verify(checkpoint, pw, policy=True)["snapshot"] > 0
    monkeypatch.setenv("CHATBOB_DATA", str(tmp_path / "missing"))
    target = tmp_path / "offline"
    with pytest.raises(ops.RecoveryError):
        ops.restore(archive, pw, target)
    assert not target.exists()
    result = ops.restore(archive, pw, target, policy=checkpoint, vault=key_archive, vault_passphrase=key_pw)
    assert result["offline"]
    monkeypatch.setenv("CHATBOB_DATA", str(target))
    migrate()
    new = sign_in("Lena@example.test")
    assert get(new, f) == prev
    tick(scheduled["next"] + 1)
    assert ok(new.get("/api/tasks"))[0]["state"] == "paused"
    assert not ok(new.get("/api/notifications"))


def test_t27_error_paths(tmp_path):
    a = start()
    pw = uuid4().hex.encode()
    backup = tmp_path / "a.cba"
    ops.backup(backup, pw)
    with pytest.raises(FileExistsError):
        ops.backup(backup, pw)
    with pytest.raises(ops.RecoveryError):
        ops.verify(backup, uuid4().hex.encode())
    corrupted = tmp_path / "bad.cba"
    corrupted.write_bytes(backup.read_bytes()[:-80])
    target = tmp_path / "restore"
    with pytest.raises(ops.RecoveryError):
        ops.restore(corrupted, pw, target)
    assert not target.exists()
    target.mkdir()
    with pytest.raises(ops.RecoveryError):
        ops.restore(backup, pw, target)
    assert not list(target.iterdir())
    assert ok(a.get("/api/boot"))["user"]["role"] == "admin"
    assert not list(tmp_path.glob(".chatbob-*"))


def test_setup_code_tombstone(tmp_path, monkeypatch):
    monkeypatch.delenv("CHATBOB_SETUP_CODE")
    migrate()
    assert len(ops.setup_only()) >= 12
    start()
    with pytest.raises(ops.RecoveryError):
        ops.setup_only()


def test_policy_does_not_override_live_revocations(tmp_path):
    admin = start()
    uid, member = account(admin)
    f = upload(member, "Kosten.xlsx")
    pw = uuid4().hex.encode()
    archive, old_policy = tmp_path / "old.cba", tmp_path / "old.cbp"
    ops.backup(archive, pw)
    ops.backup(old_policy, pw, policy=True)
    ok(admin.patch("/api/admin/accounts/" + uid, json={"state": "blocked"}))
    with pytest.raises(ops.RecoveryError, match="ohne --policy|Ohne --policy"):
        ops.restore(archive, pw, tmp_path / "rejected", policy=old_policy)
    target = tmp_path / "latest"
    ops.restore(archive, pw, target)
    with closing(ops.readonly(target / ops.DB)) as c:
        assert c.execute("SELECT state FROM accounts WHERE id=?", (uid,)).fetchone() == ("blocked",)
        assert c.execute("SELECT count(*) FROM sessions").fetchone() == (0,)
        assert c.execute("SELECT count(*) FROM resources WHERE id=?", (f["id"],)).fetchone() == (1,)


def test_t27_schema_and_admin_only_status(tmp_path):
    admin = start()
    _, user = account(admin)
    path, pw = tmp_path / "classified.cba", uuid4().hex.encode()
    info = ops.backup(path, pw)
    verification = ops.verify(path, pw)
    assert user.get("/api/admin/backups").status_code == 403
    assert client().get("/api/admin/backups").status_code == 401
    result = admin.get("/api/admin/backups")
    status = ok(result)
    assert status["size"] > 0 and status["free"] > 0
    assert status["last"]["backup"] == info and status["last"]["verify"] == verification
    assert [e["action"] for e in status["events"][:2]] == ["ops.verify", "ops.backup"]
    assert path.name not in result.text and pw not in result.content
    assert (folder() / ops.VAULT).read_bytes() not in result.content
    with db(True) as c:
        c.execute("PRAGMA user_version=0")
    migrate()
    assert ops.doctor()["schema"] == 3
    assert ok(admin.get("/api/boot"))["user"]["role"] == "admin"
    with db(True) as c:
        c.execute("PRAGMA user_version=4")
    with pytest.raises(RuntimeError):
        migrate()
    with pytest.raises(ops.RecoveryError):
        ops.doctor()
    with db() as c:
        assert c.one("PRAGMA user_version")["user_version"] == 4


def test_pre_setup_denied_and_no_tickets_in_any_snapshot(tmp_path):
    pw = uuid4().hex.encode()
    for name in ("data", "policy", "key"):
        output = tmp_path / name
        with pytest.raises(ops.RecoveryError, match="Administratorkonto"):
            if name == "key":
                ops.backup_vault(output, pw)
            else:
                ops.backup(output, pw, policy=name == "policy")
        assert not output.exists()
    assert not list(tmp_path.glob(".chatbob-*"))
    start()
    marker = uuid4().hex
    with db(True) as c:
        for ticket in ("bootstrap", "totp", "provider"):
            c.run("INSERT INTO tickets VALUES(?,?,?,? ,?)", uuid4().hex, ticket, "", 2**55, marker)
    for policy in (True, False):
        name = "permissions" if policy else "archive"
        target = tmp_path / name
        ops.backup(target, pw, policy=policy)
        plain = tmp_path / (name + ".sqlite")
        ops.decrypt(target, plain, ops.POLICY if policy else ops.ARCHIVE, pw)
        with closing(ops.readonly(plain)) as c:
            assert c.execute("SELECT count(*) FROM tickets").fetchone() == (0,)
        assert marker.encode() not in plain.read_bytes()
    with db() as c:
        assert c.one("SELECT count(*) n FROM tickets WHERE data=?", marker)["n"] == 3


@pytest.mark.parametrize("event", [False, True])
def test_older_restore_never_relinks_runs_when_a_file_revision_is_reused(tmp_path, monkeypatch, event):
    from .test_task_selection import AMOUNT, history, scoped
    from .test_tasks import action, instant, notes, save, state

    a = start()
    f = upload(a, "Kosten.xlsx")
    options = {"start": instant(-10), "repeat": "event"} if event else {}
    row = save(a, scoped(f, **options))
    archive, pw = tmp_path / "before.cba", uuid4().hex.encode()
    ops.backup(archive, pw)
    ok(change(a, f, [{"target": "Planung!B3", "value": 8}]))
    ok(action(a, row, "now"))
    [original] = notes(a)
    assert original["sourceRev"] == 2 and original["comparedRev"] == 1

    target = tmp_path / "restored"
    ops.restore(archive, pw, target)
    monkeypatch.setenv("CHATBOB_DATA", str(target))
    migrate()
    b = sign_in("admin@example.test")
    restored = state(b)
    assert restored["state"] == "paused" and restored["next"] is None
    assert restored["schedule"]["anchor"] == AMOUNT and restored["file"]["rev"] == 1
    assert not notes(b)
    ok(action(b, restored, "resume"))
    ok(change(b, f, [{"target": "Planung!C3", "value": 170}]))
    ok(action(b, state(b), "now"))
    [current] = notes(b)
    assert current["comparedRev"] == 1 and current["sourceRev"] == 2
    assert current["id"] != original["id"]
    old = ok(history(b, row, original["due"]))
    assert old["state"] == "done" and "file" not in old
    assert "comparedRev" not in old["detail"] and "sourceRev" not in old["detail"]
    assert "Wiederherstellung" in old["detail"]["reason"]


def test_two_recoveries_with_different_files_at_the_same_revision(tmp_path, monkeypatch):
    from .test_task_selection import history, scoped
    from .test_tasks import action, notes, save, state

    a = start()
    f = upload(a, "Kosten.xlsx")
    row = save(a, scoped(f))
    v1, fork, pw = tmp_path / "v1.cba", tmp_path / "v2.cba", uuid4().hex.encode()
    ops.backup(v1, pw)
    ok(change(a, f, [{"target": "Planung!C3", "value": 170}]))
    ok(action(a, row, "now"))
    ops.backup(fork, pw)

    target = tmp_path / "restarted"
    ops.restore(v1, pw, target)
    monkeypatch.setenv("CHATBOB_DATA", str(target))
    migrate()
    b = sign_in("admin@example.test")
    ok(action(b, state(b), "resume"))
    ok(change(b, f, [{"target": "Planung!C3", "value": 210}]))
    ok(action(b, state(b), "now"))
    [latest] = notes(b)
    assert latest["sourceRev"] == 2 and latest["comparedRev"] == 1
    assert ok(history(b, row, latest["due"]))["file"]["rev"] == 2

    # Both sides have a v2, but the latest check was for a different price.
    final = tmp_path / "from-second-archive"
    ops.restore(fork, pw, final)
    monkeypatch.setenv("CHATBOB_DATA", str(final))
    migrate()
    c = sign_in("admin@example.test")
    restored = state(c)
    assert restored["file"]["rev"] == 2
    archived = ok(history(c, row, latest["due"]))
    assert "file" not in archived and "sourceRev" not in archived["detail"]
    assert restored["state"] == "paused" and restored["next"] is None


@pytest.mark.parametrize("legacy", [False, True])
def test_offline_watch_proof_is_limited_and_older_checkpoints_cannot_prove_links(
    tmp_path, monkeypatch, legacy
):
    from .test_task_selection import history, scoped
    from .test_tasks import action, notes, save, state

    a = start()
    f = upload(a, "Kosten.xlsx")
    upload(a, "Bericht.docx")
    row = save(a, scoped(f))
    ok(change(a, f, [{"target": "Planung!B3", "value": 8}]))
    ok(action(a, row, "now"))
    [latest] = notes(a)
    ok(change(a, f, [{"target": "Planung!B3", "value": 9}], base=2))
    archive, checkpoint = tmp_path / "source.cba", tmp_path / "checkpoint.cbp"
    vault, pw, key = tmp_path / "vault.cvk", uuid4().hex.encode(), uuid4().hex.encode()
    ops.backup(archive, pw)
    ops.backup_vault(vault, key)
    if legacy:
        monkeypatch.setattr(ops, "remember_watch_versions", lambda c: None)
    ops.backup(checkpoint, pw, policy=True)
    policy = tmp_path / "inspect.sqlite"
    ops.decrypt(checkpoint, policy, ops.POLICY, pw)
    with closing(ops.readonly(policy)) as c:
        assert c.execute("SELECT COUNT(*) FROM versions").fetchone()[0] == 0
        if not legacy:
            assert c.execute("SELECT object,rev FROM recovery_watch_versions ORDER BY rev").fetchall() == [
                (f["id"], 1),
                (f["id"], 2),
            ]
            assert {col[1] for col in c.execute("PRAGMA table_info(recovery_watch_versions)")} == {
                "object",
                "rev",
                "created",
                "hash",
            }
    monkeypatch.setenv("CHATBOB_DATA", str(tmp_path / "missing"))
    target = tmp_path / "recovery"
    ops.restore(archive, pw, target, policy=checkpoint, vault=vault, vault_passphrase=key)
    monkeypatch.setenv("CHATBOB_DATA", str(target))
    migrate()
    restored = sign_in("admin@example.test")
    assert state(restored)["state"] == "paused"
    run = ok(history(restored, row, latest["due"]))
    if legacy:
        assert "file" not in run and "sourceRev" not in run["detail"]
    else:
        assert run["file"]["rev"] == 2 and run["detail"]["comparedRev"] == 1
    with db() as c:
        assert not c.one("SELECT 1 FROM sqlite_schema WHERE name='recovery_watch_versions'")


def test_recovery_keeps_task_versions_but_never_channel_deliveries(tmp_path, monkeypatch):
    from server.db import seal
    from server.tasks import save_version

    admin = start()
    uid = ok(admin.get("/api/boot"))["user"]["id"]
    job = task(admin)
    stamp = job["next"]
    archive, pw = tmp_path / "current.cba", uuid4().hex.encode()
    with db(True) as c:
        c.run(
            "UPDATE tasks SET schedule=json_set(schedule,'$.channel','email','$.destination','address') WHERE id=?",
            job["id"],
        )
        c.run(
            "INSERT INTO task_channels(id,owner,kind,identity,binding,payload,created,verified) VALUES('address',?,'email','opaque','test',?,?,?)",
            uid,
            seal("private@example.test"),
            stamp,
            stamp,
        )
        c.run("INSERT INTO runs VALUES(?,?,1,?,'done',NULL)", job["id"], stamp, stamp)
        c.run(
            "INSERT INTO notifications VALUES('notice',?,?,?, ?,NULL,NULL)", uid, job["id"], "Test", stamp
        )
        c.run(
            "INSERT INTO task_outbox(id,owner,channel,notification,task,due,state,created,updated) VALUES('first',?,'address','notice',?,?,'queued',?,?)",
            uid,
            job["id"],
            stamp,
            stamp,
            stamp,
        )
    ops.backup(archive, pw)
    with db(True) as c:
        c.run("UPDATE tasks SET rev=2,title='Neu' WHERE id=?", job["id"])
        save_version(c, job["id"], "changed")
        who = principal(c, uid)
        for key, kind in (("oidc", "oidc"), ("task_delivery", "task_vapid")):
            item = make(c, who, kind, "Test")
            c.run("INSERT INTO vault VALUES(?,?)", item["id"], seal("placeholder"))
            c.set(key, {"ref": item["id"]} if kind == "oidc" else {"vapid": item["id"], "push": True})
    dest = tmp_path / "no-delivery"
    ops.restore(archive, pw, dest)
    monkeypatch.setenv("CHATBOB_DATA", str(dest))
    migrate()
    with db() as c:
        assert c.one("SELECT state,next,rev FROM tasks WHERE id=?", job["id"]) == {
            "state": "paused",
            "next": None,
            "rev": 2,
        }
        assert c.one("SELECT 1 FROM task_versions WHERE task=? AND rev=2", job["id"])
        assert not c.one("SELECT * FROM task_channels")
        assert not c.one("SELECT * FROM task_outbox")
        for key, ref in (("oidc", "ref"), ("task_delivery", "vapid")):
            assert c.one("SELECT 1 FROM vault WHERE id=?", c.setting(key)[ref])


def test_old_schema_with_new_admin_after_snapshot_and_optional_jobs(tmp_path, monkeypatch):
    """Simulate an earlier v1 archive and a change of the only administrator after capture."""
    original = start()
    first = ok(original.get("/api/boot"))["user"]["id"]
    _uid, member = account(original)
    document = upload(member, "Bericht.docx")
    content = get(member, document)
    added_later = (
        "task_outbox",
        "task_channels",
        "task_versions",
        "media_jobs",
        "public_links",
        "knowledge_index",
    )
    with db(True) as c:
        for trigger in (
            "links_account",
            "links_resource",
            "links_excluded",
            "links_message",
            "history_added",
            "history_changed",
            "history_profile",
            "history_resource",
            "memory_source_local",
        ):
            c.execute(f"DROP TRIGGER {trigger}")
        c.execute("DROP VIEW history_candidates")
        c.execute("DROP TABLE history_index")
        c.execute("DROP TABLE memory_flags")
        c.execute("PRAGMA user_version=1")
        for table in added_later:
            c.execute(f"DROP TABLE {table}")
    archive = tmp_path / "old-v1.cba"
    passphrase = uuid4().hex.encode()
    ops.backup(archive, passphrase)
    migrate()
    new, _ = account(original, "Newadmin")
    ok(original.patch("/api/admin/accounts/" + new, json={"role": "admin"}))
    admin = sign_in("newadmin@example.test")
    ok(admin.patch("/api/admin/accounts/" + first, json={"state": "archived"}))
    assert original.get("/api/admin/state").status_code == 401
    marker = uuid4().hex
    after, _model = provider(admin, "http://127.0.0.1:18581", key=marker)
    with db(True) as c:
        c.set("services", {"tts": {"connection": after, "model": "voice"}})
    dest = tmp_path / "current"
    ops.restore(archive, passphrase, dest)
    monkeypatch.setenv("CHATBOB_DATA", str(dest))
    migrate()
    migrate()
    assert ops.doctor()["schema"] == 3
    assert admin.get("/api/admin/state").status_code == 401
    restored = sign_in("newadmin@example.test")
    assert ok(restored.get("/api/boot"))["user"]["role"] == "admin"
    assert marker not in restored.get("/api/admin/health").text
    with db() as c:
        assert c.one("SELECT state FROM accounts WHERE id=?", first)["state"] == "archived"
        assert not c.one("SELECT id FROM vault WHERE id=?", after)
        assert not c.setting("services")
        for table in added_later:
            assert c.one(f"SELECT count(*) n FROM {table}")["n"] == 0
    assert get(sign_in("lena@example.test"), document) == content


def test_first_run_cli_never_prints_staged_key_or_includes_tickets_in_backups(tmp_path, monkeypatch):
    """Use a fresh bootstrap slot, synthetic stdin, never an inherited environment secret."""
    import os
    import subprocess
    import sys

    from server import bootstrap

    from .helpers import HEAD

    monkeypatch.delenv("CHATBOB_SETUP_CODE", raising=False)
    migrate()
    key = "synthetic-" + uuid4().hex
    env = {k: v for k, v in os.environ.items() if not k.startswith("CHATBOB_")}
    env.update(CHATBOB_DATA=str(tmp_path), PYTHONUTF8="1")

    def cli(*args, value="", success=True):
        result = subprocess.run(
            [sys.executable, "-m", *args],
            input=value + "\n",
            capture_output=True,
            encoding="utf-8",
            check=False,
            timeout=30,
            env=env,
        )
        assert (result.returncode == 0) == success
        assert key not in result.stdout + result.stderr
        return result.stdout.strip()

    cli("server.bootstrap", "--airouter", value=key)
    assert "Tresor lesbar" in cli("server.bootstrap", "--status")
    cli("server.bootstrap", "--airouter", value=key, success=False)
    code = cli("server.maintenance", "setup-code")
    assert len(code) > 16
    guest = client()
    assert key not in guest.get("/api/boot").text and code not in guest.get("/api/boot").text
    for route in ("admin/state", "admin/health", "admin/backups", "connections", "catalog", "admin/oidc"):
        response = guest.get("/api/" + route, headers=HEAD)
        assert response.status_code == 401 and key not in response.text and code not in response.text
    for command in ("backup", "key-backup", "checkpoint"):
        target = tmp_path / (command + ".archive")
        cli("server.maintenance", command, str(target), "--stdin", value=uuid4().hex, success=False)
        assert not target.exists()
    with db() as c:
        ticket = c.one("SELECT data FROM tickets WHERE token=?", bootstrap.TICKET)
        assert ticket and key not in ticket["data"]
    assert key.encode() not in (tmp_path / "chatbob.sqlite").read_bytes()
    admin = start()
    cli("server.maintenance", "setup-code", success=False)
    cli("server.bootstrap", "--airouter", value=key, success=False)
    assert "Keine ausstehende" in cli("server.bootstrap", "--status")
    with db() as c:
        assert not c.one("SELECT 1 FROM tickets WHERE token=?", bootstrap.TICKET)
    for route in ("admin/state", "admin/health", "admin/backups", "connections", "catalog", "admin/oidc"):
        response = admin.get("/api/" + route)
        ok(response)
        assert key not in response.text and code not in response.text
    assert key.encode() not in (tmp_path / "chatbob.sqlite").read_bytes()


def test_t27_retired_context_exclusions_survive_when_memory_existed_between_snapshots(
    tmp_path, monkeypatch
):
    from server.chat import Send
    from server.context import pick_context

    admin = start()
    uid, member = account(admin)
    ok(member.patch("/api/profile", json={"memoryMode": "explicit"}))
    f = upload(member, "Bericht.docx")
    marker = uuid4().hex
    cache = uuid4().hex.encode()
    with db(True) as c:
        who = principal(c, uid)
        chat = make(c, who, "chat", "Privat")["id"]
        question = message(c, chat, None, "user", who, marker, meta={"memoryOffer": "new"})
        answer = message(c, chat, question, "assistant", who, marker)
        c.run(
            "INSERT INTO knowledge_index VALUES(?,?,1,'lexical','fp','profile',1,1,?)", uid, f["id"], cache
        )
    archive, state, keys = tmp_path / "data", tmp_path / "policy", tmp_path / "key"
    pw, key_pw = uuid4().hex.encode(), uuid4().hex.encode()
    ops.backup(archive, pw)
    saved = ok(
        member.put(
            "/api/memory/new", json={"text": "Bitte antworte knapp", "message": question, "source": chat}
        )
    )
    ok(member.delete("/api/memory/" + saved["id"]))
    with db(True) as c:
        c.run("UPDATE resources SET meta=json_set(meta,'$.noPersonal',1) WHERE id=?", chat)
        assert c.one("SELECT data FROM knowledge_index")["data"] == cache
    ops.backup_vault(keys, key_pw)
    ops.backup(state, pw, policy=True)
    for path, kind in ((state, ops.POLICY), (archive, ops.ARCHIVE)):
        output = tmp_path / (path.name + ".clear")
        ops.decrypt(path, output, kind, pw)
        assert cache not in output.read_bytes()
        if path == state:
            assert marker.encode() not in output.read_bytes()
    target = tmp_path / "recover"
    monkeypatch.setenv("CHATBOB_DATA", str(tmp_path / "lost"))
    ops.restore(archive, pw, target, policy=state, vault=keys, vault_passphrase=key_pw)
    monkeypatch.setenv("CHATBOB_DATA", str(target))
    migrate()
    with db() as c:
        item = resource(c, chat)
        assert item["meta"]["noPersonal"] and item["meta"]["exclude"]
        assert not c.one("SELECT 1 FROM knowledge_index")
        assert not c.one("SELECT 1 FROM memories")
        rows = c.all("SELECT text,meta FROM messages WHERE chat=?", chat)
        assert len(rows) == 2
        for row in rows:
            assert marker == row["text"] and "memoryOffer" not in row["meta"]
            assert ops.decode(row["meta"])["omitFromContext"]
        body = Send(request=uuid4().hex, text="Neue Frage", models=["unused"], chat=chat, parent=answer)
        ctx = pick_context(c, principal(c, uid), body, item)
        assert marker not in ops.encode(ctx["messages"])


def test_t27_bootstrap_slot_never_replaces_an_existing_or_initialized_instance(tmp_path, monkeypatch):
    from server import bootstrap

    active = start()
    _uid, user = account(active)
    document = upload(user, "Bericht.docx")
    archive, password = tmp_path / "data", uuid4().hex.encode()
    ops.backup(archive, password)
    before = get(user, document)
    fresh = tmp_path / "fresh"
    monkeypatch.setenv("CHATBOB_DATA", str(fresh))
    migrate()
    bootstrap.stage("synthetic-" + uuid4().hex)
    for target in (tmp_path, fresh):
        with pytest.raises(ops.RecoveryError, match="neues Verzeichnis"):
            ops.restore(archive, password, target)
    vacant = tmp_path / "unused"
    with pytest.raises(ops.RecoveryError, match="Administratorkonto"):
        ops.restore(archive, password, vacant)
    assert not vacant.exists()
    with db() as c:
        assert c.one("SELECT token FROM tickets WHERE kind='provider'")["token"] == bootstrap.TICKET
        assert not c.one("SELECT id FROM accounts")
    monkeypatch.setenv("CHATBOB_DATA", str(tmp_path))
    assert get(user, document) == before


def test_t27_drill_uses_archived_key_and_permissions_without_starting_or_replacing_data(tmp_path):
    admin = start()
    _uid, member = account(admin)
    f = upload(member, "Bericht.docx")
    scheduled = task(member, f["id"])
    archive, state, keys = tmp_path / "hidden-data", tmp_path / "hidden-policy", tmp_path / "hidden-vault"
    pw, key_pw = uuid4().hex.encode(), uuid4().hex.encode()
    snap = ops.backup(archive, pw)
    ops.backup_vault(keys, key_pw)
    policy = ops.backup(state, pw, policy=True)
    with pytest.raises(ops.RecoveryError):
        ops.drill(archive, pw, policy=state, vault=keys, vault_passphrase=uuid4().hex.encode())
    assert not list(tmp_path.glob(".chatbob-*"))
    assert not ok(admin.get("/api/admin/backups"))["last"]["drill"]
    record = ops.drill(archive, pw, policy=state, vault=keys, vault_passphrase=key_pw)
    assert record["snapshot"] == snap["snapshot"] and record["policy"] == policy["snapshot"]
    assert not list(tmp_path.glob(".chatbob-*"))
    assert ops.doctor()["drill"] == record
    assert ok(member.get("/api/tasks"))[0]["state"] == "active"
    assert not ok(member.get("/api/notifications"))
    assert member.get("/api/admin/backups").status_code == 403
    response = admin.get("/api/admin/backups")
    status = ok(response)
    assert status["last"]["drill"] == record and status["events"][0]["action"] == "ops.drill"
    for hidden in (
        archive.name,
        state.name,
        keys.name,
        pw.decode(),
        key_pw.decode(),
        f["id"],
        scheduled["id"],
    ):
        assert hidden not in response.text
    tick(scheduled["next"] + 1)
    assert len(ok(member.get("/api/notifications"))) == 1
    assert not list(tmp_path.glob(".chatbob-*"))


def test_admin_cleanup_status_is_atomic_aggregated_and_marks_missed_runs(monkeypatch):
    from server import ops as dashboard
    from server.db import cleanup, now

    admin = start()
    uid, member = account(admin)
    marker = uuid4().hex
    with db(True) as c:
        temp = make(c, principal(c, uid), "chat", marker, temp=True)
        message(c, temp["id"], None, "user", principal(c, uid), marker)
        c.run("UPDATE resources SET expires=1 WHERE id=?", temp["id"])
        c.run("INSERT INTO tickets VALUES(?,'provider','',1,?)", uuid4().hex, marker)
        c.run("INSERT INTO drafts VALUES(?,'old',?,1)", uid, marker)
        prior = c.setting("ops.cleanup")
    with pytest.raises(RuntimeError), db(True) as c:
        cleanup(c)
        raise RuntimeError("Simulated rollback")
    with db(True) as c:
        assert c.setting("ops.cleanup") == prior and c.one("SELECT 1 FROM resources WHERE id=?", temp["id"])
        cleanup(c)
    assert member.get("/api/admin/backups").status_code == 403
    response = admin.get("/api/admin/backups")
    state = ok(response)["cleanup"]
    assert marker not in response.text and uid not in response.text and temp["id"] not in response.text
    assert state["recent"] and state["deleted"] == 3 and state["changed"] >= 4
    assert state["last"]["counts"] == {"tickets": 1, "drafts": 1, "resources": 1}
    with db(True) as c:
        cleanup(c)
    again = ok(admin.get("/api/admin/backups"))["cleanup"]
    assert again["deleted"] == 0 and again["last"] == state["last"]
    monkeypatch.setattr(dashboard, "now", lambda: now() + 181_000)
    assert not ok(admin.get("/api/admin/backups"))["cleanup"]["recent"]


@pytest.mark.parametrize("old_schema", [2, 3])
def test_t27_cannot_recreate_missing_privacy_flags(old_schema):
    admin = start()
    ok(admin.patch("/api/profile", json={"memoryMode": "explicit"}))
    saved = ok(admin.put("/api/memory/new", json={"text": "Beträge in Euro"}))
    ok(admin.patch("/api/memory/" + saved["id"], json={"base": saved["updated"], "paused": True}))
    with db(True) as c:
        c.run(f"PRAGMA user_version={old_schema}")
        c.run("DROP TABLE memory_flags")
    with pytest.raises(RuntimeError, match="Datenschutzstatus"):
        migrate()
    with pytest.raises(ops.RecoveryError, match="Datenschutzstatus"):
        ops.doctor()
    with db() as c:
        assert c.one("PRAGMA user_version")["user_version"] == old_schema
        assert not c.one("SELECT 1 FROM sqlite_schema WHERE name='memory_flags'")
        assert c.one("SELECT text FROM memories WHERE id=?", saved["id"])["text"] == saved["text"]


def test_t27_failed_migration_rolls_back_schema_and_data(monkeypatch):
    from cryptography.fernet import Fernet, InvalidToken

    admin = start()
    ok(admin.patch("/api/profile", json={"memoryMode": "explicit"}))
    saved = ok(admin.put("/api/memory/new", json={"text": "Beträge in Euro"}))
    with db(True) as c:
        # Simulate the legacy data layout. No production slot is opened by this test.
        c.run("DROP TRIGGER memory_source_local")
        c.run("DROP TABLE memory_flags")
        c.run("PRAGMA user_version=1")
    with monkeypatch.context() as transient:
        transient.setenv("CHATBOB_MASTER_KEY", Fernet.generate_key().decode())
        with pytest.raises(InvalidToken):
            migrate()
    with db() as c:
        assert c.one("PRAGMA user_version")["user_version"] == 1
        assert not c.one("SELECT 1 FROM sqlite_schema WHERE name='memory_flags'")
        assert c.one("SELECT text FROM memories WHERE id=?", saved["id"])["text"] == saved["text"]
    migrate()
    assert ops.doctor()["schema"] == 3
    assert ok(admin.get("/api/memory"))[0]["id"] == saved["id"]


@pytest.mark.parametrize(
    "table", ["team_notes", "team_receipts", "task_event_history", "extension_releases"]
)
def test_t27_schema_three_missing_tables_do_not_silently_reset_history(table):
    start()
    with db(True) as c:
        c.run(f"DROP TABLE {table}")
    with pytest.raises(RuntimeError, match="unvollständig"):
        migrate()
    with pytest.raises(ops.RecoveryError, match="unvollständig"):
        ops.doctor()
    with db() as c:
        assert c.one("PRAGMA user_version")["user_version"] == 3
        assert not c.one("SELECT 1 FROM sqlite_schema WHERE name=?", table)
