"""Synthetic exports only. The import path must not use a model, a tool or a network source."""

from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from time import time
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from server import imports
from server.chat import Send, message
from server.context import pick_context
from server.db import cipher, db, digest, encode
from server.policy import make, principal, require

from .helpers import account, ok, start


def send(client, data, choices=None, apply=False):
    raw = data if isinstance(data, bytes) else encode(data).encode()
    return client.post(
        "/api/imports/" + ("apply" if apply else "preview"),
        files={"file": ("untrusted.zip", raw, "application/octet-stream")},
        data={"choices": encode(choices)} if choices is not None else {},
    )


def preview(client, data):
    return ok(send(client, data))


def apply(client, data, plan, selected=None, **options):
    if selected is None:
        selected = list(range(len(plan["entries"])))
    return send(client, data, {"approval": plan["approval"], "selected": selected, **options}, True)


def archive(files):
    out = BytesIO()
    with ZipFile(out, "w", compression=ZIP_DEFLATED) as z:
        for name, value in files:
            z.writestr(name, value if isinstance(value, bytes) else encode(value))
    return out.getvalue()


def chatgpt():
    def node(parent, role, text, **fields):
        return {
            "parent": parent,
            "message": {
                "author": {"role": role},
                "content": {
                    "content_type": "multimodal_text",
                    "parts": [
                        text,
                        {"content_type": "image_asset_pointer", "asset_pointer": "source-never-opened"},
                    ],
                },
                **fields,
            },
        }

    return {
        "title": "Grüße \u202e aus dem Test",
        "id": "foreign",
        "user_id": "foreign",
        "owner": "foreign",
        "current_node": "active",
        "mapping": {
            "active": node("hidden", "assistant", "Genau zwei.", channel="final", recipient="all"),
            "other": node("question", "assistant", "Zwei."),
            "question": node(
                "policy",
                "user",
                "Eins plus eins?",
                metadata={"attachments": [{"name": "unverified.txt", "id": "foreign"}]},
            ),
            "hidden": node("tool", "assistant", "secret-analysis", channel="analysis"),
            "tool": node("call", "tool", "secret-tool"),
            "call": node("question", "assistant", "secret-call", recipient="browser"),
            "policy": node("root", "system", "secret-policy"),
            "private": node(
                "question", "user", "secret-hidden", metadata={"is_visually_hidden_from_conversation": True}
            ),
            "root": {"message": None, "parent": None},
        },
    }


def open_webui(title="Vorbereitung"):
    return {
        "id": "source-id",
        "user_id": "foreign",
        "folder_id": "foreign",
        "chat": {
            "title": title,
            "system": "secret",
            "models": ["foreign"],
            "currentId": "reply",
            "history": {
                "currentId": "second",
                "messages": {
                    "question": {"id": "question", "parentId": None, "role": "user", "content": "Hallo"},
                    "first": {
                        "parentId": "question",
                        "role": "assistant",
                        "content": "<think>secret</think>Erste",
                    },
                    "second": {
                        "parentId": "question",
                        "role": "assistant",
                        "content": '<details type="tool_calls">secret</details>Zweite',
                        "model": "foreign",
                    },
                    "hidden": {
                        "parentId": "question",
                        "role": "assistant",
                        "content": "secret",
                        "tool_calls": [{}],
                    },
                },
            },
            "messages": [{"role": "system", "content": "secret duplicate"}],
        },
    }


