"""T17 regression using temporary SQLite workspaces and an in-process model stub."""

from __future__ import annotations

import time
from uuid import uuid4

import pytest
from fastapi import HTTPException

from server import maintenance as ops
from server.chat import Send, message
from server.context import pick_context
from server.db import cleanup, db, decode, migrate, now
from server.helpers import Input, source_data
from server.policy import dependencies, grant, make, principal, resource

from .helpers import account, ok, provider, start
from .test_boundaries import chat
from .test_chat import finish, question
from .test_chat import stream as stream  # noqa: PLC0414 - re-export the in-process pytest fixture
from .test_ops_restore import sign_in


def settings(client, **values):
    ok(client.patch("/api/profile", json=values))


def context(uid, text="Nächster Schritt", **options):
    with db() as c:
        current = resource(c, options["chat"]) if options.get("chat") else None
        return pick_context(c, principal(c, uid), Send(**question("unused", text, **options)), current)


def remember(client, text, **opts):
    return ok(client.put("/api/memory/new", json={"text": text, **opts}))


def rebuild(client):
    return ok(client.post("/api/memory/reindex"))


def turn(c, user, text, *, meta=None, flags=None, **kwargs):
    cid = make(c, user, "chat", "Persönliches Gespräch", flags, **kwargs)["id"]
    root = message(c, cid, None, "user", user, text, meta=meta)
    reply = message(c, cid, root, "assistant", user, "Modellwiederholung " + text)
    c.run("UPDATE resources SET meta=json_set(meta,'$.leaf',?) WHERE id=?", reply, cid)
    return cid, root, reply


def test_t17_live_correction_replay_reindex_and_new_request(stream):
    with start() as a:
        _, model = provider(a, "http://127.0.0.1:18440")
        settings(a, memoryMode="auto", historySearch=True)
        initial, answer = chat(a, model, "Ich bevorzuge kurze Antworten.")
        [saved] = ok(a.get("/api/memory"))
        assert saved["status"] == "automatic" and saved["scope"] == "personal"
        duplicate, _ = chat(a, model, "Bitte antworte kurz.")
        repeated = ok(a.get("/api/chats/" + duplicate["chat"]))["messages"][0]
        assert repeated["meta"]["memorySource"] == saved["id"]
        assert "memorySaved" not in repeated["meta"] and len(ok(a.get("/api/memory"))) == 1
        data, _ = chat(a, model, "Bitte antworte ausführlich.", chat=initial["chat"], parent=answer["id"])
        assert "kurze Antworten" not in str(stream[-1])
        offered = next(
            m for m in ok(a.get("/api/chats/" + data["chat"]))["messages"] if m["id"] == data["question"]
        )
        assert offered["meta"]["memoryOfferBase"] == saved["updated"]
        path = "/api/memory/" + saved["id"]
        edit = {
            "text": offered["text"],
            "base": saved["updated"],
            "source": data["chat"],
            "message": offered["id"],
        }
        updated = ok(a.put(path, json=edit))
        assert updated["status"] == "confirmed"
        assert a.put(path, json=edit).status_code == 409
        assert a.delete(path + "?base=" + str(saved["updated"])).status_code == 409
        chat(a, model, "Erläutere den Plan", chat=duplicate["chat"], parent=duplicate["answers"][0])
        assert "kurz" not in str(stream[-1]) and "ausführlich" in str(stream[-1])
        ok(a.delete(path + "?base=" + str(updated["updated"])))
        for cid in (initial["chat"], duplicate["chat"]):
            ok(a.patch("/api/items/" + cid, json={"meta": {"exclude": False}}))
        for _ in range(2):
            rebuild(a)
            migrate()
        chat(a, model, "Welche Antworten sind gewünscht?", chat=data["chat"], parent=data["answers"][0])
        assert all(term not in str(stream[-1]) for term in ("kurz", "ausführlich"))
        assert not ok(a.get("/api/memory"))
        assert (
            a.post(
                "/api/send",
                json=question(
                    model, offered["text"], chat=data["chat"], parent=answer["id"], regenerate=offered["id"]
                ),
            ).status_code
            == 409
        )
        lines = ok(a.get("/api/chats/" + data["chat"]))["messages"]
        assert any(m["id"] == offered["id"] and m["text"] == offered["text"] for m in lines)
        # A new intentional user statement in a new source is still accepted.
        chat(a, model, "Ich bevorzuge kurze Antworten.")
        [again] = ok(a.get("/api/memory"))
        assert again["id"] != saved["id"]


