"""T24 and defensive contract tests for the one-shot tool workflow."""

import json
import time
from concurrent.futures import ThreadPoolExecutor

import pytest

from server import network
from server.db import db

from .helpers import account, ok, start
from .test_chat import finish, question
from .test_research_gateway import local_gateway, output_schema, provision, tool


@pytest.fixture(autouse=True)
def loopback_only(monkeypatch):
    resolver = network.resolve

    async def resolve(url, internal=False):
        assert internal and url.startswith("http://127.0.0.1:")
        return await resolver(url, internal)

    monkeypatch.setattr(network, "resolve", resolve)


def create(a, co, **kwargs):
    return ok(a.put("/api/tools/new", json=tool(co, **kwargs)))


def base(t):
    return "/api/tools/" + t["id"]


def headers(t):
    return {"rev": t["rev"], "connectionRev": t["connectionRev"]}


def credential(a, t, s):
    return ok(a.put(base(t) + "/credential", json={**headers(t), "key": s}))


def prepare(a, t, args=None, remember=False, approve=True, **values):
    proposal = {**headers(t), "args": args if args is not None else {"query": "Planung"}, **values}
    preview = ok(a.post(base(t) + "/preview", json=proposal))
    path = "/api/tool-actions/" + preview["id"]
    payload = {**proposal, "token": preview["token"], "remember": remember}
    if approve:
        ok(a.post(path + "/approve", json=payload))
    return path, payload, preview


def run(a, t, **opts):
    path, payload, _ = prepare(a, t, **opts)
    return ok(a.post(path + "/execute", json=payload))


def test_T24_changed_recipient_and_parameters_invalidate_approval():
    with local_gateway() as g, start() as a:
        co, _ = provision(a, g)
        spec = {
            "type": "object",
            "properties": {"to": {"type": "string"}, "content": {"type": "string"}},
            "required": ["to", "content"],
        }
        t = create(
            a,
            co,
            source="email",
            auth="personal",
            method="POST",
            path="/draft",
            risk="draft",
            recipient="to",
            input=spec,
            price=0.15,
            consequence="Erstellt einen Entwurf.",
        )
        credential(a, t, "PersonalDraftFixture")
        approved = {"to": "ada@example.test", "content": "Terminplan"}
        for change in ({"to": "other@example.test"}, {"content": "Neue Daten"}):
            path, payload, preview = prepare(a, t, approved)
            assert preview["recipient"] == approved["to"] and preview["args"] == approved
            assert preview["price"] == 0.15 and not preview["canRemember"]
            assert (
                a.post(path + "/execute", json={**payload, "args": {**approved, **change}}).status_code
                == 409
            )
            assert a.post(path + "/execute", json=payload).status_code == 409
        path, payload, _ = prepare(a, t, approved, approve=False)
        assert a.post(path + "/execute", json=payload).status_code == 409
        assert ok(a.post(path + "/reject"))["state"] == "rejected"
        assert a.post(path + "/approve", json=payload).status_code == 409
        path, payload, _ = prepare(a, t, approved)
        assert ok(a.post(path + "/cancel"))["state"] == "cancelled"
        assert a.post(path + "/execute", json=payload).status_code == 409
        assert not g.calls
        path, payload, _ = prepare(a, t, approved)
        result = ok(a.post(path + "/execute", json=payload))
        assert result["state"] == "done" and result["sent"]
        assert a.post(path + "/execute", json=payload).status_code == 409
        assert len(g.calls) == 1 and g.calls[0]["data"] == approved
        assert g.calls[0]["auth"] == "Bearer PersonalDraftFixture"
        assert "PersonalDraftFixture" not in a.get("/api/tool-actions").text
        with db() as c:
            assert not c.one("SELECT 1 FROM vault WHERE instr(secret,'PersonalDraftFixture')>0")
            assert not c.one("SELECT 1 FROM approvals WHERE instr(payload,'Terminplan')>0")


