"""Opt-in, synthetic, strictly sequential model tests. No credentials in the report."""

import os

import pytest

from .helpers import ok, provider, start
from .local_workbook import check_explanation
from .test_chat import finish, question

LOCAL = os.getenv("CHATBOB_LOCAL_TEXT_TEST") == "1"
LOCAL_MODEL = "qwen3:4b-instruct-2507-q4_K_M"
LOCAL_KEY = "synthetic-loopback-test-only"
pytestmark = pytest.mark.skipif(
    not LOCAL and not os.getenv("CHATBOB_TEST_KEY"), reason="Real provider explicitly opt-in"
)


def live_client(a):
    if LOCAL:
        # A separate, non-persistent profile. Never forward a provider key to a local service.
        return provider(
            a,
            "http://127.0.0.1:11434/v1",
            key=LOCAL_KEY,
            name="Local Qwen3 test",
            internal=True,
            forwarding=True,
            timeout=600,
            idle=180,
            exact=LOCAL_MODEL,
            manual={
                "context": 8192,
                "output": 1024,
                "params": {"temperature": 0, "response_format": {"type": "text"}},
            },
        )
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
    if LOCAL and q.get("edit"):
        q = {**q, "params": {"response_format": {"type": "json_object"}}}
    plan = ok(a.post("/api/plan", json=q))
    assert plan["consent"]
    info = ok(a.post("/api/send", json={**q, "approval": plan["approval"]}))
    reply = finish(a, info, 620 if LOCAL else 180)[0]
    assert reply["state"] == "done", reply["meta"].get("error")
    return reply


def test_live_chat():
    with start() as a:
        co, m = live_client(a)
        probe = ok(a.post(f"/api/connections/{co}/probe", json={"action": "models"}))
        assert probe["ok"], probe.get("error")
        expected = LOCAL_MODEL if LOCAL else os.getenv("CHATBOB_TEST_MODEL", "Qwen4-35B-A3B")
        assert any(item["id"] == expected for item in probe["models"])
        data = send_live(a, question(m, "Wie viel sind 4 mal 150? Antworte nur mit einer Zahl."))
        assert "600" in data["text"]
        assert (LOCAL_KEY if LOCAL else os.environ["CHATBOB_TEST_KEY"]) not in str(data)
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
        check_explanation(why["text"])
        assert why["meta"]["context"][0]["rev"] == 2
        proof = why["meta"]["context"][0]["difference"]
        assert (
            proof["target"] == "Planung!C3"
            and proof["factor"] == "Planung!B3"
            and float(proof["difference"]) == 60
        )
        last = ok(change(a, f, [{"target": "Planung!B3", "before": 4, "value": 5}], base=2))
        assert last["view"]["sheets"][1]["cells"]["B1"]["value"] == 3525
        print("AI proposal verified, v2 = 3360, v3 = 3525. Follow-up:", why["text"][:250])


def test_live_large_customer_sheet():
    from io import BytesIO

    from openpyxl import load_workbook

    from .test_documents import change, get
    from .test_office_followup import large_customers

    with start() as api:
        _, model = live_client(api)
        f = large_customers(api)
        response = send_live(
            api,
            question(
                model,
                "Ändere nur das Telefon von Sonnenhang auf 01234. Behalte die führende Null.",
                edit=True,
                files=[{"id": f["id"], "rev": 1}],
            ),
        )
        eid = response["meta"]["proposal"]
        draft = ok(api.get("/api/edits/" + eid))
        assert draft["changes"] == [{"target": "Kunden!C448", "before": "0150446", "value": "01234"}]
        ok(change(api, f, draft["changes"], proposal=eid, decision=True))
        sheet = load_workbook(BytesIO(get(api, f))).active
        assert sheet["C448"].value == "01234" and sheet["C449"].value == "0150447"


