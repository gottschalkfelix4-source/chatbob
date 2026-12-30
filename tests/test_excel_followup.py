"""Follow-up edits exercise the normal context, preview, review and storage paths."""

import asyncio
from io import BytesIO

import pytest
from fastapi import HTTPException
from openpyxl import load_workbook

from server import chat_files, documents, live_office
from server.chat import Send
from server.context import pick_context
from server.db import db, encode
from server.formats import render
from server.office_generation import build
from server.policy import make

from .helpers import account, ok, start
from .test_review import contents, fetch, identity, op, proposal, submit, targets

REQUEST = "füge noch 2 Beispielkunden hinzu"
CUSTOMERS = """# Kunden
## Liste
| Nummer | Name | Telefon | Umsatz |
| --- | --- | --- | --- |
| 0001 | Firma A | | 12,5 |
| 0002 | Firma B | 033 | 9 |
"""
ROWS = [["0003", "Firma C", None, 0], ["0004", "Firma D", "044", 5]]


def attach(a, text=CUSTOMERS, request="Excel mit Beispieldaten"):
    p = identity(a)
    name, raw = build("xlsx", text, request)
    with db(True) as c:
        chat = make(c, p, "chat", "Kunden")
        return chat_files.attach(c, p, chat["id"], name, raw, render(raw, "xlsx"))


def context(a, f, text=REQUEST, anchor=""):
    p = identity(a)
    with db() as c:
        return pick_context(
            c,
            p,
            Send(
                request="test-only",
                text=text,
                edit=True,
                models=["dummy"],
                files=[{"id": f["id"], "rev": f["rev"], "anchor": anchor}],
            ),
            None,
        )


@pytest.mark.parametrize("legacy", [False, True])
def test_new_column_is_one_review_group_and_part_of_subsequent_rows(legacy):
    with start() as a:
        f = attach(a)
        if legacy:
            with db(True) as c:
                c.run("UPDATE resources SET meta=json_remove(meta,'$.entryTable') WHERE id=?", f["id"])
        before = contents(a, f)
        ctx = context(a, f, "Füge eine Spalte Ort mit Beispielen hinzu")
        ref = ctx["files"][0]
        assert ref["addColumn"] == "Liste!E"
        assert "Liste!E1" in ctx["messages"][0]["content"]
        changes = [
            op("Liste!E1", None, "Ort"),
            op("Liste!E2", None, "Hamburg"),
            op("Liste!E3", None, "Kiel"),
        ]
        for invalid in (
            changes[1:],
            [op("Liste!E1", None, " Name ")],
            [op("Liste!E1", None, "=1+2")],
            [changes[0], op("Liste!F2", None, "Wert")],
            [changes[0], op("Liste!E4", None, "Wert")],
            [changes[0], op("Liste!B2", "Firma A", "Wert")],
        ):
            with pytest.raises(HTTPException):
                proposal(a, ref, invalid)
        with pytest.raises(HTTPException):
            proposal(a, context(a, f, "Ändere die Spalte Name")["files"][0], changes)
        live = live_office.edit(identity(a), ref, encode({"changes": changes}))
        assert live["headers"][-1] == "Ort" and live["rows"][0][-1] == "Hamburg"
        eid = proposal(a, ref, changes)
        assert targets(a, eid) == [["Liste!E1", "Liste!E2", "Liste!E3"]]
        assert submit(a, f, eid, changes[1:]).status_code >= 400
        assert contents(a, f) == before
        ok(submit(a, f, eid, changes))
        f["rev"] = 2
        sheet = load_workbook(BytesIO(contents(a, f))).active
        assert sheet["E1"].value == "Ort" and sheet["E3"].value == "Kiel"
        assert sheet["E2"].fill.fgColor.rgb == sheet["D2"].fill.fgColor.rgb
        assert sheet.auto_filter.ref == "A1:E3"
        assert context(a, f)["fill"]["columns"] == 5
        assert contents(a, f, 1) == before


