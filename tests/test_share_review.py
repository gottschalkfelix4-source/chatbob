"""T04, T05, T18 · The recipient on the reviewed request must be the one who gets access."""

from server.db import db, now
from server.policy import grant

from .helpers import account, ok, start
from .test_accounts import group
from .test_library import upload
from .test_project_knowledge import project
from .test_provenance import branch, identity


def recipient(uid, **opts):
    return {"target": uid, "audience": "user", "actions": ["view"], **opts}


def test_sharing_requires_review_for_exact_role_recipient_expiry_and_active_membership():
    with start() as admin:
        uid, a = account(admin, "Mira")
        gid = group(admin)
        one, b = account(admin, "Sina", [gid])
        two, other = account(admin, "Luca")
        doc = upload(a, "Vertrag.txt")
        path = "/api/items/" + doc["id"]
        post = path + "/share"
        action = recipient(one, expires=now() + 600000)
        v = ok(a.post(post + "/review", json=action))
        assert v["active"] == v["readers"] == 1
        assert uid not in str(v) and one not in str(v)
        assert b.get(path).status_code == 404
        for changes in ({"target": two}, {"actions": ["view", "download"]}, {"expires": None}):
            assert a.post(post, json={**action, **changes, "impact": v["version"]}).status_code == 428
        assert (
            a.post(post, json={**action, "actions": ["manage"], "impact": v["version"]}).status_code == 422
        )
        assert b.get(path).status_code == other.get(path).status_code == 404
        together = recipient(gid, audience="group")
        review = ok(a.post(post + "/review", json=together))
        assert review["active"] == 1
        with db(True) as c:
            c.run("UPDATE members SET owner=? WHERE owner=? AND gid=?", two, one, gid)
        assert a.post(post, json={**together, "impact": review["version"]}).status_code == 428
        updated = ok(a.post(post + "/review", json=together))
        assert updated["active"] == 1 and updated["version"] != review["version"]
        ok(a.post(post, json={**together, "impact": updated["version"]}))
        assert ok(other.get(path))["id"] == doc["id"]
        assert b.get(path).status_code == 404
        ok(a.post(post, json={**together, "actions": []}))
        assert other.get(path).status_code == 404


def test_private_snapshot_preview_and_real_message_availability_match_after_revocation():
    with start() as admin:
        _, a = account(admin, "Mira")
        uid, b = account(admin, "Sven")
        doc = upload(a, "Protokoll.txt")
        with db(True) as c:
            chat, leaf = branch(c, identity(c, a), {"context": [{"kind": "file", "id": doc["id"]}]})
        action = recipient(uid, leaf=leaf)
        route = "/api/items/" + chat["id"] + "/share"

        def inspect():
            return ok(a.post(route + "/review", json=action))

        first = inspect()
        assert [x["readers"] for x in first["rows"]] == [1, 0]
        assert "Geheimes" not in str(first) and doc["id"] not in str(first)
        with db(True) as c:
            assert not c.one("SELECT 1 FROM resources WHERE kind='snapshot'")
            grant(c, doc, "user", uid, ["view", "use"])
        assert a.post(route, json={**action, "impact": first["version"]}).status_code == 428
        second = inspect()
        assert [x["readers"] for x in second["rows"]] == [1, 1]
        snapshot = ok(a.post(route, json={**action, "impact": second["version"]}))
        read = "/api/chats/" + snapshot["id"]
        assert [x["state"] for x in ok(b.get(read))["messages"]] == ["done", "done"]
        with db(True) as c:
            grant(c, doc, "user", uid, [])
        actual = ok(b.get(read))
        assert [x["state"] for x in actual["messages"]] == ["done", "restricted"]
        assert "Geheimes" not in str(actual) and doc["id"] not in str(actual)
        assert b.get("/api/chats/" + chat["id"]).status_code == 404


def test_directory_duplicate_names_exact_address_and_no_unintended_project_grant():
    with start() as admin:
        _, author = account(admin, "Mira")
        first, _ = account(admin, "Sven")
        second, other = account(admin, "Luca")
        with db(True) as c:
            c.run("UPDATE accounts SET name='Sven' WHERE id=?", second)
        lookup = "/api/recipients/search"
        choices = ok(author.post(lookup, json={"query": "Sven"}))
        assert {x["id"] for x in choices} == {first, second}
        assert all(x["ambiguous"] for x in choices)
        assert ok(author.post(lookup, json={"query": "luca@ex"})) == []
        target = ok(author.post(lookup, json={"query": " LUCA@example.test "}))
        assert [x["id"] for x in target] == [second] and "@" not in str(target)
        pr = project(author)
        doc = upload(author, "Notiz.txt", project=pr["id"])
        post = "/api/items/" + doc["id"] + "/share"
        action = recipient(second)
        review = ok(author.post(post + "/review", json=action))
        assert review["empty"] and review["active"] == 1 and review["readers"] == 0
        assert author.post(post, json={**action, "impact": review["version"]}).status_code == 409
        with db(True) as c:
            assert not c.one("SELECT 1 FROM grants WHERE object=?", doc["id"])
        assert other.get("/api/items/" + pr["id"]).status_code == 404
