"""T11 with an actual Markdown response instead of a prepared workbook."""

from io import BytesIO

import pytest
from fastapi import HTTPException
from openpyxl import load_workbook

from server import chat_files, live_office
from server.db import encode
from server.formats import render
from server.office_generation import build, instruction_for
from server.sheets import edit_book

from .helpers import ok, start
from .test_excel_followup import attach, context
from .test_review import contents, fetch, identity, op, proposal, submit

REQUEST = (
    "Erzeuge eine Datei „Kosten.xlsx“ mit dem Blatt „Planung“. Spalten A bis D sind Posten, Menge, "
    "Einzelpreis und Gesamt. Trage Server mit 2 × 1.200 €, Speicher mit 4 × 150 € und Netzwerk mit "
    "1 × 300 € ein. D2 bis D4 enthalten jeweils Menge mal Einzelpreis, D5 summiert D2 bis D4. "
    "Ein zweites Blatt „Bericht“ verweist auf D5. Ein Säulendiagramm verwendet die drei Einzelposten."
)
SOURCE = """# IT-Kosten
## Anschaffung
| Posten | Menge | Einzelpreis (€) |
| --- | --- | --- |
| Server | 2 | 1.200 € |
| Speicher | 4 | 150 |
| Netzwerk | 1 | 300 |
"""
APPEND = "Füge zwei weitere Positionen hinzu. Kabel mit Menge 3 und Einzelpreis 12, Maus mit Menge 5 und Einzelpreis 20."
ROWS = [["Kabel", 3, 12, None], ["Maus", 5, 20, None]]


def verify(raw, total, values):
    b = load_workbook(BytesIO(raw))
    cached = load_workbook(BytesIO(raw), data_only=True)
    assert b.sheetnames == ["Planung", "Bericht"]
    s = b.active
    assert s.max_row == len(values) + 2
    n = len(values) + 1
    assert s.auto_filter.ref == f"A1:D{n}" and s.freeze_panes == "B2"
    assert s[f"D{n + 1}"].value == f"=SUM(D2:D{n})"
    assert s[f"A{n + 1}"].value == "Summe"
    assert b["Bericht"]["B1"].value == f"=Planung!D{n + 1}"
    assert cached["Bericht"]["B1"].value == cached.active[f"D{n + 1}"].value == total
    for i, amount in enumerate(values, 2):
        assert s[f"D{i}"].value == f"=B{i}*C{i}"
        assert "€" in s[f"D{i}"].number_format
        assert cached.active[f"D{i}"].value == amount
    assert len(s._charts) == 1
    c = s._charts[0]
    assert c.anchor._from.row == n + 2 and c.series[0].val.numRef.f == f"'Planung'!$D$2:$D${n}"
    assert [row["value"] for row in render(raw, "xlsx")["sheets"][0]["charts"][0]["data"]] == values


def test_standalone_workbook_does_not_request_fictitious_references_or_chart_data_twice():
    prompt = instruction_for(["xlsx"], REQUEST, has_sources=False)
    assert "[n]" not in prompt and "separate Spalte Quelle" not in prompt
    assert "Chatbob berechnet" in prompt and "Diagramme direkt aus der Tabelle" in prompt
    cited = instruction_for(["xlsx"], REQUEST, has_sources=True)
    assert "separate Spalte Quelle" in cited and "[n]" in cited


def test_named_file_from_explicit_request():
    assert chat_files.requested_files(REQUEST) == ["xlsx"]
    assert "Chatbob berechnet" in instruction_for(["xlsx"], REQUEST)
    name, raw = build("xlsx", SOURCE, REQUEST)
    assert name == "Kosten.xlsx"
    verify(raw, 3300, [2400, 600, 300])
    summary = chat_files.outline(render(raw, "xlsx"))
    mapped = render(raw, "xlsx")
    primary, report = mapped["sheets"]
    assert primary["cells"]["D3"]["inputs"] == ["Planung!B3", "Planung!C3"]
    assert primary["cells"]["D5"]["inputs"] == ["Planung!D2:D4"]
    assert report["cells"]["B1"]["inputs"] == ["Planung!D5"]
    assert all("inputs" not in a for a in mapped["anchors"])
    assert (summary["total"], summary["rows"], summary["unit"], summary["address"]) == (
        3300,
        3,
        "€",
        "Planung!D5",
    )