def test_append_existing_data_v1_legacy_v2_and_beyond():
    with start() as a:
        f = attach(a)
        # A document created before the bounds metadata existed.
        with db(True) as c:
            c.run("UPDATE resources SET meta=json_remove(meta,'$.entryTable') WHERE id=?", f["id"])
        ctx = context(a, f)
        fill = ctx["fill"]
        assert (fill["sheet"], fill["header"], fill["start"], fill["columns"], fill["requested"]) == (
            "Liste",
            1,
            4,
            4,
            2,
        )
        assert "Exactly 2 rows" in ctx["messages"][0]["content"]
        assert "Do not output the whole table" in ctx["messages"][0]["content"]
        assert (
            encode({"rows": [["Item 1", None, None, None], ["Item 2", None, None, None]]})
            in ctx["messages"][0]["content"]
        )
        assert '"Nummer"' not in ctx["messages"][0]["content"]
        assert '"columns":{"A":"Nummer"' in ctx["messages"][-1]["content"]
        before = contents(a, f)
        p = identity(a)
        partial = '{"rows":[' + encode(ROWS[0]) + ',["004'
        live = live_office.edit(p, f, partial, fill)
        assert (
            live["rowStart"] == 2
            and live["rowCount"] == 3
            and live["rows"][-1] == ["0003", "Firma C", "", "0"]
        )
        assert live_office.edit(p, f, partial, fill, True) is None
        eid = proposal(a, f, ROWS, fill)
        assert targets(a, eid) == [
            ["Liste!A4", "Liste!B4", "Liste!D4"],
            ["Liste!A5", "Liste!B5", "Liste!C5", "Liste!D5"],
        ]
        ops = fetch(a, eid)["changes"]
        assert contents(a, f) == before
        ok(submit(a, f, eid, ops))
        assert contents(a, f, 1) == before
        sheet = load_workbook(BytesIO(contents(a, f))).active
        assert sheet["A2"].value == "0001" and sheet["B3"].value == "Firma B"
        assert sheet.auto_filter.ref == "A1:D5" and sheet.freeze_panes == "A2"
        assert sheet["C4"].value is None and sheet["D4"].value == 0 and sheet["C5"].value == "044"
        assert sheet["A2"].fill.fgColor.rgb == sheet["A4"].fill.fgColor.rgb
        assert sheet["A3"].fill.fgColor.rgb == sheet["A5"].fill.fgColor.rgb
        with pytest.raises(HTTPException):
            context(a, f)
        f["rev"] = 2
        assert context(a, f, "noch 3 mehr")["fill"]["requested"] == 3
        assert context(a, f, "Bei Firma B bitte 3 mehr")["fill"] is None
        with pytest.raises(HTTPException):
            proposal(a, f, ROWS, fill)
        next_fill = context(a, f)["fill"]
        assert next_fill["start"] == 6
        eid = proposal(a, f, ROWS, next_fill)
        ops = fetch(a, eid)["changes"]
        # Accept only the last record. Never backfill the resulting hole.
        ok(submit(a, f, eid, ops[-4:]))
        f["rev"] = 3
        assert context(a, f)["fill"]["start"] == 8
        sheet = load_workbook(BytesIO(contents(a, f))).active
        assert sheet["A6"].value is None and sheet["A7"].value == "0004"


def test_extend_formatted_template_keeps_dropdown_and_header():
    with start() as a:
        f = attach(a, "# Kundenliste", "Kundenvorlage für 2 Zeilen")
        rows = [
            ["001", "Firma A", None, "015", None, None, "Aktiv", None],
            ["002", "Firma B", None, None, None, None, "Inaktiv", None],
        ]
        fill = context(a, f)["fill"]
        assert fill["start"] == 4 and fill["header"] == 3
        eid = proposal(a, f, rows, fill)
        ok(submit(a, f, eid, fetch(a, eid)["changes"]))
        f["rev"] = 2
        fill = context(a, f)["fill"]
        assert fill["start"] == 6 and fill["header"] == 3
        eid = proposal(a, f, rows, fill)
        ok(submit(a, f, eid, fetch(a, eid)["changes"]))
        sheet = load_workbook(BytesIO(contents(a, f))).active
        assert sheet.auto_filter.ref == "A3:H7" and sheet.freeze_panes == "A4"
        assert str(sheet.data_validations.dataValidation[0].sqref) == "G4:G7"
        assert sheet["A6"].number_format == "@" and sheet["D6"].value == "015"
        assert sheet["A6"].fill.fgColor.rgb == sheet["A4"].fill.fgColor.rgb
        assert sheet["A7"].fill.fgColor.rgb == sheet["A5"].fill.fgColor.rgb


