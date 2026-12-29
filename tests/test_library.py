"""T05/07 – ACL-first library search, storage, revisions and bulk changes."""

from server.db import cleanup, db, now
from server.policy import grant, make, principal, require

from .helpers import account, ok, start

LIBRARY = "/api/items/library/"
FILES = LIBRARY + "files"


def upload(client, name, content="Muster", **data):
    return ok(client.post("/api/files", files={"file": (name, content.encode())}, data=data))


def catalog(client, **filters):
    return ok(client.get(FILES, params=filters))


def ref(doc):
    return {k: doc[k] for k in ("id", "rev", "updated")}


def test_library_finds_all_directories_beyond_500_and_counts_only_visible():
    with start() as admin:
        uid, client = account(admin, "Leni")
        other, _ = account(admin, "Sven")
        with db(True) as c:
            p, author = principal(c, uid), principal(c, other)
            hidden = make(c, author, "project", "Unerreichbar")
            group = make(c, author, "project", "Gemeinsam")
            grant(c, group, "user", uid, ["view"])
            meta = {
                "tags": ["Überprüfung", "Messen"],
                "folder": "Büro/Pläne",
                "size": 20,
                "hash": "1",
                "ext": "xlsx",
            }
            first = make(c, p, "file", "Straße.xlsx", meta)
            for i in range(520):
                make(c, p, "file", f"Seite {i:03}.txt", {"ext": "txt", "size": 1})
            c.run("UPDATE resources SET updated=1 WHERE id=?", first["id"])
            make(c, p, "file", "Geheim", meta, temp=True)
            make(c, author, "file", "Fremd.xlsx", {**meta, "folder": "Fremd"})
            invisible = make(c, author, "file", "Alt.xlsx", meta, project=hidden["id"])
            grant(c, invisible, "user", uid, ["view"])
            shared = make(
                c, author, "file", "Raum.pdf", {"size": 9, "hash": "2", "ext": "pdf"}, project=group["id"]
            )
        data = catalog(client)
        assert data["count"] == 522 and len(data["items"]) == 60 and data["bytes"] == 549
        assert data["types"] == ["pdf", "txt", "xlsx"]
        assert data["folders"] == [{"path": "Büro", "name": "Büro", "count": 1}]
        assert catalog(client, offset=521)["items"][0]["id"] == first["id"]
        assert catalog(client, q="strasse")["items"][0]["id"] == first["id"]
        assert catalog(client, q="ÜBERPRÜFUNG")["count"] == 1
        assert catalog(client, folder="Büro")["folders"] == [
            {"name": "Pläne", "path": "Büro/Pläne", "count": 1}
        ]
        assert catalog(client, folder="Büro/Pläne")["count"] == 1
        assert catalog(client, folder="Bü")["count"] == 0
        assert catalog(client, mode="duplicates")["count"] == 0
        assert catalog(client, mode="shared")["items"][0]["id"] == shared["id"]
        assert catalog(client, mode="mine")["count"] == 521
        assert catalog(client, project=hidden["id"])["count"] == 0
        assert catalog(client, sort="size", limit=1)["items"][0]["duplicates"] == 0
        assert catalog(client, sort="name", ext="txt", limit=1)["items"][0]["name"] == "Seite 000.txt"
        with db(True) as c:
            grant(c, group, "user", uid, [])
        assert catalog(client, project=group["id"])["count"] == 0
        assert client.get(FILES, params={"mode": "bad"}).status_code == 422


def test_organize_checks_every_version_and_grant_before_committing():
    with start() as admin:
        uid, client = account(admin, "Leni")
        other, second = account(admin, "Sven")
        first = upload(client, "Abrechnung.txt")
        shared = upload(second, "Lesen.txt")
        other_file = upload(second, "Privat.txt")
        with db(True) as c:
            grant(c, shared, "user", uid, ["view", "edit"])
        assert catalog(client, mode="duplicates")["count"] == 2
        data = catalog(client)
        assert data["bytes"] == data["stored"] == 12
        assert all(item["duplicates"] == 1 and item["stored"] == 6 for item in data["items"])
        body = {"files": [ref(first), ref(shared)], "action": "folder", "value": "A / B / ", "actor": uid}
        endpoint = LIBRARY + "organize"
        assert second.post(endpoint, json=body).status_code == 409
        assert (
            client.post(endpoint, json={**body, "files": [ref(first), ref(other_file)]}).status_code == 404
        )
        assert client.post(endpoint, json={**body, "files": [ref(first), ref(first)]}).status_code == 422
        with db(True) as c:
            grant(c, shared, "user", uid, ["view"])
        assert client.post(endpoint, json=body).status_code == 404
        assert catalog(client, folder="A")["count"] == 0
        with db(True) as c:
            grant(c, shared, "user", uid, ["edit"])
        assert ok(client.post(endpoint, json=body)) == {"count": 2}
        assert catalog(client, folder="A/B")["count"] == 2
        assert client.post(endpoint, json=body).status_code == 409
        for action, value in (("tag", "Jahresabschluss"), ("archive", True)):
            body.update(files=[ref(doc) for doc in catalog(client)["items"]], action=action, value=value)
            assert ok(client.post(endpoint, json=body)) == {"count": 2}
        assert catalog(client)["count"] == 0
        assert catalog(client, mode="archive", q="JAHRESABSCHLUSS")["count"] == 2
        assert catalog(second, mode="archive")["count"] == 1
        assert catalog(client, mode="duplicates")["count"] == 0
        with db() as c:
            assert require(c, principal(c, other), shared["id"])["rev"] == 1


def test_reading_times_personal_ephemeral_revocable_and_cleared_on_trash():
    with start() as admin:
        uid, client = account(admin, "Leni")
        other, second = account(admin, "Sven")
        doc = upload(client, "Angebot.txt")
        temporary = upload(client, "Temporär.txt", temporary="true")
        path = LIBRARY + "opened"
        body = {"id": doc["id"], "actor": uid}
        assert client.post(path, json={**body, "id": temporary["id"]}).status_code == 409
        assert second.post(path, json={**body, "actor": other}).status_code == 404
        assert second.post(path, json=body).status_code == 409
        with db(True) as c:
            grant(c, doc, "user", other, ["view"])
        ok(client.post(path, json=body))
        ok(client.post(path, json=body))
        assert catalog(client, mode="recent")["items"][0]["opened"]
        assert catalog(second)["items"][0]["opened"] is None
        ok(second.post(path, json={**body, "actor": other}))
        assert client.delete(path, params={"actor": other}).status_code == 409
        ok(client.delete(path, params={"actor": uid}))
        assert catalog(client, mode="recent")["count"] == 0
        assert catalog(second, mode="recent")["count"] == 1
        with db(True) as c:
            grant(c, doc, "user", other, [])
        assert catalog(second, mode="recent")["count"] == 0
        with db(True) as c:
            c.run("UPDATE library_visits SET opened=?", now() - 30 * 86400000)
            cleanup(c)
            assert c.one("SELECT count(*) n FROM library_visits")["n"] == 0
        ok(client.post(path, json=body))
        ok(client.delete("/api/items/" + doc["id"]))
        assert catalog(client, trash=True)["items"][0]["opened"] is None
        ok(client.patch("/api/items/" + doc["id"], json={"restore": True}))
        assert catalog(client, mode="recent")["count"] == 0
