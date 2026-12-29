"""Global search uses live, caller-scoped data including when the page becomes stale."""

from time import perf_counter

from server import workspace_search
from server.chat import message
from server.db import db, now
from server.policy import grant, make, resource

from .helpers import account, ok, start
from .test_documents import change
from .test_workspace_search import actor, search

EMPTY = {"items": [], "more": False}


def request(hit, q, **filters):
    return {"query": {"q": q, **filters}, **{k: hit[k] for k in ("kind", "id", "rev", "anchor")}}


def preview(client, body):
    return ok(client.post("/api/search/preview", json=body))


def test_file_preview_is_bound_to_actor_access_scope_anchor_and_current_revision():
    with start() as a:
        uid, b = account(a)
        body = "Messwert " * 47 + "Nordpfahl" + " Umlage" * 60
        f = ok(a.post("/api/files", files={"file": ("Lagerplan.txt", body)}))
        h = search(a, "Nordpfahl", area="content", ext=".TXT")["items"][0]
        target = request(h, "Nordpfahl")
        assert search(a, "Nordpfahl", area="name") == EMPTY
        assert search(a, "Lagerplan", area="content") == EMPTY
        assert search(a, "Nordpfahl", ext="pdf") == EMPTY
        assert search(b, "Lagerplan") == search(b, "Nordpfahl") == EMPTY
        assert preview(b, target) is None
        assert preview(b, {**target, "id": "unknown"}) is None
        assert search(a, "Lagerplan", sharing="private")["items"]
        with db(True) as c:
            grant(c, resource(c, f["id"]), "user", uid, ["view"])
        assert search(a, "Lagerplan", sharing="private") == EMPTY
        assert search(a, "Lagerplan", sharing="outgoing")["items"]
        title = search(b, "Lagerplan", sharing="incoming")["items"][0]
        assert title["snippet"] == "Lagerplan.txt" and not title["anchor"]
        assert search(b, "Nordpfahl") == EMPTY and preview(b, target) is None
        with db(True) as c:
            grant(c, resource(c, f["id"]), "user", uid, ["use"])
        assert search(b, "Nordpfahl", sharing="incoming")["items"] == [h]
        detail = preview(b, request(h, "Nordpfahl", actor=uid, kind="file"))
        assert detail["preview"][1] == "Nordpfahl" and len(detail["snippet"]) > len(h["snippet"]) + 250
        assert preview(b, {**target, "anchor": "unrelated"}) is None
        assert preview(b, request(h, "Nordpfahl", area="name")) is None
        assert preview(b, request(h, "Anderes")) is None
        assert preview(b, request(h, "Nordpfahl", sharing="private")) is None
        assert preview(b, request(h, "Nordpfahl", ext="xlsx")) is None
        for path, data in [
            ("search", {"q": "Nordpfahl", "actor": uid}),
            ("search/preview", request(h, "Nordpfahl", actor=uid)),
            ("search/options", {"actor": uid}),
        ]:
            res = a.post("/api/" + path, json=data)
            assert res.status_code == 409 and "Lagerplan" not in res.text
        ok(change(a, f, [{"target": h["anchor"], "value": "Neuer Nordpfahl"}]))
        assert preview(b, target) is None
        current = search(b, "Nordpfahl")["items"][0]
        assert current["rev"] == 2
        assert preview(b, request(current, "Nordpfahl"))["snippet"] == "Neuer Nordpfahl"
        with db(True) as c:
            grant(c, resource(c, f["id"]), "user", uid, [])
        assert preview(b, request(current, "Nordpfahl")) is None
        assert search(b, "Lagerplan") == search(b, "Nordpfahl") == EMPTY