def test_live_office_restyle_sequence():
    """Keep the original file, its data and the user's last accepted version across short prompts."""
    from io import BytesIO

    from openpyxl import load_workbook

    from server.sheet_design import PALETTES

    from .test_documents import change, get

    with start() as api:
        _, model = live_client(api)
        turn = send_live(
            api,
            question(
                model,
                "Erstelle eine Excel-Datei mit den Spalten Artikel und Menge. Nur zwei Zeilen Papier mit 12 und Ordner mit 6. Mengen nur als Zahlen. Keine Summenzeile.",
            ),
        )
        f = turn["meta"]["generated"]
        initial = get(api, f)
        for base, instruction in enumerate(
            (
                "Mach die Formatierung schön.",
                "Ändere die Menge für Papier auf 18 und mach das Layout grün.",
                "Füge zwei weitere Zeilen hinzu. Trage Hefte mit Menge 9 und Stifte mit Menge 7 ein. Mach das Design violett.",
                "Erhöhe jetzt nur die Menge für Hefte auf 11.",
            ),
            1,
        ):
            previous = get(api, f)
            turn = send_live(
                api,
                question(
                    model,
                    instruction,
                    chat=turn["chat"],
                    parent=turn["id"],
                    edit=True,
                    files=[{"id": f["id"], "rev": base}],
                ),
            )
            eid = turn["meta"]["proposal"]
            draft = ok(api.get("/api/edits/" + eid))
            assert draft["object"] == f["id"] and draft["base"] == base
            ops = draft["changes"]
            assert get(api, f) == previous
            if base <= 3:
                assert ops[-1]["op"] == "design"
                if base == 1:
                    assert len(ops) == 1
            else:
                assert len(ops) == 1 and ops[0]["value"] == 11
            saved = ok(change(api, f, ops, base=base, proposal=eid, decision=True))
            assert saved["rev"] == base + 1 and saved["file"]["id"] == f["id"]
            sheet = load_workbook(BytesIO(get(api, f))).active
            rows = list(sheet.values)
            assert ("Papier", 12 if base == 1 else 18) in rows and ("Ordner", 6) in rows
            if base >= 3:
                assert ("Hefte", 9 if base == 3 else 11) in rows and ("Stifte", 7) in rows
            theme = ops[-1]["value"] if base == 1 else "green" if base == 2 else "violet"
            assert sheet["A1"].fill.fgColor.rgb.endswith(PALETTES[theme].header)
            print("Verified revision", base + 1, theme)
        assert get(api, f, 1) == initial


@pytest.mark.parametrize(
    "name,request_text,title",
    [
        (
            "Bericht.docx",
            "Ersetze nur die Überschrift Investition durch Investitionsplan und mach das Layout grün.",
            "Investitionsplan",
        ),
        (
            "Vortrag.pptx",
            "Ersetze nur den Titel der dritten Folie durch Netzwerkplanung und mach das Layout grün.",
            "Netzwerkplanung",
        ),
    ],
)
def test_live_mixed_design(name, request_text, title):
    from io import BytesIO

    from docx import Document
    from pptx import Presentation

    from .test_documents import change, get, upload

    with start() as api:
        _, model = live_client(api)
        f = upload(api, name)
        previous = get(api, f)
        turn = send_live(api, question(model, request_text, edit=True, files=[{"id": f["id"], "rev": 1}]))
        eid = turn["meta"]["proposal"]
        draft = ok(api.get("/api/edits/" + eid))
        data, style = draft["changes"]
        assert data["value"] == title and style == {"target": "@design", "op": "design", "value": "green"}
        assert get(api, f) == previous
        saved = ok(change(api, f, draft["changes"], proposal=eid, decision=True))
        assert saved["rev"] == 2 and saved["view"]["appearance"]
        result = BytesIO(get(api, f))
        if name.endswith(".docx"):
            doc = Document(result)
            assert doc.paragraphs[0].text == title and len(doc.tables) == len(doc.inline_shapes) == 1
        else:
            slide = Presentation(result).slides[2]
            assert slide.shapes.title.text == title and slide.notes_slide.notes_text_frame.text == "Notiz 3"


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


@pytest.mark.skipif(LOCAL, reason="External speech preset excluded from local text model checks")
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


@pytest.mark.skipif(LOCAL, reason="External services excluded from local text model checks")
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


