"""Portable text and file templates. All data and grants are disposable."""

from io import BytesIO
from zipfile import ZipFile

import pytest

from server import exports
from server.chat import message
from server.db import cipher, db, decode, digest, encode
from server.office import binary
from server.policy import grant, make, principal

from .helpers import account, ok, start
from .test_assistant_templates import create, deck, letter, prepare
from .test_imports import apply, archive, preview, send


def export(a, template, rev=1):
    return a.get(f"/api/templates/{template['id']}/export?rev={rev}")


def template(a, file=None):
    data = {
        "text": "Frage zu {{Thema}}",
        "description": "Bericht",
        "fields": {"mode": "write", "tone": "knapp", "audience": "Team"},
        "format": "Markdown",
    }
    if file:
        data["files"] = [{"id": file["id"], "rev": 1, "anchor": "vertrauliche Position"}]
    return ok(a.post("/api/items", json={"kind": "template", "name": "Auswertung", "meta": data}))


def upload(a, raw, name="Unterlagen.txt", local=False):
    return ok(a.post("/api/files", files={"file": (name, raw)}, data={"local": local}))


def attach(plan):
    ref = plan["entries"][0]["files"][0]
    return {ref["key"]: ref["options"][0]["token"]}


def test_native_template_definition_duplicate_mapping_and_legacy_archive():
    with start() as a:
        raw = b"Synthetischer Inhalt 885"
        doc = upload(a, raw, local=True)
        obj = template(a, doc)
        assert export(a, obj, 2).status_code == 409
        data = ok(export(a, obj))
        assert data["format"] == "chatbob-template/1" and data["local"]
        assert data["files"] == [{"name": "Unterlagen.txt", "rev": 1, "hash": digest(raw)}]
        payload = encode(data)
        for value in (obj["id"], obj["owner"], doc["id"], "vertrauliche Position", "Synthetischer Inhalt"):
            assert value not in payload
        with ZipFile(BytesIO(a.get("/api/profile/export").content)) as z:
            extracted = decode(z.read("template/" + obj["id"] + ".json"))
            assert extracted == data
        # A foreign resource ID or unknown URL in a portable hint has no authority.
        data["files"][0].update(id=doc["id"], anchor="fremd", url="https://invalid.example/fremd")
        data.update(importSource="fremd", tools=["fremd"], model="fremd", approval="fremd")
        data["fields"]["action"] = {"navigate": "fremd"}
        uid, b = account(a)
        with b:
            assert export(b, obj).status_code == 404
            plan = preview(b, data)
            item = plan["entries"][0]
            assert item["files"][0]["options"] == []
            assert "fremd" not in encode(plan) and obj["id"] not in encode(plan)
            assert (
                item["settings"]["format"] == "Markdown" and item["settings"]["fields"]["tone"] == "knapp"
            )
            own = upload(b, raw, "Meine Datei.txt")
            plan = preview(b, data)
            links = attach(plan)
            assert apply(b, data, plan, links={"0-0": doc["id"]}).status_code == 409
            result = ok(apply(b, data, plan, links=links, local=False))["entries"][0]
            assert result["linked"] == 1 and result["local"]
            copy = ok(b.get("/api/items/" + result["id"]))
            assert copy["owner"] == uid and copy["name"] == obj["name"]
            assert copy["meta"]["files"] == [{"id": own["id"], "rev": 1, "anchor": ""}]
            assert copy["meta"]["fields"]["mode"] == "write"
            assert "fremd" not in encode(copy)
            second = ok(export(b, copy))
            assert "importStamp" not in encode(second) and own["id"] not in encode(second)
            assert preview(b, data)["entries"][0]["duplicate"]
            changed = {**data, "output": "Stichpunkte"}
            other = preview(b, changed)["entries"][0]
            assert not other["duplicate"] and other["conflict"]
            with db(True) as c:
                c.run("UPDATE groups SET rights=? WHERE id='all'", encode(["chat", "upload"]))
            assert export(b, copy).status_code == 403
        old = archive(
            [
                (
                    "index.json",
                    {
                        "format": "chatbob-profile/1",
                        "entries": [{"path": "template/old", "local": True, "name": "Archiv"}],
                    },
                ),
                (
                    "template/old.json",
                    {
                        "text": "Klassisch",
                        "format": "Tabelle",
                        "fields": {"audience": "Kurs"},
                        "files": [{"id": "fremd"}],
                    },
                ),
            ]
        )
        entry = preview(a, old)["entries"][0]
        assert (
            entry["local"]
            and entry["name"] == "Archiv"
            and entry["settings"] == {"format": "Tabelle", "fields": {"audience": "Kurs"}}
        )
        assert not entry["files"]


