"""Synthetic code checks. No Docker process, host interpreter or real worker is used here."""

import json
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from server import code
from server.db import db, decode, encode
from server.policy import grant, resource

from .helpers import account, ok, start
from .test_analysis import upload

PLAN = "/api/code/plan"
RUN = "/api/code/run"
SOURCE = {"lang": "py", "code": "# fixture only"}


def ref(f):
    return {k: f[k] for k in ("id", "rev", "name")}


def checked(a, body):
    plan = ok(a.post(PLAN, json=body))
    assert 0 < plan["bytes"] <= 2**20 and plan["ttl"] == 300
    return {**body, "approval": plan["approval"], "reviewed": True}


def policy(enabled):
    with db(True) as c:
        c.set("allowCode", enabled)


@pytest.fixture
def runner(monkeypatch):
    visits = []

    async def record(data):
        with db() as c:
            row = c.one("SELECT * FROM usage WHERE model LIKE 'wasi-%' ORDER BY at DESC LIMIT 1")
            assert decode(row["counters"])["_held"]
        visits.append(json.loads(data))
        return {"stdout": "nur Attrappe", "stderr": "", "ms": 10, "state": "done", "private": "withheld"}

    monkeypatch.setattr(code, "SOCKET", SimpleNamespace(is_socket=lambda: True))
    monkeypatch.setattr(code, "run_worker", record)
    return visits


def test_code_plan_pins_exact_data_source_and_session_and_consumes_token(runner):
    a = start()
    assert a.post(PLAN, json=SOURCE).status_code == 403
    policy(True)
    f = upload(a, "Testdaten 123", "Mengen.csv")
    body = {**SOURCE, "files": [ref(f)]}
    approved = checked(a, body)
    assert not runner
    for changes in (
        {"approval": ""},
        {"code": "andere Eingabe"},
        {"lang": "js"},
        {"files": []},
        {"reviewed": False},
    ):
        assert a.post(RUN, json={**approved, **changes}).status_code == 428
    assert a.post(RUN, json={**approved, "reviewed": "1"}).status_code == 422
    assert a.post(PLAN, json={**body, "files": [ref(f), ref(f)]}).status_code == 422
    assert a.post(PLAN, json={**body, "files": [{**ref(f), "rev": True}]}).status_code == 422
    assert a.post(PLAN, json={**body, "files": [{**ref(f), "name": "Andere.csv"}]}).status_code == 409
    assert a.post(PLAN, json={**body, "files": [{**ref(f), "rev": 2}]}).status_code == 409
    assert not runner
    result = ok(a.post(RUN, json=approved))
    assert result == {"stdout": "nur Attrappe", "stderr": "", "ms": 10, "state": "done"}
    assert runner == [{**SOURCE, "files": {"Mengen.csv": "Testdaten 123"}}]
    assert a.post(RUN, json=approved).status_code == 409
    assert a.post(RUN, json={**approved, "approval": approved["approval"] + "="}).status_code in (409, 428)
    assert len(runner) == 1
    with db() as c:
        rows = c.all("SELECT * FROM usage WHERE model LIKE 'wasi-%'")
        audit = c.all("SELECT * FROM audit WHERE action LIKE 'code.%'")
        assert len(rows) == 1 and rows[0]["measured"] and "_held" not in decode(rows[0]["counters"])
        for sensitive in (
            "Testdaten 123",
            "Mengen.csv",
            "nur Attrappe",
            approved["approval"],
            SOURCE["code"],
        ):
            assert sensitive not in str(rows + audit)


def test_project_temporary_and_limits_and_disabled_socket(runner, monkeypatch):
    a = start()
    policy(True)
    pr = ok(a.post("/api/items", json={"kind": "project", "name": "Projekt"}))
    f = upload(a, "Nur hier.", "Notiz.txt", project=pr["id"])
    body = {**SOURCE, "files": [ref(f)]}
    assert a.post(PLAN, json=body).status_code == 403
    good = checked(a, {**body, "project": pr["id"]})
    temp = upload(a, "Sitzung", "temp.txt", temporary="true")
    assert a.post(PLAN, json={**body, "files": [ref(temp)]}).status_code == 403
    large = upload(a, "z" * 262145, "big.txt")
    assert a.post(PLAN, json={**body, "files": [ref(large)]}).status_code == 413
    assert a.post(PLAN, json={**SOURCE, "code": "z" * 65537}).status_code == 422
    assert a.post(PLAN, json={**SOURCE, "lang": "sh"}).status_code == 422
    assert a.post(PLAN, json={**SOURCE, "files": [ref(f)] * 6}).status_code == 422
    policy(False)
    assert a.post(RUN, json=good).status_code == 403
    policy(True)
    monkeypatch.setattr(code, "SOCKET", SimpleNamespace(is_socket=lambda: False))
    assert a.post(RUN, json=good).status_code == 503
    assert not runner