def test_normal_changes_can_set_only_existing_record_fields():
    with start() as a:
        f = attach(a)
        assert context(a, f, "Ergänze die fehlende Telefonnummer beim ersten Kunden")["fill"] is None
        assert context(a, f, "Füge bei Kunde A noch die Telefonnummer hinzu")["fill"] is None
        assert context(a, f, "Erhöhe den Umsatz beim ersten Kunden noch um 10")["fill"] is None
        assert context(a, f, "Füge beim ersten Kunden die PLZ hinzu")["fill"] is None
        assert context(a, f, "Füge eine Spalte neu hinzu")["fill"] is None
        selected = context(a, f, anchor="Liste!C2")
        assert selected["fill"] is None and '"table":' not in selected["messages"][-1]["content"]
        for incorrect in (
            op("Liste!C5", None, "Neu"),
            op("Liste!Z2", None, 1),
            op("Liste!C2", None, "=1+2"),
            op("Liste!D2", "12,51", 10),
            op("Liste!C3", None, 28),
            op("Liste!A2", 1, 22),
            op("Liste!C02", None, "Alias"),
            op("Liste!C2:C3", None, "Bereich"),
        ):
            with pytest.raises(HTTPException):
                proposal(a, f, [incorrect])
        with pytest.raises(HTTPException):
            proposal(a, {**f, "anchor": "Liste!C3"}, [op("Liste!C2", None, "034")])
        changes = [op("Liste!C2", None, "045"), op("Liste!D2", "12,500", 20)]
        eid = proposal(a, f, changes)
        ok(submit(a, f, eid, fetch(a, eid)["changes"]))
        ws = load_workbook(BytesIO(contents(a, f))).active
        assert ws["C2"].value == "045" and ws["D2"].value == 20


def test_wrong_shape_occupied_or_unapproved_targets_never_written():
    with start() as a:
        f = attach(a)
        p = identity(a)
        fill = context(a, f)["fill"]
        before = contents(a, f)
        for rows in (
            ROWS[:1],
            ROWS * 2,
            [[None] * 4, ROWS[1]],
            [["=1+1", 1, 2, 3], ROWS[1]],
            [["A", "B"], ROWS[1]],
        ):
            with pytest.raises(HTTPException):
                proposal(a, f, rows, fill)
        with pytest.raises(HTTPException):
            context(a, f, "Füge noch 10000 Beispielkunden hinzu")
        with pytest.raises(HTTPException):
            proposal(a, f, ROWS, {**fill, "start": 2})
        for coord in ("B2", "A1", "C2", "Z4", "C8888"):
            with pytest.raises(HTTPException):
                documents.prepare(p, f["id"], f["rev"], [op("Liste!" + coord, None, 2)], ai=True, fill=fill)
        with pytest.raises(HTTPException):
            asyncio.run(
                documents.ai_draft(
                    p,
                    f,
                    encode({"changes": [op("Liste!B2", "Firma A", "Überschreiben")]}),
                    lambda: None,
                    fill,
                )
            )
        _, b = account(a)
        with pytest.raises(HTTPException):
            context(b, f)
        uploaded = documents.create_item(p, "Kopie.xlsx", before)
        assert context(a, uploaded)["fill"] is None
        with pytest.raises(HTTPException):
            proposal(a, uploaded, ROWS, fill)
        assert contents(a, f) == before
        with db() as c:
            assert not c.one("SELECT 1 FROM edits")


def test_only_unambiguous_table_is_eligible():
    with start() as a:
        f = attach(a, CUSTOMERS + "\n## Sonstige\n| Andere | Zahl |\n|--|--|\n| Text | 123 |")
        with pytest.raises(HTTPException) as exc:
            context(a, f)
        assert exc.value.status_code == 422
        f = attach(a, CUSTOMERS + "\nEin Hinweis.")
        assert context(a, f)["fill"]["sheet"] == "Liste"
        f = attach(a, CUSTOMERS + "| 0003 | A | | 0 |\n")
        assert context(a, f)["fill"]["start"] == 5


