"""Knowledge collection permissions, versioned lexical and optional vector retrieval."""

import json

import pytest
from fastapi import HTTPException, Request

from server import knowledge, network
from server.db import db, decode, encode
from server.knowledge_index import sections
from server.policy import grant, resource

from .helpers import PASS, account, client, ok, start
from .test_chat import finish, question
from .test_documents import change
from .test_research_gateway import local_gateway, provision

BASE = "/api/knowledge/"
QUERY = BASE + "query"
BUILD = BASE + "rebuild"


@pytest.fixture(autouse=True)
def local_only(monkeypatch):
    resolver = network.resolve

    async def resolve(url, internal=False):
        assert internal and url.startswith("http://127.0.0.1:")
        return await resolver(url, internal)

    monkeypatch.setattr(network, "resolve", resolve)


def file(a, name="Pläne.md", text="# Planung\n## Geräte\nDas Büro hat sieben Computer."):
    return ok(a.post("/api/files", files={"file": (name, text.encode())}))


def collection(a, *files, **opts):
    return ok(
        a.post(
            "/api/items",
            json={
                "kind": "collection",
                "name": "Archiv",
                "meta": {"files": [{"id": f["id"], "rev": f["rev"]} for f in files]},
                **opts,
            },
        )
    )


def base(col, **kw):
    return {"collection": col["id"], "collectionRev": col["rev"], **kw}


def status(a, col):
    return ok(a.get(BASE + "collections/" + col["id"]))


def configure(a, g, unit=0.02):
    co, m = provision(a, g)
    for name in ("embedding", "rerank"):
        ok(
            a.put(
                "/api/services/" + name,
                json={"connection": co, "model": "synthetic-" + name, "unitPrice": unit},
            )
        )
    return co, m


def targets(a):
    return ok(a.get("/api/catalog"))["services"]


def approve(a, body, op="query"):
    preview = ok(a.post(BASE + "preview/" + op, json=body))
    return {**body, "approval": preview["approval"], "consent": True}, preview


def test_filter_and_latest_confirmed_revision_with_explicit_history_and_index_removal():
    a = start()
    first = file(a)
    other = file(a, "Preis.csv", "Ort;Preis\nLeipzig;48,20\nBonn;97,40")
    col = collection(a, first, other)
    assert all(f["lexical"]["state"] == "missing" for f in status(a, col)["items"])
    ok(a.post(BUILD, json=base(col)))
    assert all(f["lexical"]["state"] == "ready" for f in status(a, col)["items"])
    hit = ok(a.post(QUERY, json=base(col, query="Computer")))[0]
    assert hit["anchor"] == "L3" and hit["section"] == "Planung / Geräte"
    row = ok(a.post(QUERY, json=base(col, query="Leipzig Preis")))[0]
    assert row["anchor"] == "Daten!B2" and all(x in row["section"] for x in ("Preis", "Leipzig"))
    selected = base(col, files=[{"id": first["id"]}], query="Leipzig")
    assert ok(a.post(QUERY, json=selected)) == []
    ok(change(a, first, [{"target": "text", "value": "# Zukunft\nBericht zur Nordstrecke."}]))
    item = status(a, col)["items"][0]
    assert item["rev"] == 2 and item["pinned"] == 1 and item["lexical"]["state"] == "historical"
    assert not ok(a.post(QUERY, json=base(col, query="Computer")))
    old = ok(a.post(QUERY, json=base(col, query="Computer", files=[{"id": first["id"], "rev": 1}])))[0]
    assert old["historical"] and old["rev"] == 1 and old["current"] == 2
    assert ok(a.post(QUERY, json=base(col, query="Nordstrecke")))[0]["rev"] == 2
    ok(a.post(BUILD, json=base(col)))
    ok(a.delete(BASE + "index/" + first["id"]))
    assert status(a, col)["items"][0]["lexical"]["state"] == "missing"
    with db(True) as c:
        c.run("DELETE FROM resources WHERE id=?", other["id"])
        assert not c.one("SELECT 1 FROM knowledge_index")