def test_isolated_project_keeps_origin_and_attachments_in_scope(runner):
    a = start()
    policy(True)
    project = ok(a.post("/api/items", json={"kind": "project", "name": "Intern"}))["id"]
    with db(True) as c:
        c.run("UPDATE resources SET meta=? WHERE id=?", '{"isolated":true}', project)
    script = upload(a, "# private Kopie", "Rechner.py", project=project)
    local = upload(a, "Wert;Menge\nA;1\n", "Intern.csv", project=project)
    outside = upload(a, "Name;Anzahl\nB;2\n", "Fremd.csv")
    choice = ok(a.get("/api/analysis/files", params={"project": project}))
    assert [r["id"] for r in choice] == [local["id"]]
    body = {**SOURCE, "origin": ref(script), "project": project, "files": [ref(local)]}
    for changes in ({"origin": ref(outside)}, {"files": [ref(outside)]}):
        assert a.post(PLAN, json={**body, **changes}).status_code == 403
    ready = checked(a, body)
    assert a.post(RUN, json={**ready, "origin": None}).status_code == 428
    ok(a.post(RUN, json=ready))
    assert runner == [{**SOURCE, "files": {"Intern.csv": "Wert;Menge\nA;1\n"}}]
    retry = checked(a, body)
    with db(True) as c:
        c.run("UPDATE resources SET rev=rev+1 WHERE id=?", script["id"])
    assert a.post(RUN, json=retry).status_code == 409
    assert len(runner) == 1


def test_code_file_download_and_export_required_even_for_preview_and_revoked_during_run(
    runner, monkeypatch
):
    a = start()
    uid, b = account(a)
    policy(True)
    f = upload(a, "Testdaten privat", "Daten.txt")
    body = {**SOURCE, "files": [ref(f)]}
    with db(True) as c:
        c.run("UPDATE groups SET rights=? WHERE id='all'", encode(["code", "export"]))
        grant(c, resource(c, f["id"]), "user", uid, ["use"])
    assert b.post(PLAN, json=body).status_code == 404
    with db(True) as c:
        grant(c, resource(c, f["id"]), "user", uid, ["use", "download"])
    approved = checked(b, body)
    assert a.post(RUN, json=approved).status_code == 428
    with db(True) as c:
        c.run("UPDATE groups SET rights=? WHERE id='all'", encode(["code"]))
    assert b.post(RUN, json=approved).status_code == 403
    ok(b.post(RUN, json=checked(b, SOURCE)))
    with db(True) as c:
        c.run("UPDATE groups SET rights=? WHERE id='all'", encode(["code", "export"]))

    async def revoke(_data):
        with db(True) as c:
            grant(c, resource(c, f["id"]), "user", uid, [])
        return {"state": "done", "ms": 1, "stdout": "Testdaten privat", "stderr": ""}

    monkeypatch.setattr(code, "run_worker", revoke)
    response = b.post(RUN, json=checked(b, body))
    assert response.status_code == 404 and "Testdaten privat" not in response.text
    with db() as c:
        assert not c.one("SELECT 1 FROM usage WHERE json_extract(counters,'$._held')=1")


def test_changed_input_revision_and_contents_do_not_run(runner):
    a = start()
    policy(True)
    f = upload(a, "Text", "Plan.txt")
    body = checked(a, {**SOURCE, "files": [ref(f)]})
    with db(True) as c:
        c.run("UPDATE versions SET data=? WHERE object=?", b"altered", f["id"])
    assert a.post(RUN, json=body).status_code == 409
    with db(True) as c:
        c.run("UPDATE resources SET rev=rev+1 WHERE id=?", f["id"])
    assert a.post(RUN, json=body).status_code == 409
    assert not runner


def test_worker_limits_protect_response_and_empty_fields():
    packet = {"state": "done", "stdout": "€" * 50000, "stderr": "x" * 80000, "ms": 3}
    result = code.worker_result(packet)
    assert len(result["stdout"].encode()) <= 65536 and not result["stderr"] and result["state"] == "output"
    for item in (
        None,
        [],
        {},
        {**packet, "ms": True},
        {**packet, "state": "unknown"},
        {**packet, "stdout": {}},
    ):
        with pytest.raises(HTTPException) as exc:
            code.worker_result(item)
        assert exc.value.status_code == 503
