from datetime import datetime

import pytest

from server.chat import message
from server.db import db
from server.policy import grant, make, principal, resource
from server.workspace_search import excerpt, terms

from .gateway import gateway
from .helpers import account, ok, provider, start


def search(client, q="", **filters):
    return ok(client.post("/api/search", json={"q": q, **filters}))


def actor(a, c):
    return principal(c, ok(a.get("/api/boot"))["user"]["id"])


@pytest.mark.parametrize(
    ("text", "query", "expected"),
    [
        ("Die Straße ist kurz", '"strasse" kurz', "Straße"),
        ("Übergrößen im Maßstab 1:10", "massstab", "Maßstab"),
        ("buntes Kleid", "„bunt“", None),
        ("rot-blau, Bäume", '"rot" Baum', None),
        ("rot-blau, Bäume", '"rot" Bäume', "rot"),
        ("eins   zwei\ndrei", '"eins zwei"', "eins zwei"),
        ("C++ und .*[0-9]", '".*[0-9]"', ".*[0-9]"),
        ("große Frage 👀 am Cafe\u0301", '"CAFÉ"', "Café"),
    ],
)
def test_literal_folded_terms_in_original(text, query, expected):
    preview = excerpt(text, terms(query))
    assert (preview[1] if preview else None) == expected


def test_search_uses_visible_matched_message_and_model_not_unrelated_messages():
    with gateway(0.002) as gw, start() as a:
        uid, b = account(a)
        url = f"http://127.0.0.1:{gw.server_port}/v1"
        _, available = provider(a, url, users=[uid])
        _, hidden = provider(a, url, name="Privat")
        with db(True) as c:
            p = actor(a, c)
            obj = make(c, p, "chat", "Polarlicht")
            grant(c, obj, "user", uid, ["view"])
            root = message(c, obj["id"], None, "user", p, "Polarlicht ist schön.")
            answer = message(c, obj["id"], root, "assistant", p, "Polarlicht im März", available)
            message(c, obj["id"], root, "assistant", p, "Abweichung", hidden)
            file = make(c, p, "file", "Intern")
            message(
                c,
                obj["id"],
                root,
                "assistant",
                p,
                "Sperrvermerk",
                available,
                {"files": [{"id": file["id"]}]},
            )
        assert [x["anchor"] for x in search(b, "Polarlicht", shared=True)["items"]] == [answer, root]
        assert [x["anchor"] for x in search(b, model=available)["items"]] == [answer]
        assert not search(b, "Abweichung", model=available)["items"]
        assert not search(b, "Sperrvermerk")["items"]
        assert not search(b, model=hidden)["items"]
        assert len(search(a, "Abweichung", model=hidden)["items"]) == 1
        with db(True) as c:
            grant(c, obj, "user", uid, [])
        assert not search(b, "Polarlicht")["items"]
        assert gw.calls == 0


def test_search_temporary_archive_media_project_pagination_and_versioned_file():
    with start() as a:
        uid, b = account(a)
        with db(True) as c:
            p = actor(a, c)
            pr = make(
                c, p, "project", "Bauplan", {"description": "Plangebiet Nord", "tags": ["rot", "alt"]}
            )
            make(c, p, "file", "Zeichnung", {"type": "image"}, project=pr["id"])
            make(c, p, "file", "Zeichnung", {"type": "audio", "archive": True})
            make(c, p, "file", "Zeichnung", {"type": "video"}, temp=True)
            make(c, p, "chat", "Zeichnung", {"assistantTest": True})
            grant(c, pr, "user", uid, ["view"])
            convo = make(c, p, "chat", "Verzeichnis")
            ids = [message(c, convo["id"], None, "user", p, f"Kapitel {i}") for i in range(41)]
        assert len(search(a, "Zeichnung")["items"]) == 1
        assert search(a, "Zeichnung", kind="media", archive=True)["items"][0]["media"]
        assert not search(b, "Zeichnung", kind="media", archive=True)["items"]
        assert search(b, "Zeichnung", kind="media", project=pr["id"])["items"][0]["media"]
        assert search(a, "Nord", kind="project")["items"][0]["id"] == pr["id"]
        assert search(b, "rot alt", kind="project")["items"][0]["id"] == pr["id"]
        first = search(a, "Kapitel", limit=19)
        second = search(a, "Kapitel", limit=22, offset=19)
        assert first["more"] and not second["more"]
        assert [x["anchor"] for x in first["items"] + second["items"]] == ids[::-1]
        assert len(ok(a.get("/api/search?q=Kapitel"))) == 1

        f = ok(a.post("/api/files", files={"file": ("Fracht.txt", "Sonderrahmen Lieferung")}))
        hit = search(a, "Lieferung Sonderrahmen")["items"][0]
        assert hit["anchor"] and hit["rev"] == f["rev"]
        with db(True) as c:
            grant(c, resource(c, f["id"]), "user", uid, ["view"])
        assert not search(b, "Sonderrahmen")["items"]
        with db(True) as c:
            grant(c, resource(c, f["id"]), "user", uid, ["use"])
        assert search(b, "Sonderrahmen")["items"]
        with db(True) as c:
            grant(c, resource(c, f["id"]), "user", uid, [])
        assert not search(b, "Sonderrahmen")["items"]


@pytest.mark.parametrize(
    ("day", "start_time", "end_time"),
    [
        ("2026-03-29", "2026-03-28T23:00:00+00:00", "2026-03-29T22:00:00+00:00"),
        ("2026-10-25", "2026-10-24T22:00:00+00:00", "2026-10-25T23:00:00+00:00"),
    ],
)
def test_search_inclusive_calendar_day_has_local_summer_time_edges(day, start_time, end_time):
    with start() as a:
        start_ms, end_ms = (
            round(datetime.fromisoformat(x).timestamp() * 1000) for x in [start_time, end_time]
        )
        with db(True) as c:
            p = actor(a, c)
            for i, at in enumerate([start_ms - 1, start_ms, end_ms - 1, end_ms]):
                obj = make(c, p, "chat", f"Kalender {i}")
                c.run("UPDATE resources SET updated=? WHERE id=?", at, obj["id"])
        args = {"since": day, "until": day, "zone": "Europe/Berlin"}
        assert [r["name"] for r in search(a, "Kalender", **args)["items"]] == ["Kalender 2", "Kalender 1"]
        assert a.post("/api/search", json={"since": day, "until": "2025-01-01"}).status_code == 422
        assert a.post("/api/search", json={"since": day, "zone": "unbekannt"}).status_code == 422
        assert a.post("/api/search", json={"q": "A " * 25}).status_code == 422
        assert a.post("/api/search", json={"q": "a" * 251}).status_code == 422
