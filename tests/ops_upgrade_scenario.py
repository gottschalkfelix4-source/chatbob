"""Inside the throwaway T27 workspace only. Invoke through tests.ops_upgrade."""

from __future__ import annotations

import json
import os
import secrets
import sqlite3
import sys
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import openpyxl
from fastapi.testclient import TestClient

from server import db as database
from server import maintenance as ops
from server.chat import Send, message
from server.context import pick_context
from server.db import db, folder, migrate, setup_code
from server.main import app
from server.personal import tick
from server.policy import grant, make, principal, resource

ROOT = Path(__file__).resolve().parent
STATE = ROOT / "fixture.json"
OLD = ROOT / "previous.cba"
NEW = ROOT / "current.cba"
BEFORE = ROOT / "policy1.cbp"
AFTER = ROOT / "policy2.cbp"
VAULT = ROOT / "key.cvk"
HEAD = {"X-Chatbob": "1"}


def ok(response):
    assert 200 <= response.status_code < 300, (response.request.method, response.status_code)
    return response.json()


def login(s, name="Lena"):
    client = TestClient(app, headers=HEAD)
    ok(client.post("/api/login", json={"email": name + "@example.test", "password": s["password"]}))
    return client


def verify_files(client, s):
    for revision in (1, 2):
        result = client.get("/api/files/" + s["book"] + "/download", params={"rev": revision})
        assert result.status_code == 200
        assert sha256(result.content).hexdigest() == s["versions"][revision - 1]


def fixture_charge(c, s, *, after):
    """A completed usage entry, without a model or network request."""
    data = s["billing"]
    counters = {"messages": 1, "cost": 0.12 if after else 0.18, "groups": ["all"]}
    if after:
        counters["_currency"] = "USD"
    else:
        # Older releases kept the currency on the historical response only.
        c.run("UPDATE messages SET meta=json_set(meta,'$.origin.currency','EUR') WHERE id=?", data["old"])
    c.run(
        "INSERT INTO usage VALUES(?,?,?,?,?,?,?,?)",
        data["new"] if after else data["old"],
        s["owner"],
        "fixture-model",
        data["at"],
        json.dumps(counters),
        int(not after),
        12,
        None,
    )


def verify_charges(s, *, after=False):
    if "billing" not in s:
        return
    from server import quotas

    # Pin only the reporting window, in case the upgrade crosses UTC midnight.
    with db() as c, patch.object(quotas, "now", return_value=s["billing"]["at"]):
        own = quotas.consumption(c, {"owner": s["owner"]}, {})
        assert own["total"]["messages"] == (2 if after else 1)
        expected = [{"currency": "EUR", "used": 0.18, "measured": 0.18}]
        if after:
            expected.append({"currency": "USD", "used": 0.12, "estimated": 0.12})
            assert "cost" not in own["total"]
        assert own["currencies"] == expected
        assert not quotas.consumption(c, {"owner": s["recipient"]}, {})["currencies"]


def verify_data(s, schema, *, revoked=False, offline=False):
    with db() as c:
        assert c.one("PRAGMA user_version")["user_version"] == schema
        assert not c.one("PRAGMA foreign_key_check")
        assert c.one("PRAGMA integrity_check")["integrity_check"] == "ok"
        assert c.one("SELECT prefs FROM accounts WHERE id=?", s["owner"])["prefs"] == s["prefs"]
    assert ops.doctor()["schema"] == schema
    user = login(s)
    other = login(s, "Ben")
    verify_files(user, s)
    assert other.get("/api/files/" + s["book"] + "/download").status_code == (404 if revoked else 200)
    assert user.get("/api/files/" + s["obsolete"] + "/view").status_code == (404 if revoked else 200)
    assert other.get("/api/chats/" + s["chat"]).status_code == 404
    messages = ok(user.get("/api/chats/" + s["chat"]))["messages"]
    assert [r["text"] for r in messages] == ["Bitte antworte kurz.", "Einverstanden."]
    rows = {r["id"]: r for r in ok(user.get("/api/memory"))}
    assert set(rows) == {s["pause"], s["local"]} | (set() if revoked else {s["forget"]})
    if revoked:
        assert messages[0]["meta"]["omitFromContext"]
    else:
        assert rows[s["forget"]]["status"] == "automatic"
    assert not ok(other.get("/api/memory"))
    [task] = ok(user.get("/api/tasks"))
    assert task["id"] == s["task"] and task["state"] == ("paused" if offline else "active")
    if schema >= 2:
        assert rows[s["local"]]["local"] and bool(rows[s["pause"]]["paused"]) == revoked
        if revoked:
            for _ in range(2):
                ok(user.post("/api/memory/reindex"))
            with db() as c:
                body = Send(request=uuid4().hex, text="Kurze Übersicht der Preise", models=["unused"])
                ctx = pick_context(c, principal(c, s["owner"]), body, None)
                assert not ctx["context"]
                assert all(
                    x not in str(ctx["messages"])
                    for x in ("antworte kurz", "Beträge in Euro", "auf Englisch")
                )
                body.local = True
                local = pick_context(c, principal(c, s["owner"]), body, None)
                assert [r["id"] for r in local["context"] if r["kind"] == "memory"] == [s["local"]]
                assert not c.one("SELECT 1 FROM history_index WHERE chat=?", s["chat"])
    return user