def test_live_chart_title():
    from io import BytesIO

    from openpyxl import load_workbook

    from server.sheets import new_book

    from .test_documents import change, get

    with start() as api:
        _, model = live_client(api)
        raw = new_book(True)
        f = ok(api.post("/api/files", files={"file": ("Kosten.xlsx", raw)}))
        anchor = "Planung!Diagramm 1"
        result = send_live(
            api,
            question(
                model,
                "Ändere ausschließlich den Diagrammtitel in „Investitionen“.",
                files=[{"id": f["id"], "rev": 1, "anchor": anchor}],
                edit=True,
            ),
        )
        identifier = result["meta"]["proposal"]
        draft = ok(api.get("/api/edits/" + identifier))
        assert get(api, f) == raw
        assert draft["changes"] == [
            {"target": anchor, "before": "Kosten je Posten", "value": "Investitionen"}
        ]
        accepted = ok(change(api, f, draft["changes"], proposal=identifier, decision=True))
        assert accepted["rev"] == 2
        after = get(api, f)
        chart = load_workbook(BytesIO(after)).active._charts[0]
        assert chart.title.tx.rich.p[0].r[0].t == "Investitionen"
        assert chart.series[0].val.numRef.f == "'Planung'!$D$2:$D$4"
        assert load_workbook(BytesIO(after), data_only=True)["Bericht"]["B1"].value == 3300
        print("Real chart title accepted. Amount, references and v1 preserved.")


@pytest.mark.parametrize("with_chart", [False, True])
def test_live_generated_workbook_sequence(with_chart):
    from io import BytesIO

    from openpyxl import load_workbook

    from .test_documents import change, get

    with start() as api:
        _, model = live_client(api)
        result = send_live(
            api,
            question(
                model,
                "Erstelle eine Excel-Datei zum Materialbedarf mit genau einer Tabelle, zwei Spalten Artikel und Menge "
                "und nur den beiden Zeilen Papier mit 12 und Ordner mit 6. Mengen nur als Zahlen. Keine Summenzeile."
                + (" Ergänze ein Balkendiagramm aus dieser Tabelle." if with_chart else ""),
            ),
        )
        f = result["meta"]["generated"]
        assert f["name"].lower().endswith(".xlsx")
        first = get(api, f)
        initial = load_workbook(BytesIO(first))
        print(
            "Generated sheet layout",
            [
                (s.title, s.auto_filter.ref, s.max_row, s.max_column, [str(c.value)[:32] for c in s[1]])
                for s in initial
            ],
        )

        def rows(raw):
            return list(load_workbook(BytesIO(raw)).active.values)

        assert any(row[:2] == ("Papier", 12) for row in rows(first))
        if with_chart:
            assert len(initial.active._charts) == 1
            assert initial.active._charts[0].barDir == "bar"
        for base, instruction in enumerate(
            (
                "Ändere nur die Menge für Papier von 12 auf 18.",
                "Füge zwei weitere Zeilen hinzu. Trage Hefte mit Menge 9 und Stifte mit Menge 7 ein.",
            ),
            1,
        ):
            previous = get(api, f)
            result = send_live(
                api,
                question(
                    model,
                    instruction,
                    chat=result["chat"],
                    parent=result["id"],
                    edit=True,
                    files=[{"id": f["id"], "rev": base}],
                ),
            )
            identifier = result["meta"]["proposal"]
            draft = ok(api.get("/api/edits/" + identifier))
            assert draft["object"] == f["id"] and draft["base"] == base
            assert get(api, f) == previous
            accepted = ok(change(api, f, draft["changes"], base=base, proposal=identifier, decision=True))
            assert accepted["file"]["id"] == f["id"] and accepted["rev"] == base + 1
            r = rows(get(api, f))
            assert ("Papier", 18) in r and ("Ordner", 6) in r
            if base == 2:
                assert ("Hefte", 9) in r and ("Stifte", 7) in r
                if with_chart:
                    grown = load_workbook(BytesIO(get(api, f))).active
                    chart = grown._charts[0]
                    assert chart.series[0].val.numRef.f.endswith("$B$2:$B$5")
                    assert chart.series[0].cat.numRef.f.endswith("$A$2:$A$5")
                    assert chart.anchor._from.row == initial.active._charts[0].anchor._from.row + 2
                    assert grown.auto_filter.ref == "A1:B5"
            print(
                "Generated workbook. Accepted version",
                base + 1,
                "after",
                len(draft["changes"]),
                "direct edits.",
            )
        assert get(api, f, 1) == first
        assert [x["rev"] for x in ok(api.get("/api/files/" + f["id"] + "/versions"))] == [3, 2, 1]