def test_partial_authorization_current_collection_context_and_revocation():
    with local_gateway() as g, start() as a:
        uid, b = account(a)
        _, mid = provision(a, g, users=[uid])
        allowed = file(a, "Freigegeben.md", "# Werkstatt\n## Kosten\nAltes Angebot")
        hidden = file(a, "Vertraulich649.txt", "Geheime Aussage 778")
        col = collection(a, allowed, hidden)
        ok(change(a, allowed, [{"target": "text", "value": "# Werkstatt\n## Kosten\nAktuelles Angebot"}]))
        with db(True) as c:
            for obj in (allowed, col):
                grant(c, resource(c, obj["id"]), "user", uid, ["use"])
        ok(a.post(BUILD, json=base(col)))
        with b:
            data = status(b, col)
            assert len(data["items"]) == 1 and data["items"][0]["scope"] == "shared"
            assert data["items"][0]["lexical"]["state"] == "missing"
            assert hidden["name"] not in str(data) and hidden["id"] not in str(data)
            assert not ok(b.post(QUERY, json=base(col, query="778")))
            ok(b.post(BUILD, json=base(col)))
            assert status(b, col)["items"][0]["lexical"]["state"] == "ready"
            q = question(mid, "Welches Angebot?", collection=col["id"])
            plan = ok(b.post("/api/plan", json=q))
            assert hidden["id"] not in str(plan) and not g.calls
            sent = ok(b.post("/api/send", json={**q, "approval": plan["approval"]}))
            assert finish(b, sent)[0]["state"] == "done"
            payload = json.dumps(g.calls[0]["data"], ensure_ascii=False)
            assert "Aktuelles Angebot" in payload and "Werkstatt / Kosten" in payload
            assert not any(t in payload for t in (hidden["name"], "Geheime Aussage", "Altes Angebot"))
            with db(True) as c:
                grant(c, resource(c, allowed["id"]), "user", uid, [])
            assert not status(b, col)["items"]
            assert b.post(QUERY, json=base(col, query="Angebot")).status_code == 422
            assert b.post("/api/plan", json=q).status_code == 422
            assert len(g.calls) == 1


def test_long_text_boundaries_and_word_table_context():
    anchors = [
        {"anchor": "P1", "text": "Abteilung", "style": "Heading 1"},
        {"anchor": "P2", "text": "Plan", "style": "Überschrift 2"},
        {"anchor": "P3", "text": "Erläuterung. " * 420 + "Relevanter Marker"},
        {"anchor": "T1.R1C1.P1", "text": "Bundesland"},
        {"anchor": "T1.R1C2.P1", "text": "Anteil"},
        {"anchor": "T1.R2C1.P1", "text": "Bremen"},
        {"anchor": "T1.R2C2.P1", "text": "15 Prozent"},
    ]
    parts = list(sections(anchors))
    target = next(p for p in parts if "Marker" in p["text"])
    assert target["section"] == "Abteilung / Plan" and target["segment"] > 2
    assert max(len(p["text"]) for p in parts) <= 1200
    assert all(x in parts[-1]["section"] for x in ("Abteilung", "Plan", "Bremen", "Anteil"))


