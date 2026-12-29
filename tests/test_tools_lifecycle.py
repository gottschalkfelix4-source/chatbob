"""T22–24: revocable, personal read rules and optional local indexing of synthetic results."""

import sqlite3
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing

import pytest

from server import maintenance, network
from server.db import db, folder, now

from .helpers import account, ok, start
from .test_chat import finish, question
from .test_research import send
from .test_research_gateway import SyntheticHandler, local_gateway, provision
from .test_tools import base, create, credential, headers, prepare, run


@pytest.fixture(autouse=True)
def only_loopback(monkeypatch):
    resolver = network.resolve

    async def resolve(url, internal=False):
        assert internal and url.startswith("http://127.0.0.1:")
        return await resolver(url, internal)

    monkeypatch.setattr(network, "resolve", resolve)


@pytest.fixture
def long_result(monkeypatch):
    original = SyntheticHandler.do_GET

    def custom(self):
        if self.path.startswith("/large"):
            self.record()
            return self.reply(
                {"answer": "ErsterAbschnitt " + "Abschnitt. " * 190 + "Himbeerbeet Südseite 32 Meter."}
            )
        return original(self)

    monkeypatch.setattr(SyntheticHandler, "do_GET", custom)


def group(a):
    return ok(a.post("/api/admin/groups", json={"name": "Test", "rights": ["tools", "web", "research"]}))[
        "id"
    ]


def wait_lookup(g):
    at = time.monotonic()
    while not any(call["path"] in ("/slow", "/search") for call in g.calls):
        assert time.monotonic() - at < 3
        time.sleep(0.01)


def test_separate_visible_rules_stale_approval_no_revival_and_restore(tmp_path):
    with local_gateway() as g, start() as a:
        co, _ = provision(a, g)
        t = create(a, co)
        assert run(a, t, args={"query": "Orchidee"}, remember=True)["state"] == "done"
        assert run(a, t, args={"query": "Veilchen"}, remember=True)["state"] == "done"
        first, second = sorted(ok(a.get("/api/tool-rules")), key=lambda r: r["args"]["query"])
        assert first["available"] and first["args"] == {"query": "Orchidee"}
        assert first["expires"] - first["created"] <= 7 * 86400000 + 200
        assert "SyntheticFixtureOnly" not in str(first)
        stale, body, preview = prepare(a, t, args=first["args"])
        assert preview["ruleId"] == first["id"]
        ok(a.delete(base(t) + "/rule", params={"ruleId": first["id"]}))
        assert ok(a.get("/api/tool-rules")) == [second]
        assert run(a, t, args=first["args"], remember=True)["state"] == "done"
        assert a.post(stale + "/execute", json=body).status_code == 409
        assert len(g.calls) == 3
        with db() as c:
            assert not c.one("SELECT 1 FROM resources WHERE kind='toolrule' AND instr(meta,'Orchidee')>0")
        target = tmp_path / "rehearsal.sqlite"
        maintenance.snapshot(folder() / maintenance.DB, target)
        with closing(sqlite3.connect(target)) as backup:
            assert backup.execute("SELECT count(*) FROM resources WHERE kind='toolrule'").fetchone()[0] == 0
            assert backup.execute("SELECT count(*) FROM approvals").fetchone()[0] == 0
        assert len(ok(a.get("/api/tool-rules"))) == 2


def test_rule_scope_and_one_shot_private_reads():
    with local_gateway() as g, start() as a:
        co, _ = provision(a, g)
        t = create(a, co)
        project = ok(a.post("/api/items", json={"kind": "project", "name": "Werkstatt"}))["id"]
        assert run(a, t, remember=True, project=project)["state"] == "done"
        assert not prepare(a, t, approve=False)[2]["rule"]
        assert prepare(a, t, project=project, approve=False)[2]["rule"]
        assert not prepare(a, t, local=True, project=project, approve=False)[2]["rule"]
        assert not prepare(a, t, args={"query": "*"}, approve=False)[2]["canRemember"]
        assert not prepare(a, t, args={"query": "person@example.test"}, approve=False)[2]["canRemember"]
        for source in ("calendar", "email"):
            sensitive = create(a, co, auth="personal", source=source)
            credential(a, sensitive, "SyntheticMail")
            url, payload, preview = prepare(a, sensitive, remember=True, approve=False)
            assert not preview["canRemember"]
            assert a.post(url + "/approve", json=payload).status_code == 422
        assert len(g.calls) == 1