def test_template_requires_download_and_rechecks_after_generation(monkeypatch):
    with start() as a:
        uid, b = account(a)
        private = upload(a, b"Kontrolltext", "Geheim671.txt")
        with b:
            with db(True) as c:
                grant(c, private, "user", uid, ["use"])
            tpl = template(b, private)
            denied = ok(export(b, tpl))
            assert denied["omitted"] == 1 and denied["files"] == [] and denied["local"]
            assert private["name"] not in encode(denied)
            with db(True) as c:
                grant(c, private, "user", uid, ["use", "download"])
            allowed = ok(export(b, tpl))
            assert allowed["files"][0]["name"] == private["name"]
            before = exports._template_snapshot
            calls = []

            def revoke(*args):
                result = before(*args)
                if not calls:
                    with db(True) as c:
                        grant(c, private, "user", uid, [])
                calls.append(True)
                return result

            monkeypatch.setattr(exports, "_template_snapshot", revoke)
            response = export(b, tpl)
            assert response.status_code == 409 and len(calls) == 2
            assert private["name"] not in response.text and private["id"] not in response.text
            with ZipFile(BytesIO(b.get("/api/profile/export").content)) as z:
                raw = b"".join(z.read(name) for name in z.namelist())
                assert (
                    private["name"].encode() not in raw
                    and private["id"].encode() not in raw
                    and digest(b"Kontrolltext").encode() not in raw
                )


@pytest.mark.parametrize("ext,builder", [("docx", letter), ("pptx", deck)])
def test_copy_mode_needs_verified_file_and_permission_and_produces_a_valid_copy(ext, builder):
    with start() as a:
        raw = binary(builder())
        doc = upload(a, raw, "Original." + ext)
        source = create(a, doc)
        data = ok(export(a, source))
        uid, b = account(a)
        with b:
            plan = preview(b, data)
            assert plan["entries"][0]["blocked"]
            assert apply(b, data, plan).status_code == 422
            own = upload(b, raw, "Meine Datei." + ext, local=True)
            plan = preview(b, data)
            assert not plan["entries"][0]["blocked"]
            links = attach(plan)
            extra = {**data, "files": data["files"] * 2}
            invalid = preview(b, extra)
            assert invalid["entries"][0]["blocked"]
            assert apply(b, extra, invalid, links=attach(invalid)).status_code == 422
            with db(True) as c:
                c.run("UPDATE groups SET rights=? WHERE id='all'", encode(["chat", "upload", "export"]))
            assert preview(b, data)["entries"][0]["blocked"]
            assert apply(b, data, plan, links=links).status_code == 403
            with db(True) as c:
                c.run(
                    "UPDATE groups SET rights=? WHERE id='all'",
                    encode(["chat", "upload", "export", "office"]),
                )
            report = ok(apply(b, data, plan, links=links, local=False))
            obj = ok(b.get("/api/items/" + report["entries"][0]["id"]))
            assert obj["owner"] == uid and obj["local"] and obj["meta"]["files"][0]["id"] == own["id"]
            body = prepare(b, obj)
            assert body["approval"] and body["reviewed"]