@pytest.mark.parametrize("legacy", [True, False])
def test_generated_metrics_sheet_never_blocks_material_rows(legacy):
    text = "# Materialbedarf\n| Artikel | Menge |\n|---|---|\n| Papier | 12 |\n| Ordner | 6 |\nHinweis: Mengen als Stückzahl."
    with start() as api:
        f = attach(api, text)
        assert f["outline"]["sheets"] == 2
        if legacy:
            # Previously cached null in an otherwise valid workbook with a metrics appendix.
            with db(True) as c:
                c.run(
                    "UPDATE resources SET meta=json_set(json_remove(meta,'$.tableProfile'),'$.entryTable',null) WHERE id=?",
                    f["id"],
                )
        plan = context(
            api, f, "Füge zwei weitere Zeilen hinzu. Trage Hefte mit Menge 9 und Stifte mit Menge 7 ein."
        )
        area = plan["fill"]
        assert area["requested"] == 2 and area["sheet"] == "Materialbedarf"
        with pytest.raises(HTTPException, match="Anzahl"):
            chat_files.fill_operations(area, [["Hefte", 9]])
        ops = chat_files.fill_operations(area, [["Hefte", 9], ["Stifte", 7]])
        assert ops[0]["target"] == "Materialbedarf!A4"
        eid = proposal(api, f, [["Hefte", 9], ["Stifte", 7]], area)
        ok(submit(api, f, eid, ops))
        saved = load_workbook(BytesIO(contents(api, f)))
        assert saved.active["B5"].value == 7
        assert saved["Kennzahlen"]["A2"].value == "Hinweis"
        assert saved["Kennzahlen"]["B2"].value == "Mengen als Stückzahl."


def test_another_data_sheet_named_metrics_is_not_a_generated_companion():
    with start() as api:
        f = attach(
            api,
            CUSTOMERS + "\n## Kennzahlen\n| Merkmal | Wert | Jahr |\n|---|---|---|\n| Anzahl | 5 | 2026 |",
        )
        with pytest.raises(HTTPException, match="Kein eindeutiger Tabellenbereich"):
            context(api, f)


@pytest.mark.parametrize(
    "label,count,expected",
    [
        ("Balkendiagramm", 2, "bar"),
        ("Säulendiagramm", 8, "col"),
        ("bar chart", 2, "bar"),
        ("column chart", 8, "col"),
        ("Diagramm", 2, "col"),
        ("Diagramm", 8, "bar"),
    ],
)
def test_native_chart_direction_follows_explicit_choice_before_size_heuristic(label, count, expected):
    source = "# Material\n| Artikel | Menge |\n|---|---|\n" + "".join(
        f"| Zeile {i} | {i} |\n" for i in range(1, count + 1)
    )
    _, raw = build("xlsx", source, f"Excel mit {label}")
    (chart,) = load_workbook(BytesIO(raw)).active._charts
    assert chart.barDir == expected