def save_state(s):
    STATE.write_text(json.dumps(s), encoding="utf-8")


def seed():
    migrate()
    s = {
        "password": secrets.token_urlsafe(26) + "3aZ!",
        "pw": secrets.token_hex(24),
        "vpw": secrets.token_hex(24),
    }
    admin = TestClient(app, headers=HEAD)
    print("Reference version", ok(admin.get("/api/boot")).get("version", "unknown"))
    ok(
        admin.post(
            "/api/setup",
            json={
                "email": "admin@example.test",
                "password": s["password"],
                "name": "Ada",
                "code": setup_code(),
                "registration": "pending",
            },
        )
    )
    for role, name in (("owner", "Lena"), ("recipient", "Ben")):
        s[role] = ok(
            admin.post(
                "/api/admin/accounts",
                json={
                    "email": name + "@example.test",
                    "name": name,
                    "password": s["password"],
                    "groups": [],
                },
            )
        )["id"]
    user = login(s)
    ok(user.patch("/api/profile", json={"memoryMode": "auto", "historySearch": True, "useMemory": True}))
    with db(True) as c:
        p = principal(c, s["owner"])
        s["prefs"] = c.one("SELECT prefs FROM accounts WHERE id=?", p.id)["prefs"]
        s["chat"] = make(c, p, "chat", "Persönliches Gespräch")["id"]
        s["only"] = make(c, p, "chat", "Lokal", local=True)["id"]
        s["forget"] = uuid4().hex
        c.run(
            """INSERT INTO memories(id,owner,text,source,topic,created,updated)
                 VALUES(?,?,?,?,?,1000,1000)""",
            s["forget"],
            p.id,
            "Bitte antworte kurz.",
            s["chat"],
            "style",
        )
        prompt = message(
            c,
            s["chat"],
            None,
            "user",
            p,
            "Bitte antworte kurz.",
            meta={"memorySaved": s["forget"], "memorySavedBase": 1000},
        )
        reply = message(c, s["chat"], prompt, "assistant", p, "Einverstanden.")
        c.run("UPDATE resources SET meta=json_set(meta,'$.leaf',?) WHERE id=?", reply, s["chat"])
    s["pause"] = ok(user.put("/api/memory/new", json={"text": "Beträge in Euro"}))["id"]
    s["local"] = ok(
        user.put("/api/memory/new", json={"text": "Bitte antworte auf Englisch.", "source": s["only"]})
    )["id"]
    workbook = openpyxl.Workbook()
    workbook.active.title = "Planung"
    workbook.active["A1"] = "Position"
    workbook.active["A2"] = 42
    raw = BytesIO()
    workbook.save(raw)
    for field in ("book", "obsolete"):
        s[field] = ok(user.post("/api/files", files={"file": (field + ".xlsx", raw.getvalue())}))["id"]
    ok(
        user.post(
            "/api/files/" + s["book"] + "/commit",
            json={"base": 1, "changes": [{"target": "Planung!A2", "before": 42, "value": 65}], "ack": True},
        )
    )
    s["versions"] = [
        sha256(user.get("/api/files/" + s["book"] + "/download", params={"rev": i}).content).hexdigest()
        for i in (1, 2)
    ]
    assert s["versions"][0] != s["versions"][1]
    with db(True) as c:
        grant(c, resource(c, s["book"]), "user", s["recipient"], ["download"])
    when = datetime.now(UTC) + timedelta(minutes=30)
    body = {
        "title": "Einmal je Fälligkeit",
        "schedule": {
            "start": when.replace(tzinfo=None).isoformat(timespec="minutes"),
            "zone": "UTC",
            "repeat": "daily",
        },
    }
    plan = ok(user.post("/api/tasks/preview", json=body))
    task = ok(user.put("/api/tasks/new", json={**body, "preview": plan["preview"]}))
    s.update(task=task["id"], due=task["next"])
    migrate()
    with db() as c:
        s["schema"] = c.one("PRAGMA user_version")["user_version"]
    assert s["schema"] in (1, 2, 3)
    if s["schema"] == 3:
        s["billing"] = {"at": database.now(), "old": reply, "new": uuid4().hex}
        with db(True) as c:
            fixture_charge(c, s, after=False)
    verify_data(s, s["schema"])
    ops.backup(OLD, s["pw"].encode())
    ops.backup_vault(VAULT, s["vpw"].encode())
    ops.backup(BEFORE, s["pw"].encode(), policy=True)
    ops.verify(OLD, s["pw"].encode())
    s["precheck"] = [sha256(f.read_bytes()).hexdigest() for f in (OLD, BEFORE, VAULT)]
    save_state(s)
    print(
        "Legacy schema",
        s["schema"],
        "created two users plus admin, two XLSX revisions, grant, chat, three memories, recurring task and three archives",
    )