def test_index_is_separate_scoped_and_invalidates_only_derived_selection(long_result):
    with local_gateway() as g, start() as a:
        gid = group(a)
        co, m = provision(a, g, groups=[gid])
        _, b = account(a, groups=[gid])
        t = create(a, co, path="/large", source="repository", auth="personal", groups=[gid])
        credential(a, t, "SyntheticAdmin")
        credential(b, t, "SyntheticUser")
        assert run(a, t)["state"] == "done"
        [item] = ok(a.get("/api/tool-actions?summary=true"))
        assert item["source"] and "result" not in item and not item["indexed"]
        root = "/api/tool-actions/" + item["id"]
        query = {"query": "Himbeerbeet Südseite"}
        assert not ok(a.post("/api/tool-sources", json=query))
        assert b.post(root + "/index").status_code == 404
        assert b.get(root + "/result").status_code == 404
        index = ok(a.post(root + "/index"))
        assert index["words"] >= 4 and index["expires"] == item["expires"]
        assert a.post(root + "/index").status_code == 409
        [entry] = ok(a.post("/api/tool-sources", json=query))
        assert "Himbeerbeet" in entry["passage"] and "ErsterAbschnitt" not in entry["passage"]
        assert "Himbeerbeet" not in str(ok(a.post("/api/tool-sources", json={})))
        assert not ok(b.post("/api/tool-sources", json=query))
        inspect = {"inspect": entry["id"]}
        assert b.post("/api/tool-sources", json=inspect).status_code == 404
        assert a.post("/api/tool-sources", json={**inspect, "local": True}).status_code == 403
        assert ok(a.post("/api/tool-sources", json=inspect))[0]["passage"] == entry["passage"]
        with db() as c:
            assert not c.one(
                "SELECT 1 FROM approvals WHERE instr(payload,'himbeerbeet')>0 OR instr(result,'Himbeerbeet')>0"
            )
        assert len(g.calls) == 1
        q = question(
            m,
            "Prüfen",
            mode="research",
            questions=["Stadt"],
            search={"connector": entry["id"], "fulltext": False},
        )
        info = ok(a.post("/api/plan", json=q))
        assert "Himbeerbeet" not in str(info)
        answer = finish(a, send(a, q))[0]
        assert answer["state"] == "done"
        assert "Himbeerbeet" in answer["meta"]["sources"][0]["text"]
        assert "Himbeerbeet" not in str(g.calls[-2]) and "Himbeerbeet" in str(g.calls[-1])
        assert all("Himbeerbeet" not in str(e) for e in answer["meta"]["events"])
        ok(a.delete(root + "/index"))
        assert not ok(a.post("/api/tool-sources", json=query))
        assert "Himbeerbeet" in str(ok(a.get(root + "/result")))
        assert a.post("/api/plan", json=q).status_code == 409
        ok(a.post(root + "/index"))
        assert a.post("/api/plan", json=q).status_code == 409
        ok(a.delete(root + "/result"))
        assert a.get(root + "/result").status_code == 404
        assert not ok(a.post("/api/tool-sources", json={}))
        assert ok(a.get("/api/tools"))[0]["connected"]
        assert ok(a.get("/api/tool-actions"))[0]["resultDeleted"]
        assert len(g.calls) == 3