def test_single_entry_can_grow_to_two_and_keep_bar_chart():
    request = REQUEST.replace("Säulendiagramm", "Balkendiagramm")
    source = SOURCE.split("| Speicher")[0]
    with start() as a:
        f = attach(a, source, request)
        original = load_workbook(BytesIO(contents(a, f)))
        assert original.active._charts[0].barDir == "bar"
        fill = context(a, f, "Füge eine weitere Position hinzu")["fill"]
        eid = proposal(a, f, [["PC", "2", "1.200 €"]], fill)
        ok(submit(a, f, eid, fetch(a, eid)["changes"]))
        f["rev"] = 2
        verify(contents(a, f), 4800, [2400, 2400])
        assert load_workbook(BytesIO(contents(a, f))).active._charts[0].barDir == "bar"


def test_only_calculate_clear_requests():
    from server.calculated_sheet import intent

    verbose = SOURCE + "\n\n## Bericht\nGesamtsumme: 99 Euro\nWeitere Anmerkung.\n"
    verify(build("xlsx", verbose, REQUEST)[1], 3300, [2400, 600, 300])

    for q in [
        "Erstelle mal eine Liste mit Menge und Einzelpreis",
        "Erstelle eine Excel-Tabelle mit Monitoren 1920 × 1080",
    ]:
        assert intent(q) is None
    with pytest.raises(HTTPException):
        build("xlsx", SOURCE, REQUEST + " Beachte USD.")
    verify(build("xlsx", SOURCE, REQUEST.replace("D5", "$D$5"))[1], 3300, [2400, 600, 300])


@pytest.mark.parametrize(
    ("text", "wanted"),
    [
        ("Erstelle „Mein Brief.docx“", ["docx"]),
        ("Erzeuge Budget.xlsx", ["xlsx"]),
        ("Erstelle aus „Anhang.xlsx“ eine „Sitzung.pptx“", ["pptx"]),
        ("Mach bitte eine Datei namens Plan.pdf", ["pdf"]),
        ('Keine Datei. Erzeuge bitte "Plan.xlsx"', []),
        ("Erkläre „Erzeuge eine Datei Kosten.xlsx“", []),
        ("Wie erstelle ich „Kosten.xlsx“?", []),
        ("Schreibe mir die Zusammenfassung von Daten.xlsx", []),
        ("Erstelle eine Datei „../Test.xlsx“", []),
        ('Create "Quarterly sales.xlsx"', ["xlsx"]),
        ("Erstelle einen Bericht aus Rechnung.xlsx als PDF", ["pdf"]),
    ],
)
def test_named_target_not_example_or_input(text, wanted):
    assert chat_files.requested_files(text) == wanted


def test_recalculate_only_explicit_calculations():
    doc = "# Kosten\n## Planung\n| Posten | Menge | Einzelpreis | Gesamt |\n|---|---:|---:|---:|\n| =1+1 | 2 | 5 | =9+9 |\n| Zweite | 8 | 2 | 999 |\n| Summe | | | 2000 |"
    raw = build("xlsx", doc, REQUEST)[1]
    verify(raw, 26, [10, 16])
    assert load_workbook(BytesIO(raw)).active["A2"].data_type == "s"
    for text in ["Erstelle eine Excel-Datei", REQUEST + " Ohne Formeln.", REQUEST + " Keine Berechnungen."]:
        s = load_workbook(BytesIO(build("xlsx", doc, text)[1])).active
        assert not any(c.data_type == "f" for row in s for c in row)


