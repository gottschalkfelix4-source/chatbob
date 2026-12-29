"""Run identifiers, post-acknowledgements, isolation and real permission changes."""

from uuid import uuid4

from .helpers import account, ok, provider, start
from .test_chat import finish, question
from .test_chat import stream as stream  # noqa: PLC0414
from .test_team import access, ask, human, project, room


def test_receipt_requires_same_sender_room_kind_and_live_grant(stream):
    a = start()
    uid, b = account(a)
    pid = project(a)
    access(pid, uid, "edit")
    cid, other = room(a, pid), room(a, pid)
    _, m = provider(a, "http://127.0.0.1:18462/unused", users=[uid])

    def seen(client, body, chat=cid):
        return client.post("/api/team/" + chat + "/receipt", json=body)

    msg = {"request": uuid4().hex, "ai": False}
    assert ok(seen(b, msg)) == {"received": False}
    ok(human(b, cid, 0, request=msg["request"]))
    assert ok(seen(b, msg)) == {"received": True}
    assert ok(seen(b, {**msg, "ai": True})) == {"received": False}
    assert ok(seen(a, msg)) == {"received": False}
    assert seen(b, {**msg, "uid": uid}).status_code == 422
    assert seen(b, {**msg, "ai": "false"}).status_code == 422
    assert seen(b, {**msg, "request": "short"}).status_code == 422
    with b:
        q = ask(b, cid, m)
        sent = ok(b.post("/api/send", json=q))
        assert finish(b, sent)[0]["state"] == "done"
        ack = {"request": q["request"], "ai": True}
        assert b.post("/api/chat/receipt", json={"owner": uid, "request": q["request"]}).status_code == 409
        for _ in range(3):
            assert ok(seen(b, ack)) == {"received": True}
            assert ok(seen(a, ack)) == {"received": False}
            assert ok(seen(b, ack, other)) == {"received": False}
            assert ok(seen(b, {**ack, "ai": False})) == {"received": False}
        assert len(stream) == 1
        access(pid, uid)
        assert seen(b, ack).status_code == 404
        assert seen(b, msg).status_code == 404


def test_comparison_ids_survive_reload_but_do_not_swallow_sibling_retries(stream):
    a = start()
    uid, b = account(a)
    co, m = provider(a, "http://127.0.0.1:18462/unused", users=[uid])
    m2 = ok(
        a.put(
            "/api/models/new",
            json={"connection": co, "name": "Kompakt", "exact": "second", "allowedUsers": [uid]},
        )
    )["id"]
    with b:
        request = question(m, models=[m, m2])
        data = ok(b.post("/api/send", json=request))
        answers = finish(b, data)
        run = answers[0]["meta"]["comparison"]
        assert run and answers[1]["meta"]["comparison"] == run and run != request["request"]
        assert ok(b.post("/api/send", json=request)) == data
        retry = question(m2, chat=data["chat"], regenerate=data["question"])
        single = ok(b.post("/api/send", json=retry))
        result = finish(b, single)[0]
        assert result["parent"] == data["question"] and "comparison" not in result["meta"]
        next_run = ok(
            b.post(
                "/api/send",
                json=question(m, models=[m, m2], chat=data["chat"], regenerate=data["question"]),
            )
        )
        pair = finish(b, next_run)
        assert pair[0]["meta"]["comparison"] == pair[1]["meta"]["comparison"] != run
        assert len(stream) == 5
        access(m2, uid)
        forbidden = question(m2, chat=data["chat"], parent=answers[1]["id"])
        assert b.post("/api/send", json=forbidden).status_code in (403, 404)
        assert m2 not in [x["id"] for x in ok(b.get("/api/catalog"))["models"]]
        fresh = ok(b.get("/api/chats/" + data["chat"]))["messages"]
        assert [x["id"] for x in fresh if x["meta"].get("comparison") == run] == data["answers"]
        assert len(stream) == 5


def test_private_receipt_requires_same_active_account_session_and_live_edit_permission(stream):
    a = start()
    uid, b = account(a)
    _, m = provider(a, "http://127.0.0.1:18462/unused", users=[uid])
    pid = project(a)
    access(pid, uid, "edit")
    cid = ok(a.post("/api/send", json=question(m, project=pid)))["chat"]
    body = question(m, chat=cid, project=pid)
    route = "/api/chat/receipt"
    key = {"request": body["request"], "owner": uid}
    assert ok(b.post(route, json=key)) == {"received": False}
    with b:
        sent = ok(b.post("/api/send", json=body))
        assert finish(b, sent)[0]["state"] == "done"
        count = len(stream)
        for _ in range(3):
            assert ok(b.post(route, json=key)) == {"received": True, **sent}
        assert len(stream) == count
        assert a.post(route, json=key).status_code == 403
        assert ok(a.post(route, json={**key, "owner": ok(a.get("/api/boot"))["user"]["id"]})) == {
            "received": False
        }
        assert b.post(route, json={**key, "ignored": "x"}).status_code == 422
        access(pid, uid, "view")
        assert b.post(route, json=key).status_code == 404
        assert len(stream) == count


def test_reference_names_must_be_usable_and_version_checked(stream):
    a = start()
    uid, b = account(a)
    _, m = provider(a, "http://127.0.0.1:18462/unused")
    f = ok(a.post("/api/files", files={"file": ("Prüfplan.txt", b"Secret body example")}))
    query = {"trigger": "@", "query": "PRÜF"}
    route = "/api/chat/references"
    assert ok(b.post(route, json=query)) == []
    access(f["id"], uid, "view")
    assert ok(b.post(route, json=query)) == []
    access(f["id"], uid, "use")
    result = ok(b.post(route, json=query))
    assert len(result) == 1 and result[0]["id"] == f["id"] and result[0]["rev"] == 1
    assert "Secret body" not in str(result) and "meta" not in result[0]
    access(f["id"], uid)
    assert b.get("/api/items/" + f["id"]).status_code == 404
    p = project(a)
    ok(a.post("/api/files", data={"project": p}, files={"file": ("Prüfgruppe.txt", b"Team")}))
    inside = ok(a.post(route, json={**query, "project": p}))
    assert [r["name"] for r in inside] == ["Prüfgruppe.txt"]
    assert b.post(route, json={**query, "project": p}).status_code == 404
    col = ok(
        a.post(
            "/api/items",
            json={"kind": "collection", "name": "Wissen", "meta": {"files": [{"id": f["id"], "rev": 1}]}},
        )
    )
    q = question(m, collection=col["id"], collectionRevision=1)
    assert a.post("/api/plan", json=q).status_code == 200
    ok(a.patch("/api/items/" + col["id"], json={"name": "Umbenannt"}))
    assert a.post("/api/plan", json=q).status_code == 409
    assert a.post("/api/send", json=q).status_code == 409
    assert not stream


def test_group_mentions_do_not_grant_or_notify_an_outsider(stream):
    a = start()
    uid, b = account(a)
    pid = project(a)
    cid = room(a, pid)
    reference = {"id": uid, "name": "Lena"}
    assert human(a, cid, 0, member=reference).status_code == 409
    assert b.get("/api/team/" + cid).status_code == 404
    access(pid, uid, "view")
    assert human(a, cid, 0, member={**reference, "name": "wrong"}).status_code == 409
    assert human(a, cid, 0, member={"name": "Lena"}).status_code == 422
    ok(human(a, cid, 0, member=reference))
    assert ok(b.get("/api/chats/" + cid))["messages"][0]["meta"]["teamMember"] == uid
    access(pid, uid)
    assert human(a, cid, 1, member=reference).status_code == 409
    assert not stream