def test_team_has_no_private_message_text_transient_data_or_internal_generation_payloads():
    with start() as a:
        uid, b = account(a)
        with db(True) as c:
            p = actor(a, c)
            project = make(c, p, "project", "Projekt Leuchtturm", {"isolated": True})
            grant(c, project, "user", uid, ["view", "use"])
            room = make(c, p, "chat", "Konferenz", {"team": True}, project=project["id"])
            private = make(c, p, "file", "Kontoblatt.txt")
            ref = {"kind": "file", "id": private["id"], "rev": 1, "name": private["name"]}
            temp = make(c, p, "chat", "Testflügel", temp=True)
            test = make(c, p, "chat", "Testflügel", {"assistantTest": "abcdef"})
            for obj in [test, temp]:
                message(c, obj["id"], None, "user", p, "Testflügel")
            message(c, room["id"], None, "user", p, "Teamprogramm ist fertig")
            for meta in [
                {"accountOnly": True},
                {"context": [{"kind": "memory"}]},
                {"context": [{"kind": "preferences"}]},
                {"files": [ref]},
            ]:
                message(c, room["id"], None, "assistant", p, "Kontoposten", meta=meta)
            for meta in [
                {"generated": ref},
                {"outputs": [ref]},
                {"generate": "docx"},
                {"proposal": "archived"},
                {"edit": True},
            ]:
                message(c, room["id"], None, "assistant", p, "Platzhalter-Daten", meta=meta)
            for state in ("restricted", "running", "waiting"):
                message(c, room["id"], None, "assistant", p, "Platzhalter-Daten", state=state)
        for client in (a, b):
            assert search(client, "Platzhalter-Daten") == EMPTY
            assert search(client, "Testflügel", archive=None) == EMPTY
            assert not ok(client.get("/api/search?q=Platzhalter"))
        assert search(a, "Kontoposten")["items"]
        assert search(b, "Kontoposten", limit=1) == EMPTY
        hit = search(b, "Teamprogramm", project=project["id"], sharing="incoming")["items"][0]
        assert hit["team"] and hit["projectName"] == project["name"]
        assert search(a, "Teamprogramm", sharing="outgoing")["items"] == [hit]
        assert preview(b, request(hit, "Teamprogramm"))["id"] == room["id"]
        assert ok(b.post("/api/search/options", json={}))["projects"] == [
            {"id": project["id"], "name": project["name"]}
        ]
        with db(True) as c:
            grant(c, project, "user", uid, [])
        assert not ok(b.post("/api/search/options", json={}))["projects"]
        assert preview(b, request(hit, "Teamprogramm")) is None
        assert search(b, "Teamprogramm", project=project["id"]) == EMPTY


def test_revoking_before_publication_removes_all_matches_and_continuation(monkeypatch):
    with start() as a:
        uid, b = account(a)
        with db(True) as c:
            p = actor(a, c)
            room = make(c, p, "chat", "Tagung")
            grant(c, room, "user", uid, ["view"])
            for i in range(10):
                message(c, room["id"], None, "user", p, f"Quartal {i}")
        publish = workspace_search.publish

        def revoke(p, s, items, bounds, **options):
            assert len(items) == 2
            with db(True) as c:
                grant(c, room, "user", uid, [])
            return publish(p, s, items, bounds, **options)

        monkeypatch.setattr(workspace_search, "publish", revoke)
        assert search(b, "Quartal", limit=1) == EMPTY


def test_equal_timestamps_many_rows_and_partial_archive_do_not_skip_or_duplicate_results():
    with start() as a:
        _, b = account(a)
        with db(True) as c:
            p = actor(a, c)
            for i in range(1200):
                room = make(c, p, "chat", f"Besprechung {i}", {"archive": i % 3 == 2})
                for k in range(3):
                    message(c, room["id"], None, "user", p, f"Tannenwald Abteilung {i} Teil {k + 1}")
            c.run("UPDATE resources SET updated=? WHERE kind='chat'", now())
        before = perf_counter()
        assert search(a, "„Tanne“", kind="chat", archive=None) == EMPTY
        print(f"No matches in 3600 messages: {(perf_counter() - before) * 1000:.1f} ms")
        assert search(b, "Tannenwald", kind="chat", archive=None) == EMPTY
        first = search(a, "Tannenwald", kind="chat", offset=3499, limit=100, archive=None)
        last = search(a, "Tannenwald", kind="chat", offset=3599, limit=100, archive=None)
        assert first["more"] and not last["more"]
        assert len({x["anchor"] for x in first["items"] + last["items"]}) == 101
        assert last["items"][0]["snippet"] == "Tannenwald Abteilung 1199 Teil 1"
        assert search(a, "Tannenwald", offset=2400) == EMPTY
        assert search(a, "Tannenwald", offset=1199, archive=True)["items"][0]["archived"]
        assert search(a, "Tannenwald", offset=1200, archive=True) == EMPTY