@pytest.mark.parametrize("bad", ["2%", "0,?", "=A1", "1 €", "neun", "∞", "09", "9" * 40])
def test_calculated_table_rejects_bad_quantities(bad):
    with pytest.raises(HTTPException):
        build("xlsx", SOURCE.replace("| 4 |", f"| {bad} |"), REQUEST)


def test_mixed_currency_ambiguity_and_incomplete_data():
    for source in [
        SOURCE.replace("150 |", "150 CHF |"),
        SOURCE + SOURCE,
        SOURCE.replace("Menge", "Wert"),
        SOURCE.replace("| 150 |", "| |"),
    ]:
        with pytest.raises(HTTPException):
            build("xlsx", source, REQUEST)


def test_sum_without_unit_price():
    req = "Erstelle eine Excel mit meinen Ausgaben und einer Summenzeile in Euro"
    raw = build(
        "xlsx", "# Ausgaben\n## Monat\n| Kategorie | Betrag |\n|--|--|\n| A | 10,30 |\n| B | 12 |", req
    )[1]
    s = load_workbook(BytesIO(raw)).active
    assert s["B4"].value == "=SUM(B2:B3)"
    assert load_workbook(BytesIO(raw), data_only=True).active["B4"].value == 22.3
    assert chat_files.entry_table(render(raw, "xlsx"))["calculation"]["quantity"] == 0


def test_real_review_changes_financial_inputs_and_preserves_every_original():
    with start() as a:
        f = attach(a, SOURCE, REQUEST)
        original = contents(a, f)
        verify(original, 3300, [2400, 600, 300])
        ops = [op("Planung!C3", 150, 165)]
        eid = proposal(a, f, ops)
        ok(a.delete("/api/edits/" + eid))
        assert contents(a, f) == original
        eid = proposal(a, f, ops)
        diff = ok(a.post("/api/files/" + f["id"] + "/preview", json={"base": 1, "changes": ops}))["changes"]
        assert [c["target"] for c in diff if c["direct"]] == ["Planung!C3"]
        assert {c["target"] for c in diff if not c["direct"]} == {"Planung!D3", "Planung!D5", "Bericht!B1"}
        ok(submit(a, f, eid, ops))
        f["rev"] = 2
        second = contents(a, f)
        verify(second, 3360, [2400, 660, 300])
        stale = proposal(a, f, [op("Planung!B3", 4, 6)])
        ok(
            a.post(
                "/api/files/" + f["id"] + "/commit", json={"base": 2, "changes": [op("Planung!B3", 4, 5)]}
            )
        )
        assert submit(a, f, stale, [op("Planung!B3", 4, 6)]).status_code == 409
        f["rev"] = 3
        verify(contents(a, f), 3525, [2400, 825, 300])
        assert original == contents(a, f, 1)
        assert second == contents(a, f, 2)


def test_growing_rows_updates_formula_footer_report_and_chart_with_review():
    with start() as a:
        f = attach(a, SOURCE, REQUEST)
        original = contents(a, f)
        ctx = context(a, f, APPEND)
        fill = ctx["fill"]
        assert fill["requested"] == 2 and fill["start"] == 5
        assert "calculated column" in ctx["messages"][0]["content"]
        assert (
            encode({"rows": [["Item 1", 1, 10, None], ["Item 2", 2, 20, None]]})
            in ctx["messages"][0]["content"]
        )
        live = live_office.edit(identity(a), f, encode({"rows": ROWS}), fill, final=True)
        assert live and any("Maus" in r for r in live["rows"])
        eid = proposal(a, f, ROWS, fill)
        result = fetch(a, eid)
        records = result["changes"]
        assert len(records) == 6 and len(result["groups"]) == 1
        assert all(r["op"] == "appendRow" for r in records)
        assert submit(a, f, eid, records[:3]).status_code >= 400
        assert submit(a, f, eid, [dict(r, op="set") for r in records]).status_code >= 400
        assert contents(a, f) == original
        records[1]["value"] = 4
        ok(submit(a, f, eid, records))
        f["rev"] = 2
        verify(contents(a, f), 3448, [2400, 600, 300, 48, 100])
        assert contents(a, f, 1) == original
        next_fill = context(a, f, "Füge eine weitere Position hinzu")["fill"]
        assert next_fill["start"] == 7
        eid = proposal(a, f, [["Stift", 4, 2]], next_fill)
        ok(submit(a, f, eid, fetch(a, eid)["changes"]))
        verify(contents(a, f), 3456, [2400, 600, 300, 48, 100, 8])