def test_chatgpt_private_preview_branches_reassigned_and_context_excluded():
    data = [chatgpt(), {"unsupported": True}]
    with start() as a:
        uid, b = account(a)
        with b:
            plan = preview(b, data)
            assert plan["skipped"] == 1
            assert not any(token in encode(plan) for token in ("foreign", "secret-", "source-never-opened"))
            item = plan["entries"][0]
            assert item["source"] == "ChatGPT" and item["ignored"] == 5
            assert item["files"][0]["options"] == []
            assert [r["text"] for r in item["rows"]] == ["Eins plus eins?", "Genau zwei.", "Zwei."]
            assert item["leaf"] == 1
            assert ok(b.get("/api/items?kind=chat"))["count"] == 0
            with db() as c:
                assert not c.one("SELECT 1 FROM messages")
                assert not c.one("SELECT 1 FROM audit WHERE action='import.private'")
            report = ok(apply(b, data, plan))
            assert report["created"] == 1 and report["skipped"] == 1
            cid = report["entries"][0]["id"]
            chat = ok(b.get("/api/chats/" + cid))
            assert chat["owner"] == uid and chat["project"] is None and chat["local"]
            assert chat["meta"]["exclude"] and chat["name"] == "Grüße aus dem Test"
            q, first, second = chat["messages"]
            assert first["parent"] == second["parent"] == q["id"]
            assert all(
                m["owner"] == uid
                and m["id"] not in data[0]["mapping"]
                and m["model"] is None
                and m["meta"].get("omitFromContext") == 1
                for m in chat["messages"]
            )
            assert first["meta"]["origin"] == {"model": "Import", "provider": "ChatGPT"}
            assert first["id"] == chat["meta"]["leaf"]
            assert a.get("/api/chats/" + cid).status_code == 404
            with db() as c:
                assert not c.one("SELECT 1 FROM grants WHERE object=?", cid)
                p = principal(c, uid)
                req = Send(
                    request="synthetic", text="Weiter", chat=cid, parent=first["id"], models=["unused"]
                )
                ctx = pick_context(c, p, req, require(c, p, cid, "chat"))
                assert [m["role"] for m in ctx["messages"]] == ["system", "user"]
                assert all(not c.one("SELECT 1 FROM " + table) for table in ("usage", "jobs", "media_jobs"))
                assert "Eins plus eins?" not in encode(c.all("SELECT * FROM audit"))


def test_open_webui_prompts_hidden_traces_conflicts_and_explicit_context():
    data = [
        open_webui(),
        {"title": "Vorbereitung", "messages": [{"role": "user", "content": "Ein anderer Text"}]},
        {
            "title": "Leitfaden",
            "command": "/guide",
            "content": "Beschreibe {{Thema}}",
            "access_control": {"write": True},
            "tools": ["foreign"],
            "meta": {"files": [{"id": "foreign"}]},
        },
        {"title": "Leer", "messages": []},
    ]
    with start() as a:
        plan = preview(a, data)
        assert plan["skipped"] == 1 and len(plan["entries"]) == 3
        assert plan["entries"][0]["conflict"] and plan["entries"][1]["conflict"]
        assert "secret" not in encode(plan) and "foreign" not in encode(plan)
        first = ok(apply(a, data, plan, [0, 1], conflicts="skip", context=True, local=False))
        assert [x["status"] for x in first["entries"]] == ["created", "conflict"]
        assert first["unselected"] == 1
        cid = first["entries"][0]["id"]
        chat = ok(a.get("/api/chats/" + cid))
        assert not chat["local"]
        assert [x["text"] for x in chat["messages"]] == ["Hallo", "Erste", "Zweite"]
        assert all(not m["meta"].get("omitFromContext") for m in chat["messages"])
        assert chat["meta"]["leaf"] == chat["messages"][2]["id"]
        with db() as c:
            p = principal(c, chat["owner"])
            req = Send(
                request="synthetic", text="Weiter", parent=chat["meta"]["leaf"], chat=cid, models=["unused"]
            )
            ctx = pick_context(c, p, req, require(c, p, cid, "chat"))
            assert [m["content"] for m in ctx["messages"][1:]] == ["Hallo", "Zweite", "Weiter"]
        again = preview(a, data)
        assert again["entries"][0]["duplicate"] and not again["entries"][1]["duplicate"]
        report = ok(apply(a, data, again))
        assert [r["status"] for r in report["entries"]] == ["duplicate", "renamed", "created"]
        assert report["entries"][1]["name"] == "Vorbereitung (2)"
        template = ok(a.get("/api/items/" + report["entries"][2]["id"]))
        assert template["meta"]["text"] == "Beschreibe {{Thema}}" and template["rev"] == 1
        assert set(template["meta"]) == {"text", "importStamp", "importSource"}
        with db() as c:
            assert c.one("SELECT 1 FROM versions WHERE object=? AND rev=1", template["id"])
        assert ok(apply(a, data, again))["created"] == 0


