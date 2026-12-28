"""All links have a fictitious HTTPS origin and in-process requests only."""

from contextlib import closing
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from server import links, maintenance
from server.chat import message
from server.db import cleanup, db, digest, encode, ident, now
from server.main import app
from server.policy import make, principal

from .helpers import HEAD, PASS, account, client, ok, start

ORIGIN = "https://links.example.test"


def create_chat(c, uid, **options):
    author = principal(c, uid)
    obj = make(c, author, "chat", "Nicht freigegebener Titel", **options)
    cid = obj["id"]
    root = message(c, cid, None, "user", author, "Private Ausgangsfrage")
    first = message(
        c,
        cid,
        root,
        "assistant",
        author,
        "Zur Veröffentlichung\nhttps://redacted.example.test\n"
        "lena@example.test\nsk-synthetic-token\n" + cid + "\n<img src='abc'>\nEnde",
        ident(),
        {"origin": {"target": "https://restricted.invalid"}},
    )
    sibling = message(c, cid, root, "assistant", author, "Alternativer Zweig")
    last = message(c, cid, first, "user", author, "Zweiter Absatz")
    c.run("UPDATE resources SET meta=json_set(meta,'$.leaf',?) WHERE id=?", last, cid)
    return cid, root, first, last, sibling


def setup(monkeypatch, activate=True):
    a = start()
    group = ok(a.post("/api/admin/groups", json={"name": "Publikation", "rights": ["public"]}))
    uid, b = account(a, groups=[group["id"]])
    with db(True) as c:
        data = create_chat(c, uid)
    monkeypatch.setenv("CHATBOB_ORIGIN", ORIGIN)
    monkeypatch.setenv("CHATBOB_HTTPS", "1")
    if activate:
        ok(a.patch("/api/admin/settings", json={"allowPublic": True}))
    return a, b, uid, group, data


def selection(data):
    cid, _, first, last, _ = data
    return "/api/links/" + cid, {"leaf": last, "messages": [first, last], "hours": 24}


def publish(b, data):
    endpoint, choice = selection(data)
    preview = ok(b.post(endpoint + "/preview", json=choice))
    accepted = {**choice, "confirm": True, "audience": "public", "ticket": preview["ticket"]}
    created = ok(b.post(endpoint + "/publish", json=accepted))
    return created, created["url"].split("#shared/")[-1]


def read(token):
    return client().post("/api/links/open", json={"token": token})


def test_default_off_group_gate_own_permanent_chat_only(monkeypatch):
    a, b, uid, group, data = setup(monkeypatch, False)
    endpoint, choice = selection(data)
    assert not ok(a.get("/api/admin/state"))["allowPublic"]
    assert b.post(endpoint + "/preview", json=choice).status_code == 403
    monkeypatch.setenv("CHATBOB_HTTPS", "0")
    assert a.patch("/api/admin/settings", json={"allowPublic": True}).status_code == 422
    monkeypatch.setenv("CHATBOB_HTTPS", "1")
    ok(a.patch("/api/admin/settings", json={"allowPublic": True}))
    assert a.post(endpoint + "/preview", json=choice).status_code == 404
    assert a.get(endpoint, params={"leaf": choice["leaf"]}).status_code == 404
    assert client().post(endpoint + "/preview", json=choice).status_code == 401
    with db(True) as c:
        project = make(c, principal(c, uid), "project", "Nicht öffentlich")
        forbidden = [
            create_chat(c, uid, **options)
            for options in (
                {"local": True},
                {"temp": True},
                {"project": project["id"]},
                {"meta": {"exclude": True}},
            )
        ]
    for blocked in forbidden:
        path, payload = selection(blocked)
        assert b.post(path + "/preview", json=payload).status_code == 403
    ok(a.patch("/api/admin/accounts/" + uid, json={"groups": []}))
    assert b.post(endpoint + "/preview", json=choice).status_code == 403
    ok(a.patch("/api/admin/accounts/" + uid, json={"groups": [group["id"]]}))
    with db(True) as c:
        c.run("UPDATE sessions SET confirmed=0 WHERE owner=?", uid)
    assert b.post(endpoint + "/preview", json=choice).status_code == 428


