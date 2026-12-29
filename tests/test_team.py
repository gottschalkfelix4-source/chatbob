"""Project groups, immutable replies, note revisions and model consent with no external calls."""

from __future__ import annotations

import time
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from server import maintenance as ops
from server import team
from server.db import db
from server.policy import grant, resource

from .helpers import account, ok, provider, start
from .test_chat import finish, question
from .test_chat import stream as stream  # noqa: PLC0414 - pytest fixture


def project(a):
    return ok(
        a.post(
            "/api/items",
            json={"kind": "project", "name": "Expedition", "meta": {"instructions": "Gemeinsamer Auftrag"}},
        )
    )["id"]


def room(a, pid):
    return ok(
        a.post("/api/projects/" + pid + "/team", json={"name": "Organisation", "request": uuid4().hex})
    )["id"]


def access(pid, target, *actions, audience="user", expires=None):
    with db(True) as c:
        grant(c, resource(c, pid), audience, target, list(actions), expires)


def human(client, cid, base, text="Beitrag", **kw):
    return client.post(
        "/api/team/" + cid + "/messages", json={"request": uuid4().hex, "base": base, "text": text, **kw}
    )


def ask(client, cid, model, text="@KI Bitte zusammenfassen", **options):
    state = ok(client.get("/api/team/" + cid))
    return question(
        model,
        text,
        chat=cid,
        project=state["project"],
        parent=state["leaf"],
        teamRevision=state["version"],
        **options,
    )


def test_roles_revoke_creator_and_dynamic_group_members():
    a = start()
    g = ok(a.post("/api/admin/groups", json={"name": "Bereich", "rights": ["chat"]}))["id"]
    child = ok(a.post("/api/admin/groups", json={"name": "Teil", "rights": ["chat"], "parents": [g]}))["id"]
    editor, b = account(a, groups=[child])
    viewer, c = account(a, "Ben")
    writer, d = account(a, "Rosa")
    _, outsider = account(a, "Nora")
    pid = project(a)
    access(pid, g, "edit", audience="group")
    access(pid, viewer, "view")
    access(pid, writer, "comment")
    path = "/api/projects/" + pid + "/team"
    create = {"name": "Team", "request": uuid4().hex}
    assert d.post(path, json=create).status_code == 404
    chat = ok(b.post(path, json=create))
    assert chat["owner"] == ok(a.get("/api/boot"))["user"]["id"]
    assert ok(b.post(path, json=create))["id"] == chat["id"]
    assert b.post(path, json={**create, "name": "Neuer Titel"}).status_code == 409
    cid = chat["id"]
    route = "/api/team/" + cid
    roster = ok(c.get(route))["participants"]
    assert {x["name"]: x["role"] for x in roster} == {
        "Ada": "owner",
        "Lena": "editor",
        "Ben": "reader",
        "Rosa": "commenter",
    }
    assert all(set(m) == {"id", "name", "role", "online"} for m in roster)
    assert outsider.get(route).status_code == 404 and outsider.get("/api/chats/" + cid).status_code == 404
    assert human(c, cid, 0).status_code == 403
    ok(human(d, cid, 0))
    assert a.patch("/api/items/" + cid, json={"project": None}).status_code == 409
    assert a.post("/api/items/" + cid + "/share", json={}).status_code == 404
    access(pid, editor, "view")
    access(pid, g, audience="group")
    assert ok(b.get(route))["role"] == "reader"
    assert human(b, cid, 1).status_code == 403
    assert b.put(route + "/note", json={"text": "Versuch", "base": 0}).status_code == 404
    access(pid, editor)
    assert b.get(route).status_code == 404 and b.get("/api/chats/" + cid).status_code == 404
    assert len(ok(a.get(route))["participants"]) == 3
    assert not ok(b.get("/api/items?kind=chat&project=" + pid))["items"]