def test_chatbob_native_chat_and_profile_archive_round_trip_with_checked_attachments():
    with start() as a:
        me = ok(a.get("/api/boot"))["user"]["id"]
        doc = ok(a.post("/api/files", files={"file": ("Quelle.txt", b"nur synthetisch", "text/plain")}))
        ok(
            a.post(
                "/api/items",
                json={
                    "kind": "template",
                    "name": "Aus Vorlage",
                    "local": True,
                    "meta": {"text": "Thema {{Titel}}", "files": [{"id": doc["id"]}]},
                },
            )
        )
        with db(True) as c:
            p = principal(c, me)
            source = make(c, p, "chat", "Probelauf", local=True)
            question = message(
                c,
                source["id"],
                None,
                "user",
                p,
                "Testfrage",
                meta={"files": [{"id": doc["id"], "rev": 1, "name": doc["name"]}]},
            )
            first = message(c, source["id"], question, "assistant", p, "Antwort 1")
            message(c, source["id"], question, "assistant", p, "Antwort 2")
            c.run("UPDATE resources SET meta=? WHERE id=?", encode({"leaf": first}), source["id"])
        single = a.get("/api/chats/" + source["id"] + "/export?format=json")
        assert single.status_code == 200
        native = preview(a, single.content)
        assert len(native["entries"][0]["rows"]) == 2 and native["entries"][0]["conflict"]
        raw = a.get("/api/profile/export")
        assert raw.status_code == 200
        uid, b = account(a)
        with b:
            plan = preview(b, raw.content)
            assert "admin@example.test" not in encode(plan)
            assert len(plan["entries"]) == 2
            chat = next(x for x in plan["entries"] if x["kind"] == "chat")
            assert chat["files"][0]["options"] == []
            assert len(chat["rows"]) == 3
            # A matching name is insufficient. Neither another owner nor a project file is eligible.
            ok(b.post("/api/files", files={"file": ("Quelle.txt", b"unterschiedlich", "text/plain")}))
            project = ok(b.post("/api/items", json={"kind": "project", "name": "Projekt"}))
            ok(
                b.post(
                    "/api/files",
                    data={"project": project["id"]},
                    files={"file": ("anderes.txt", b"nur synthetisch", "text/plain")},
                )
            )
            own = ok(b.post("/api/files", files={"file": ("Privat.txt", b"nur synthetisch", "text/plain")}))
            plan = preview(b, raw.content)
            attachment = plan["entries"][chat["index"]]["files"][0]
            assert [f["name"] for f in attachment["options"]] == ["Privat.txt"]
            links = {attachment["key"]: attachment["options"][0]["token"]}
            report = ok(apply(b, raw.content, plan, links=links, local=False))
            assert report["created"] == 2
            result = next(x for x in report["entries"] if x["kind"] == "chat")
            assert result["linked"] == 1
            copy = ok(b.get("/api/chats/" + result["id"]))
            assert copy["local"] and copy["id"] != source["id"]
            assert copy["meta"]["leaf"] == copy["messages"][1]["id"]
            assert copy["messages"][0]["meta"]["files"][0]["id"] == own["id"]
            assert copy["messages"][0]["meta"]["files"][0]["anchor"] == ""
            imported = next(x for x in report["entries"] if x["kind"] == "template")
            template = ok(b.get("/api/items/" + imported["id"]))
            assert template["owner"] == uid and template["name"] == "Aus Vorlage" and template["local"]
            assert "files" not in template["meta"]
            with db() as c:
                p = principal(c, uid)
                req = Send(
                    request="synthetic",
                    text="Weiter",
                    parent=copy["meta"]["leaf"],
                    chat=copy["id"],
                    models=["unused"],
                )
                ctx = pick_context(c, p, req, require(c, p, copy["id"], "chat"))
                assert ctx["files"] == []
            assert a.get("/api/chats/" + result["id"]).status_code == 404


def test_assignment_stale_or_forged_and_transaction_rollback():
    with start() as a:
        doc = ok(
            a.post(
                "/api/files",
                files={"file": ("Mein Text.txt", b"beispiel", "text/plain")},
                data={"local": True},
            )
        )
        file = {"name": "Test", "hash": digest(b"beispiel"), "id": "wrong", "anchor": "untrusted"}
        data = [
            open_webui(),
            {"format": "chatbob/1", "messages": [{"role": "user", "text": "datei", "files": [file]}]},
        ]
        plan = preview(a, data)
        ref = plan["entries"][1]["files"][0]
        links = {ref["key"]: ref["options"][0]["token"]}
        assert apply(a, data, plan, links={ref["key"]: doc["id"]}).status_code == 409
        assert apply(a, data, plan, [0], links=links).status_code == 422
        with db(True) as c:
            c.run("UPDATE resources SET rev=2 WHERE id=?", doc["id"])
        assert apply(a, data, plan, links=links).status_code == 409
        assert ok(a.get("/api/items?kind=chat"))["count"] == 0
        with db(True) as c:
            c.run("UPDATE resources SET rev=1 WHERE id=?", doc["id"])
        report = ok(apply(a, data, plan, [1], links=links, local=False, context=True))
        assert report["entries"][0]["local"] and report["entries"][0]["linked"] == 1
        assert "untrusted" not in a.get("/api/chats/" + report["entries"][0]["id"]).text