def test_t17_history_only_permissions_anchors_and_no_cross_account_index():
    a = start()
    uid, b = account(a)
    uid2, d = account(a, "Ben")
    with db(True) as c:
        user, other = principal(c, uid), principal(c, uid2)
        cid, q, _ = turn(c, user, "Nordlicht Maßband 241")
        local, local_q, _ = turn(c, user, "Nordlicht NurHier", local=True)
        team = make(c, user, "project", "Projekt")["id"]
        turn(c, user, "Nordlicht Projektwert", project=team)
        turn(c, user, "Nordlicht Kurzzeit", temp=True)
        for flag in ("assistantTest", "sourceRestricted", "exclude", "noPersonal"):
            turn(c, user, "Nordlicht " + flag, flags={flag: True})
        for flag in ("noHistory", "omitFromContext", "private", "accountOnly", "memoryOffer"):
            turn(c, user, "Nordlicht " + flag, meta={flag: True})
        turn(c, user, "Nordlicht Dateiwert", meta={"files": [{"id": "test"}]})
        foreign, _, _ = turn(c, other, "Nordlicht NurBen")
        grant(c, resource(c, foreign), "user", uid, ["view", "edit"])
        assert not c.one("SELECT 1 FROM history_index")
    assert b.post("/api/memory/reindex").status_code == 409
    settings(b, historySearch=True, memoryMode="off")
    settings(d, historySearch=True)
    assert rebuild(b)["messages"] == 2 and rebuild(d)["messages"] == 1
    assert b.patch("/api/items/" + foreign, json={"meta": {"exclude": True}}).status_code == 403
    old = context(uid, "Frage zu NORDLICHT und Maßband")
    assert old["context"] == [{"kind": "history", "id": cid, "anchor": q}]
    assert "241" in str(old["messages"]) and "NurHier" not in str(old["messages"])
    assert "NurBen" not in str(old["messages"])
    assert "NurBen" in str(context(uid2, "Nordlicht")["messages"])
    assert not context(uid, "Nordlicht", noPersonal=True)["context"]
    assert not context(uid, "Nordlicht", temporary=True)["context"]
    assert not context(uid, "Nordlicht", exclude=[q])["context"]
    assert not context(uid, "Nordlicht", exclude=[cid])["context"]
    local_ctx = context(uid, "Nordlicht", local=True)
    assert {r["anchor"] for r in local_ctx["context"]} == {q, local_q}
    with db(True) as c:
        user = principal(c, uid)
        assert not dependencies(c, user, old["refs"])
        branch = make(c, user, "chat", "Frage")["id"]
        parent = message(c, branch, None, "user", user, "Kennzahl ermitteln")
        tip = message(
            c, branch, parent, "assistant", user, "Geerbter Wert 241", meta={"context": old["context"]}
        )
    ok(b.patch("/api/items/" + cid, json={"meta": {"exclude": True}}))
    assert rebuild(b)["messages"] == 2
    assert not context(uid, "Nordlicht")["context"]
    later = context(uid, chat=branch, parent=tip)
    assert "241" not in str(later["messages"]) and "Kennzahl" in str(later["messages"])
    with db() as c, pytest.raises(HTTPException):
        dependencies(c, principal(c, uid), old["refs"])
    settings(b, historySearch=False)
    with db() as c:
        assert not c.one("SELECT 1 FROM history_index WHERE owner=?", uid)
        assert c.one("SELECT 1 FROM history_index WHERE owner=?", uid2)
        assert not c.one("SELECT 1 FROM history_index WHERE chat=?", local)
    assert not context(uid, "Nordlicht", local=True)["context"]


