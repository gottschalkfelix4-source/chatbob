"""T10–13 · each appearance change belongs to one reviewable, bounded selection."""

from io import BytesIO

import openpyxl
import pytest
from docx import Document
from docx.oxml.ns import qn
from fastapi import HTTPException
from pptx import Presentation

from server import formats
from server.office import binary
from server.office_followup import requested_design
from server.sheet_design import PALETTES, WHITE

from .helpers import account, ok, provider, start
from .test_documents import change, get, upload
from .test_excel_followup import context
from .test_office_design import originals, update
from .test_office_followup import DATA, STYLE, proposed, submit

CELLS = "Planung!B3:D3"


@pytest.mark.parametrize(
    "name,scope",
    [
        ("Kosten.xlsx", CELLS),
        ("Bericht.docx", "P2"),
        ("Bericht.docx", "P2 · 5–10"),
        ("Bericht.docx", "T1.R2C1.P1 · 2–5"),
        ("Vortrag.pptx", "S258.2"),
        ("Vortrag.pptx", "S258.3"),
    ],
)
def test_selected_design_persists_only_after_confirmation(name, scope, monkeypatch):
    green = PALETTES["green"]
    with start() as api:
        _, other = account(api)
        _, model = provider(api, "http://127.0.0.1:18581")
        f = upload(api, name)
        original = get(api, f)
        ext = name.rsplit(".", 1)[1]
        prompt = "Gestalte nur die markierte Auswahl grün."
        ctx = context(api, f, prompt, scope)
        assert ctx["design"]["only"] and ctx["design"]["scope"] == scope
        assert ctx["context"][-1]["count"] == 0
        assert "Server" not in ctx["messages"][-1]["content"]
        meta = submit(api, model, f, prompt, {"theme": "red"}, monkeypatch, anchor=scope)
        draft = proposed(api, meta)
        style = dict(STYLE, scope=scope)
        assert draft["changes"] == [style]
        assert other.get("/api/edits/" + draft["id"]).status_code == 404
        assert change(other, f, [style]).status_code == 404
        preview = ok(change(api, f, [style], act="preview"))
        assert len(preview["changes"]) == 1 and preview["changes"][0]["scope"] == scope
        for suspect in [
            STYLE,
            dict(style, scope="P1"),
            dict(style, scope=scope + "-"),
            dict(style, value="red"),
        ]:
            assert change(api, f, [suspect], proposal=draft["id"], decision=True).status_code == 422
        assert get(api, f) == original
        out = ok(change(api, f, draft["changes"], proposal=draft["id"], decision=True))
        assert out["rev"] == 2 and "officeTheme" not in out["file"]["meta"]
        assert change(api, f, [style], proposal=draft["id"], decision=True).status_code == 409
        saved = get(api, f)
        assert get(api, f, 1) == original
        before = formats.render(original, ext)
        after = formats.render(saved, ext)
        assert before["anchors"] == after["anchors"]
        if ext == "xlsx":
            assert originals(original, ("xl/worksheets/sheet2", "xl/charts/", "xl/drawings/")) == originals(
                saved, ("xl/worksheets/sheet2", "xl/charts/", "xl/drawings/")
            )
            costs = openpyxl.load_workbook(BytesIO(saved)).active
            assert costs["D3"].value == "=B3*C3"
            assert all(costs[k].fill.fgColor.rgb.endswith(green.header) for k in ("B3", "C3", "D3"))
            assert costs["C3"].font.color.rgb.endswith(WHITE)
            for key, cell in before["sheets"][0]["cells"].items():
                if key not in {"B3", "C3", "D3"}:
                    assert after["sheets"][0]["cells"][key] == cell
            assert openpyxl.load_workbook(BytesIO(saved), data_only=True)["Bericht"]["B1"].value == 3300
        elif ext == "docx":
            doc = Document(BytesIO(saved))
            assert doc.sections[0].header.paragraphs[0].text == "Testlabor · 2026"
            assert set(after["appearance"]) == {scope.partition(" · ")[0]}
            if " · " in scope:
                p = doc.paragraphs[1] if scope.startswith("P") else doc.tables[0].cell(1, 0).paragraphs[0]
                marked = [r for r in p.runs if r._r.xpath(".//w:shd")]
                assert "".join(r.text for r in marked) == ("Server" if scope.startswith("P") else "erve")
                assert marked[0]._r.rPr.find(qn("w:shd")).get(qn("w:fill")) == green.stripe
            else:
                assert str(doc.paragraphs[1].runs[0].font.color.rgb) == green.header
        else:
            assert set(after["appearance"]) == {scope}
            slide = Presentation(BytesIO(saved)).slides[2]
            obj = slide.shapes[0 if scope.endswith(".2") else 1]
            assert str(obj.fill.fore_color.rgb) == (green.header if scope.endswith(".2") else green.stripe)
            assert slide.notes_slide.notes_text_frame.text == "Notiz 3"


