"""Opt-in, synthetic, strictly sequential external tests. No credentials in the report."""

import os

import pytest

from .helpers import ok, provider, start
from .test_chat import finish, question

pytestmark = pytest.mark.skipif(not os.getenv("CHATBOB_TEST_KEY"), reason="Real provider explicitly opt-in")


def live_client(a):
    base = os.getenv("CHATBOB_TEST_URL", "https://api.airouter.ch/v1")
    return provider(
        a,
        base,
        key=os.environ["CHATBOB_TEST_KEY"],
        name="AI Router",
        internal=False,
        exact=os.getenv("CHATBOB_TEST_MODEL", "Qwen4-35B-A3B"),
        manual={"context": 32768, "output": 2048},
    )


def send_live(a, q):
    plan = ok(a.post("/api/plan", json=q))
    assert plan["consent"]
    info = ok(a.post("/api/send", json={**q, "approval": plan["approval"]}))
    reply = finish(a, info, 180)[0]
    assert reply["state"] == "done", reply["meta"].get("error")
    return reply


def test_live_chat():
    with start() as a:
        co, m = live_client(a)
        probe = ok(a.post(f"/api/connections/{co}/probe", json={"action": "models"}))
        assert probe["ok"], probe.get("error")
        assert any(item["id"] == "Qwen4-35B-A3B" for item in probe["models"])
        data = send_live(a, question(m, "Wie viel sind 4 mal 150? Antworte nur mit einer Zahl."))
        assert "600" in data["text"]
        assert os.environ["CHATBOB_TEST_KEY"] not in str(data)
        print(
            "Model count",
            len(probe["models"]),
            "TTFT ms",
            data["meta"]["first"],
            "total ms",
            data["meta"]["duration"],
        )


def test_live_office():
    from .test_documents import change, upload

    with start() as a:
        _co, m = live_client(a)
        f = upload(a, "Kosten.xlsx")
        q = question(
            m,
            "Erhöhe nur den Speicherpreis um zehn Prozent. Lass alle Formeln stehen.",
            edit=True,
            files=[{"id": f["id"], "rev": 1, "anchor": "Planung!C3"}],
        )
        result = send_live(a, q)
        eid = result["meta"]["proposal"]
        draft = ok(a.get("/api/edits/" + eid))
        assert len(draft["changes"]) == 1
        data = ok(change(a, f, draft["changes"], proposal=eid, decision=True))
        assert data["view"]["sheets"][0]["cells"]["D5"]["value"] == 3360
        follow = question(
            m,
            "Warum sind es genau 60 Euro mehr? Nenne die vier Stück und die beiden Einzelpreise in einem Satz.",
            chat=result["chat"],
            parent=result["id"],
        )
        why = send_live(a, follow)
        assert all(term in why["text"] for term in ("150", "165", "60")), why["text"][:150]
        assert why["meta"]["context"][0]["rev"] == 2
        last = ok(change(a, f, [{"target": "Planung!B3", "before": 4, "value": 5}], base=2))
        assert last["view"]["sheets"][1]["cells"]["B1"]["value"] == 3525
        print("AI proposal verified, v2 = 3360, v3 = 3525. Follow-up:", why["text"][:250])