@pytest.mark.parametrize(
    "data",
    [
        [["X", 1, 2, "=9"]],
        [["X", 1, 2, 9]],
        [[None, 1, 2, None]],
        [["X", None, 2, None]],
        [["X", 3, "?),", None]],
        [["X", "5%", 1, None]],
        [["X", "1 €", 1, None]],
        [["X", 2, "3 USD", None]],
        [["X", 2, "3.4.5,50", None]],
    ],
)
def test_no_append_with_partial_or_overridden_formula(data):
    with start() as a:
        f = attach(a, SOURCE, REQUEST)
        original = contents(a, f)
        fill = context(a, f, "Füge eine weitere Position hinzu")["fill"]
        with pytest.raises(HTTPException):
            proposal(a, f, data, fill)
        assert contents(a, f) == original


def test_modified_structure_disables_automatic_growth():
    raw = build("xlsx", SOURCE, REQUEST)[1]
    for coord, entry in [("Planung!D3", "=C3"), ("Planung!B5", "Notiz"), ("Bericht!B1", "=Planung!C3")]:
        updated = edit_book(raw, [{"target": coord, "value": entry}])
        assert chat_files.entry_table(render(updated, "xlsx")) is None


def test_live_calculation_ignores_incomplete_record_and_updates_at_line_boundaries():
    a, b = SOURCE.split("| Netzwerk")
    first = live_office.creation(a + "| Netz", ["xlsx"], request=REQUEST)
    assert first["rows"] == [["Server", "2", "1200", "2400"], ["Speicher", "4", "150", "600"]]
    calc = first["calculation"]
    assert calc["pending"] and calc["total"] == 3000 and calc["formula"] == "=SUM(D2:D3)"
    assert calc["chart"] == [{"label": "Server", "value": 2400}, {"label": "Speicher", "value": 600}]
    final = live_office.creation(a + "| Netzwerk" + b, ["xlsx"], final=True, request=REQUEST)
    assert final["sheet"] == "Planung" and final["title"] == "Kosten"
    assert final["calculation"]["total"] == 3300 and final["calculation"]["link"] == "Bericht"
    assert not final["calculation"]["pending"] and final["calculation"]["footer"] == 5
    with start() as a:
        f = attach(a, SOURCE, REQUEST)
        edit = live_office.edit(
            identity(a), f, encode({"changes": [op("Planung!C3", 150, 165)]}), final=True
        )
        assert edit["calculation"]["total"] == 3360
        assert edit["calculation"]["chart"][1]["value"] == 660


def test_local_calculation_totals_include_older_rows_outside_the_live_excerpt():
    code = "# Items\n## Sales\n| Item | Unit price | Qty |\n|---|---|---|\n" + "".join(
        f"| P{i} | 10 | {i} |\n" for i in range(1, 21)
    )
    req = "Create an Excel workbook with quantity, unit price, line total, grand total, bar chart and a report sheet in USD."
    partial = live_office.creation(code, ["xlsx"], request=req)
    assert partial["truncated"] and len(partial["rows"]) == 10 and partial["rowStart"] == 12
    assert partial["calculation"]["total"] == 2100 and partial["calculation"]["partial"]
    assert len(partial["calculation"]["chart"]) == 6
    raw = build("xlsx", code, req)[1]
    assert load_workbook(BytesIO(raw), data_only=True)["Report"]["B1"].value == 2100
    assert load_workbook(BytesIO(raw)).active["D9"].value == "=C9*B9"