def test_built_vectors_reused_and_service_change_forces_review_before_disclosure():
    with local_gateway() as g, start() as a:
        co, _ = configure(a, g)
        f = file(a, "Bericht.txt", "Bericht zu Gebäuden\nEintrag Computer")
        col = collection(a, f)
        options = base(col, semantic=True, targets=targets(a))
        assert a.post(BUILD, json={**options, "consent": True}).status_code == 428
        payload, plan = approve(a, options, "rebuild")
        assert plan["cost"] == 0.02 and plan["targets"][0]["pieces"] == 2 and not g.calls
        ok(a.post(BUILD, json=payload))
        assert len(g.calls) == 1 and len(g.calls[0]["data"]["input"]) == 2
        assert status(a, col)["items"][0]["semantic"]["state"] == "ready"
        q = {**options, "query": "Bericht", "rerank": True}
        payload, preview = approve(a, q)
        assert not preview["targets"][0]["pieces"] and preview["targets"][1]["pieces"] == 2
        assert preview["cost"] == 0.04
        assert a.post(QUERY, json={**payload, "query": "Other"}).status_code == 428
        assert a.post(QUERY, json={**payload, "consent": False}).status_code == 428
        assert len(g.calls) == 1
        hits = ok(a.post(QUERY, json=payload))
        assert hits[0]["anchor"] == "L1" and hits[0]["rank"] == 1
        assert g.calls[-2]["data"]["input"] == ["Bericht"]
        assert [x["path"] for x in g.calls] == ["/v1/embeddings", "/v1/embeddings", "/v1/rerank"]
        with db() as c:
            rows = c.all("SELECT * FROM usage WHERE model LIKE 'knowledge-%'")
            assert len(rows) == 3 and all(not decode(x["counters"]).get("_held") for x in rows)
            assert all(decode(x["counters"])["cost"] == 0.02 for x in rows)
        ok(a.put("/api/services/embedding", json={"connection": co, "model": "new", "unitPrice": 0.1}))
        assert status(a, col)["items"][0]["semantic"]["state"] == "stale"
        assert a.post(QUERY, json=payload).status_code == 409
        fresh, new = approve(a, {**q, "targets": targets(a)})
        assert new["targets"][0]["pieces"] == 2
        assert a.post(QUERY, json={**fresh, "approval": payload["approval"]}).status_code == 428
        assert len(g.calls) == 3
        ok(a.post(BUILD, json=approve(a, {**options, "targets": targets(a)}, "rebuild")[0]))
        assert g.calls[-1]["data"]["model"] == "new"
        assert status(a, col)["items"][0]["semantic"]["state"] == "ready"


@pytest.mark.parametrize("event", ["service", "grant", "local", "cancel"])
def test_handoff_rechecks_rights_and_releases_unsent_usage(monkeypatch, event):
    with local_gateway() as g, start() as a:
        co, _ = configure(a, g)
        uid, b = account(a)
        f = file(a)
        col = collection(a, f)
        with db(True) as c:
            c.run("UPDATE resources SET meta=json_set(meta,'$.forwarding',1) WHERE id=?", co)
            for ref in (f, col):
                grant(c, resource(c, ref["id"]), "user", uid, ["use"])
        q = base(col, semantic=True, targets=targets(b), query="Geräte")
        payload, _ = approve(b, q)

        async def double(cfg, key, url, guard, **kwargs):
            with db(True) as c:
                if event == "grant":
                    grant(c, resource(c, f["id"]), "user", uid, [])
                elif event == "service":
                    sv = c.setting("services")
                    sv["embedding"]["model"] = "changed"
                    c.set("services", sv)
                elif event == "local":
                    c.run("UPDATE resources SET local=1 WHERE id=?", f["id"])
                else:
                    raise HTTPException(409, "Abgebrochen")
            guard()
            raise AssertionError("Unexpected authorization")

        monkeypatch.setattr(knowledge, "get_json", double)
        assert b.post(QUERY, json=payload).status_code in (403, 409, 422)
        assert not g.calls
        with db() as c:
            assert not c.one("SELECT 1 FROM usage WHERE model LIKE 'knowledge-%'")


@pytest.mark.parametrize("price", [None, 0.3])
def test_external_hard_budget_rejects_unknown_and_excess_cost_before_dns(price):
    with local_gateway() as g, start() as a:
        configure(a, g, price)
        uid, b = account(a)
        f = file(b)
        col = collection(b, f)
        ok(a.patch("/api/admin/accounts/" + uid, json={"limits": {"cost": 0.1}}))
        q = base(col, semantic=True, targets=targets(b), query="Geräte")
        assert b.post(BASE + "preview/query", json=q).status_code == 429
        assert not g.calls


