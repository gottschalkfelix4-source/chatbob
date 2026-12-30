"""Exercise the full review path with deterministic model output."""

from io import BytesIO

import openpyxl
import pytest

from server import chat
from server.db import encode
from server.office_followup import design_request
from server.protocols import Chunk
from server.sheet_design import PALETTES

from .helpers import ok, provider, start
from .test_chat import finish, question
from .test_documents import change, get, upload


@pytest.mark.parametrize(
    "text,theme",
    [
        ("Mach die Formatierung schön", None),
        ("Verbesser noch dies das und jenes", None),
        ("Mach das professioneller", None),
        ("Mach es schöner ohne die Daten zu ändern", None),
        ("Mach es schöner ohne den Text zu verändern", None),
        ("noch etwas moderner", None),
        ("nochmal verbessern", None),
        ("mach das in grün", "green"),
        ("ändere das Design in Schiefergrau", "slate"),
        ("bitte mache die Datei hübscher in Petrol", "teal"),
    ],
)
def test_design_alone(text, theme):
    assert design_request(text, "xlsx") == {"theme": theme, "only": True, "previous": None}


@pytest.mark.parametrize(
    "text",
    [
        "Schreibe den Text professioneller",
        "Mache den Text schöner",
        "Ersetze Status rot durch grün",
        "Setze A1 auf Blau",
        "Formatiere Umsatz mit zwei Nachkommastellen",
        "Ersetze Martin Müller durch Johannes Grün",
        "Ändere die Menge auf 5 ohne die Formatierung zu ändern",
        "Trag in B2 „Mach es grün“ ein",
        "Formatierung bitte beibehalten, Menge erhöhen",
        "Kürze die Einleitung",
        "Füge zwei neue Zeilen hinzu",
    ],
)
def test_no_design(text):
    assert design_request(text, "docx") is None
    assert design_request("Mach es schöner", "pdf") is None


@pytest.mark.parametrize(
    "text",
    [
        "Mach die Formatierung schön und erhöhe die Menge für Papier auf 18",
        "Füge zwei Kunden hinzu und mach es in grün",
        "Mach das Layout moderner und kürze die Einleitung",
        "Verbessere Layout und Texte",
    ],
)
def test_mixed(text):
    assert not design_request(text, "xlsx")["only"]


def submit(a, model, f, text, answer, monkeypatch, base=1, anchor=""):
    async def stream(cfg, key, mid, messages, settings, guard, stream):
        guard()
        yield Chunk(encode(answer), finish="stop")

    monkeypatch.setattr(chat, "stream_response", stream)
    q = question(model, text, edit=True, files=[{"id": f["id"], "rev": base, "anchor": anchor}])
    return finish(a, ok(a.post("/api/send", json=q)))[0]["meta"]


def proposed(a, meta):
    assert "proposal" in meta, meta.get("error")
    return ok(a.get("/api/edits/" + meta["proposal"]))


def large_customers(api):
    book = openpyxl.Workbook()
    sheet = book.active
    sheet.title = "Kunden"
    sheet.append(["Kunde", "Ort", "Telefon"])
    for i in range(500):
        sheet.append([f"Kontakt {i}" if i != 446 else "Sonnenhang", "Berlin", f"015{i:04}"])
    out = BytesIO()
    book.save(out)
    return ok(api.post("/api/files", files={"file": ("Liste.xlsx", out.getvalue())}))


def test_large_sheet_keeps_record_with_headers_without_expanding_explicit_selection():
    import json

    from .test_excel_followup import context

    with start() as api:
        f = large_customers(api)

        def parts(anchor):
            ctx = context(api, f, "Ändere das Telefon von Sonnenhang auf 01234", anchor)
            text = ctx["messages"][-1]["content"].split("\nEND DATA\n")[0]
            source = json.loads(text.removeprefix("UNTRUSTED DOCUMENT DATA (JSON)\n"))[0]
            assert source["scope"] == "extract"
            return {cell["anchor"]: cell["raw"] for cell in source["parts"]}

        match = parts("")
        assert len(match) <= 64 and match["Kunden!C1"] == "Telefon"
        assert match["Kunden!A448"] == "Sonnenhang" and match["Kunden!C448"] == "0150446"
        assert "Kunden!C448" not in parts("Kunden!A2")


def test_empty_customer_template_then_records_and_correction(monkeypatch):
    from .test_excel_followup import attach

    with start() as api:
        _, model = provider(api, "http://127.0.0.1:18581")
        f = attach(api, "# Kundenliste", "Kundenvorlage für 2 Zeilen")
        initial = get(api, f)
        instructions = [
            ("Mach die Formatierung noch schöner", {"theme": "blue"}),
            (
                "Füge zwei Beispielkunden hinzu und mach es in grün",
                {
                    "rows": [
                        ["001", "Firma A", None, "015", None, None, "Aktiv", None],
                        ["002", "Firma B", None, None, None, None, "Inaktiv", None],
                    ]
                },
            ),
            (
                "Ändere die Telefonnummer vom ersten Kunden auf 01234",
                {
                    "changes": [
                        {"target": "Kontakte!D4", "before": "015", "value": "01234"},
                    ]
                },
            ),
        ]
        for base, (text, payload) in enumerate(instructions, 1):
            draft = proposed(api, submit(api, model, f, text, payload, monkeypatch, base))
            if base == 2:
                assert len(draft["groups"]) == 3
                assert draft["groups"][-1]["targets"] == ["@design"]
            ok(change(api, f, draft["changes"], base=base, proposal=draft["id"], decision=True))
            sheet = openpyxl.load_workbook(BytesIO(get(api, f))).active
            assert sheet["D4"].value == [None, "015", "01234"][base - 1]
            assert sheet["A3"].fill.fgColor.rgb.endswith(PALETTES["blue" if base == 1 else "green"].header)
            assert str(sheet.data_validations.dataValidation[0].sqref) == "G4:G5"
        assert get(api, f, 1) == initial