@pytest.mark.parametrize(
    ("addr", "value", "other", "expected"),
    [("C3", 165, "B3", 60), ("B3", 3, "C3", -150), ("C2", 1200.05, "B2", 0.1)],
)
def test_verified_difference(addr, value, other, expected):
    from server.sheet_difference import evidence

    raw = build("xlsx", SOURCE, REQUEST)[1]
    old = {a["anchor"]: a for a in render(raw, "xlsx")["anchors"]}
    new = edit_book(raw, [{"target": "Planung!" + addr, "value": value}])
    anchors = render(new, "xlsx")["anchors"]
    ask = "Warum sind das 60 Euro mehr?"
    fact = evidence(old, anchors, ask)
    assert fact["target"] == "Planung!" + addr and fact["factor"] == "Planung!" + other
    assert float(fact["difference"]) == expected and fact["total"] == "Planung!D5"
    assert fact["unit"] == "€" and fact["unitOnFactor"] == (addr == "B3")
    assert evidence(old, anchors, "Nenne mir die Positionen.") is None
    assert evidence(old, anchors[:3], ask) is None
    assert evidence(old, [v for v in anchors if v["anchor"] != "Planung!" + other], ask) is None
    wrong = [dict(a, numeric=3500) if a["anchor"] == "Planung!D5" else a for a in anchors]
    assert evidence(old, wrong, ask) is None
    changed = edit_book(new, [{"target": "Planung!C4", "value": 301}])
    assert evidence(old, render(changed, "xlsx")["anchors"], ask) is None


@pytest.mark.parametrize(
    ("cell", "value", "question", "expected"),
    [
        ("C3", 165, "Warum sind das 60 Euro mehr?", "4 × (165 € − 150 €) = 60 €"),
        ("B3", 3, "Why is it less?", "150 € × (3 − 4) = -150 €"),
        ("C3", 165, "Wieso ist der Einzelpreis höher?", "4 × (165 € − 150 €) = 60 €"),
    ],
)
def test_focused_delta_has_explicit_roles_and_no_unrelated_prices(cell, value, question, expected):
    from server.sheet_difference import describe, equation, evidence, focused_cells

    raw = build("xlsx", SOURCE, REQUEST)[1]
    old = {a["anchor"]: a for a in render(raw, "xlsx")["anchors"]}
    new = edit_book(raw, [{"target": "Planung!" + cell, "value": value}])
    cells = render(new, "xlsx")["anchors"]
    proof = evidence(old, cells, question)
    assert equation(proof) == expected
    subset = focused_cells(question, proof, "Planung!" + cell, cells)
    assert {s["anchor"] for s in subset} == {"Planung!" + anchor for anchor in ("B3", "C3", "D3", "D5")}
    text = describe(proof, question)
    assert "1200" not in text and "Server" not in text
    if cell == "B3":
        assert "150 € per unit" in text and "from 4 to 3" in text
    else:
        assert "von 150 € auf 165 €" in text and "4 Einheiten" in text
    assert not focused_cells(question, proof, "Planung!B2", cells)
    assert not focused_cells(question + " Nenne die Werte für Server.", proof, "", cells)
    assert not focused_cells(question + " Was steht in B2?", proof, "", cells)
    assert not focused_cells(question + " Bitte alle Posten aufzählen.", proof, "", cells)
    assert not focused_cells(question, {"lines": [{}]}, "", cells)


def test_uncomputed_and_cycle_never_claim_references():
    from openpyxl import Workbook

    b = Workbook()
    b.active["B1"] = 10
    b.active["C1"] = "=B1+NOTAREALFUNCTION(B1)"
    b.active["C2"] = "=B1+C2"
    b.active["D1"] = "=B1+B1"
    buf = BytesIO()
    b.save(buf)
    cells = render(buf.getvalue(), "xlsx")["sheets"][0]["cells"]
    for key in ("C1", "C2"):
        assert "inputs" not in cells[key] and cells[key]["state"] == "unknown"
    assert cells["D1"]["inputs"] == ["Sheet!B1"]