@pytest.mark.parametrize("legacy", [False, True])
def test_growing_the_whole_data_table_repositions_its_charts(legacy):
    text = (
        "# Material\n| Artikel | Menge | Preis |\n|---|---|---|\n| Papier | 12 | 7 |\n| Ordner | 6 | 3 |\n"
    )
    with start() as api:
        f = attach(api, text, "Erstelle eine Excel-Datei mit zwei Balkendiagrammen")
        first = contents(api, f)
        before = load_workbook(BytesIO(first)).active
        assert len(before._charts) == 2
        if legacy:
            with db(True) as c:
                c.run(
                    "UPDATE resources SET meta=json_set(meta,'$.entryTable.end',3,'$.tableProfile',2) WHERE id=?",
                    f["id"],
                )
        ctx = context(api, f, "Füge zwei weitere Zeilen hinzu.")
        fill = ctx["fill"]
        rows = [["Hefte", 9, 2], ["Stifte", 7, 1]]
        operations = chat_files.fill_operations(fill, rows)
        eid = proposal(api, f, rows, fill)
        assert contents(api, f) == first
        preview = ok(api.post(f"/api/files/{f['id']}/preview", json={"base": 1, "changes": operations}))
        assert len([c for c in preview["changes"] if not c["direct"]]) == 2
        for chart in preview["view"]["sheets"][0]["charts"]:
            assert chart["data"][-1]["name"] == "Stifte"
            assert chart["categories"].endswith("$A$2:$A$5")
        ok(submit(api, f, eid, operations))
        f["rev"] = 2
        after = load_workbook(BytesIO(contents(api, f))).active
        assert after.auto_filter.ref == "A1:C5" and after["C4"].value == 2
        for old, new in zip(before._charts, after._charts, strict=True):
            assert old.barDir == new.barDir == "bar"
            assert new.anchor._from.row == old.anchor._from.row + 2
            assert new.series[0].val.numRef.f.endswith("$5")
        ref = context(api, f, "Füge eine Spalte Ort hinzu.")["files"][0]
        changes = [op("Material!D1", None, "Ort"), op("Material!D4", None, "Kiel")]
        eid = proposal(api, ref, changes)
        ok(submit(api, f, eid, changes))
        f["rev"] = 3
        last = load_workbook(BytesIO(contents(api, f))).active
        assert last["D4"].value == "Kiel" and last.auto_filter.ref == "A1:D5"
        assert last._charts[0].anchor._from.row == after._charts[0].anchor._from.row
        assert context(api, f)["fill"]["columns"] == 4


def test_partial_or_overlapping_chart_not_automatically_rebased():
    from server.sheets import edit_book
    from server.table_growth import growth_limit

    text = "# Material\n| Artikel | Menge |\n|---|---|\n| Papier | 12 |\n| Ordner | 6 |\n| Stift | 9 |\n"
    _, raw = build("xlsx", text, "Erstelle eine Excel-Datei mit Diagramm")
    for mode in ("partial", "overlap", "second"):
        workbook = load_workbook(BytesIO(raw))
        sheet = workbook.active
        graph = sheet._charts[0]
        if mode == "partial":
            graph.series[0].val.numRef.f = "'Material'!$B$2:$B$3"
        elif mode == "overlap":
            graph.anchor._from.row = 3
        else:
            graph.series[0].val.numRef.f = "'Fremd'!$B$2:$B$4"
        assert growth_limit(sheet) == 0
        data = BytesIO()
        workbook.save(data)
        with pytest.raises(HTTPException):
            edit_book(data.getvalue(), [op("Material!A5", None, "Heft")], extend=("Material", 5))


@pytest.mark.parametrize("intro", ["- ", "1. ", ""])
def test_explanatory_sentences_are_not_a_second_implicit_csv_table(intro):
    text = (
        "# Bedarf\n| Artikel | Menge |\n|---|---|\n| Papier | 12 |\n| Ordner | 6 |\n"
        "## Hinweise zur Umsetzung\n"
        f"{intro}Es wurden keine Quelldaten bereitgestellt, die Tabelle verwendet die Angaben aus dem Auftrag.\n"
        f"{intro}Diese Beschreibung ist ein Hinweis, kein zusätzlicher Datensatz.\n"
    )
    with start() as api:
        f = attach(api, text, "Eine Excel mit Balkendiagramm")
        fields = context(api, f, "Füge zwei weitere Zeilen hinzu.")["fill"]
        assert fields["sheet"] == "Bedarf" and fields["start"] == 4
        book = load_workbook(BytesIO(contents(api, f)))
        assert book.sheetnames == ["Bedarf", "Notizen"]
        assert "kein zusätzlicher Datensatz" in book["Notizen"]["B3"].value
        assert len(book["Bedarf"]._charts) == 1


def test_comma_delimited_quoted_names_and_negative_amounts_remain_data():
    raw = build(
        "xlsx", '# Saldo\nBetrag,Name\n-12,"Lager, West"\n14,"Lager, Ost"\n- Eine Notiz, kein Wert.'
    )[1]
    result = load_workbook(BytesIO(raw))
    assert tuple(result.active.values) == (("Betrag", "Name"), (-12, "Lager, West"), (14, "Lager, Ost"))
    assert "kein Wert" in result["Notizen"]["B2"].value