def test_presence_is_private_per_tab_expires_and_logout_is_immediate():
    a = start()
    uid, b = account(a)
    _, c = account(a, "Ben")
    pid = project(a)
    access(pid, uid, "view")
    route = "/api/team/" + room(a, pid)

    def heartbeat(tab, active):
        return b.post(route + "/presence", json={"active": active, "tab": tab})

    def state():
        return next(x["online"] for x in ok(a.get(route))["participants"] if x["id"] == uid)

    assert not state()
    assert c.post(route + "/presence", json={"active": True, "tab": "public123"}).status_code == 404
    ok(heartbeat("first-tab", True))
    ok(heartbeat("second-tab", True))
    assert state()
    ok(heartbeat("first-tab", False))
    assert state()
    with team._mutex:
        for key in list(team._present):
            if key[0] == route.rsplit("/", 1)[1]:
                team._present[key] = time.monotonic() - 1
    assert not state()
    ok(heartbeat("second-tab", True))
    assert state()
    ok(b.post("/api/logout"))
    assert not state() and heartbeat("second-tab", True).status_code == 401


def test_human_posts_are_immutable_deduplicated_and_reply_targets_stay_in_room(stream):
    a = start()
    uid, b = account(a)
    pid = project(a)
    access(pid, uid, "comment")
    cid, second = room(a, pid), room(a, pid)
    foreign = ok(human(a, second, 0))["message"]
    request = uuid4().hex
    first = ok(human(b, cid, 0, "Start", request=request))
    assert first["version"] == 1 and not first["replayed"]
    again = ok(human(b, cid, 0, "Start", request=request))
    assert again["message"] == first["message"] and again["replayed"]
    assert human(b, cid, 0, "Geändert", request=request).status_code == 409
    assert human(b, cid, 1, replyTo=foreign).status_code == 404
    assert human(b, cid, 1, "@KI ohne Freigabe").status_code == 422
    with ThreadPoolExecutor(2) as pool:
        results = list(
            pool.map(lambda client: human(client, cid, 1, "Antwort", replyTo=first["message"]), [a, b])
        )
    assert sorted(x.status_code for x in results) == [200, 409]
    msgs = ok(a.get("/api/chats/" + cid))["messages"]
    assert len(msgs) == 2 and msgs[0]["text"] == "Start" and msgs[1]["meta"]["replyTo"] == msgs[0]["id"]
    assert msgs[1]["parent"] == msgs[0]["id"] and not stream
    with db() as c:
        assert not c.one("SELECT 1 FROM jobs") and not c.one("SELECT 1 FROM usage")


def test_project_note_cas_distinct_versions_revoke_and_archive_privacy(tmp_path):
    a = start()
    uid, b = account(a)
    pid = project(a)
    access(pid, uid, "edit")
    route = "/api/team/" + room(a, pid) + "/note"
    second = "/api/team/" + room(a, pid) + "/note"
    assert ok(a.get(route))["rev"] == 0
    marker = uuid4().hex
    with ThreadPoolExecutor(2) as pool:
        responses = list(
            pool.map(
                lambda client: client.put(route, json={"base": 0, "text": marker + uuid4().hex}), [a, b]
            )
        )
    assert sorted(x.status_code for x in responses) == [200, 409]
    first = ok(b.get(second))
    assert first["rev"] == 1 and first["text"].startswith(marker)
    final = ok(b.put(second, json={"base": 1, "text": "Freigegebener Entwurf"}))
    assert ok(a.get(route)) == final and ok(a.get(route + "?rev=1")) == first
    assert a.put(route, json={"base": 1, "text": "Stale"}).status_code == 409
    preview = ok(a.get("/api/items/" + pid + "/impact"))["linked"]
    assert any(item["kind"] == "note" and item["rev"] == 2 for item in preview)
    access(pid, uid)
    assert b.get(route).status_code == 404 and b.get(second + "?rev=1").status_code == 404
    assert b.put(route, json={"base": 2, "text": "Versuch"}).status_code == 404
    archive = tmp_path / "permissions"
    key = uuid4().hex.encode()
    ops.backup(archive, key, policy=True)
    plain = tmp_path / "checkpoint"
    ops.decrypt(archive, plain, ops.POLICY, key)
    assert marker.encode() not in plain.read_bytes()
    with db() as c:
        assert c.one("SELECT count(*) n FROM team_notes")["n"] == 2


