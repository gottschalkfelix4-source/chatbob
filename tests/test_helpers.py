"""Synthetic model calls and WebM track identification, isolated from the user's installation."""

from server.db import db
from server.fileguard import media_type, webm_video
from server.formats import render

from .gateway import gateway
from .helpers import account, ok, provider, start
from .test_boundaries import chat, url
from .test_documents import upload


def configure(a, co, kind):
    return ok(a.put("/api/services/" + kind, json={"connection": co, "model": "team/chat-35b"}))


def confirm(a, body):
    return ok(a.post("/api/helpers/preview", json=body))


def run(a, body, plan):
    return a.post("/api/helpers/run", json={**body, "approval": plan["approval"]})


def test_reviewed_branch_scoped_title_once_and_summary_after_edits():
    with gateway(0.001) as gw, start() as a:
        co, m = provider(a, url(gw))
        configure(a, co, "title")
        configure(a, co, "summary")
        data, msg = chat(a, m)
        req = {"kind": "title", "source": data["chat"], "leaf": msg["id"]}
        plan = confirm(a, req)
        assert plan["scope"]["turns"] == 2 and "2+3" in plan["input"]
        assert gw.calls == 1
        assert run(a, {**req, "kind": "summary"}, plan).status_code == 409
        assert ok(run(a, req, plan))["text"] == "5"
        assert run(a, req, plan).status_code == 428
        new = {**req, "kind": "summary"}
        stale = confirm(a, new)
        ok(a.patch("/api/items/" + data["chat"], json={"name": "Neu"}))
        assert run(a, new, stale).status_code == 409
        assert gw.calls == 2
        with db() as c:
            assert not c.one("SELECT 1 FROM usage WHERE json_extract(counters,'$._held')")
            assert c.one("SELECT name FROM resources WHERE id=?", data["chat"])["name"] == "Neu"


def test_recheck_revocation_and_memory_never_written_or_accepted_from_other_account():
    with gateway(0.001) as gw, start() as a:
        uid, b = account(a)
        co, m = provider(a, url(gw), users=[uid])
        configure(a, co, "memory")
        req = {"kind": "memory", "text": "Bitte antworte knapp."}
        assert b.post("/api/helpers/preview", json={**req, "text": "Passwort geheim"}).status_code == 422
        plan = confirm(b, req)
        assert run(a, req, plan).status_code == 428
        assert ok(run(b, req, plan))["text"]
        assert ok(b.get("/api/memory")) == []
        ticket = confirm(b, req)
        with db(True) as c:
            c.run("DELETE FROM grants WHERE object=?", m)
        assert run(b, req, ticket).status_code in (403, 404)
        assert gw.calls == 1 and "memory" not in ok(b.get("/api/catalog"))["services"]
        b.close()


def test_T21_helper_denies_remote_when_project_or_file_local():
    with gateway(0.001) as gw, start() as a:
        co, m = provider(a, url(gw), manual={"caps": {"vision": {"state": "manual", "reason": "Testbild"}}})
        for kind in ("ocr", "title", "summary", "memory"):
            configure(a, co, kind)
        data, resp = chat(a, m, local=True)
        f = upload(a, "Scan.pdf")
        req = {"kind": "ocr", "source": f["id"], "rev": 1, "page": 1}
        ticket = confirm(a, req)
        assert ok(run(a, req, ticket))["text"]
        ok(a.patch("/api/items/" + f["id"], json={"local": True}))
        with db(True) as c:
            c.run("UPDATE resources SET meta=json_set(meta,'$.forwarding',1) WHERE id=?", co)
        for body in (
            req,
            {"kind": "title", "source": data["chat"], "leaf": resp["id"]},
            {"kind": "summary", "source": data["chat"]},
            {"kind": "memory", "local": True, "text": "Kurz"},
        ):
            assert a.post("/api/helpers/preview", json=body).status_code == 403
        assert gw.calls == 2


def test_webm_checks_ebml_container_tree_and_ignores_tags_in_audio_payload():
    header = b"\x1a\x45\xdf\xa3\x80\x18\x53\x80\x67\xff"
    track = b"\x16\x54\xae\x6b\x85\xae\x83\x83\x81"
    video = header + track + b"\x01"
    audio = header + track + b"\x02" + b"\xec\x8a" + track + b"\x01"
    assert webm_video(video) and not webm_video(video[:-1])
    assert not webm_video(audio)
    assert media_type(video, "webm") == "video/webm"
    assert render(video, "webm")["type"] == "video" and render(audio, "webm")["type"] == "audio"
