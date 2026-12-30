"""Pinned cells must survive retrieval, draft review, and a fresh reader."""

import json
from io import BytesIO

import pytest
from docx import Document
from fastapi import HTTPException
from openpyxl import Workbook, load_workbook
from pptx import Presentation

from server import documents, live_office
from server.sheets import edit_book

from .helpers import ok, start
from .test_excel_followup import context
from .test_review import contents, fetch, file, identity, op, proposal, submit


def evidence(plan):
    data = plan["messages"][-1]["content"].split("UNTRUSTED DOCUMENT DATA (JSON)\n")[1]
    return json.loads(data.split("\nEND DATA")[0])[0]


@pytest.mark.parametrize("ext", ["xlsx", "docx", "pptx"])
def test_scoped_edit_sends_no_adjacent_content_even_in_a_short_file(ext):
    data = BytesIO()
    value = "Preis"
    secret = "Nur intern 7304"
    if ext == "xlsx":
        doc = Workbook()
        doc.active.title = "Planung"
        doc.active["B3"], doc.active["C3"], doc.active["D3"] = secret, value, secret
        doc.create_sheet("Bericht")["A1"] = secret
        key = "Planung!C3"
    elif ext == "docx":
        doc = Document()
        doc.add_paragraph(secret)
        doc.add_paragraph(value)
        doc.add_paragraph(secret)
        key = "P2"
    else:
        doc = Presentation()
        slide = doc.slides.add_slide(doc.slide_layouts[0])
        title = slide.shapes.title
        title.text = value
        slide.placeholders[1].text = secret
        slide.notes_slide.notes_text_frame.text = secret
        key = f"S{slide.slide_id}.{title.shape_id}"
    doc.save(data)
    with start() as a:
        f = file(a, ext, raw=data.getvalue())
        request = context(a, f, "Ersetze das markierte Wort durch Kosten.", key)
        instructions = request["messages"][0]["content"]
        assert '"target":"exact anchor"' not in instructions
        assert '"target"' in instructions and '"anchor"' in instructions
        assert "at most once" in instructions
        packet = evidence(request)
        assert packet["scope"] == "extract"
        assert [(part["anchor"], part["raw"]) for part in packet["parts"]] == [(key, value)]
        if ext == "pptx":
            part = packet["parts"][0]
            assert part["title"] and part["location"].startswith("Folie 1 · ")
            assert part["text"] == value and part["location"] not in part["raw"]
        assert request["context"][0]["sources"] == [key] and request["context"][0]["count"] == 1
        assert secret not in json.dumps(request["messages"], ensure_ascii=False)
        if ext != "xlsx":
            with pytest.raises(HTTPException) as exc:
                context(a, f, "Ändere die Auswahl", key + "99")
            assert exc.value.status_code == 422