def test_credentials_and_disallowed_sources_never_reach_preview_or_report():
    with start() as a:
        marker = "Passwort: nurTestdaten987"
        clean = {"format": "chatbob-template/1", "name": "Bericht", "text": "Lesbar"}
        inputs = [
            {**clean, "text": marker},
            {**clean, "fields": {"tone": marker}},
            {"command": "preview", "content": marker},
            {"messages": [{"role": "user", "content": marker}]},
            {"format": "future", "content": "unerkannt", "command": "unbekannt"},
            clean,
        ]
        for data in inputs[:-1]:
            response = send(a, data)
            assert response.status_code == 422 and marker not in response.text
        plan = preview(a, inputs)
        assert plan["protected"] == 4 and plan["skipped"] == 1 and marker not in encode(plan)
        report = ok(apply(a, inputs, plan))
        assert report["created"] == 1 and report["protected"] == 4 and marker not in encode(report)
        uid = ok(a.get("/api/boot"))["user"]["id"]
        with db(True) as c:
            assert marker not in encode(c.all("SELECT * FROM audit"))
            p = principal(c, uid)
            chat = make(c, p, "chat", "Quellen")
            mid = message(
                c,
                chat["id"],
                None,
                "assistant",
                p,
                "Kurzer Satz",
                meta={
                    "sources": [
                        {
                            "title": "Öffentlich",
                            "url": "https://docs.example.org/page?utm_source=abc",
                            "text": "intern",
                        },
                        {
                            "title": "Privat",
                            "url": "https://docs.example.org/token?key=synthetic",
                            "anchor": {"id": "intern"},
                        },
                        {"title": "Adresse", "url": "http://127.0.0.1/privat"},
                        {"title": "Anweisung", "url": "javascript:alert(1)"},
                    ]
                },
            )
            c.run("UPDATE resources SET meta=? WHERE id=?", encode({"leaf": mid}), chat["id"])
        result = ok(a.get("/api/chats/" + chat["id"] + "/export?format=json"))
        sources = result["messages"][0]["sources"]
        assert [x.get("url") for x in sources] == ["https://docs.example.org/page", None, None, None]
        assert "intern" not in encode(sources)


def test_local_source_and_graph_labels_survive_branch_and_profile_round_trip():
    with start() as a:
        uid = ok(a.get("/api/boot"))["user"]["id"]
        doc = upload(a, b"Keine Textweitergabe", "Lokal.txt", local=True)
        with db(True) as c:
            p = principal(c, uid)
            chat = make(c, p, "chat", "Nicht extern")
            root = message(c, chat["id"], None, "user", p, "Kurzfrage")
            leaf = message(
                c,
                chat["id"],
                root,
                "assistant",
                p,
                "Überblick",
                meta={"context": [{"kind": "file", "id": doc["id"]}]},
            )
            sibling = message(c, chat["id"], root, "assistant", p, "Alternative")
            c.run("UPDATE resources SET meta=? WHERE id=?", encode({"leaf": leaf}), chat["id"])
        single = ok(a.get("/api/chats/" + chat["id"] + "/export?format=json"))
        with ZipFile(BytesIO(a.get("/api/profile/export").content)) as z:
            full = decode(z.read("chat/" + chat["id"] + ".json"))
        assert len(single["messages"]) == 2 and len(full["messages"]) == 3
        for data in (single, full):
            assert data["local"] and data["leaf"] == data["messages"][1]["id"]
            assert all(m["parent"] == data["messages"][0]["id"] for m in data["messages"][1:])
            assert not any(
                v in encode(data) for v in (doc["name"], doc["id"], leaf, root, sibling, chat["id"])
            )
        _, b = account(a)
        with b:
            plan = preview(b, full)
            report = ok(apply(b, full, plan, local=False))
            stored = ok(b.get("/api/chats/" + report["entries"][0]["id"]))
            assert stored["local"] and stored["meta"]["leaf"] == stored["messages"][1]["id"]
            assert not any("files" in m["meta"] or "context" in m["meta"] for m in stored["messages"])


def test_legacy_approval_does_not_authorize_new_template_settings():
    with start() as a:
        data = {
            "format": "chatbob-template/1",
            "name": "Prüfen",
            "text": "Haupttext",
            "output": "Zusatzanweisung",
        }
        plan = preview(a, data)
        with db() as c:
            sid = c.one("SELECT id FROM sessions WHERE kind='browser'")["id"]
        old = digest(encode(["private-import/1", sid, digest(encode(data).encode())]))
        previous = {**plan, "approval": cipher().encrypt(old.encode()).decode()}
        assert apply(a, data, previous).status_code == 428
        assert not ok(a.get("/api/items?kind=template"))["items"]
        assert ok(apply(a, data, plan))["created"] == 1