def test_t17_three_switches_dismissal_and_manual_duplicate_preserve_decisions(stream):
    with start() as a:
        uid = ok(a.get("/api/boot"))["user"]["id"]
        _, m = provider(a, "http://127.0.0.1:18440")
        settings(a, memoryMode="ask", historySearch=True)
        ask, _ = chat(a, m, "Bitte antworte immer auf Deutsch.")
        ok(a.post("/api/memory-offers/" + ask["question"] + "/dismiss"))
        assert rebuild(a)["messages"] == 0
        with db() as c, pytest.raises(HTTPException):
            source_data(c, principal(c, uid), Input(kind="summary", source=ask["chat"]))
        assert not context(uid, "Sprache Deutsch")["context"]
        settings(a, memoryMode="auto", useMemory=False)
        chat(a, m, "Bitte antworte immer auf Englisch.")
        [saved] = ok(a.get("/api/memory"))
        assert not context(uid)["context"]
        settings(a, useMemory=True)
        assert "Englisch" in str(context(uid)["messages"])
        assert not context(uid, exclude=[saved["id"]])["context"]
        original = remember(a, "Beträge in Euro", expires=now() + 3600000)
        duplicate = remember(a, "Bitte zeige Preise in Euro.")
        assert duplicate["duplicate"] and duplicate["id"] == original["id"]
        assert duplicate["expires"] == original["expires"] and duplicate["updated"] == original["updated"]
        [conflict] = ok(a.post("/api/memory/check", json={"text": "Beträge in Dollar"}))["matches"]
        assert conflict["id"] == original["id"] and not conflict["duplicate"]
        assert a.put("/api/memory/new", json={"text": "Beträge in Dollar"}).status_code == 409
        for distinct in ("Das Deutschbuch hat einen roten Einband", "Kurzwaren im Laden vergleichen"):
            assert not ok(a.post("/api/memory/check", json={"text": distinct}))["matches"]
        for sensitive in (
            "API-Key = Beispielwert",
            "Persönliche PIN 1223",
            "mail@example.test",
            "Einmalcode 424242",
        ):
            assert a.put("/api/memory/new", json={"text": sensitive}).status_code == 422
        settings(a, memoryMode="off")
        assert len(ok(a.get("/api/memory"))) == 2 and not context(uid)["context"]


def test_t17_pause_respects_branch_used_dependency_local_and_account_boundaries():
    a = start()
    uid, b = account(a)
    uid2, d = account(a, "Ben")
    settings(b, memoryMode="explicit")
    settings(d, memoryMode="explicit")
    with db(True) as c:
        user = principal(c, uid)
        cid, root, reply = turn(c, user, "Ich bevorzuge knappe Antworten.")
    item = remember(b, "Ich bevorzuge knappe Antworten.", source=cid)
    oid = item["id"]
    path = "/api/memory/" + oid
    with db(True) as c:
        c.run("UPDATE messages SET meta=json_object('memorySaved',?) WHERE id=?", oid, root)
    old = context(uid)
    assert {r["id"] for r in old["context"]} == {oid}
    assert d.patch(path, json={"base": item["updated"], "paused": True}).status_code == 404
    assert d.put(path, json={"text": "Andere Angabe"}).status_code == 404
    assert d.put("/api/memory/new", json={"text": "Fremde Daten", "source": cid}).status_code == 404
    assert ok(d.delete(path))["deleted"] == 0
    assert not ok(d.get(path + "/impact"))["sources"]
    assert not context(uid2)["context"]
    muted = ok(b.patch(path, json={"base": item["updated"], "paused": True}))
    assert muted["paused"] and not context(uid)["context"]
    assert "knapp" not in str(context(uid, chat=cid, parent=reply)["messages"])
    with db() as c, pytest.raises(HTTPException):
        dependencies(c, principal(c, uid), old["refs"])
    ok(b.patch(path, json={"base": item["updated"], "paused": False}))
    ok(b.patch("/api/items/" + cid, json={"local": True}))
    assert not context(uid)["context"] and context(uid, local=True)["context"]
    with db() as c, pytest.raises(HTTPException):
        dependencies(c, principal(c, uid), [*old["refs"], {"external": True}])
    with db(True) as c:
        c.run("DELETE FROM resources WHERE id=?", cid)
    [still] = ok(b.get("/api/memory"))
    assert not still["sourceAvailable"] and still["local"]
    assert not context(uid)["context"]
    assert "knapp" in str(context(uid, local=True)["messages"])