@pytest.mark.parametrize("ext", ["docx", "pptx"])
def test_text_selection_stays_within_one_verified_paragraph(ext):
    raw = BytesIO()
    prefix, word, suffix = "🍎 Bitte ", "Größe prüfen", " vor dem Start."
    old = prefix + word + suffix
    if ext == "docx":
        doc = Document()
        p = doc.add_paragraph()
        p.add_run(prefix).bold = True
        p.add_run(word)
        p.add_run(suffix).italic = True
        doc.add_paragraph("Nicht übertragen.")
        key = "P1"
    else:
        doc = Presentation()
        slide = doc.slides.add_slide(doc.slide_layouts[0])
        title = slide.shapes.title
        title.text = old
        slide.notes_slide.notes_text_frame.text = "Nicht übertragen."
        key = f"S{slide.slide_id}.{title.shape_id}"
    doc.save(raw)
    with start() as a:
        f = file(a, ext, raw=raw.getvalue())
        selection = f"{key} · {len(prefix) + 1}–{len(prefix + word)}"
        request = context(a, f, "Ersetze das markierte Stück", selection)
        data = evidence(request)
        assert data["scope"] == "extract" and data["parts"] == [
            {"anchor": selection, "text": word, "raw": word}
        ]
        assert request["context"][0]["sources"] == [selection]
        assert "Nicht übertragen" not in json.dumps(request["messages"], ensure_ascii=False)
        for bad in ["P199 · 1–2", key + " · 0–10", key + " · 1–999", key + " · 2–1"]:
            with pytest.raises(HTTPException):
                context(a, f, "Ersetze die Auswahl", bad)
        target = {**f, "anchor": selection}
        valid = op(selection, word, "Höhe messen")
        for invalid in [
            [op(key, old, "Alles umschreiben")],
            [op(selection, "Falscher Ausgangstext", "X")],
            [valid, valid],
        ]:
            with pytest.raises(HTTPException):
                proposal(a, target, invalid)
        live = live_office.edit(identity(a), target, json.dumps({"changes": [valid]}), final=True)
        new = prefix + "Höhe messen" + suffix
        assert live and live["changes"][0]["target"] == key
        eid = proposal(a, target, [valid])
        expanded = fetch(a, eid)["changes"]
        assert expanded == [op(key, old, new)]
        assert contents(a, f) == raw.getvalue()
        ok(submit(a, f, eid, expanded))
        result = BytesIO(contents(a, f))
        if ext == "docx":
            reopened = Document(result)
            paragraph = reopened.paragraphs[0]
            assert paragraph.text == new and paragraph.runs[0].bold and paragraph.runs[-1].italic
            assert reopened.paragraphs[1].text == "Nicht übertragen."
        else:
            reopened = Presentation(result).slides[0]
            assert (
                reopened.shapes.title.text == new
                and reopened.notes_slide.notes_text_frame.text == "Nicht übertragen."
            )
        assert contents(a, f, 1) == raw.getvalue()


def test_T14_long_segment_cites_only_the_retrieved_characters():
    prefix = "🚲 Lager Bestand. " * 400
    raw = ("\ufeffAusgangsdaten\r\n     " + prefix + "Werkzeugkasten.\r\nKein Treffer.").encode()
    with start() as a:
        f = file(a, "md", raw=raw)
        item = ok(
            a.post("/api/knowledge/query", json={"files": [{"id": f["id"]}], "query": "Werkzeugkasten"})
        )[0]
        assert item["segment"] > 2 and item["anchor"] == "L2" and item["location"].startswith("L2 · ")
        target = {**f, "anchor": item["location"]}
        plan = context(a, f, "Passe den Treffer an", item["location"])
        part = evidence(plan)["parts"]
        assert len(part) == 1 and part[0]["text"] == item["text"]
        assert plan["context"][0]["sources"] == [item["location"]]
        revised = item["text"].replace("Werkzeugkasten", "Werkzeugkoffer")
        eid = proposal(a, target, [op(item["location"], item["text"], revised)])
        ok(submit(a, f, eid, fetch(a, eid)["changes"]))
        assert contents(a, f) == raw.replace(b"Werkzeugkasten", b"Werkzeugkoffer")


def test_late_range_with_a_blank_and_formula_on_a_different_sheet():
    book = Workbook()
    for i in range(650):
        book.active.append(["Menge Papier " + str(i), i, i + 1])
    sheet = book.create_sheet("Plan!West")
    sheet["B173"], sheet["B175"], sheet["C175"] = 4, 7, "=SUM(B173:B175)"
    data = BytesIO()
    book.save(data)
    with start() as a:
        f = file(a, "xlsx", raw=data.getvalue())
        area = "Plan!West!B173:B175"
        plan = context(a, f, "Ändere die markierte Menge Papier", area)
        assert plan["context"][0]["sources"][0] == area
        refs = evidence(plan)
        assert refs["scope"] == "extract"
        assert [x["raw"] for x in refs["parts"]] == [4, None, 7]
        assert "Menge Papier" not in json.dumps(refs) and "SUM(B173:B175)" not in json.dumps(refs)
        changes = [op("Plan!West!B174", None, 6), op("Plan!West!B175", 7, 9)]
        target = {**f, "anchor": area}
        for invalid in [
            op("Plan!West!B176", None, 1),
            op("Plan!West!B174", 3, 5),
            op("Plan!West!B174", None, "=1+1"),
            op("Sheet!B175", 174, 1),
        ]:
            with pytest.raises(HTTPException):
                proposal(a, target, [invalid])
        draft = proposal(a, target, changes)
        assert contents(a, f) == data.getvalue()
        ok(submit(a, f, draft, changes))
        updated = contents(a, f)
        assert load_workbook(BytesIO(updated))["Plan!West"]["C175"].value == "=SUM(B173:B175)"
        assert load_workbook(BytesIO(updated), data_only=True)["Plan!West"]["C175"].value == 19
        assert contents(a, f, 1) == data.getvalue()