@pytest.mark.parametrize(
    "revoke", ["index", "result", "credential", "permission", "connection", "expiry", "rule"]
)
def test_connector_withdrawal_during_search_blocks_model(revoke):
    with local_gateway() as g, start() as a:
        gid = group(a)
        co, m = provision(a, g, groups=[gid])
        uid, b = account(a, groups=[gid])
        with b:
            t = create(a, co, source="knowledge", auth="personal", groups=[gid])
            credential(b, t, "SyntheticUser")
            run(b, t, remember=True)
            [item] = ok(b.get("/api/tool-actions"))
            root = "/api/tool-actions/" + item["id"]
            ok(b.post(root + "/index"))
            [source] = ok(b.post("/api/tool-sources", json={"query": "Testarchiv"}))
            g.search_delay = 1.1
            q = question(
                m,
                "Prüfen",
                mode="research",
                questions=["Warten"],
                search={"connector": source["id"], "fulltext": False},
            )
            data = send(b, q)
            wait_lookup(g)
            if revoke in ("index", "result"):
                ok(b.delete(root + "/" + revoke))
            elif revoke == "credential":
                ok(b.delete(base(t) + "/credential"))
            elif revoke == "permission":
                ok(a.patch("/api/admin/accounts/" + uid, json={"groups": []}))
            elif revoke == "connection":
                with db(True) as c:
                    c.run("UPDATE resources SET rev=rev+1 WHERE id=?", co)
            elif revoke == "rule":
                ok(b.delete(base(t) + "/rule"))
            else:
                with db(True) as c:
                    c.run("UPDATE approvals SET expires=? WHERE id=?", now() - 100, item["id"])
            msg = finish(b, data)[0]
            assert msg["state"] in ("interrupted", "restricted")
            assert "Testarchiv" not in str(msg["meta"])
            start_wait = time.monotonic()
            while True:
                with db() as c:
                    saved = c.one("SELECT state,meta FROM messages WHERE id=?", data["answers"][0])
                if saved["state"] not in ("waiting", "running"):
                    break
                assert time.monotonic() - start_wait < 3
                time.sleep(0.025)
            assert "Testarchiv" not in saved["meta"]
            assert [x["path"] for x in g.calls] == ["/lookup", "/search"]
            assert b.post("/api/plan", json=q).status_code in (403, 404, 409)


def test_reconnect_compare_and_swap_revoked_rights_and_running_disconnect():
    with local_gateway() as g, start() as a:
        gid = group(a)
        co, _ = provision(a, g, groups=[gid])
        uid, b = account(a, groups=[gid])
        t = create(a, co, path="/slow", source="knowledge", auth="personal", groups=[gid])
        credential(b, t, "SyntheticUser")
        [first] = ok(b.get("/api/tool-access"))
        new = {**headers(t), "key": "SyntheticNew", "existing": first["id"]}
        ok(b.put(base(t) + "/credential", json=new))
        assert b.put(base(t) + "/credential", json=new).status_code == 409
        assert b.delete(base(t) + "/credential", params={"ifMatch": first["id"]}).status_code == 409
        g.search_delay = 1.5
        url, payload, _ = prepare(b, t, remember=True)
        with ThreadPoolExecutor(max_workers=1) as pool:
            result = pool.submit(b.post, url + "/execute", json=payload)
            wait_lookup(g)
            ok(b.delete(base(t) + "/credential"))
            assert ok(result.result())["state"] == "cancelled"
        assert not ok(b.get("/api/tool-actions")) and not ok(b.get("/api/tool-rules"))
        assert not ok(b.get("/api/tool-access"))
        credential(b, t, "SyntheticAgain")
        ok(a.patch("/api/admin/accounts/" + uid, json={"groups": []}))
        [access] = ok(b.get("/api/tool-access"))
        assert not access["available"]
        ok(b.delete(base(t) + "/credential", params={"ifMatch": access["id"]}))
        assert not ok(b.get("/api/tool-access"))
        assert len(g.calls) == 1
