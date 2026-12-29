"""All-or-nothing metadata operations and real offsets beyond 500."""

from server.db import db, now
from server.policy import make, principal, resource

from .helpers import account, ok, start


def entry(row):
    return {k: row[k] for k in ("id", "rev", "updated")}


def test_reversible_batch_requires_current_owned_chat_and_non_temporary_scope():
    a = start()
    uid, _ = account(a)
    self_id = ok(a.get("/api/boot"))["user"]["id"]
    with db(True) as c:
        p = principal(c, self_id)
        active = make(c, p, "chat", "Eigen")
        other = make(c, p, "chat", "Eigen 2")
        temp = make(c, p, "chat", "Temporär", temp=True)
        project = make(c, p, "project", "Test")
        team = make(c, p, "chat", "Gruppe", {"team": True}, project=project["id"])
        foreign = make(c, principal(c, uid), "chat", "Fremd")
    route = "/api/chat/organize"

    def action(*entries, operation="archive", **kw):
        return a.post(route, json={"items": list(entries), "operation": operation, **kw})

    for ref in (foreign, project, team, temp):
        assert action(entry(active), entry(ref)).status_code in (403, 404)
    assert action(entry(active), entry(other) | {"updated": 1}).status_code == 409
    assert action(entry(active), entry(active)).status_code == 422
    assert action(entry(active), operation="delete").status_code == 422
    assert action(entry(active), operation="section", section="x" * 121).status_code == 422
    assert action(entry(active), project=project["id"]).status_code == 422
    with db() as c:
        assert resource(c, active["id"])["meta"] == active["meta"]
    assert ok(action(entry(active), entry(other))) == {"changed": 2}
    assert action(entry(active)).status_code == 409
    with db() as c:
        rows = [resource(c, obj["id"]) for obj in [active, other]]
        assert all(r["meta"]["archive"] for r in rows)
    assert ok(action(*(entry(r) for r in rows), operation="restore")) == {"changed": 2}


def test_pinned_chat_is_first_across_windows():
    a = start()
    uid = ok(a.get("/api/boot"))["user"]["id"]
    with db(True) as c:
        p = principal(c, uid)
        first = make(c, p, "chat", "Erster", {"pinned": True})
        c.run("UPDATE resources SET updated=? WHERE id=?", now() - 1000, first["id"])
        for n in range(501):
            make(c, p, "chat", str(n))
    path = "/api/items?kind=chat&limit=500"
    one = ok(a.get(path + "&pinned=true"))
    two = ok(a.get(path + "&pinned=true&offset=500"))
    assert one["items"][0]["id"] == first["id"]
    assert one["count"] == 502 == two["count"]
    assert len({r["id"] for r in one["items"] + two["items"]}) == 502
    assert first["id"] not in [r["id"] for r in ok(a.get(path))["items"]]