def test_read_rules_are_narrow_revocable_and_sessions_are_separate():
    with local_gateway() as g, start() as a:
        co, _ = provision(a, g)
        t = create(a, co)
        assert run(a, t, remember=True)["state"] == "done"
        path, payload, preview = prepare(a, t, approve=False)
        assert preview["canRemember"] and preview["rule"]
        assert not prepare(a, t, {"query": "Etwas anderes"}, approve=False)[2]["rule"]
        assert not prepare(a, t, temporary=True, approve=False)[2]["canRemember"]
        ok(a.delete(base(t) + "/rule"))
        assert a.post(path + "/approve", json=payload).status_code == 409
        assert len(g.calls) == 1
        path, payload, _ = prepare(a, t)
        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(lambda _: a.post(path + "/execute", json=payload), range(2)))
        assert sorted(x.status_code for x in responses) == [200, 409]
        assert len(g.calls) == 2
        assert all(x["auth"] == "Bearer SyntheticFixtureOnly" for x in g.calls)
        assert g.calls[-1]["query"] == {"query": ["Planung"]}


def test_unknown_write_is_not_retried_and_history_is_sanitized():
    with local_gateway() as g, start() as a:
        co, _ = provision(a, g)
        t = create(a, co, method="POST", path="/uncertain", risk="write")
        path, payload, _ = prepare(a, t)
        result = ok(a.post(path + "/execute", json=payload))
        assert result["state"] == "unknown"
        assert a.post(path + "/execute", json=payload).status_code == 409
        history = ok(a.get("/api/tool-actions"))
        assert history[0]["state"] == "unknown"
        assert "SYNTHETIC_DIAGNOSTIC" not in str(history)
        assert len(g.calls) == 1


def test_safe_schema_routes_and_output_boundaries():
    with local_gateway() as g, start() as a:
        co, _ = provision(a, g)
        for override in [
            {
                "input": {
                    "type": "object",
                    "properties": {"unsafe": {"$ref": "https://unsafe.example/schema"}},
                }
            },
            {"output": {"pattern": "."}},
            {"path": "//other.example/"},
            {"path": "../other"},
            {"method": "POST", "risk": "read"},
            {"source": "calendar", "auth": "service"},
            {"path": "/{id}/lookup"},
        ]:
            assert a.put("/api/tools/new", json=tool(co, **override)).status_code == 422
        t = create(a, co)
        for args in ({"query": 7}, {"query": "x", "extra": False}, {"query": "x" * 100}, {}):
            assert a.post(base(t) + "/preview", json={**headers(t), "args": args}).status_code == 422
        assert not g.calls
        for path in ("/oversize", "/invalid", "/echo", "/redirect"):
            t = create(a, co, path=path, maxKB=1)
            outcome = run(a, t)
            assert outcome["state"] == "failed" and "result" not in outcome
            assert "SyntheticFixtureOnly" not in str(outcome)
        assert [x["path"] for x in g.calls] == ["/oversize", "/invalid", "/echo", "/redirect"]


def test_openapi_import_stays_on_configured_server_and_options_runs_no_tool():
    with local_gateway() as g, start() as a:
        co, _ = provision(a, g)
        doc = {
            "openapi": "3.1.1",
            "servers": [{"url": "https://other.example/"}],
            "paths": {
                "/lookup": {
                    "get": {
                        "operationId": "lookup",
                        "summary": "Archivsuche",
                        "parameters": [
                            {"in": "query", "name": "query", "required": True, "schema": {"type": "string"}}
                        ],
                        "responses": {
                            "200": {"content": {"application/json": {"schema": output_schema()}}}
                        },
                    }
                }
            },
        }
        rows = ok(
            a.post("/api/tools/discover", json={"connection": co, "protocol": "openapi", "document": doc})
        )
        assert len(rows) == 1 and rows[0]["input"]["required"] == ["query"]
        t = create(a, co, **rows[0])
        assert t["target"] == g.base + "/lookup" and not g.calls
        assert ok(a.post(base(t) + "/test", json=headers(t)))["protocol"] == "openapi"
        assert [x["method"] for x in g.calls] == ["OPTIONS"]
        assert run(a, t)["state"] == "done"
        assert g.calls[-1]["path"] == "/lookup"
        t = create(a, co, path="/archive/{query}")
        assert run(a, t)["state"] == "done" and g.calls[-1]["path"] == "/archive/Planung"
        assert (
            a.post(base(t) + "/preview", json={**headers(t), "args": {"query": "../../write"}}).status_code
            == 422
        )


