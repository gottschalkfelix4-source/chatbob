"""T04, T05, T18 – windows must not change visibility or disclose private counts."""

from dataclasses import replace

from server import item_pages
from server.db import db, now
from server.policy import grant, listing, make, principal

from .helpers import account, ok, start


def test_owner_private_team_inherited_granted_timed_and_revoked():
    with start() as admin:
        uid, client = account(admin, "Tina")
        other, _ = account(admin, "Karl")
        with db(True) as c:
            p, author = principal(c, uid), principal(c, other)
            team = make(c, author, "project", "Gemeinsam")
            private = make(c, author, "project", "Privat")
            former = make(c, p, "project", "Archiv")
            grant(c, team, "group", "all", ["edit"])
            c.run("UPDATE resources SET deleted=? WHERE id=?", now(), former["id"])
            make(c, p, "chat", "Privat")
            make(c, p, "chat", "Ungültiges Team", {"team": True})
            make(c, p, "chat", "Temporär", temp=True)
            make(c, author, "chat", "Fremd")
            for kind in sorted(item_pages.LIVE):
                make(c, p, kind, "Alt")
                grant(c, make(c, author, kind, "Direkt"), "user", uid, ["view"])
                grant(c, make(c, author, kind, "Gruppe"), "group", "all", ["view"])
                expired = make(c, author, kind, "Abgelaufen")
                grant(c, expired, "user", uid, ["view"])
                c.run("UPDATE grants SET expires=? WHERE object=?", now() - 10, expired["id"])
                if kind in {"file", "collection", "chat"}:
                    lost = make(c, author, kind, "Verdeckt", project=private["id"])
                    grant(c, lost, "user", uid, ["view"])
                    make(c, author, kind, "Geteilt", project=team["id"])
                    if kind == "chat":
                        make(c, author, kind, "Team", {"team": True}, project=team["id"])
                    owned = make(c, p, kind, "Ehemalig")
                    c.run("UPDATE resources SET project=? WHERE id=?", former["id"], owned["id"])
            # A stable secondary order prevents duplicates even in one millisecond.
            c.run("UPDATE resources SET updated=1")
            for viewer in (p, replace(p, scope={}), replace(p, rights=p.rights - {"chat"})):
                for kind in item_pages.LIVE:
                    canonical = [x["id"] for x in listing(c, viewer, kind)]
                    ids = []
                    for i in range(len(canonical) + 1):
                        rows, total = item_pages.window(c, viewer, kind, None, False, 1, i)
                        assert len(canonical) == total
                        ids += [x["id"] for x in rows]
                    assert ids == canonical
        page = "/api/items?kind=chat&project=" + team["id"]
        assert ok(client.get(page))["count"] == 2
        with db(True) as c:
            grant(c, team, "group", "all", [])
        assert ok(client.get(page)) == {"items": [], "count": 0}
        assert ok(client.get("/api/items?kind=chat&project=" + private["id"]))["count"] == 0
        assert ok(client.get("/api/items?kind=chat&offset=" + "8" * 50))["items"] == []


def test_no_full_deserialization_and_trash_scope(monkeypatch):
    with start() as admin:
        uid, client = account(admin, "Tina")
        other, _ = account(admin, "Karl")
        with db(True) as c:
            p, author = principal(c, uid), principal(c, other)
            project = make(c, author, "project", "Geschlossen")
            for n in range(650):
                make(c, p, "chat", str(n))
            for person in (p, author):
                blind = make(c, person, "chat", "Verborgen")
                c.run(
                    "UPDATE resources SET deleted=?,project=? WHERE id=?",
                    now(),
                    project["id"] if person.id == uid else None,
                    blind["id"],
                )
            trash = make(c, p, "chat", "Eigen")
            c.run("UPDATE resources SET deleted=? WHERE id=?", now(), trash["id"])
        calls = []
        real = item_pages.unpack

        def hydrate(row):
            calls.append(row["id"])
            return real(row)

        monkeypatch.setattr(item_pages, "unpack", hydrate)
        data = ok(client.get("/api/items?kind=chat&limit=18&offset=621"))
        assert len(data["items"]) == len(calls) == 18
        assert data["count"] == 650
        assert ok(client.get("/api/items?kind=chat&limit=1000"))["count"] == 650
        assert len(ok(client.get("/api/items?kind=chat&limit=1000"))["items"]) == 500
        deleted = ok(client.get("/api/items?kind=chat&trash=1"))
        assert deleted["count"] == 1
        assert deleted["items"][0]["id"] == trash["id"]
        assert deleted["items"][0]["actions"] == ["restore"]