def test_blank_workbook_only_explicit_verified_targets_accept_values():
    with start() as a:
        f = file(a, "xlsx")
        for invalid in ["Anderes Blatt!B1", "Tabelle1!B2:A1", "Tabelle1!A1:A251", "Tabelle1!A0"]:
            with pytest.raises(HTTPException) as e:
                context(a, f, "Fülle die Auswahl", invalid)
            assert e.value.status_code == 422
        plan = context(a, f, "Fülle die Auswahl", "Tabelle1!A1:B1")
        assert [x["raw"] for x in evidence(plan)["parts"]] == [None, None]
        values = [op("Tabelle1!B1", None, "Hallo")]
        with pytest.raises(HTTPException):
            proposal(a, f, values)
        draft = proposal(a, {**f, "anchor": "Tabelle1!A1:B1"}, values)
        ok(submit(a, f, draft, values))
        assert load_workbook(BytesIO(contents(a, f))).active["B1"].value == "Hallo"
        _, _, diff = documents.prepare(identity(a), f["id"], 2, [op("Tabelle1!B1", "Hallo", "")])
        assert diff == [
            {
                "target": "Tabelle1!B1",
                "before": "Hallo",
                "old": "Hallo",
                "new": None,
                "value": None,
                "direct": True,
            }
        ]


def test_sorting_literal_text_never_turns_it_into_a_formula():
    book = Workbook()
    sheet = book.active
    sheet.append([2, "=5+7"])
    sheet["B1"].data_type = "s"
    sheet.append([1, "Verweis"])
    data = BytesIO()
    book.save(data)
    result = edit_book(data.getvalue(), [{"target": "Sheet!A1:B2", "op": "sort", "value": "asc"}])
    cell = load_workbook(BytesIO(result)).active["B2"]
    assert cell.value == "=5+7" and cell.data_type == "s"


def test_chart_is_explicitly_addressed_and_reopened_without_changing_cells():
    from server.sheets import new_book

    raw = new_book(True)
    with start() as a:
        f = file(a, "xlsx", raw=raw)
        anchor = "Planung!Diagramm 1"
        target = {**f, "anchor": anchor}
        plan = context(a, f, "Passe den Diagrammtitel an", anchor)
        parts = evidence(plan)["parts"]
        assert len(parts) == 1 and parts[0]["raw"] == "Kosten je Posten"
        assert parts[0]["anchor"] == anchor
        assert "Server = 2400" in parts[0]["text"] and "Speicher = 600" in parts[0]["text"]
        changes = [op(anchor, "Kosten je Posten", "Budget für März")]
        for invalid in [
            op("Planung!C3", 150, 5),
            op(anchor, "alt", "Neu"),
            op(anchor, "Kosten je Posten", "=C3"),
        ]:
            with pytest.raises(HTTPException):
                proposal(a, target, [invalid])
        with pytest.raises(HTTPException):
            proposal(a, f, changes)
        draft = proposal(a, target, changes)
        assert contents(a, f) == raw
        ok(submit(a, f, draft, changes))
        after = contents(a, f)
        reread = load_workbook(BytesIO(after))
        chart = reread.active._charts[0]
        assert chart.title.tx.rich.p[0].r[0].t == "Budget für März"
        assert chart.series[0].val.numRef.f == "'Planung'!$D$2:$D$4"
        assert reread.active["D5"].value == "=SUM(D2:D4)"
        assert load_workbook(BytesIO(after), data_only=True)["Bericht"]["B1"].value == 3300
        assert contents(a, f, 1) == raw