def test_explicit_mention_uses_regular_jobs_and_no_private_context(stream):
    a = start()
    uid, b = account(a)
    _, model = provider(a, "http://127.0.0.1:18443", users=[uid], manual={"params": {"temperature": 0.35}})
    pid = project(a)
    access(pid, uid, "edit")
    cid = room(a, pid)
    ok(
        b.patch(
            "/api/profile",
            json={
                "memoryMode": "auto",
                "historySearch": True,
                "instructions": "private Anweisung",
                "params": {"temperature": 1.7},
                "answerLanguage": "English",
            },
        )
    )
    ok(b.put("/api/memory/new", json={"text": "Beträge in Euro"}))
    post = ok(human(a, cid, 0, "Besprechung um acht"))
    ok(a.put("/api/team/" + cid + "/note", json={"base": 0, "text": "Geheime Notiz"}))
    with b:
        q = ask(b, cid, model, teamReply=post["message"])
        for bad in (
            {"text": "Unsichtbar"},
            {"text": "@KI  "},
            {"teamRevision": None},
            {"project": None},
            {"teamRevision": 55},
            {"parent": None},
            {"web": "always"},
            {"assistant": "anderer"},
        ):
            assert b.post("/api/plan", json={**q, **bad}).status_code in (409, 422)
        plan = ok(b.post("/api/plan", json=q))
        assert not plan["consent"] and plan["targets"][0]["settings"]["temperature"] == 0.35
        assert {k["kind"] for k in plan["context"]} == {"project", "teamReply"}
        result = ok(b.post("/api/send", json=q))
        assert finish(b, result)[0]["state"] == "done"
        assert ok(b.post("/api/send", json=q)) == result
        assert b.post("/api/send", json={**q, "text": "@KI andere Frage"}).status_code == 409
        assert len(stream) == 1
        data = str(stream[0])
        assert all(
            t in data for t in ("Gemeinsamer Auftrag", "Besprechung um acht", "Selected reply excerpt")
        )
        assert all(
            t not in data
            for t in ("private Anweisung", "English", "Euro", "Geheime Notiz", "Lena@example.test", uid)
        )
        assert ok(a.get("/api/team/" + cid))["version"] == 2
        with db() as c:
            assert c.one("SELECT count(*) n FROM jobs WHERE owner=?", uid)["n"] == 1
            assert c.one("SELECT count(*) n FROM usage WHERE owner=?", uid)["n"] == 1
            assert c.one("SELECT count(*) n FROM memories")["n"] == 1
            assert not c.one("SELECT 1 FROM history_index WHERE chat=?", cid)


def test_external_permission_is_exact_rechecked_and_local_policy_cannot_be_bypassed(stream):
    with start() as a:
        co, model = provider(a, "http://127.0.0.1:18443")
        with db(True) as c:
            c.run("UPDATE resources SET meta=json_set(meta,'$.forwarding',1) WHERE id=?", co)
        pid = project(a)
        cid = room(a, pid)
        question = ask(a, cid, model)
        plan = ok(a.post("/api/plan", json=question))
        assert plan["consent"]
        assert a.post("/api/send", json=question).status_code == 428
        signed = {**question, "approval": plan["approval"]}
        assert a.post("/api/send", json={**signed, "text": "@KI andere Frage"}).status_code == 428
        ok(human(a, cid, 0, "Neue Information"))
        assert a.post("/api/send", json=signed).status_code == 409
        assert not stream
        question = ask(a, cid, model)
        question["approval"] = ok(a.post("/api/plan", json=question))["approval"]
        assert finish(a, ok(a.post("/api/send", json=question)))[0]["state"] == "done"
        assert len(stream) == 1
        follow = ask(a, cid, model)
        follow["approval"] = ok(a.post("/api/plan", json=follow))["approval"]
        ok(a.patch("/api/items/" + pid, json={"local": True}))
        assert a.post("/api/send", json=follow).status_code == 403
        assert a.post("/api/plan", json=follow).status_code == 403 and len(stream) == 1