def test_mcp_initialize_discover_and_call_with_sse_result():
    with local_gateway() as g, start() as a:
        co, _ = provision(a, g)
        ok(
            a.put(
                "/api/connections/" + co,
                json={
                    "name": "MCP",
                    "url": g.base,
                    "internal": True,
                    "approved": True,
                    "forwarding": False,
                    "routes": {"tool": "mcp"},
                    "key": "SyntheticFixtureOnly",
                },
            )
        )
        rows = ok(
            a.post(
                "/api/tools/discover",
                json={"connection": co, "protocol": "mcp", "rev": 2, "auth": "service"},
            )
        )
        assert [x["data"]["method"] for x in g.calls] == [
            "initialize",
            "notifications/initialized",
            "tools/list",
        ]
        assert rows[0]["operation"] == "lookup" and rows[0]["risk"] == "write"
        assert g.calls[1]["session"] == "local-123" and g.calls[2]["protocol"] == "2025-11-25"
        t = create(a, co, protocol="mcp", **rows[0])
        assert ok(a.post(base(t) + "/test", json=headers(t)))["protocol"] == "mcp"
        before = len(g.calls)
        outcome = run(a, t)
        assert outcome["state"] == "done" and outcome["result"] == {"answer": "MCP Planung"}
        assert [x["data"]["method"] for x in g.calls[before:]] == [
            "initialize",
            "notifications/initialized",
            "tools/call",
        ]
        assert g.calls[-1]["data"]["params"] == {"name": "lookup", "arguments": {"query": "Planung"}}
        assert all(x["path"] == "/mcp" for x in g.calls)


def test_user_credentials_connector_selection_and_disconnect():
    with local_gateway() as g, start() as a:
        group = ok(
            a.post("/api/admin/groups", json={"name": "Recherche", "rights": ["tools", "web", "research"]})
        )["id"]
        co, m = provision(a, g, groups=[group])
        uid, b = account(a, groups=[group])
        with b:
            t = create(a, co, source="knowledge", auth="personal", groups=[group], rights=["web"])
            assert "groups" not in ok(b.get("/api/tools"))[0]
            assert b.get(base(t) + "/history").status_code == 403
            credential(a, t, "AdminExampleFixture")
            assert (
                b.post(base(t) + "/preview", json={**headers(t), "args": {"query": "Test"}}).status_code
                == 428
            )
            credential(b, t, "UserExampleFixture")
            assert run(b, t)["state"] == "done" and g.calls[-1]["auth"] == "Bearer UserExampleFixture"
            row = ok(b.get("/api/tool-actions"))[0]
            assert row["source"]
            assert run(a, t)["state"] == "done" and g.calls[-1]["auth"] == "Bearer AdminExampleFixture"
            q = question(m, "Anteil", mode="research", search={"connector": row["id"], "fulltext": False})
            assert a.post("/api/plan", json=q).status_code == 404
            preview = ok(b.post("/api/plan", json=q))
            assert any(x["kind"] == "connector" for x in preview["context"])
            assert "Treffer aus" not in str(preview)
            sent = ok(b.post("/api/send", json={**q, "approval": preview["approval"]}))
            msg = finish(b, sent)[0]
            assert msg["meta"]["sources"][0]["kind"] == "connector"
            assert "Treffer aus" in msg["meta"]["sources"][0]["text"]
            assert "Treffer aus" not in str(g.calls[-2])
            assert [x["path"] for x in g.calls] == ["/lookup", "/lookup", "/search", "/v1/chat/completions"]
            ok(b.delete(base(t) + "/credential"))
            assert not ok(b.get("/api/tool-actions"))
            assert ok(a.get("/api/tool-actions"))[0]["result"]
            assert b.post("/api/plan", json=q).status_code == 404
            assert (
                b.post(base(t) + "/preview", json={**headers(t), "args": {"query": "Test"}}).status_code
                == 428
            )
            assert uid not in json.dumps(ok(a.get("/api/tool-actions")))


