"""T12 – exercise native object editing, relational data and isolated selection."""

import json
from copy import deepcopy
from io import BytesIO
from zipfile import ZipFile

import pytest
from fastapi import HTTPException
from openpyxl import load_workbook
from pptx import Presentation
from pptx.util import Inches

from server import live_office
from server.office import binary, edit_slides, render_slides
from server.office_checks import slides, verify

from .helpers import ok, start
from .test_documents import change, get
from .test_excel_followup import context
from .test_review import file, identity, op, proposal, submit


def deck():
    prs = Presentation()
    for i in range(3):
        slide = prs.slides.add_slide(prs.slide_layouts[5])
        slide.shapes.title.text = f"Folie {i + 1}"
        slide.notes_slide.notes_text_frame.text = f"Vertrauliche Notiz {i + 1}"
    table = slide.shapes.add_table(2, 2, Inches(1), Inches(3), Inches(7), Inches(2)).table
    table.cell(0, 0).text = "Geschützter Test"
    table.cell(1, 0).text = "Papier"
    table.cell(1, 1).text = "12 Pakete"
    table.cell(1, 1).text_frame.paragraphs[0].runs[0].font.bold = True
    return binary(prs)


def chart(target, **extra):
    return {
        "target": target,
        "op": "chart",
        "value": {"title": "Saldo", "names": ["Lager", "Netzwerk"], "values": [-12.5, 24], **extra},
    }


def test_presentation_layout_native_data_move_notes_and_reload():
    with start() as a:
        raw = deck()
        f = file(a, "pptx", raw=raw)
        # Exercise two new slides, then rearrange them in the very same draft.
        ops = [
            {"target": "S258", "op": "addSlide", "layout": 6, "value": ""},
            chart("S259"),
            {"target": "S258", "op": "addSlide", "layout": 5, "value": "Nachkauf"},
            {"target": "S260", "op": "addTable", "value": [["Artikel", "Menge"], ["Heft", "7"]]},
            {"target": "S260", "op": "moveSlide", "value": 0},
            {
                "target": "S259.2",
                "op": "position",
                "value": {"left": 500000, "top": 600000, "height": 3000000},
            },
            {"target": "S260.3.r2c2", "value": "8"},
            {"target": "S259.notes", "value": "Ergebnis"},
        ]
        preview = ok(change(a, f, ops, act="preview"))
        assert get(a, f) == raw
        ok(change(a, f, ops))
        saved = get(a, f)
        view = render_slides(saved)
        assert view["slides"] == preview["view"]["slides"]
        prs = Presentation(BytesIO(saved))
        assert [s.slide_id for s in prs.slides] == [260, 256, 257, 258, 259]
        assert prs.slides[0].shapes.title.text == "Nachkauf"
        assert prs.slides[0].shapes[1].table.cell(1, 1).text == "8"
        assert prs.slides[4].slide_layout == prs.slide_layouts[6]
        assert prs.slides[4].notes_slide.notes_text_frame.text == "Ergebnis"
        assert prs.slides[3].notes_slide.notes_text_frame.text == "Vertrauliche Notiz 3"
        obj = prs.slides[4].shapes[0]
        assert obj.left == 500000 and obj.top == 600000 and obj.height == 3000000
        assert obj.chart.series[0].values == (-12.5, 24)
        assert obj.chart.chart_title.text_frame.text == "Saldo"
        assert view["slides"][-1]["shapes"][0]["bars"]["labels"] == ["Lager", "Netzwerk"]
        with ZipFile(BytesIO(saved)) as z:
            wb = load_workbook(
                BytesIO(z.read(next(n for n in z.namelist() if n.startswith("ppt/embeddings/"))))
            )
            assert wb.active["A2"].value == "Lager" and wb.active["B2"].value == -12.5
        # The new chart remains editable in PowerPoint even after another roundtrip.
        ok(change(a, f, [{"target": "S258.3.r2c2", "value": "14 Pakete"}], base=2))
        prs = Presentation(BytesIO(get(a, f)))
        assert prs.slides[4].shapes[0].chart.series[0].values == (-12.5, 24)
        assert prs.slides[3].shapes[1].table.cell(1, 1).text == "14 Pakete"