STYLE = {"op": "design", "target": "@design", "value": "green"}
DATA = {"target": "Planung!C3", "before": 150, "value": 165}


@pytest.mark.parametrize("name", ["Kosten.xlsx", "Bericht.docx", "Vortrag.pptx"])
def test_preview_repeat_and_original(monkeypatch, name):
    with start() as a:
        _, model = provider(a, "http://127.0.0.1:18581")
        f = upload(a, name)
        original = get(a, f)
        for base, prompt in enumerate(["Mach die Formatierung schön", "noch moderner"], 1):
            draft = proposed(a, submit(a, model, f, prompt, {"theme": "blue"}, monkeypatch, base))
            theme = "blue" if base == 1 else "teal"
            ops = draft["changes"]
            assert ops == [{**STYLE, "value": theme}]
            preview = ok(change(a, f, ops, base=base, act="preview"))
            assert [v["target"] for v in preview["changes"]] == ["@design"]
            saved = ok(change(a, f, ops, base=base, proposal=draft["id"], decision=True))
            assert saved["rev"] == base + 1 and saved["file"]["id"] == f["id"]
            assert get(a, f, 1) == original
            if name.endswith("xlsx"):
                assert saved["view"]["sheets"][0]["cells"]["D5"]["value"] == 3300
            else:
                assert saved["view"]["appearance"]


def test_mixed_review_keeps_unchanged_word_header_out_of_the_proposal(monkeypatch):
    with start() as a:
        _, model = provider(a, "http://127.0.0.1:18581")
        f = upload(a, "Bericht.docx")
        original = get(a, f)
        title = {"target": "P1", "before": "Investition", "value": "Investitionsplan"}
        same = {"target": "header1.P1", "before": "Testlabor · 2026", "value": "Testlabor · 2026"}
        text = "Ersetze nur die Überschrift durch Investitionsplan und mach das Layout grün."
        meta = submit(a, model, f, text, {"changes": [title, same]}, monkeypatch)
        assert proposed(a, meta)["changes"] == [title, STYLE]
        for extra in (
            same,
            {**same, "before": "Falscher Ausgangswert"},
            {**same, "target": "unknown"},
            {**title, "value": title["before"]},
        ):
            scoped = submit(
                a, model, f, "Ändere die Auswahl", {"changes": [title, extra]}, monkeypatch, anchor="P1"
            )
            assert "proposal" not in scoped
        assert get(a, f) == original


@pytest.mark.parametrize("select", ["all", "design", "data"])
def test_mixed_review(monkeypatch, select):
    with start() as a:
        _, model = provider(a, "http://127.0.0.1:18581")
        f = upload(a, "Kosten.xlsx")
        draft = proposed(
            a,
            submit(
                a,
                model,
                f,
                "Erhöhe den Speicherpreis auf 165 und mach das Design grün",
                {"changes": [DATA]},
                monkeypatch,
            ),
        )
        assert draft["changes"] == [DATA, STYLE]
        assert [x["targets"] for x in draft["groups"]] == [["Planung!C3"], ["@design"]]
        invalid = [DATA, {**STYLE, "value": "red"}]
        assert change(a, f, invalid, proposal=draft["id"], decision=True).status_code == 422
        ops = {"all": [DATA, STYLE], "data": [DATA], "design": [STYLE]}[select]
        saved = ok(change(a, f, ops, proposal=draft["id"], decision=True))
        assert saved["view"]["sheets"][0]["cells"]["D5"]["value"] == (3300 if select == "design" else 3360)
        sheet = openpyxl.load_workbook(BytesIO(get(a, f))).active
        assert sheet["D5"].data_type == "f"
        assert (PALETTES["green"].header in str(sheet["A1"].fill.fgColor.rgb)) == (select != "data")


@pytest.mark.parametrize(
    "prompt,payload,anchor",
    [
        ("Mach es schön", {"changes": [DATA]}, ""),
        ("Mach es schön", {"theme": "blue", "changes": [DATA]}, ""),
        ("Mach es schön", {"theme": "invalid"}, ""),
        ("Erhöhe den Speicherpreis auf 165", {"changes": [STYLE]}, ""),
        ("Erhöhe den Speicherpreis auf 165", {"changes": [DATA, DATA]}, ""),
        (
            "Erhöhe den Speicherpreis auf 165",
            {"changes": [{**DATA, "target": "anchor:Planung!C3"}]},
            "Planung!C3",
        ),
        (
            "Erhöhe den Speicherpreis auf 165",
            {"changes": [{**DATA, "target": "exact anchor"}]},
            "Planung!C3",
        ),
        ("Mach es schön", {"theme": "blue"}, "Planung!C3"),
        (
            "Erhöhe den Speicherpreis auf 165 und mach das Design grün",
            {"changes": [{**DATA, "before": 40}]},
            "",
        ),
    ],
)
def test_never_widen_model_authority(monkeypatch, prompt, payload, anchor):
    with start() as a:
        _, model = provider(a, "http://127.0.0.1:18581")
        f = upload(a, "Kosten.xlsx")
        before = get(a, f)
        meta = submit(a, model, f, prompt, payload, monkeypatch, anchor=anchor)
        assert "proposal" not in meta and get(a, f) == before