def test_combined_difference_requires_every_factor_and_uses_actual_row_products():
    from server.sheet_difference import evidence

    raw = build("xlsx", SOURCE, REQUEST)[1]
    old = {a["anchor"]: a for a in render(raw, "xlsx")["anchors"]}
    new = edit_book(
        raw,
        [
            {"target": "Planung!B3", "value": 5},
            {"target": "Planung!C3", "value": 165},
            {"target": "Planung!C2", "value": 1100},
        ],
    )
    cells = render(new, "xlsx")["anchors"]

    def compare(data):
        return evidence(old, data, "Warum hat sich die Summe verändert?", combined=True)

    proof = compare(cells)
    assert float(proof["difference"]) == 25
    assert [float(line["difference"]) for line in proof["lines"]] == [-200, 225]
    line = proof["lines"][1]
    assert line["product"] == "Planung!D3"
    assert [(p["target"], p["money"]) for p in line["inputs"]] == [
        ("Planung!B3", False),
        ("Planung!C3", True),
    ]
    assert float(line["before"]) == 600 and float(line["after"]) == 825
    assert not compare([v for v in cells if v["anchor"] != "Planung!B4"])
    for key, values in [
        ("Planung!D3", {"numeric": 816}),
        ("Planung!C4", {"unit": "$"}),
        ("Planung!A3", {"raw": "Ein anderer Posten"}),
        ("Planung!D5", {"numeric": 3326}),
        ("Planung!D4", {"raw": "=C4*B4"}),
        ("Planung!D2", {"numeric": None}),
    ]:
        assert not compare([dict(v, **values) if v["anchor"] == key else v for v in cells])


def test_only_unchanged_own_private_calculation_can_be_extended_after_reimport():
    from server.documents import create_item

    from .helpers import account

    with start() as a:
        f = attach(a, SOURCE, REQUEST)
        original = contents(a, f)
        p = identity(a)
        ok(
            a.post(
                "/api/files/" + f["id"] + "/commit", json={"base": 1, "changes": [op("Planung!B3", 4, 5)]}
            )
        )
        own = create_item(p, "Meine Kopie.xlsx", original)
        assert f["id"] != own["id"] and own["rev"] == 1 and own["meta"]["origin"] == "upload"
        fill = context(a, own, APPEND)["fill"]
        assert fill["calculation"]["report"] == "Bericht" and fill["start"] == 5
        eid = proposal(a, own, ROWS, fill)
        ok(submit(a, own, eid, fetch(a, eid)["changes"]))
        own["rev"] = 2
        verify(contents(a, own), 3436, [2400, 600, 300, 36, 100])
        verify(contents(a, f), 3450, [2400, 750, 300])
        assert contents(a, own, 1) == contents(a, f, 1) == original
        _, b = account(a)
        for actor, raw, local in [
            (identity(b), original, False),
            (p, original, True),
            (p, edit_book(original, [{"target": "Planung!C3", "value": 132}]), False),
        ]:
            copy = create_item(actor, "Kosten.xlsx", raw, local=local)
            assert "entryTable" not in copy["meta"]
        ok(a.delete("/api/items/" + f["id"]))
        assert "entryTable" not in create_item(p, "Kosten.xlsx", original)["meta"]