def test_ai_sees_just_the_marked_table_cell_and_preserves_surrounding_labels():
    with start() as a:
        raw = deck()
        f = file(a, "pptx", raw=raw)
        key = "S258.3.r2c2"
        request = context(a, f, "Ändere die markierte Zelle auf 14 Pakete", key)
        content = json.dumps(request["messages"], ensure_ascii=False)
        assert "12 Pakete" in content and key in content
        assert (
            "Geschützter Test" not in content
            and "Papier" not in content
            and "Vertrauliche Notiz" not in content
        )
        target = {**f, "anchor": key}
        with pytest.raises(HTTPException):
            proposal(a, target, [op("S258.3.r2c1", "Papier", "Fremd")])
        changes = [op(key, "12 Pakete", "14 Pakete")]
        live = live_office.edit(identity(a), target, json.dumps({"changes": changes}), final=True)
        assert "14 Pakete" in str(live)
        eid = proposal(a, target, changes)
        assert get(a, f) == raw
        ok(submit(a, f, eid, changes))
        saved = get(a, f)
        table = Presentation(BytesIO(saved)).slides[2].shapes[1].table
        assert (
            table.cell(1, 1).text == "14 Pakete"
            and table.cell(1, 1).text_frame.paragraphs[0].runs[0].font.bold
        )
        assert table.cell(1, 0).text == "Papier"
        old, new = render_slides(raw), render_slides(saved)
        verify(raw, saved, "pptx", old, new, changes)
        bad = deepcopy(new)
        bad["slides"][2]["shapes"][1]["table"][0][0] = "Fremd"
        with pytest.raises(HTTPException):
            slides(old, bad, changes)


@pytest.mark.parametrize(
    "operation",
    [
        chart("S256", names=["=123", "A"]),
        chart("S256", title="https://invalid.invalid"),
        chart("S256", names=["{=D3}", "B"]),
        chart("S256", values=[True, False]),
        chart("S256", values=[float("nan"), 1]),
        chart("S256", values=[1]),
        {"target": "S256", "op": "addTable", "value": [["A"], ["B", "C"]]},
        {"target": "S256.2", "op": "position", "value": {"width": 0}},
        {"target": "S256.2", "op": "position", "value": {"top": 100000000}},
        {"target": "S256", "op": "addSlide", "layout": -1, "value": "Test"},
        {"target": "S258.3.r2c4", "value": "Außerhalb"},
        {"target": "S258.2.r2c1", "value": "Kein Tabellenobjekt"},
    ],
)
def test_bad_object_edits_do_not_create_output(operation):
    with pytest.raises(HTTPException) as exc:
        edit_slides(deck(), [operation])
    assert exc.value.status_code == 422


def test_chart_cell_rewrites_cache_and_embedded_data_only():
    raw = edit_slides(deck(), [chart("S256")])
    before = render_slides(raw)
    key = "S256.3.v1"
    assert before["slides"][0]["shapes"][1]["editablePoints"]
    with start() as a:
        f = file(a, "pptx", raw=raw)
        request = context(a, f, "Ändere diesen Wert auf 25,5", key)
        messages = json.dumps(request["messages"], ensure_ascii=False)
        assert "Lager" in messages and "Netzwerk" not in messages and "Vertrauliche Notiz" not in messages
        changes = [op(key, -12.5, 25.5)]
        target = {**f, "anchor": key}
        with pytest.raises(HTTPException):
            proposal(a, target, [op("S256.3.v2", 24, 55)])
        eid = proposal(a, target, changes)
        assert get(a, f) == raw
        ok(submit(a, f, eid, changes))
        saved = get(a, f)
        new = render_slides(saved)
        assert new["slides"][0]["shapes"][1]["chart"][0]["values"] == [25.5, 24]
        with ZipFile(BytesIO(saved)) as z:
            wb = load_workbook(
                BytesIO(z.read(next(n for n in z.namelist() if n.startswith("ppt/embeddings/"))))
            )
            assert wb.active["A2"].value == "Lager" and wb.active["B2"].value == 25.5
            assert wb.active["A3"].value == "Netzwerk" and wb.active["B3"].value == 24
        verify(raw, saved, "pptx", before, new, changes)
        with pytest.raises(HTTPException):
            verify(raw, saved, "pptx", before, new, [])
        for bad in ["=7+4", "https://example.invalid", "63k", True, 1234567890123456]:
            assert change(a, f, [{"target": key, "value": bad}], base=2).status_code == 422
        assert get(a, f) == saved
        ok(change(a, f, [{"target": key, "value": "-3,5"}, {"target": "S256.3.v2", "value": 2}], base=2))
        after = Presentation(BytesIO(get(a, f))).slides[0].shapes[1]
        assert after.chart.series[0].values == (-3.5, 2)


def test_disagreeing_chart_cache_rejects_changes_without_altering_workbook():
    raw = edit_slides(deck(), [chart("S256")])
    prs = Presentation(BytesIO(raw))
    chart_object = prs.slides[0].shapes[1].chart
    chart_object._chartSpace.find(".//{*}ser/{*}val/{*}numRef/{*}numCache/{*}pt/{*}v").text = "0"
    inconsistent = binary(prs)
    result = render_slides(inconsistent)
    assert not result["slides"][0]["shapes"][1].get("editablePoints")
    with pytest.raises(HTTPException):
        edit_slides(inconsistent, [{"target": "S256.3.v1", "value": 12}])
