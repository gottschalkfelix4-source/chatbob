"""Revocation along private continuations, links and exports, without any upstream."""

import asyncio
import random

import pytest
from fastapi import HTTPException

from server import exports, links
from server.chat import Send, message
from server.context import pick_context
from server.db import db, digest, encode, now
from server.policy import current, grant, make, require
from server.workspace import copy_chat

from .helpers import account, ok, start


def identity(c, client):
    return current(c, digest(client.cookies["chatbob"]))


def branch(c, person, meta):
    obj = make(c, person, "chat", "Synthetische Zahlen")
    root = message(c, obj["id"], None, "user", person, "Wie hoch ist das Budget?")
    last = message(c, obj["id"], root, "assistant", person, "Geheimes Rechenergebnis", meta=meta)
    c.run("UPDATE resources SET meta=? WHERE id=?", encode({"leaf": last}), obj["id"])
    return obj, last


def context(c, person, chat, leaf):
    return pick_context(
        c,
        person,
        Send(request="test-only", text="Weiter", models=["dummy"], parent=leaf),
        require(c, person, chat, "chat", "edit"),
    )


def test_snapshot_checks_files_without_attaching_them_and_revokes_a_private_fork():
    with start() as a:
        uid, b = account(a)
        with b, db(True) as c:
            owner = identity(c, a)
            doc = make(c, owner, "file", "Budget.txt")
            obj, leaf = branch(
                c, owner, {"context": [{"kind": "file", "id": doc["id"], "name": doc["name"]}]}
            )
            snap = copy_chat(c, owner, obj, leaf, snapshot=True)
            grant(c, snap, "user", uid, ["use", "download"])
        with b:
            root = "/api/chats/" + snap["id"]
            denied = ok(b.get(root))["messages"][-1]
            assert denied["state"] == "restricted" and not denied["text"]
            assert b.post(root + "/copy", json={}).status_code == 409
            assert b.get(root + "/export").status_code == 403
            with db(True) as c:
                grant(c, doc, "user", uid, ["use"])
            shown = ok(b.get(root))["messages"][-1]
            assert "Rechenergebnis" in shown["text"] and doc["id"] not in encode(shown)
            fork = ok(b.post(root + "/copy", json={}))
            assert fork["meta"]["sourceRestricted"]
            url = "/api/chats/" + fork["id"]
            assert b.get(url + "/export").status_code == 200
            with db(True) as c:
                reader = identity(c, b)
                assert not links.publishable(c, fork)
                assert not links.candidates(c, reader, fork["id"], fork["meta"]["leaf"])
                grant(c, snap, "user", uid, ["use"])
            assert b.get(url + "/export").status_code == 404
            with db(True) as c:
                grant(c, doc, "user", uid, [])
            assert ok(b.get(url))["messages"][-1]["state"] == "restricted"
            with db(True) as c:
                grant(c, doc, "user", uid, ["use"])
                grant(c, snap, "user", uid, ["view"])
            assert ok(b.get(url))["messages"][-1]["state"] == "restricted"


def test_repeated_forks_keep_personal_data_out_of_snapshots_context_and_public_links():
    with start() as a, db(True) as c:
        p = identity(c, a)
        obj, leaf = branch(c, p, {"context": [{"kind": "preferences"}]})
        first = copy_chat(c, p, obj, leaf)
        second = copy_chat(c, p, first, first["meta"]["leaf"])
        last = second["meta"]["leaf"]
        assert all(m["role"] == "user" for m in links.candidates(c, p, second["id"], last))
        assert "Rechenergebnis" not in encode(context(c, p, second["id"], last))
        with pytest.raises(HTTPException):
            copy_chat(c, p, second, last, snapshot=True)
        cleaned = copy_chat(c, p, second, last, clean=True)
        assert len(links.candidates(c, p, cleaned["id"], cleaned["meta"]["leaf"])) == 1


def test_inherited_sources_recheck_rights_local_boundary_and_public_link_suitability():
    with start() as a:
        uid, b = account(a)
        with b, db(True) as c:
            reader, owner = identity(c, b), identity(c, a)
            doc = make(c, owner, "file", "Nur lokal.txt", local=True)
            grant(c, doc, "user", uid, ["use"])
            # The protected answer has no attachment or context label of its own.
            obj, leaf = branch(
                c, reader, {"inherited": [{"kind": "file", "id": doc["id"], "action": "view"}]}
            )
            prepared = context(c, reader, obj["id"], leaf)
            assert prepared["local"]
            assert prepared["inherited"] == [{"kind": "file", "id": doc["id"], "action": "use"}]
            assert all(m["role"] == "user" for m in links.candidates(c, reader, obj["id"], leaf))
            fork = copy_chat(c, reader, obj, leaf)
            assert fork["local"]
            grant(c, doc, "user", uid, ["view"])
            with pytest.raises(HTTPException):
                context(c, reader, fork["id"], fork["meta"]["leaf"])
            with pytest.raises(HTTPException):
                context(c, reader, obj["id"], leaf)


