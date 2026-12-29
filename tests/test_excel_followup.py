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