def test_live_docx_pptx():
    from io import BytesIO

    from docx import Document
    from pptx import Presentation

    from .test_documents import change, get, upload

    with start() as a:
        _, model = live_client(a)
        for name, value in [
            ("Bericht.docx", "Die Server kosten insgesamt 2.400 Euro."),
            ("Vortrag.pptx", "Netzwerk und Anschlüsse"),
        ]:
            file = upload(a, name)
            if name.endswith(".pptx"):
                slide = Presentation(BytesIO(get(a, file))).slides[2]
                anchor = f"S{slide.slide_id}.{slide.shapes.title.shape_id}"
            else:
                anchor = "P2"
            req = question(
                model,
                "Ersetze nur den Text an der markierten Stelle exakt durch „" + value + "“.",
                edit=True,
                files=[{"id": file["id"], "rev": 1, "anchor": anchor}],
            )
            result = send_live(a, req)
            eid = result["meta"]["proposal"]
            draft = ok(a.get("/api/edits/" + eid))
            assert len(draft["changes"]) == 1 and draft["changes"][0]["target"] == anchor
            ok(change(a, file, draft["changes"], proposal=eid, decision=True))
            raw = BytesIO(get(a, file))
            if name.endswith(".docx"):
                doc = Document(raw)
                assert (
                    doc.paragraphs[1].text == value and len(doc.inline_shapes) == 1 and len(doc.tables) == 1
                )
            else:
                slides = Presentation(raw)
                assert (
                    slides.slides[2].shapes.title.text == value
                    and slides.slides[2].notes_slide.notes_text_frame.text == "Notiz 3"
                )
            print("Verified Office:", name, anchor)


def test_live_preset_de():
    import json
    from pathlib import Path

    from server.bootstrap import stage

    sample = Path(".local/voice-build/heute-ist-ein-schoener-tag.wav")
    if not sample.exists():
        pytest.skip("German eSpeak test sample not generated")
    stage(os.environ["CHATBOB_TEST_KEY"])
    with start() as a:
        catalog = ok(a.get("/api/catalog"))
        speech = catalog["services"]
        service = speech["stt"]
        scope = {
            "connection": service["connection"],
            "connectionRev": service["rev"],
            "model": service["model"],
            "consent": True,
        }
        result = ok(
            a.post(
                "/api/voice/stt",
                data={"language": "de", "scope": json.dumps(scope)},
                files={"file": ("clip.wav", sample.read_bytes(), "audio/wav")},
            )
        )
        print("DE synthetic recognition", result["text"][:180])
        assert "tag" in result["text"].lower()
        answer = send_live(
            a,
            question(
                catalog["models"][0]["id"],
                "Nenne das letzte Wort dieses Satzes ohne Satzzeichen: " + result["text"],
            ),
        )
        assert "tag" in answer["text"].lower()


def test_live_services():
    with start() as a:
        co, _m = live_client(a)
        for k, model in [
            ("embedding", "Qwen3-Embedding"),
            ("rerank", "Qwen3-Reranker"),
            ("tts", "kokoro"),
            ("stt", "whisper-large-v3-turbo"),
        ]:
            ok(a.put("/api/services/" + k, json={"connection": co, "model": model, "voice": "af_heart"}))
        f = ok(
            a.post(
                "/api/files/new",
                json={
                    "name": "Test.txt",
                    "text": "Die Werkstatt hat einen Server.\nIm Garten blühen Rosen.",
                },
            )
        )
        data = {
            "files": [{"id": f["id"]}],
            "query": "Computer im Büro",
            "semantic": True,
            "rerank": True,
            "consent": True,
            "targets": ok(a.get("/api/catalog"))["services"],
        }
        assert a.post("/api/knowledge/query", json={**data, "local": True}).status_code == 403
        found = ok(a.post("/api/knowledge/query", json=data))
        assert found[0]["anchor"] == "L1" and "rank" in found[0]
        print("hybrid ranking", found[0]["anchor"])
        from json import dumps

        speech = ok(a.get("/api/catalog"))["services"]

        def voice_scope(kind):
            service = speech[kind]
            return {
                "connection": service["connection"],
                "connectionRev": service["rev"],
                "model": service["model"],
                "consent": True,
            }

        r = a.post(
            "/api/voice/tts",
            json={**voice_scope("tts"), "text": "Good morning. Please check the server costs on Monday."},
        )
        assert r.status_code == 200 and r.content.startswith(b"RIFF"), r.status_code
        result = ok(
            a.post(
                "/api/voice/stt",
                data={"language": "en", "scope": dumps(voice_scope("stt"))},
                files={"file": ("clip.wav", r.content, "audio/wav")},
            )
        )
        assert "monday" in result["text"].lower()
        print("voice round trip", len(r.content), "bytes", result["text"])