def test_attachment_hint_checks_active_turn_rights_and_revision(monkeypatch):
    from server import chat
    from server.db import db, decode
    from server.protocols import Chunk

    from .helpers import provider
    from .test_chat import finish, question
    from .test_documents import change, upload

    async def local(*args, **kwargs):
        yield Chunk("Die Tabelle enthält drei Posten.", finish="stop")

    monkeypatch.setattr(chat, "stream_response", local)
    with start() as a:
        _, model = provider(a, "http://127.0.0.1:18581")
        f = upload(a, "Kosten.xlsx")
        other = upload(a, "Bericht.docx")
        whole = {"id": f["id"], "rev": 1}

        def send(files=None, **kw):
            body = question(model, "Welche Posten sind vorhanden?", files=files or [], **kw)
            d = ok(a.post("/api/send", json=body))
            assert finish(a, d)[0]["state"] == "done"
            return d

        def hints(d):
            rows = ok(a.get("/api/chats/" + d["chat"]))["messages"]
            req = next(m for m in rows if m["id"] == d["question"])
            return [item.get("editableRev") for item in req["meta"]["files"]]

        for files in [[{**whole, "anchor": "Planung!B3:C3"}], [whole, {"id": other["id"], "rev": 1}]]:
            part = send(files)
            assert all(v is None for v in hints(part))
            again = send(chat=part["chat"], parent=part["answers"][0])
            assert all(v is None for v in hints(again))
        d = send([whole])
        assert hints(d) == [1]
        followed = send(chat=d["chat"], parent=d["answers"][0])
        assert hints(followed) == [1]
        no = send(chat=d["chat"], parent=d["answers"][0], continueFiles=False)
        assert not hints(no)
        with db() as c:
            row = c.one("SELECT * FROM messages WHERE id=?", d["question"])
            assert "editableRev" not in decode(row["meta"])["files"][0]
            p = identity(a)
            p.rights.discard("office")
            assert "editableRev" not in chat.accessible(c, p, row)["meta"]["files"][0]
        ok(change(a, f, [op("Planung!C3", 150, 165)]))
        assert hints(d) == [2]
        historic = send([whole])
        assert hints(historic) == [None]
        assert hints(send(chat=historic["chat"], parent=historic["answers"][0])) == [None]


@pytest.mark.parametrize(
    "request_text",
    [
        "Erstelle eine Excel-Datei und summiere nur die Spalte Betrag.",
        "Erstelle eine Excel mit Posten, Menge, Einzelpreis und Betrag. Summiere nur die Spalte Betrag.",
        "Create an Excel table with quantity, unit price and amount. Sum only the amount column.",
    ],
)
def test_requested_amount_sum_preserves_separate_input_amounts(request_text):
    data = "| Posten | Menge | Einzelpreis | Betrag |\n|---|---|---|---|\n| A | 2 | 10 | 17 |\n| B | 1 | 5 | 4 |"
    raw = build("xlsx", data, request_text)[1]
    sheet = load_workbook(BytesIO(raw)).active
    assert [sheet[key].value for key in ("D2", "D3", "D4")] == [17, 4, "=SUM(D2:D3)"]
    assert load_workbook(BytesIO(raw), data_only=True).active["D4"].value == 21


@pytest.mark.parametrize(
    ("token", "unit", "expected"),
    [
        ("1.200", "€", 1200),
        ("EUR 1.200", "€", 1200),
        ("1.200 EUR", "€", 1200),
        ("1.200€", "€", 1200),
        ("EUR1.200", "€", 1200),
        ("1.200,50 €", "€", 1200.5),
        ("$1,200", "$", 1200),
        ("1,200 USD", "$", 1200),
        ("USD 1,200.50", "$", 1200.5),
        ("£1,200", "£", 1200),
        ("-1.200 CHF", "CHF", -1200),
    ],
)
def test_currency_consistent_in_both_row_orders_live_view_append_and_manual_edit(token, unit, expected):
    from server.calculated_growth import input_value

    req = (
        "Create an Excel table with quantity times unit price, grand total in USD"
        if unit == "$"
        else "Erstelle eine Excel-Datei mit Menge mal Einzelpreis und Summe."
    )
    header = "| Posten | Menge | Einzelpreis |\n|---|---|---|\n"
    line = f"| Server | 2 | {token} |\n"
    other = f"| Maus | 1 | 10 {unit} |\n"
    for data in (header + line + other, header + other + line):
        raw = build("xlsx", data, req)[1]
        sheet = load_workbook(BytesIO(raw), data_only=True).active
        assert sheet["D4"].value == 2 * expected + 10
        spec = chat_files.entry_table(render(raw, "xlsx"))["calculation"]
        assert input_value(spec, 3, token) == expected
        live = live_office.creation(data, ["xlsx"], final=True, request=req)
        assert live["calculation"]["total"] == 2 * expected + 10
        target = "C3" if sheet["A3"].value == "Maus" else "C2"
        amended = edit_book(raw, [{"target": sheet.title + "!" + target, "before": 10, "value": token}])
        assert load_workbook(BytesIO(amended), data_only=True).active["D4"].value == 3 * expected