def test_import_approval_binds_exact_bytes_session_and_current_feature_rights():
    data = open_webui()
    with start() as a:
        _, b = account(a)
        with b:
            plan = preview(b, data)
            assert send(b, data, apply=True).status_code == 428
            assert apply(a, data, plan).status_code == 428
            assert apply(b, encode(data).encode() + b" ", plan).status_code == 428
            expired = cipher().encrypt_at_time(
                cipher().decrypt(plan["approval"].encode()), int(time()) - 310
            )
            assert apply(b, data, {**plan, "approval": expired.decode()}).status_code == 428
            for ids in ([], [-1], [0, 0], [1], [True], ["0"]):
                assert apply(b, data, plan, ids).status_code == 422
            assert apply(b, data, plan, owner="new").status_code == 422
            with db(True) as c:
                c.run("UPDATE groups SET rights=? WHERE id='all'", encode(["chat"]))
            assert apply(b, data, plan).status_code == 403 and send(b, data).status_code == 403
            assert ok(b.get("/api/items?kind=chat"))["count"] == 0


def test_double_click_import_is_atomic():
    with start() as a:
        data = chatgpt()
        plan = preview(a, data)
        with ThreadPoolExecutor(max_workers=2) as pool:
            result = list(pool.map(lambda _: ok(apply(a, data, plan)), range(2)))
        assert sorted(r["created"] for r in result) == [0, 1]
        assert ok(a.get("/api/items?kind=chat"))["count"] == 1


def test_archive_and_text_validation_reject_invalid_or_unsafe_formats(monkeypatch):
    symlink = ZipInfo("link")
    symlink.external_attr = 0o120777 << 16
    with start() as a:
        tests = [
            b"PK\x03\x04broken",
            b"\xff\x01",
            b'{"messages":[],"messages":[]}',
            b'{"x":NaN}',
            b"<html>",
            b"[" * 1800 + b"]" * 1800,
            {"format": "future", "messages": [{"role": "user", "content": "x"}]},
            {"messages": [{"role": "system", "content": "secret"}]},
            {
                "messages": [
                    {"role": "user", "content": "x", "id": "a", "parentId": "b"},
                    {"id": "b", "parentId": "a"},
                ]
            },
            {"messages": [{"id": "same", "role": "user", "content": "x"}, {"id": "same"}]},
            {"history": {"messages": {"key": {"role": "user", "content": "x", "id": "different"}}}},
            {"mapping": {"id": {"parent": "outside"}}},
            {
                "format": "chatbob/1",
                "messages": [{"id": "x", "role": "user", "text": "Gültig"}],
                "leaf": "gone",
            },
            archive([("../unsafe", b"ignored"), ("chats.json", [open_webui()])]),
            archive([(symlink, b"target"), ("chats.json", [open_webui()])]),
            archive([("unknown.json", [open_webui()])]),
        ]
        for data in tests:
            assert send(a, data).status_code == 422
        safe = archive([("conversations-000.json", [chatgpt()]), ("ignored.bin", b"ignored")])
        assert preview(a, safe)["entries"][0]["source"] == "ChatGPT"
        assert (
            preview(a, b"\xef\xbb\xbf" + encode(open_webui()).encode())["entries"][0]["source"]
            == "Open WebUI"
        )
        assert send(a, {"messages": [{"role": "user", "content": "x" * 300001}]}).status_code == 413
        assert send(a, {"messages": [{"role": "user", "content": "x"}] * 851}).status_code == 413
        assert send(a, [{}] * 501).status_code == 413
        assert send(a, {"format": "chatbob-template/1", "text": "{{x}}" * 101}).status_code == 413
        monkeypatch.setattr(imports, "MAX_BYTES", 8192)
        assert send(a, b"x" * 8193).status_code == 413
        compressed = archive([("conversations.json", b"x" * 8193)])
        assert len(compressed) < 8192 and send(a, compressed).status_code == 413
        assert not ok(a.get("/api/items?kind=chat"))["items"]