def test_current_file_rights_checked_after_export_render(monkeypatch):
    with start() as a:
        uid, b = account(a)
        with b, db(True) as c:
            reader, owner = identity(c, b), identity(c, a)
            doc = make(c, owner, "file", "Zahlen.txt")
            grant(c, doc, "user", uid, ["use"])
            obj, _ = branch(c, reader, {"inherited": [{"id": doc["id"], "kind": "file"}]})
        render = exports.render

        def revoke(payload, ext):
            data = render(payload, ext)
            with db(True) as c:
                grant(c, doc, "user", uid, [])
            return data

        monkeypatch.setattr(exports, "render", revoke)
        result = b.get("/api/chats/" + obj["id"] + "/export?format=json")
        assert result.status_code == 403 and "Rechenergebnis" not in result.text


@pytest.mark.parametrize("event", ["source", "owner", "account"])
def test_profile_zip_does_not_stream_another_block_after_revocation(event):
    async def download(client, uid, doc, filler):
        with db() as c:
            user = identity(c, client)
        response = exports.profile_export(user)
        body = response.body_iterator
        part = await anext(body)
        assert len(part) == 256 * 1024 < int(response.headers["content-length"])
        with db(True) as c:
            if event == "source":
                grant(c, doc, "user", uid, [])
            elif event == "owner":
                c.run("UPDATE resources SET deleted=? WHERE id=?", now(), filler["id"])
            else:
                c.run("UPDATE accounts SET state='blocked' WHERE id=?", uid)
        with pytest.raises(StopAsyncIteration):
            await anext(body)

    with start() as a:
        uid, b = account(a)
        with b, db(True) as c:
            reader, owner = identity(c, b), identity(c, a)
            doc = make(c, owner, "file", "GeteilteQuelle.txt")
            grant(c, doc, "user", uid, ["use"])
            branch(c, reader, {"context": [{"id": doc["id"], "kind": "file"}]})
            filler = make(c, reader, "file", "Daten.bin")
            data = random.Random(7731).randbytes(700_000)
            c.run(
                "INSERT INTO versions VALUES(?,?,?,?,?,?,?,?)",
                filler["id"],
                1,
                uid,
                now(),
                "Test",
                data,
                "fixture",
                "[]",
            )
        asyncio.run(download(b, uid, doc, filler))


@pytest.mark.parametrize("kind", ["generated", "outputs", "proposal"])
def test_historical_office_payload_never_becomes_chat_text_in_search_export_copy_or_context(kind):
    from server.chat import accessible

    with start() as client:
        uid, other = account(client, "Ada")
        with db(True) as c:
            p = identity(c, client)
            f = make(c, p, "file", "Original.txt", {"ext": "txt"})
            output = {"id": f["id"], "rev": 1, "name": f["name"]}
            meta = {
                "generated": {"generate": "xlsx", "generated": output},
                "outputs": {"outputs": [output]},
                "proposal": {"proposal": "missing", "proposalState": "rejected"},
            }[kind]
            obj, leaf = branch(c, p, meta)
            grant(c, obj, "user", uid, ["view"])
            chat = obj["id"]
            original = c.one("SELECT * FROM messages WHERE id=?", leaf)
            if kind != "proposal":
                c.run("UPDATE resources SET deleted=1 WHERE id=?", f["id"])

            def verify(value):
                assert "Geheimes Rechenergebnis" not in str(value)
                assert "Original.txt" not in str(value)

            verify(accessible(c, p, original))
            verify(context(c, p, chat, leaf))
            verify(exports.portable(c, p, original))
            fork = copy_chat(c, p, obj, leaf)
            verify(c.all("SELECT text FROM messages WHERE chat=?", fork["id"]))
            assert leaf not in {x["id"] for x in links.candidates(c, p, chat, leaf)}
        verify(ok(client.get(f"/api/chats/{chat}")))
        verify(ok(other.get(f"/api/chats/{chat}")))
        verify(ok(client.get(f"/api/items/{chat}/impact")))