def test_t17_joint_forget_bound_to_sources_and_revokes_shares():
    a = start()
    uid, b = account(a)
    other, _ = account(a, "Ben")
    settings(b, memoryMode="explicit", historySearch=True)
    with db(True) as c:
        cid, _, _ = turn(c, principal(c, uid), "Begleitmaterial")
        grant(c, resource(c, cid), "user", other, ["view"])
    first = remember(b, "Beträge in Euro", source=cid)
    remain = remember(b, "Bitte antworte kurz.", source=cid)
    path = "/api/memory/" + first["id"]
    preview = ok(b.get(path + "/impact"))
    [src] = preview["sources"]
    assert preview["canTrash"] and src["remaining"] == 1 and src["messages"] == 2 and src["grants"] == 1
    assert b.delete(path + "?source=true").status_code == 428
    with db(True) as c:
        grant(c, resource(c, cid), "user", other, ["view", "edit"])
    assert b.delete(path + "?source=true&impact=" + preview["version"]).status_code == 409
    preview = ok(b.get(path + "/impact"))
    ok(b.patch("/api/items/" + cid, json={"name": "Umbenannt"}))
    assert b.delete(path + "?source=true&impact=" + preview["version"]).status_code == 409
    assert len(ok(b.get("/api/memory"))) == 2
    version = ok(b.get(path + "/impact"))["version"]
    assert ok(b.delete(path + "?source=true&impact=" + version)) == {"deleted": 1, "trashed": 1}
    [remaining] = ok(b.get("/api/memory"))
    assert remain["id"] == remaining["id"] and not remaining["sourceAvailable"]
    with db() as c:
        assert not c.one("SELECT 1 FROM grants WHERE object=?", cid)
        assert not c.one("SELECT 1 FROM history_index WHERE chat=?", cid)
    restored = ok(b.patch("/api/items/" + cid, json={"restore": True}))
    assert restored["meta"]["exclude"] and not context(uid, "Begleitmaterial")["context"][1:]
    preview = ok(b.get("/api/memory/all/impact"))
    assert ok(b.delete("/api/memory/all?impact=" + preview["version"])) == {"deleted": 1, "trashed": 0}
    assert not ok(b.get("/api/memory"))


@pytest.mark.parametrize("offline", [False, True], ids=["online", "offline"])
def test_t17_restore_reindex_never_recovers_retired_repeats(tmp_path, monkeypatch, offline):
    a = start()
    uid, b = account(a)
    uid2, d = account(a, "Ben")
    settings(b, memoryMode="explicit", historySearch=True)
    settings(d, memoryMode="explicit", historySearch=True)
    marker = "Die Morgenrose ist türkis."
    with db(True) as c:
        user = principal(c, uid)
        first, question_id, reply = turn(c, user, marker)
        repeated, other_root, other_reply = turn(c, user, marker)
        free = message(c, repeated, other_reply, "user", user, "Schraubenbedarf prüfen")
        unrelated, _, _ = turn(c, principal(c, uid2), marker)
        denied, _, _ = turn(c, user, "Bitte antworte auf Englisch.", meta={"memoryOffer": "new"})
        c.run("UPDATE resources SET meta=json_set(meta,'$.leaf',?) WHERE id=?", free, repeated)
    forgotten = remember(b, marker, source=first)
    retained = remember(b, "Beträge in Euro")
    other = remember(d, marker, source=unrelated)
    assert marker in str(context(uid, "Morgenrose")["messages"])
    backup, state, vault = tmp_path / "old", tmp_path / "policy", tmp_path / "vault"
    key, vault_key = uuid4().hex.encode(), uuid4().hex.encode()
    ops.backup(backup, key)
    ok(b.delete("/api/memory/" + forgotten["id"]))
    ok(b.patch("/api/memory/" + retained["id"], json={"base": retained["updated"], "paused": True}))
    for _ in range(2):
        rebuild(b)
    target = tmp_path / "target"
    if offline:
        ops.backup_vault(vault, vault_key)
        ops.backup(state, key, policy=True)
        recovered = tmp_path / "without_text"
        ops.decrypt(state, recovered, ops.POLICY, key)
        assert marker.encode() not in recovered.read_bytes()
        monkeypatch.setenv("CHATBOB_DATA", str(tmp_path / "lost"))
        ops.restore(backup, key, target, policy=state, vault=vault, vault_passphrase=vault_key)
    else:
        ops.restore(backup, key, target)
    monkeypatch.setenv("CHATBOB_DATA", str(target))
    with db() as c:
        assert not c.one("SELECT 1 FROM history_index")
    migrate()
    b = sign_in("Lena@example.test")
    d = sign_in("Ben@example.test")
    for chat_id in (first, repeated, denied):
        ok(b.patch("/api/items/" + chat_id, json={"meta": {"exclude": False}}))
    for _ in range(2):
        migrate()
        assert rebuild(b)["messages"] == 1
        assert rebuild(d)["messages"] == 1
        assert not context(uid, "Morgenrose")["context"]
        assert marker not in str(context(uid, chat=first, parent=reply)["messages"])
        branch = context(uid, chat=repeated, parent=free)["messages"]
        assert marker not in str(branch) and "Schraubenbedarf" in str(branch)
        assert marker in str(context(uid2, "Morgenrose")["messages"])
    [persisted] = ok(b.get("/api/memory"))
    assert persisted["id"] == retained["id"] and persisted["paused"]
    assert ok(d.get("/api/memory"))[0]["id"] == other["id"]
    with db() as c:
        for mid in (question_id, reply, other_root, other_reply):
            row = c.one("SELECT text,meta FROM messages WHERE id=?", mid)
            assert marker in row["text"] and decode(row["meta"])["omitFromContext"]
        _, summary, info = source_data(c, principal(c, uid), Input(kind="summary", source=repeated))
        assert info["turns"] == 1 and marker not in summary and "Schraubenbedarf" in summary
        assert not c.one(
            "SELECT 1 FROM messages WHERE chat=? AND json_extract(meta,'$.memoryOffer') IS NOT NULL", denied
        )
        assert not c.one("PRAGMA foreign_key_check")