def offline_restore(s, data, policy, destination):
    report = ops.restore(
        data, s["pw"].encode(), destination, policy=policy, vault=VAULT, vault_passphrase=s["vpw"].encode()
    )
    assert report["offline"]
    return report


def reject_old_runtime():
    path = folder() / ops.DB
    before = sha256(path.read_bytes()).digest()
    try:
        with TestClient(app):
            raise AssertionError("Startup accepted a newer schema")
    except RuntimeError as err:
        assert "neuere Chatbob-Version" in str(err)
    else:
        raise AssertionError("Reference must refuse schema 3")
    try:
        ops.doctor()
    except ops.RecoveryError:
        pass
    else:
        raise AssertionError("Reference must reject newer schema for offline checks")
    assert before == sha256(path.read_bytes()).digest()
    print("Reference refused schema 3. Current data file stayed byte-identical.")


def change_authority(s):
    user = login(s)
    user_pw = s["pw"].encode()
    verify_files(user, s)
    s["project"] = ok(user.post("/api/items", json={"kind": "project", "name": "Abstimmung"}))["id"]
    s["room"] = ok(
        user.post(
            "/api/projects/" + s["project"] + "/team", json={"name": "Prüfbericht", "request": uuid4().hex}
        )
    )["id"]
    with db(True) as c:
        grant(c, resource(c, s["project"]), "user", s["recipient"], ["edit"])
    chat = "/api/team/" + s["room"]
    guest = login(s, "Ben")
    receipt = ok(
        guest.post(chat + "/messages", json={"base": 0, "request": uuid4().hex, "text": "Gruppenbeitrag"})
    )
    s["post"] = receipt["message"]
    for i in range(2):
        ok(user.put(chat + "/note", json={"base": i, "text": "Notiz " + str(i)}))
    ok(
        user.post(
            "/api/task-events",
            json={"owner": s["owner"], "name": "Test", "message": "Eingang gemeldet", "dayLimit": 5},
        )
    )
    with db() as c:
        assert c.one("SELECT 1 FROM task_event_sources")
    ok(user.post("/api/items/library/opened", json={"id": s["book"], "actor": s["owner"]}))
    with db() as c:
        assert c.one("SELECT 1 FROM library_visits WHERE object=?", s["book"])
    ops.backup(NEW, user_pw)
    save_state(s)
    path = "/api/items/" + s["obsolete"]
    version = ok(user.get(path + "/impact"))["version"]
    ok(user.delete(path + "?impact=" + version))
    ok(user.delete("/api/memory/" + s["forget"]))
    remaining = {m["id"]: m for m in ok(user.get("/api/memory"))}
    ok(
        user.patch(
            "/api/memory/" + s["pause"], json={"base": remaining[s["pause"]]["updated"], "paused": True}
        )
    )
    with db(True) as c:
        grant(c, resource(c, s["book"]), "user", s["recipient"], [])
        grant(c, resource(c, s["project"]), "user", s["recipient"], [])
        if "billing" in s:
            # Only the newest policy and live slot contain this second charge.
            fixture_charge(c, s, after=True)
    tick(s["due"] + 1)
    tick(s["due"] + 2)
    assert len(ok(user.get("/api/notifications"))) == 1
    verify_data(s, 3, revoked=True)
    verify_charges(s, after=True)
    ops.backup(AFTER, user_pw, policy=True)
    for data in (OLD, NEW):
        ops.verify(data, user_pw)
        ops.drill(data, user_pw, policy=AFTER, vault=VAULT, vault_passphrase=s["vpw"].encode())
        name = "old" if data == OLD else "new"
        stats = ops.restore(data, user_pw, ROOT / f"restore-{name}-online")
        assert stats["removed"]["memories"] == 1 and stats["removed"]["grants"] == (1 if data == OLD else 2)
    print(
        "Latest revocation policy applied to both data generations. Both offline drills and online recoveries succeeded."
    )


