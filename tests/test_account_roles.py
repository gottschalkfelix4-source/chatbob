"""T04 and T05: explain both grants, re-check active jobs and reject invalid hierarchies."""

import asyncio
from threading import Event

from server import chat, tasks
from server.db import db, decode, encode, ident
from server.policy import grant, resource
from server.protocols import Chunk

from .helpers import account, ok, provider, start
from .test_chat import finish, question
from .test_tasks import draft, save

GROUPS = "/api/admin/groups"


def test_t04_user_loses_only_the_changed_grants_and_jobs_recheck(monkeypatch):
    begun, proceed = Event(), Event()
    calls = []

    async def stream(cfg, key, mid, messages, settings, guard, stream):
        guard()
        calls.append(mid)
        yield Chunk("Erster Abschnitt")
        begun.set()
        for _ in range(600):
            if proceed.is_set():
                break
            await asyncio.sleep(0.01)
        guard()
        yield Chunk("Diese Fortsetzung darf nicht ankommen")

    monkeypatch.setattr(chat, "stream_response", stream)
    with start() as admin:
        local = ok(admin.post(GROUPS, json={"name": "Lokal", "rights": ["office"]}))
        research = ok(admin.post(GROUPS, json={"name": "Recherche", "rights": ["web", "research"]}))
        member = ok(admin.post(GROUPS, json={"name": "Gast", "parents": [research["id"]]}))
        uid, user = account(admin, groups=[local["id"], member["id"]])
        _, m_local = provider(admin, "http://127.0.0.1:18446/unused", groups=[local["id"]])
        _, m_search = provider(
            admin,
            "http://127.0.0.1:18446/unused",
            name="Forschung",
            groups=[research["id"]],
            allowedGroups=[member["id"]],
        )
        relay, m_remote = provider(
            admin, "http://127.0.0.1:18446/unused", name="Weiterleitung", users=[uid]
        )
        project = ok(admin.post("/api/items", json={"kind": "project", "name": "Belege"}))["id"]
        with db(True) as c:
            grant(c, resource(c, project), "group", research["id"], ["use"])
            c.run("UPDATE resources SET meta=json_set(meta,'$.forwarding',1) WHERE id=?", relay)
        with user:
            ok(
                user.patch(
                    "/api/profile", json={"instructions": "Private Angabe", "memoryMode": "explicit"}
                )
            )
            ok(user.put("/api/memory/new", json={"text": "Beträge in Euro"}))
            plan = save(user, draft(project=project))
            limited = ok(
                user.post("/api/items", json={"kind": "project", "name": "Eigene Gruppe", "local": True})
            )
            assert user.post("/api/plan", json=question(m_remote, project=limited["id"])).status_code == 403
            assert {x["id"] for x in ok(user.get("/api/catalog"))["models"]} == {
                m_local,
                m_search,
                m_remote,
            }
            path = "/api/admin/accounts/" + uid
            preview = ok(admin.patch(path + "?preview=true", json={"groups": [local["id"]]}))
            before = preview["before"]
            after = preview["after"]
            assert set(before["rights"]) - set(after["rights"]) == {"web", "research"}
            assert set(after["rights"]["office"]) == {"Lokal", "Alle"}
            models = {x["id"]: x for x in before["models"]}
            assert models[m_search]["modelPath"] == [{"kind": "group", "path": ["Gast", "Recherche"]}]
            assert models[m_search]["connectionPath"] == [{"kind": "group", "path": ["Gast"]}]
            assert models[m_remote]["modelPath"] == [{"kind": "direct"}] and models[m_remote]["external"]
            assert {x["id"] for x in after["models"]} == {m_local, m_remote}
            assert "Private Angabe" not in str(preview) and "Beträge in Euro" not in str(preview)
            sent = ok(user.post("/api/send", json=question(m_search, "Sachfrage")))
            try:
                assert begun.wait(4)
                ok(admin.patch(path, json={"groups": [local["id"]]}))
            finally:
                proceed.set()
            result = finish(user, sent)[0]
            assert result["state"] in ("interrupted", "restricted")
            assert "Fortsetzung" not in result["text"]
            assert len(calls) == 1
            assert user.post("/api/plan", json=question(m_local, web="always")).status_code == 403
            assert user.post("/api/send", json=question(m_search)).status_code in (403, 404)
            tasks.tick(plan["next"])
            with db() as c:
                run = c.one("SELECT * FROM runs WHERE task=?", plan["id"])
                assert run["state"] == "failed" and "Berechtigung" in decode(run["detail"])["reason"]
                assert not c.one("SELECT 1 FROM notifications WHERE task=?", plan["id"])
                assert not c.one("SELECT 1 FROM task_outbox WHERE task=?", plan["id"])
            assert ok(user.get("/api/boot"))["user"]["prefs"]["instructions"] == "Private Angabe"
            assert ok(user.get("/api/memory"))[0]["text"] == "Beträge in Euro"
            assert not ok(admin.get("/api/memory"))


def test_t04_existing_descendant_must_still_resolve_after_ancestor_edit():
    admin = start()
    top = ok(admin.post(GROUPS, json={"name": "Spitze", "rights": ["web"]}))
    extra = ok(admin.post(GROUPS, json={"name": "Zusatz"}))
    parent = top["id"]
    with db(True) as c:
        for i in range(31):
            child = ident()
            c.run(
                "INSERT INTO groups(id,name,rights,parents) VALUES(?,?,'[]',?)",
                child,
                f"Stufe {i}",
                encode([parent]),
            )
            parent = child
    _, member = account(admin, groups=[parent])
    assert "web" in ok(member.get("/api/boot"))["user"]["rights"]
    for path in (GROUPS + "?preview=true", GROUPS):
        denied = admin.post(path, json={**top, "parents": [extra["id"]]})
        assert denied.status_code == 422 and "32" in denied.text
        assert admin.post(path, json={**top, "parents": [parent]}).status_code == 422
        assert "web" in ok(member.get("/api/boot"))["user"]["rights"]
    ok(admin.post(GROUPS, json={**top, "rights": ["research"]}))
    rights = ok(member.get("/api/boot"))["user"]["rights"]
    assert "research" in rights and "web" not in rights