def test_t17_v011_upgrade_preserves_legacy_choices_and_labels():
    a = start()
    uid, b = account(a)
    settings(b, memoryMode="auto", historySearch=True, instructions="Nur auf Wunsch ändern")
    with db(True) as c:
        # Simulate the original v1 tables without the additive privacy tables.
        for trigger in (
            "history_added",
            "history_changed",
            "history_profile",
            "history_resource",
            "memory_source_local",
        ):
            c.run(f"DROP TRIGGER {trigger}")
        c.run("DROP VIEW history_candidates")
        c.run("DROP TABLE history_index")
        c.run("DROP TABLE memory_flags")
        c.run("PRAGMA user_version=1")
        user = principal(c, uid)
        latest, automatic, older = [uuid4().hex for _ in range(3)]
        src, _, _ = turn(c, user, "Bitte antworte kurz.", meta={"memorySaved": automatic}, local=True)
        turn(c, user, "Archivalische Notiz")
        for mid, text, stamp, source in (
            (latest, "Ich bevorzuge ausführliche Antworten.", 222, None),
            (older, "Bitte antworte kurz.", 111, None),
            (automatic, "Bitte antworte kurz.", 333, src),
        ):
            c.run(
                "INSERT INTO memories(id,owner,text,source,topic,created,updated) VALUES(?,?,?,?,?,?,?)",
                mid,
                uid,
                text,
                source,
                "style",
                stamp,
                stamp,
            )
        before = c.one("SELECT prefs FROM accounts WHERE id=?", uid)["prefs"]
    for _ in range(2):
        migrate()
        rows = {r["id"]: r for r in ok(b.get("/api/memory"))}
        assert set(rows) == {latest, automatic, older}
        assert rows[automatic]["status"] == "automatic" and rows[automatic]["local"]
        assert rows[latest]["status"] == "confirmed"
        selected = context(uid, "Was heißt hier kurz?", local=True)
        assert "ausführliche" in str(selected["messages"]) and "antworte kurz" not in str(
            selected["messages"]
        )
        assert rebuild(b)["messages"] == 1
        with db() as c:
            assert before == c.one("SELECT prefs FROM accounts WHERE id=?", uid)["prefs"]
    with db(True) as c:
        c.run("DELETE FROM resources WHERE id=?", src)
    migrate()
    rows = {r["id"]: r for r in ok(b.get("/api/memory"))}
    assert rows[automatic]["status"] == "automatic" and not rows[automatic]["sourceAvailable"]
    ok(b.patch("/api/memory/" + latest, json={"base": 222, "paused": True}))
    assert [r["kind"] for r in context(uid, local=True)["context"]] == ["preferences"]


