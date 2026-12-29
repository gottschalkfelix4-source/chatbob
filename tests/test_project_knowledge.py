"""T18, T21, T23, T24 – active project boundaries during retrieval and execution."""

import pytest
from fastapi import HTTPException

from server.chat import Send
from server.context import pick_context
from server.db import db
from server.policy import dependencies, grant, principal, require

from .helpers import account, ok, start
from .test_chat import question
from .test_library import upload
from .test_research_gateway import local_gateway, provision
from .test_tools import base, create, headers, prepare


def project(client, **meta):
    return ok(client.post("/api/items", json={"kind": "project", "name": "Karten", "meta": meta}))


def context(uid, pid, text, **opts):
    with db() as c:
        msg = Send(**question("unused", text, project=pid, **opts))
        return pick_context(c, principal(c, uid), msg, None), msg


def test_project_search_large_current_set_does_not_derail_edit():
    with start() as admin:
        uid, client = account(admin, "Leni")
        pid = project(client, knowledge=True)["id"]
        target = upload(client, "Landkarte.txt", "Quarzberg 321", project=pid)
        upload(client, "Nicht verarbeiten.txt", "Quarzberg Privat")
        upload(client, "Temporär.txt", "Quarzberg Temporär", temporary="true")
        archive = upload(client, "Archiv.txt", "Quarzberg Archiv", project=pid)
        ok(client.patch("/api/items/" + archive["id"], json={"meta": {"archive": True}}))
        for i in range(53):
            upload(client, str(i) + ".txt", "Text " + str(i), project=pid)
        ctx, _ = context(uid, pid, "Quarzberg")
        assert ctx["context"][0]["search"] == {"files": 54, "scanned": 54, "included": 1}
        assert ctx["files"][0]["id"] == target["id"] and ctx["files"][0]["projectSearch"]
        assert "Quarzberg 321" in str(ctx["messages"])
        assert "Privat" not in str(ctx["messages"]) and "Archiv.txt" not in str(ctx["messages"])
        assert "Temporär" not in str(ctx["messages"])
        empty, _ = context(uid, pid, "Unerfindlich")
        assert empty["files"] == [] and empty["context"][0]["search"]["included"] == 0
        edit, _ = context(
            uid, pid, "Ändern", files=[{"id": target["id"], "projectSearch": True}], edit=True
        )
        assert len(edit["files"]) == 1 and not edit["files"][0].get("projectSearch")
        with db(True) as c:
            c.run("UPDATE resources SET project=NULL WHERE id=?", target["id"])
            with pytest.raises(HTTPException, match="gehört nicht mehr"):
                dependencies(c, principal(c, uid), ctx["refs"])


def test_current_project_settings_override_auto_web_and_limit_changes():
    with start() as admin:
        uid, client = account(admin, "Leni")
        other, second = account(admin, "Sven")
        pr = project(client, isolated=True)
        pid = pr["id"]
        upload(client, "Hinweis.md", "Geprüfte Konditionen", project=pid)
        private = upload(client, "Intern.txt", "Vertraulich")
        collection = ok(
            client.post(
                "/api/items",
                json={
                    "kind": "collection",
                    "name": "Nur für mich",
                    "meta": {"files": [{"id": private["id"]}]},
                },
            )
        )
        with db(True) as c:
            grant(c, pr, "user", other, ["view", "edit", "use"])
        ctx, msg = context(other, pid, "Konditionen", web="auto")
        assert msg.web == "off" and len(ctx["files"]) == 1
        for kwargs in (
            {"mode": "research"},
            {"web": "always"},
            {"collection": collection["id"]},
            {"files": [{"id": private["id"]}]},
        ):
            with pytest.raises(HTTPException):
                context(uid, pid, "Konditionen", **kwargs)
        path = "/api/items/" + pid
        assert second.patch(path, json={"meta": {"isolated": False}}).status_code == 403
        assert second.patch(path, json={"meta": {"tools": []}}).status_code == 403
        assert client.patch(path, json={"meta": {"knowledge": "x"}}).status_code == 422
        ok(client.patch(path, json={"meta": {"isolated": False}}))
        assert second.post("/api/files/" + pid + "/restore", json={"base": 2, "rev": 1}).status_code == 403
        with db() as c:
            assert require(c, principal(c, uid), pid)["rev"] == 2
            with pytest.raises(HTTPException, match="Projekteinstellungen"):
                dependencies(c, principal(c, other), ctx["refs"])


def test_confirmed_tool_request_loses_project_access_before_execution():
    with local_gateway() as gateway, start() as client:
        co, _ = provision(client, gateway)
        t = create(client, co)
        pid = project(client, tools=[t["id"]])["id"]
        path, body, _ = prepare(client, t, project=pid)
        endpoint = "/api/items/" + pid
        ok(client.patch(endpoint, json={"meta": {"tools": []}}))
        assert client.post(path + "/execute", json=body).status_code in (403, 409)
        data = {**headers(t), "project": pid, "args": {"query": "Planung"}}
        assert client.post(base(t) + "/preview", json=data).status_code == 403
        ok(client.patch(endpoint, json={"meta": {"tools": None, "isolated": True}}))
        assert client.post(base(t) + "/preview", json=data).status_code == 403
        assert client.post(
            "/api/tools/discover", json={"protocol": "mcp", "connection": co, "project": pid}
        ).status_code in (403, 409)
        ok(client.patch(endpoint, json={"meta": {"isolated": False}}))
        assert client.post(base(t) + "/preview", json=data).status_code == 200