def test_shared_stream_stops_before_second_chunk_after_revocation(stream):
    a = start()
    uid, b = account(a)
    _, model = provider(a, "http://127.0.0.1:18443", users=[uid])
    pid = project(a)
    access(pid, uid, "edit")
    cid = room(a, pid)
    with b:
        sent = ok(b.post("/api/send", json=ask(b, cid, model, "@KI langsam antworten")))
        mid = sent["answers"][0]

        def wait(state):
            until = time.monotonic() + 3
            while time.monotonic() < until:
                with db() as c:
                    row = c.one("SELECT text,state FROM messages WHERE id=?", mid)
                    if row["text"] and row["state"] == state:
                        return row["text"]
                time.sleep(0.01)
            raise AssertionError("Unexpected job state")

        assert wait("running") == "Eins"
        access(pid, uid)
        assert (
            b.get("/api/chats/" + cid).status_code == 404 and b.get("/api/team/" + cid).status_code == 404
        )
        assert wait("interrupted") == "Eins"
        assert ok(a.get("/api/chats/" + cid))["messages"][-1]["text"] == "Eins"


def test_quota_project_file_boundary_and_private_provider(stream):
    a = start()
    uid, b = account(a)
    pid = project(a)
    access(pid, uid, "edit")
    cid = room(a, pid)
    _, model = provider(a, "http://127.0.0.1:18443", users=[uid])
    f = ok(b.post("/api/files", files={"file": ("privat.txt", b"privater Anhang")}))
    request = ask(b, cid, model, files=[{"id": f["id"]}])
    assert b.post("/api/plan", json=request).status_code == 403
    for kind in ("title", "summary"):
        assert a.post("/api/helpers/preview", json={"kind": kind, "source": cid}).status_code == 422
    with db(True) as c:
        c.run("UPDATE resources SET meta=json_set(meta,'$.personal',1) WHERE id=?", model)
    assert a.post("/api/plan", json=ask(a, cid, model)).status_code == 403
    with db(True) as c:
        c.run("UPDATE resources SET meta=json_set(meta,'$.personal',0) WHERE id=?", model)
    ok(a.patch("/api/admin/accounts/" + uid, json={"limits": {"messages": 1, "periodHours": 1}}))
    with b:
        result = ok(b.post("/api/send", json=ask(b, cid, model)))
        assert finish(b, result)[0]["state"] == "done"
        assert b.post("/api/plan", json=ask(b, cid, model)).status_code == 429
        assert b.post("/api/send", json=ask(b, cid, model)).status_code == 429
        ok(human(b, cid, 1, "Nachricht für alle"))
        assert len(stream) == 1


def test_readers_can_watch_permission_checked_group_deltas_until_revoked(stream):
    import asyncio

    from server.chat import events
    from server.db import digest
    from server.policy import current

    class Connected:
        async def is_disconnected(self):
            return False

    async def read_then_revoke(mid, uid, guest, pid):
        with db() as c:
            user = current(c, digest(guest.cookies["chatbob"]))
        response = await events(mid, Connected(), user, delta=True)
        frames = response.body_iterator
        first = await anext(frames)
        assert "Eins" in first and "Kompakt" in first and "127.0.0.1" not in first
        access(pid, uid)
        assert "event: revoked" in await anext(frames)
        assert not [frame async for frame in frames]

    with start() as a:
        uid, b = account(a)
        _, other = account(a, "Nora")
        pid = project(a)
        access(pid, uid, "view")
        cid = room(a, pid)
        _, model = provider(a, "http://127.0.0.1:18443", name="Kompakt")
        result = ok(a.post("/api/send", json=ask(a, cid, model, "@KI langsam antworten")))
        mid = result["answers"][0]
        until = time.monotonic() + 3
        while time.monotonic() < until:
            with db() as c:
                if c.one("SELECT 1 FROM messages WHERE id=? AND text='Eins'", mid):
                    break
            time.sleep(0.005)
        asyncio.run(read_then_revoke(mid, uid, b, pid))
        assert finish(a, result)[0]["state"] == "done"
        path = "/api/messages/" + mid + "/events?delta=1"
        assert "event: revoked" in b.get(path).text
        assert "event: revoked" in other.get(path).text
        access(pid, uid, "view")
        assert "Eins Zwei" in b.get(path).text
        assert "event: revoked" in b.get("/api/messages/" + result["question"] + "/events").text
        private = ok(a.post("/api/send", json=question(model, "Nur ich", project=pid)))
        assert finish(a, private)[0]["state"] == "done"
        assert "event: revoked" in b.get("/api/messages/" + private["answers"][0] + "/events").text