def test_preview_is_exact_private_and_bound_to_selection_session_and_expiry(monkeypatch):
    a, b, uid, _, data = setup(monkeypatch)
    endpoint, choice = selection(data)
    cid, root, first, last, sibling = data
    details = ok(b.get(endpoint, params={"leaf": last}))
    assert [row["id"] for row in details["choices"]] == [root, first, last]
    for ids in ([], [sibling], [last, first], [root, root], [ident()]):
        assert b.post(endpoint + "/preview", json={**choice, "messages": ids}).status_code == 422
    preview = ok(b.post(endpoint + "/preview", json=choice))
    messages = [
        {"role": "assistant", "text": "Zur Veröffentlichung\n[…]\nEnde"},
        {"role": "user", "text": "Zweiter Absatz"},
    ]
    assert preview["messages"] == messages
    params = {**choice, "ticket": preview["ticket"], "confirm": True, "audience": "public"}
    other = TestClient(app, headers=HEAD, base_url=ORIGIN)
    ok(other.post("/api/login", json={"email": "lena@example.test", "password": PASS}))
    assert other.post(endpoint + "/publish", json=params).status_code == 409
    for changes, code in (
        ({"hours": 1}, 409),
        ({"messages": [root]}, 409),
        ({"leaf": sibling}, 422),
        ({"confirm": False}, 422),
        ({"text": "No"}, 422),
    ):
        assert b.post(endpoint + "/publish", json={**params, **changes}).status_code == code
    created = ok(b.post(endpoint + "/publish", json=params))
    assert created["url"].startswith(ORIGIN + "/#shared/")
    token = created["url"].split("#shared/")[1]
    assert links.TOKEN_RE.fullmatch(token)
    assert b.post(endpoint + "/publish", json=params).status_code == 409
    response = read(token)
    assert ok(response) == {"messages": messages, "expires": preview["expires"]}
    assert "no-store" in response.headers["cache-control"] and "noindex" in response.headers["x-robots-tag"]
    assert all(
        value not in response.text
        for value in (
            uid,
            cid,
            root,
            first,
            last,
            sibling,
            "private",
            "redacted",
            "sk-",
            "example.test",
            "https:",
            "<img",
            "Titel",
            token,
        )
    )
    with db(True) as c:
        row = c.one("SELECT * FROM public_links WHERE id=?", created["id"])
        assert row["token"] == digest(token)
        assert token not in encode(row) and "Veröffentlichung" not in encode(row)
        message(c, cid, last, "assistant", principal(c, uid), "Spätere Antwort")
    assert ok(read(token)) == response.json()
    assert token not in b.get(endpoint, params={"leaf": last}).text
    assert token not in a.get("/api/admin/health").text
    assert a.delete(endpoint + "/" + created["id"]).status_code == 404
    assert ok(read(token)) == response.json()
    ok(b.delete(endpoint + "/" + created["id"]))
    assert read(token).status_code == 404
    assert read(token).json() == read("bad").json()


def test_dependencies_cannot_be_bypassed_by_selecting_only_the_answer(monkeypatch):
    _, b, uid, _, data = setup(monkeypatch)
    endpoint, _ = selection(data)
    cid, root, *_ = data
    with db(True) as c:
        creator = principal(c, uid)
        turns = []
        for meta in (
            {"files": [{"id": ident()}]},
            {"context": [{"kind": "memory"}]},
            {"memoryOffer": "private"},
            {"events": [{"kind": "research"}]},
            {"proposal": "restricted"},
        ):
            turn = message(c, cid, root, "user", creator, "Kontext", meta=meta)
            reply = message(c, cid, turn, "assistant", creator, "Abgeleiteter Text")
            turns.extend([turn, reply])
        foreign = principal(c, c.one("SELECT id FROM accounts WHERE role='admin'")["id"])
        turns.append(message(c, cid, root, "user", foreign, "Fremder Beitrag"))
        turns.append(message(c, cid, root, "assistant", creator, "Läuft", state="running"))
    for mid in turns:
        assert (
            b.post(endpoint + "/preview", json={"leaf": mid, "messages": [mid], "hours": 1}).status_code
            == 422
        )