def test_live_powerpoint_cell():
    from io import BytesIO

    from pptx import Presentation

    from .test_documents import change, get
    from .test_slide_objects import deck

    with start() as api:
        _, model = live_client(api)
        raw = deck()
        f = ok(api.post("/api/files", files={"file": ("Einkauf.pptx", raw)}))
        anchor = "S258.3.r2c2"
        result = send_live(
            api,
            question(
                model,
                "Ändere ausschließlich die markierte Tabellenzelle von „12 Pakete“ auf „14 Pakete“.",
                files=[{"id": f["id"], "rev": 1, "anchor": anchor}],
                edit=True,
            ),
        )
        identifier = result["meta"]["proposal"]
        draft = ok(api.get("/api/edits/" + identifier))
        assert get(api, f) == raw
        assert draft["changes"] == [{"target": anchor, "before": "12 Pakete", "value": "14 Pakete"}]
        accepted = ok(change(api, f, draft["changes"], proposal=identifier, decision=True))
        assert accepted["rev"] == 2
        slide = Presentation(BytesIO(get(api, f))).slides[2]
        table = slide.shapes[1].table
        assert table.cell(1, 1).text == "14 Pakete" and table.cell(1, 0).text == "Papier"
        assert table.cell(1, 1).text_frame.paragraphs[0].runs[0].font.bold
        assert slide.notes_slide.notes_text_frame.text == "Vertrauliche Notiz 3"
        print("Real slide table cell accepted. Neighbours, styling, notes and v1 preserved.")


def test_live_whole_table_result():
    import re

    from .test_table_math import wide

    with start() as api:
        _, model = live_client(api)
        f = ok(api.post("/api/files", files={"file": ("Umsatz.xlsx", wide())}))
        result = send_live(
            api,
            question(
                model, "Wie hoch ist die Summe aller Werte in Spalte B?", files=[{"id": f["id"], "rev": 1}]
            ),
        )
        source = next(f for f in result["meta"]["context"] if f.get("kind") == "file")
        assert source["calculation"]["value"] == "23860.2" and source["calculation"]["count"] == 1200
        assert source["count"] == 2 and source["calculation"]["range"] == "Projekt A!B2:B1201"
        assert re.search(r"23[.,\s]?860[,.]2(?:0)?\b", result["text"])
        print("Real model reported verified total across 1,200 rows with two boundary samples.")


def test_live_calculated_workbook():
    """Request T11 from the chat endpoint, grow it, then read the downloaded XLSX."""
    from .test_calculated_books import APPEND, REQUEST, verify
    from .test_documents import change, get

    with start() as api:
        _, model = live_client(api)
        initial = send_live(api, question(model, REQUEST))
        f = initial["meta"]["generated"]
        assert f["name"] == "Kosten.xlsx"
        before = get(api, f)
        verify(before, 3300, [2400, 600, 300])
        assert f["outline"]["rows"] == 3 and f["outline"]["total"] == 3300
        result = send_live(
            api,
            question(
                model,
                APPEND,
                chat=initial["chat"],
                parent=initial["id"],
                edit=True,
                files=[{"id": f["id"], "rev": 1}],
            ),
        )
        eid = result["meta"]["proposal"]
        draft = ok(api.get("/api/edits/" + eid))
        assert draft["object"] == f["id"] and draft["base"] == 1 and len(draft["changes"]) == 6
        assert get(api, f) == before
        saved = ok(change(api, f, draft["changes"], base=1, proposal=eid, decision=True))
        assert saved["file"]["id"] == f["id"] and saved["rev"] == 2
        verify(get(api, f), 3436, [2400, 600, 300, 36, 100])
        print(
            "Created workbook, verified computed cells, chart and report before and after append: 3300 -> 3436."
        )
