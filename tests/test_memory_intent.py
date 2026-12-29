from server import memory
from server.db import db
from server.policy import make, principal

from .helpers import account, ok, start


def intent(client, text, **opts):
    return client.post("/api/memory/intent", json={"text": text, **opts})


def test_t17_explicit_requests_do_not_save_or_replace():
    with start() as a:
        ok(a.patch("/api/profile", json={"memoryMode": "explicit"}))
        plan = ok(intent(a, "Merk dir, dass ich Beträge in Euro sehen möchte"))
        assert plan["text"] == "Beträge in Euro" and not ok(a.get("/api/memory"))
        old = ok(a.put("/api/memory/new", json={"text": plan["text"]}))
        path = "/api/memory/" + old["id"]
        assert ok(intent(a, "Merke dir: Beträge in Euro"))["matches"][0]["duplicate"]
        change = ok(intent(a, "Bitte ändere meine Währung von Euro auf CHF"))
        assert not change["choose"] and change["text"] == "Beträge in Schweizer Franken"
        assert not ok(intent(a, "Ändere meine Währung von USD auf EUR"))["matches"]
        assert ok(a.get("/api/memory"))[0]["text"] == old["text"]
        assert a.put("/api/memory/new", json={"text": change["text"]}).status_code == 409
        saved = ok(a.put(path, json={"base": old["updated"], "text": change["text"]}))
        assert a.put(path, json={"base": old["updated"], "text": "Beträge in Dollar"}).status_code == 409
        forget = ok(intent(a, "Vergiss meine bevorzugte Währung"))
        assert forget["matches"][0]["text"] == saved["text"]
        impact = ok(a.get(path + "/impact"))
        ok(a.delete(path, params={"base": saved["updated"], "impact": impact["version"]}))
        assert not ok(a.get("/api/memory"))


def test_t17_ambiguous_intent_and_source_scope():
    a = start()
    uid, b = account(a)
    for client in (a, b):
        ok(client.patch("/api/profile", json={"memoryMode": "explicit"}))
    ok(b.put("/api/memory/new", json={"text": "Ich bevorzuge kurze Antworten."}))
    assert not ok(intent(a, "Vergiss meinen bevorzugten Stil"))["matches"]
    assert ok(intent(b, "Vergiss meinen bevorzugten Stil"))["matches"]
    assert ok(intent(b, "Ändere das"))["choose"]
    assert intent(b, "Vergiss nicht die Tabelle").status_code == 422
    assert intent(b, "Merk dir: API-Key = Beispielwert").status_code == 422
    assert not memory.preference_key("Merk dir: Ich bevorzuge kurze Antworten.")
    with db(True) as c:
        p = principal(c, uid)
        project = make(c, p, "project", "Projekt")
        temp = make(c, p, "chat", "Nur einmal", temp=True)
        scoped = make(c, p, "chat", "Kontext", project=project["id"])
    for src in (temp, scoped):
        assert intent(b, "Ändere das", source=src["id"]).status_code == 403
    ok(b.patch("/api/profile", json={"memoryMode": "off"}))
    assert intent(b, "Merke dir: kurzer Stil").status_code == 409
    assert len(ok(b.get("/api/memory"))) == 1