def test_disconnect_stops_after_first_batch_and_keeps_old_index(monkeypatch):
    with local_gateway() as g, start() as a:
        configure(a, g)
        f = file(a, text="\n".join(f"Zeile {i}" for i in range(40)))
        col = collection(a, f)
        payload, plan = approve(a, base(col, semantic=True, targets=targets(a)), "rebuild")
        assert plan["targets"][0]["calls"] == 3
        sent = []

        async def offline(request):
            return bool(sent) and request.url.path == BUILD

        async def double(cfg, key, url, guard, **kwargs):
            guard()
            sent.append(url)
            return {
                "data": [
                    {"index": i, "embedding": [1.0, 0.0]} for i, _ in enumerate(kwargs["json"]["input"])
                ]
            }

        monkeypatch.setattr(Request, "is_disconnected", offline)
        monkeypatch.setattr(knowledge, "get_json", double)
        assert a.post(BUILD, json=payload).status_code == 499
        assert len(sent) == 1
        with db() as c:
            assert not c.one("SELECT 1 FROM knowledge_index")
            rows = c.all("SELECT counters FROM usage WHERE model LIKE 'knowledge-%'")
            assert len(rows) == 1 and "_held" not in decode(rows[0]["counters"])


def test_bad_service_payloads_fail_closed_without_installing_index(monkeypatch):
    with local_gateway() as g, start() as a:
        configure(a, g)
        f = file(a, text="Eins\nZwei")
        col = collection(a, f)
        payload, _ = approve(a, base(col, semantic=True, targets=targets(a)), "rebuild")
        response = {}

        async def double(cfg, key, url, guard, **kwargs):
            guard()
            return response

        monkeypatch.setattr(knowledge, "get_json", double)
        for records in (
            [{"index": 0, "embedding": [1, 2]}] * 2,
            [{"index": 0, "embedding": [1]}, {"index": 1, "embedding": [2, 1]}],
            [{"index": 0, "embedding": [1, "text"]}, {"index": 1, "embedding": [2, 1]}],
            [{"index": 0, "embedding": [0.0, 0.0]}, {"index": 1, "embedding": [2, 1]}],
            [{"index": 0, "embedding": [1, float("nan")]}, {"index": 1, "embedding": [2, 1]}],
        ):
            response = {"data": records}
            assert a.post(BUILD, json=payload).status_code == 502
        response = {
            "results": [{"index": 0, "relevance_score": 1.0}, {"index": 1, "relevance_score": "bad"}]
        }
        q, _ = approve(a, base(col, query="Eins", rerank=True, targets=targets(a)))
        assert a.post(QUERY, json=q).status_code == 502
        with db() as c:
            assert not c.one("SELECT 1 FROM knowledge_index")
            assert not c.one("SELECT 1 FROM usage WHERE json_extract(counters,'$._held')=1")


def test_approval_session_and_same_revision_ocr_invalidation():
    with local_gateway() as g, start() as a:
        configure(a, g)
        f = file(a, text="Eins")
        col = collection(a, f)
        ok(a.post(BUILD, json=base(col)))
        q = base(col, query="Eins", semantic=True, targets=targets(a))
        payload, _ = approve(a, q)
        b = client()
        ok(b.post("/api/login", json={"email": "admin@example.test", "password": PASS}))
        assert b.post(QUERY, json=payload).status_code == 428
        assert a.post(QUERY, json={**payload, "files": []}).status_code == 422
        with db(True) as c:
            c.run(
                "UPDATE versions SET anchors=? WHERE object=?",
                encode([{"anchor": "PDF1", "text": "Neu", "ocr": True}]),
                f["id"],
            )
        assert a.post(QUERY, json=payload).status_code == 428
        assert status(a, col)["items"][0]["lexical"]["state"] == "historical"
        assert not ok(a.post(QUERY, json=base(col, query="Eins")))
        assert ok(a.post(QUERY, json=base(col, query="Neu")))[0]["ocr"]
        assert not g.calls


def test_price_ceiling_applies_to_sum_of_services_on_one_connection():
    with local_gateway() as g, start() as a:
        co, _ = configure(a, g, 0.06)
        f = file(a)
        with db(True) as c:
            c.run("UPDATE resources SET meta=json_set(meta,'$.limits.cost',0.10) WHERE id=?", co)
        col = collection(a, f)
        q = base(col, query="Geräte", semantic=True, rerank=True, targets=targets(a))
        assert a.post(BASE + "preview/query", json=q).status_code == 429
        assert not g.calls