def test_grant_revocation_versioning_and_deactivation():
    with local_gateway() as g, start() as a:
        group = ok(a.post("/api/admin/groups", json={"name": "Werkzeuge", "rights": ["tools"]}))["id"]
        co, _ = provision(a, g)
        uid, b = account(a, groups=[group])
        t = create(a, co, groups=[group])
        path, payload, _ = prepare(b, t)
        ok(a.patch("/api/admin/accounts/" + uid, json={"groups": []}))
        assert b.post(path + "/execute", json=payload).status_code == 403
        ok(a.patch("/api/admin/accounts/" + uid, json={"groups": [group]}))
        assert b.post(path + "/execute", json=payload).status_code == 409
        path, payload, _ = prepare(b, t)
        updated = ok(a.put(base(t), json={**t, "price": 0.50}))
        assert a.put(base(t), json={**t, "active": False}).status_code == 409
        assert b.post(path + "/execute", json=payload).status_code in (404, 409)
        ok(a.put(base(t), json={**updated, "active": False}))
        assert ok(b.get("/api/tools")) == []
        history = ok(a.get(base(t) + "/history"))
        assert [x["rev"] for x in history] == [3, 2, 1]
        assert not g.calls


def test_hard_cost_and_tool_time_limits_and_local_project():
    with local_gateway() as g, start() as a:
        co, _ = provision(a, g)
        user = ok(a.get("/api/boot"))["user"]
        t = create(a, co, price=0.25)
        ok(a.patch("/api/admin/accounts/" + user["id"], json={"limits": {"cost": 0.30}}))
        assert run(a, t)["state"] == "done"
        assert (
            a.post(base(t) + "/preview", json={**headers(t), "args": {"query": "Test"}}).status_code == 429
        )
        t = create(a, co, price=None)
        assert (
            a.post(base(t) + "/preview", json={**headers(t), "args": {"query": "Test"}}).status_code == 429
        )
        ok(a.patch("/api/admin/accounts/" + user["id"], json={"limits": {"toolSeconds": 1}}))
        assert (
            a.post(base(t) + "/preview", json={**headers(t), "args": {"query": "Test"}}).status_code == 429
        )
        with db(True) as c:
            c.run("UPDATE resources SET meta=json_set(meta,'$.forwarding',1) WHERE id=?", co)
        project = ok(a.post("/api/items", json={"name": "Privat", "kind": "project", "local": True}))
        assert (
            a.post(
                base(t) + "/preview",
                json={**headers(t), "args": {"query": "Test"}, "project": project["id"]},
            ).status_code
            == 403
        )
        assert a.post(base(t) + "/test", json={**headers(t), "project": project["id"]}).status_code == 403
        assert len(g.calls) == 1


def test_cancel_before_queue_and_after_write():
    with local_gateway() as g, start() as a:
        co, _ = provision(a, g)
        t = create(a, co, method="POST", risk="write", path="/slow")
        g.search_delay = 1.5
        path, payload, _ = prepare(a, t)
        other, second, _ = prepare(a, t)
        with ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(a.post, path + "/execute", json=payload)
            start_at = time.monotonic()
            while not g.calls:
                assert time.monotonic() - start_at < 2
                time.sleep(0.025)
            queued = pool.submit(a.post, other + "/execute", json=second)
            start_at = time.monotonic()
            while not all(x["state"] == "running" for x in ok(a.get("/api/tool-actions"))):
                assert time.monotonic() - start_at < 1
                time.sleep(0.015)
            assert ok(a.post(other + "/cancel"))["state"] == "cancelled"
            assert ok(a.post(path + "/cancel"))["state"] == "unknown"
            assert ok(queued.result())["state"] == "cancelled"
            assert ok(first.result())["state"] == "unknown"
        assert len(g.calls) == 1
        assert {x["state"] for x in ok(a.get("/api/tool-actions"))} == {"unknown", "cancelled"}