def main(action):
    assert not sys.flags.optimize
    if ROOT == Path("/tmp"):
        assert os.geteuid() == 10001 and Path.cwd() in (Path("/app"), ROOT / "legacy", ROOT / "current")
    else:
        assert ROOT.name.startswith("chatbob-t27-") and Path.cwd() in (ROOT / "legacy", ROOT / "current")
    assert Path(database.__file__).resolve().parents[1] == Path.cwd()
    assert folder().parent == ROOT and not os.getenv("CHATBOB_MASTER_KEY")
    if action == "seed":
        seed()
        return
    s = json.loads(STATE.read_text(encoding="utf-8"))
    assert [sha256(f.read_bytes()).hexdigest() for f in (OLD, BEFORE, VAULT)] == s["precheck"]
    if action == "upgrade":
        with TestClient(app, headers=HEAD) as candidate:
            assert ok(candidate.get("/api/ping"))["ok"]
            print("Candidate version", ok(candidate.get("/api/boot")).get("version", "unknown"))
        migrate()
        verify_data(s, 3)
        verify_charges(s)
        print(
            "Upgrade",
            s["schema"],
            "-> 3 and repeat startup passed. XLSX, grant, profile, source and task intact.",
        )
    elif action == "reject":
        if s["schema"] < 3:
            reject_old_runtime()
        else:
            # A matching schema number is not evidence that older code enforces current rules.
            print("Both generations use schema 3. No in-place downgrade attempted.")
    elif action == "rollback":
        # No user changes have been accepted since the checkpoint. Return to a
        # separate old slot. Never change user_version to downgrade a live database.
        destination = ROOT / "rollback"
        offline_restore(s, OLD, BEFORE, destination)
        os.environ["CHATBOB_DATA"] = str(destination)
        with TestClient(app, headers=HEAD) as legacy:
            assert ok(legacy.get("/api/ping"))["ok"]
            verify_data(s, s["schema"], offline=True)
        print(
            "Reference started isolated pre-upgrade checkpoint. Both XLSX revisions intact. Delivery paused."
        )
    elif action == "rollforward":
        migrate()
        verify_data(s, 3, offline=True)
        verify_charges(s)
        print("Returned from the rollback slot to schema 3.")
    elif action == "changes":
        change_authority(s)
    elif action == "offline":
        refused = ROOT / "incompatible-policy"
        try:
            offline_restore(s, NEW, BEFORE, refused)
        except ops.RecoveryError as err:
            reason = "älteres Schema" if s["schema"] < 3 else "mindestens so aktuell"
            assert reason in str(err) and not refused.exists()
        else:
            raise AssertionError("Older policy cannot authorize schema 3 data")
        for name, data in (("old", OLD), ("new", NEW)):
            report = offline_restore(s, data, AFTER, ROOT / f"restore-{name}-offline")
            assert report["removed"]["memories"] == 1 and report["removed"]["grants"] == (
                1 if data == OLD else 2
            )
        print("Separate latest policy and vault restored both archive generations offline.")
    elif action == "verify":
        with db() as c:
            for table in (
                "sessions",
                "tickets",
                "history_index",
                "approvals",
                "task_channels",
                "task_outbox",
                "task_event_sources",
                "task_event_history",
                "task_event_log",
                "extension_releases",
                "library_visits",
            ):
                assert not c.one(f"SELECT 1 FROM {table}")
        migrate()
        migrate()
        user = verify_data(s, 3, revoked=True, offline=folder().name.endswith("offline"))
        verify_charges(s, after=True)
        if "billing" in s:
            print("Latest EUR and USD charges verified separately and only for their owner.")
        room = "/api/team/" + s["room"]
        if "-new-" in folder().name:
            assert ok(user.get(room + "/note"))["text"] == "Notiz 1"
            assert ok(user.get(room + "/note?rev=1"))["text"] == "Notiz 0"
            assert ok(user.get(room))["leaf"] == s["post"]
            with db() as c:
                assert c.one("SELECT 1 FROM team_receipts WHERE message=?", s["post"])
                assert c.one("SELECT text FROM messages WHERE id=?", s["post"])["text"] == "Gruppenbeitrag"
        else:
            assert user.get(room).status_code == 404
        assert login(s, "Ben").get(room).status_code == 404
        previous = len(ok(user.get("/api/notifications")))
        tick(s["due"] + 2)
        tick(s["due"] + 3)
        assert len(ok(user.get("/api/notifications"))) == previous
        with db() as c:
            assert (
                c.one("SELECT count(*) n FROM runs WHERE task=? AND due=?", s["task"], s["due"])["n"] == 1
            )
        print(folder().name, "verified. No resurrection or duplicate delivery.")
    else:
        raise AssertionError("Unknown fixture action")


if __name__ == "__main__":
    if sys.argv[1] == "seed":
        print("SQLite", sqlite3.sqlite_version)
    main(sys.argv[1])