def test_removing_note_author_anonymizes_versions_even_in_older_archives(tmp_path):
    from contextlib import closing

    from .test_accounts import apply, plan

    a = start()
    uid, b = account(a)
    uid2, c = account(a, "Ben")
    pid = project(a)
    cid = room(a, pid)
    access(pid, uid, "edit")
    access(pid, uid2, "edit")
    route = "/api/team/" + cid + "/note"
    ok(b.put(route, json={"base": 0, "text": "Anfang"}))
    ok(c.put(route, json={"base": 1, "text": "Ende"}))
    ok(human(c, cid, 0, "Ein eigenständiger Teambeitrag"))
    snapshot = tmp_path / "old.cba"
    passphrase = uuid4().hex.encode()
    ops.backup(snapshot, passphrase)
    for member in (uid, uid2):
        ok(a.patch("/api/admin/accounts/" + member, json={"state": "archived"}))
    ok(apply(a, uid, plan(a, uid)))
    ok(apply(a, uid2, plan(a, uid2), email="ben@example.test"))
    assert ok(a.get(route + "?rev=1"))["author"] is None
    assert ok(a.get(route))["author"] is None
    assert len(ok(a.get("/api/team/" + cid))["participants"]) == 1
    dest = tmp_path / "new"
    ops.restore(snapshot, passphrase, dest)
    with closing(ops.readonly(dest / ops.DB)) as restored:
        assert restored.execute("SELECT rev,text,author FROM team_notes ORDER BY rev").fetchall() == [
            (1, "Anfang", None),
            (2, "Ende", None),
        ]
        assert not restored.execute("PRAGMA foreign_key_check").fetchall()


def test_membership_preview_expires_on_new_post_or_note():
    a = start()
    uid, b = account(a)
    pid = project(a)
    cid = room(a, pid)
    path = "/api/items/" + pid

    def approval():
        return ok(
            a.post(
                path + "/share/review",
                json={"target": uid, "audience": "user", "actions": ["view", "comment"]},
            )
        )["version"]

    def permit(stamp):
        return a.post(
            path + "/share",
            json={"impact": stamp, "target": uid, "audience": "user", "actions": ["view", "comment"]},
        )

    before = approval()
    ok(human(a, cid, 0))
    assert permit(before).status_code == 428
    renewed = approval()
    ok(a.put("/api/team/" + cid + "/note", json={"base": 0, "text": "Gemeinsam"}))
    assert permit(renewed).status_code == 428
    ok(permit(approval()))
    ok(human(b, cid, 1))
    assert b.put("/api/team/" + cid + "/note", json={"base": 1, "text": "Leserecht"}).status_code == 404


def test_only_explicit_group_room_travels_with_eligible_project():
    from .test_accounts import apply, group, plan

    a = start()
    gid = group(a)
    uid, b = account(a)
    successor, c = account(a, "Ben", groups=[gid])
    pid = project(b)
    cid = room(b, pid)
    access(pid, gid, "edit", "download", audience="group")
    post = ok(human(b, cid, 0, "Bleibt im Projekt"))
    ok(b.put("/api/team/" + cid + "/note", json={"base": 0, "text": "Übergabe"}))
    preview = plan(a, uid, "transfer", successor)
    assert preview["counts"]["project"] == 1 and preview["counts"]["chat"] == 1
    assert "Bleibt im Projekt" not in str(preview) and "Übergabe" not in str(preview)
    ok(apply(a, uid, preview))
    route = "/api/team/" + cid
    assert b.get(route).status_code == 404
    assert ok(c.get(route))["role"] == "owner"
    assert ok(c.get(route + "/note"))["text"] == "Übergabe"
    assert ok(c.get("/api/chats/" + cid))["messages"][0]["id"] == post["message"]
    with db() as conn:
        assert resource(conn, cid)["owner"] == resource(conn, pid)["owner"] == successor