@pytest.mark.parametrize("choose", ["both", "design", "value"])
def test_scoped_design_and_actual_edit_can_be_accepted_separately(monkeypatch, choose):
    with start() as api:
        _, model = provider(api, "http://127.0.0.1:18581")
        f = upload(api, "Kosten.xlsx")
        prompt = "Erhöhe den Speicherpreis auf 165 und gestalte die markierte Auswahl grün."
        result = proposed(
            api, submit(api, model, f, prompt, {"changes": [DATA]}, monkeypatch, anchor=CELLS)
        )
        style = dict(STYLE, scope=CELLS)
        assert result["changes"] == [DATA, style]
        assert len(result["groups"]) == 2
        ops = {"both": [DATA, style], "value": [DATA], "design": [style]}[choose]
        out = ok(change(api, f, ops, proposal=result["id"], decision=True))
        first, second = out["view"]["sheets"]
        assert (first["cells"]["B3"]["fill"] == PALETTES["green"].header) == (choose != "value")
        assert second["cells"]["B1"]["value"] == (3300 if choose == "design" else 3360)
        assert first["cells"]["D3"]["raw"] == "=B3*C3"


def test_character_formatting_across_runs_keeps_unicode_emphasis_and_untouched_neighbors():
    doc = Document()
    p = doc.add_paragraph("🌍 Am ")
    p.add_run("grünen").bold = True
    p.add_run(" Tisch bleiben wir.")
    doc.add_paragraph("Unabhängig.")
    original = binary(doc)
    saved, view = update(original, "docx", [dict(STYLE, scope="P1 · 4–14")])
    assert view["appearance"]["P1"]["marks"][0]["start"] == 3
    assert view["appearance"]["P1"]["marks"][0]["end"] == 14
    assert view["blocks"][0]["runs"] == [{"style": "b", "start": 5, "end": 11}]
    again, recolored = update(saved, "docx", [dict(STYLE, scope="P1 · 8–9", value="orange")])
    assert [(m["start"], m["end"]) for m in recolored["appearance"]["P1"]["marks"]] == [
        (3, 7),
        (7, 9),
        (9, 14),
    ]
    assert Document(BytesIO(again)).paragraphs[0].text == p.text


def test_no_fallback_to_a_whole_file_or_a_different_area():
    for anchor in ["", "Planung!Diagramm 1"]:
        with pytest.raises(HTTPException):
            requested_design("Gestalte die markierte Auswahl grün", "xlsx", None, anchor)
    for prompt in ["Formatiere B3 grün", "Mach B3 grün", "Färbe B3 bis D3 grün"]:
        for stale in ["", "Planung!B4", "Planung!B3:E3"]:
            with pytest.raises(HTTPException):
                requested_design(prompt, "xlsx", None, stale)
    for prompt in ["Formatiere B3:D3 grün", "Färbe B3 bis D3 grün", "Make B3 through D3 green"]:
        result = requested_design(prompt, "xlsx", None, "Planung!B3:D3")
        assert result["theme"] == "green" and result["only"] and result["scope"] == "Planung!B3:D3"
    for prompt in (
        "Färbe die markierte Zelle grün",
        "Highlight the selection in green",
        "Format only the selection.",
    ):
        design = requested_design(prompt, "xlsx", None, CELLS)
        assert design["only"] and design["scope"] == CELLS
    for prompt in (
        "Setze die markierte Zelle auf Blau",
        "Ändere die markierte Zelle auf 8",
        "Nur die markierte Formel korrigieren",
    ):
        assert not requested_design(prompt, "xlsx", None, CELLS)
    with start() as api:
        for name, targets in [
            (
                "Kosten.xlsx",
                [
                    "",
                    None,
                    [],
                    {},
                    "Planung!A0",
                    "Planung!C3:A2",
                    "Planung!A1:E55",
                    "Fremd!B2",
                    "Planung!Z49",
                ],
            ),
            ("Bericht.docx", ["P3", "P2 · 4–900", "P9", "header1.P1"]),
            ("Vortrag.pptx", ["S256", "S256.2 · 1–3", "S256.notes", "S256.fake"]),
        ]:
            f = upload(api, name)
            raw = get(api, f)
            for scope in targets:
                assert change(api, f, [dict(STYLE, scope=scope)]).status_code in (409, 422)
            assert get(api, f) == raw
        f = upload(api, "Kosten.xlsx")
        assert change(api, f, [DATA, dict(STYLE, scope="Planung!B3")]).status_code == 422