def test_t17_expiry_and_quotation_budget():
    a = start()
    uid, b = account(a)
    settings(b, memoryMode="explicit", historySearch=True)
    with db(True) as c:
        user = principal(c, uid)
        for i in range(5):
            turn(c, user, f"Farbskala {i} " + "blau " * 170)
        turn(c, user, "Farbskala Passwort test")
        turn(c, user, "Unabhängiger Eintrag")
    for i in range(5):
        remember(b, f"Farbskala {i} " + "grün " * 128)
    assert not context(uid, "Routenplan")["context"]
    selected = context(uid, "Farbskala")
    prompt = selected["messages"][0]["content"]
    assert "Passwort" not in prompt
    assert len([r for r in selected["context"] if r["kind"] == "history"]) == 3
    assert len([r for r in selected["context"] if r["kind"] == "memory"]) == 2
    with db(True) as c:
        c.run("UPDATE memories SET expires=?", now() - 1)
        cleanup(c)
        assert not c.one("SELECT 1 FROM memory_flags")
    assert not ok(b.get("/api/memory"))
    with db() as c, pytest.raises(HTTPException):
        dependencies(c, principal(c, uid), selected["refs"])


@pytest.mark.parametrize("event", ["pause", "forget", "history"])
def test_t17_stream_rechecks_privacy_before_next_chunk(stream, event):
    with start() as a:
        _, model = provider(a, "http://127.0.0.1:18440")
        settings(a, memoryMode="explicit", historySearch=True)
        if event == "history":
            chat(a, model, "Farbskala Tannengrün")
        else:
            saved = remember(a, "Bitte antworte kurz.")
            path = "/api/memory/" + saved["id"]
        request = ok(a.post("/api/send", json=question(model, "Farbskala langsam analysieren")))
        answer = request["answers"][0]

        def wait_until(states):
            until = time.monotonic() + 3
            while time.monotonic() < until:
                with db() as c:
                    row = c.one("SELECT state,text FROM messages WHERE id=?", answer)
                    if row["state"] in states and row["text"]:
                        return row
                time.sleep(0.01)
            raise AssertionError("stream did not reach expected state")

        assert wait_until({"running"})["text"] == "Eins"
        if event == "pause":
            ok(a.patch(path, json={"base": saved["updated"], "paused": True}))
        elif event == "forget":
            ok(a.delete(path))
        else:
            settings(a, historySearch=False)
        assert wait_until({"interrupted"})["text"] == "Eins"
        assert finish(a, request)[0]["state"] == "interrupted"


def test_t17_does_not_hide_unrelated_turns_or_send_preferences_into_foreign_chat():
    a = start()
    uid, b = account(a)
    uid2, _ = account(a, "Ben")
    settings(b, memoryMode="explicit", historySearch=True)
    with db(True) as c:
        self = principal(c, uid)
        first, _, _ = turn(c, self, "Ja")
        other, _, reply = turn(c, self, "Ja")
        foreign, _, tip = turn(c, principal(c, uid2), "Fremde Testfrage")
        grant(c, resource(c, foreign), "user", uid, ["view", "edit"])
    saved = remember(b, "Ja", source=first)
    ok(b.delete("/api/memory/" + saved["id"]))
    assert "Ja" in str(context(uid, chat=other, parent=reply)["messages"])
    remember(b, "Beträge in Euro")
    settings(b, instructions="Nur für mich")
    planned = context(uid, chat=foreign, parent=tip)
    assert "Fremde Testfrage" in str(planned["messages"])
    assert "Nur für mich" not in str(planned["messages"]) and "Euro" not in str(planned["messages"])
    assert not planned["context"]


def test_preferred_units_and_response_language_are_private_visible_and_optional():
    with start() as a:
        uid, b = account(a)
        settings(b, units="imperial", answerLanguage="English")
        planned = context(uid)
        system = planned["messages"][0]["content"]
        assert "imperial units" in system and "Reply in English" in system
        assert {x["name"] for x in planned["context"] if x["kind"] == "preferences"} == {
            "Maßeinheiten",
            "Antwortsprache",
        }
        for options in ({"noPersonal": True}, {"temporary": True}):
            anonymous = context(uid, **options)
            assert not anonymous["context"]
            assert "imperial units" not in str(anonymous["messages"])
            assert "Reply in English" not in str(anonymous["messages"])
        with db(True) as c:
            chat, _, reply = turn(c, principal(c, uid), "Hallo!", flags={"noPersonal": True})
        resumed = context(uid, chat=chat, parent=reply)
        assert not resumed["context"] and "imperial units" not in str(resumed["messages"])
        opted_in = context(uid, chat=chat, parent=reply, noPersonal=False)
        assert "imperial units" in str(opted_in["messages"])