@pytest.mark.parametrize(
    "token", ["1.200", "1,200", "USD 1.200", "EUR 1,200", "€ 1.200 €", "1,200.00 USD €"]
)
def test_uncertain_grouping_or_incompatible_marks_are_blocked(token):
    request = "Erstelle eine Excel-Datei mit Menge mal Einzelpreis und Summe."
    with pytest.raises(HTTPException) as exc:
        build("xlsx", f"Posten;Menge;Einzelpreis\nServer;1;{token}", request)
    assert exc.value.status_code == 422


def test_additional_structured_sheet_survives_without_converting_prose_to_sheets():
    data = (
        SOURCE
        + "\n## Kontakte\n| Name | E-Mail |\n|---|---|\n| Ada | ada@example.test |\n\nHinweis: Kosten prüfen."
    )
    raw = build("xlsx", data, REQUEST + ' Dazu ein Blatt "Kontakte" mit Namen und E-Mail.')[1]
    book = load_workbook(BytesIO(raw), data_only=True)
    assert book.sheetnames == ["Planung", "Bericht", "Kontakte"]
    assert book["Kontakte"]["B2"].value == "ada@example.test"
    assert book["Bericht"]["B1"].value == 3300


def test_trailing_delimiter_cannot_truncate_the_result():
    request = "Erstelle eine Excel-Datei mit Menge mal Einzelpreis und Summe."
    text = "Posten;Menge;Einzelpreis\nServer;2;300\nMaus;1;10;\nKabel;2;5"
    raw = build("xlsx", text, request)[1]
    sheet = load_workbook(BytesIO(raw), data_only=True).active
    assert [sheet[key].value for key in ("A3", "A4", "D5")] == ["Maus", "Kabel", 620]
    for broken in ("Maus;1", "Maus;1;10;12", "Maus;1;10 €;fremd", 'Maus;1;"10'):
        with pytest.raises(HTTPException) as exc:
            build("xlsx", text.replace("Maus;1;10;", broken), request)
        assert exc.value.status_code == 422


@pytest.mark.parametrize("price", ["1.250,50", "1,250.50"])
def test_correcting_an_unmarked_price_parses_both_unambiguous_decimal_formats(price):
    request = "Erstelle eine Excel-Datei mit Menge mal Einzelpreis und Summe."
    raw = build("xlsx", "Posten;Menge;Einzelpreis\nServer;2;300", request)[1]
    sheet = load_workbook(BytesIO(raw)).active
    changed = edit_book(raw, [{"target": sheet.title + "!C2", "before": 300, "value": price}])
    values = load_workbook(BytesIO(changed), data_only=True).active
    assert (values["C2"].value, values["D2"].value, values["D3"].value) == (1250.5, 2501, 2501)


def test_ai_cannot_turn_a_literal_equals_string_into_a_formula():
    with start() as client:
        f = attach(client, SOURCE.replace("| Server |", "| =1+1 |"), REQUEST)
        original = contents(client, f)
        assert load_workbook(BytesIO(original)).active["A2"].data_type == "s"
        with pytest.raises(HTTPException) as exc:
            proposal(client, f, [op("Planung!A2", "=1+1", "=2+2")])
        assert exc.value.status_code == 422
        assert contents(client, f) == original
        # The same operation remains available when the stored type really is formula.
        eid = proposal(client, f, [op("Planung!D3", "=B3*C3", "=B3*C3+1")])
        ok(submit(client, f, eid, fetch(client, eid)["changes"]))
        assert load_workbook(BytesIO(contents(client, f, 2)), data_only=True).active["D3"].value == 601