@pytest.mark.parametrize("event", ["group", "account", "setting", "trash", "local", "edited", "expiry"])
def test_revocation_is_final_even_after_reactivation(monkeypatch, event):
    a, b, uid, group, data = setup(monkeypatch)
    created, token = publish(b, data)
    assert ok(read(token))
    if event == "group":
        ok(a.post("/api/admin/groups", json={**group, "rights": []}))
        ok(a.post("/api/admin/groups", json=group))
    elif event == "account":
        ok(a.patch("/api/admin/accounts/" + uid, json={"state": "blocked"}))
        ok(a.patch("/api/admin/accounts/" + uid, json={"state": "active"}))
    elif event == "setting":
        ok(a.patch("/api/admin/settings", json={"allowPublic": False}))
        ok(a.patch("/api/admin/settings", json={"allowPublic": True}))
    elif event == "trash":
        impact = ok(b.get("/api/items/" + data[0] + "/impact"))
        ok(b.delete("/api/items/" + data[0] + "?impact=" + impact["version"]))
        ok(b.patch("/api/items/" + data[0], json={"restore": True}))
    else:
        with db(True) as c:
            if event == "local":
                for value in (1, 0):
                    c.run("UPDATE resources SET local=? WHERE id=?", value, data[0])
            elif event == "edited":
                c.run("UPDATE messages SET text='Ungeprüfter Inhalt' WHERE id=?", data[2])
            else:
                c.run("UPDATE public_links SET expires=? WHERE id=?", now() - 1, created["id"])
    assert read(token).status_code == 404
    with db(True) as c:
        cleanup(c)
        assert not c.one("SELECT 1 FROM public_links")


def test_public_access_is_cookie_independent_origin_protected_and_not_backed_up(tmp_path, monkeypatch):
    _, b, _, _, data = setup(monkeypatch)
    _, token = publish(b, data)
    assert b.post("/api/links/open", json={"token": token}).json() == ok(read(token))
    assert b.post("/api/links/open", json={"token": token, "id": data[0]}).status_code == 404
    assert (
        b.post(
            "/api/links/open", json={"token": token}, headers={"Sec-Fetch-Site": "cross-site"}
        ).status_code
        == 403
    )
    assert (
        b.post(
            "/api/links/open", json={"token": token}, headers={"Origin": "https://other.invalid"}
        ).status_code
        == 403
    )
    assert client().get("/api/chats/" + data[0]).status_code == 401
    assert client().get("/api/links/open").status_code in (401, 422)
    monkeypatch.setenv("CHATBOB_ORIGIN", "https://elsewhere.invalid")
    assert read(token).status_code == 404
    monkeypatch.setenv("CHATBOB_ORIGIN", ORIGIN)
    key = uuid4().hex.encode()
    for policy in (True, False):
        archive = tmp_path / ("rights" if policy else "archive")
        maintenance.backup(archive, key, policy=policy)
        plain = archive.with_suffix(".sqlite")
        maintenance.decrypt(archive, plain, maintenance.POLICY if policy else maintenance.ARCHIVE, key)
        with closing(maintenance.readonly(plain)) as c:
            assert c.execute("SELECT COUNT(*) FROM public_links").fetchone() == (0,)
        assert digest(token).encode() not in plain.read_bytes()
    assert ok(read(token))
    restored = tmp_path / "recovered"
    maintenance.restore(tmp_path / "archive", key, restored)
    monkeypatch.setenv("CHATBOB_DATA", str(restored))
    assert read(token).status_code == 404
