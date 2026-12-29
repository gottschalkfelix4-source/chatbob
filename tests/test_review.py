"""Selection and concurrency checks with local, versioned Office documents."""

import asyncio
from io import BytesIO

import pytest
from docx import Document
from openpyxl import Workbook, load_workbook

from server import chat_files, documents
from server.chat import message
from server.db import db, decode, digest, encode
from server.formats import create, render
from server.office_generation import build
from server.policy import current, grant, make, require

from .helpers import account, ok, start


def identity(a):
    with db() as c:
        return current(c, digest(a.cookies["chatbob"]))


def file(a, ext, raw=None, **options):
    return documents.create_item(identity(a), "Lokal." + ext, raw or create(ext, **options))


def op(target, before, value):
    return {"target": target, "before": before, "value": value}


def proposal(a, f, ops, fill=None):
    text = encode({"rows" if fill else "changes": ops})
    return asyncio.run(documents.ai_draft(identity(a), f, text, lambda: None, fill))


def fetch(a, eid):
    return ok(a.get("/api/edits/" + eid))


def submit(a, f, eid, ops, **options):
    return a.post(
        "/api/files/" + f["id"] + "/commit",
        json={"proposal": eid, "changes": ops, "base": f["rev"], "decision": True, "ack": True, **options},
    )


def targets(a, eid):
    groups = fetch(a, eid)["groups"]
    assert all(set(g) == {"label", "targets"} and g["label"] for g in groups)
    return [g["targets"] for g in groups]


def contents(a, f, rev=None):
    response = a.get("/api/files/" + f["id"] + "/download", params={"rev": rev} if rev else {})
    assert response.status_code == 200
    return response.content


def attach_message(a, eid):
    p = identity(a)
    with db(True) as c:
        chat = make(c, p, "chat", "Prüfung")
        return message(c, chat["id"], None, "assistant", p, "", meta={"proposal": eid})


def meta(mid):
    with db() as c:
        return decode(c.one("SELECT meta FROM messages WHERE id=?", mid)["meta"])


def test_partial_word_selection_manual_correction_and_replay():
    with start() as a:
        f = file(a, "docx", title="Plan", text="Erster Absatz\nZweiter Absatz")
        original = contents(a, f)
        ops = [op("P2", "Erster Absatz", "Vorschlag"), op("P3", "Zweiter Absatz", "Nicht übernehmen")]
        eid = proposal(a, f, ops)
        mid = attach_message(a, eid)
        result = fetch(a, eid)
        assert result["changes"] == ops and targets(a, eid) == [["P2"], ["P3"]]
        for invalid in (
            [],
            None,
            [ops[0], ops[0]],
            [{**ops[0], "op": "append"}],
            [{"target": "P1", "value": "Ungültig"}],
            [{"target": "P2"}],
        ):
            assert submit(a, f, eid, invalid).status_code == 422
        assert submit(a, f, eid, ops, decision=False).status_code == 428
        assert submit(a, f, eid, [{**ops[0], "before": "Falsch"}]).status_code == 409
        assert contents(a, f) == original
        out = ok(submit(a, f, eid, [{**ops[0], "value": "Korrektur", "op": "set"}]))
        assert out["rev"] == 2
        assert [p.text for p in Document(BytesIO(contents(a, f))).paragraphs] == [
            "Plan",
            "Korrektur",
            "Zweiter Absatz",
        ]
        assert contents(a, f, 1) == original
        result = meta(mid)
        assert (
            result["proposalState"] == "accepted"
            and result["acceptedTargets"] == 1
            and result["proposedTargets"] == 2
        )
        assert a.get("/api/edits/" + eid).status_code == 409
        assert submit(a, f, eid, ops).status_code == 409
        assert submit(a, f, eid, ops, asCopy=True, project=None).status_code == 409


def test_generated_template_rows_are_indivisible_even_if_browser_spoofs_groups():
    with start() as a:
        p = identity(a)
        name, raw = build("xlsx", "# Kundenliste", "Kundenvorlage")
        parsed = render(raw, "xlsx")
        table = chat_files.blank_table(parsed)
        with db(True) as c:
            chat = make(c, p, "chat", "Vorlage")
            f = chat_files.attach(c, p, chat["id"], name, raw, parsed)
        rows = [
            ["0001", "Firma A", None, None, None, None, "Aktiv", None],
            ["0002", "Firma B", None, None, None, None, "Inaktiv", None],
        ]
        eid = proposal(a, f, rows, table)
        ops = fetch(a, eid)["changes"]
        assert targets(a, eid) == [
            ["Kontakte!A4", "Kontakte!B4", "Kontakte!G4"],
            ["Kontakte!A5", "Kontakte!B5", "Kontakte!G5"],
        ]
        for copy in (False, True):
            assert submit(a, f, eid, ops[:2], asCopy=copy, project=None, groups=[]).status_code == 422
        assert contents(a, f) == raw
        ok(submit(a, f, eid, [ops[5], ops[3], {**ops[4], "value": "Korrigiert"}]))
        sheet = load_workbook(BytesIO(contents(a, f))).active
        assert sheet["A4"].value is None and sheet["G4"].value is None
        assert (
            sheet["A5"].value == "0002"
            and sheet["B5"].value == "Korrigiert"
            and sheet["G5"].value == "Inaktiv"
        )
        again = proposal(
            a,
            {**f, "rev": 2},
            [op("Kontakte!B5", "Korrigiert", "Kunde"), op("Kontakte!G5", "Inaktiv", "Aktiv")],
        )
        assert targets(a, again) == [["Kontakte!B5", "Kontakte!G5"]]


def test_unmodified_sum_does_not_bind_independent_inputs_and_recalculates_subset():
    with start() as a:
        f = file(a, "xlsx", example=True)
        ops = [op("Planung!C3", 150, 165), op("Planung!B3", 4, 6), op("Planung!B4", 1, 2)]
        eid = proposal(a, f, ops)
        assert targets(a, eid) == [[v["target"]] for v in ops]
        out = ok(submit(a, f, eid, [ops[0]]))
        assert {c["target"] for c in out["changes"] if c["direct"]} == {"Planung!C3"}
        assert out["view"]["sheets"][1]["cells"]["B1"]["value"] == 3360
        book = load_workbook(BytesIO(contents(a, f)), data_only=True)
        assert book["Planung"]["B3"].value == 4 and book["Bericht"]["B1"].value == 3360


def test_cross_sheet_transitive_formula_uses_old_new_and_corrected_ranges():
    with start() as a:
        book = Workbook()
        base = book.active
        base.title = "Preise Nord"
        base.append([1, 2, 3, 4, 5, "=SUM($A$1:$B$1)"])
        report = book.create_sheet("Bericht")
        report["A1"] = "='Preise Nord'!$F$1"
        stream = BytesIO()
        book.save(stream)
        f = file(a, "xlsx", stream.getvalue())
        first = op("Bericht!A1", report["A1"].value, "='Preise Nord'!C1*10")
        ops = [first] + [op("Preise Nord!" + key + "1", i, i * 10) for i, key in enumerate("ABCDE", 1)]
        eid = proposal(a, f, ops)
        assert targets(a, eid) == [[v["target"] for v in ops[:4]], ["Preise Nord!D1"], ["Preise Nord!E1"]]
        for partial in (ops[:2], ops[1:], ops[:3], [ops[1]]):
            assert submit(a, f, eid, partial).status_code == 422
        corrected = {**first, "value": "='Preise Nord'!D1*10"}
        assert submit(a, f, eid, [corrected, *ops[1:4]]).status_code == 422
        ok(submit(a, f, eid, [corrected, *ops[1:5]]))
        actual = load_workbook(BytesIO(contents(a, f)), data_only=True)
        assert actual["Bericht"]["A1"].value == 400
        assert actual["Preise Nord"]["E1"].value == 5


def test_dynamic_formula_group_and_stale_version_copy_are_denied():
    with start() as a:
        book = Workbook()
        book.active.title = "Planung"
        for key, value in {"B3": 4, "C3": 150, "D3": "=B3*C3", "B4": 1, "C2": 1200}.items():
            book.active[key] = value
        stream = BytesIO()
        book.save(stream)
        f = file(a, "xlsx", stream.getvalue())
        ops = [
            op("Planung!D3", "=B3*C3", '=INDIRECT("B3")'),
            op("Planung!B4", 1, 8),
            op("Planung!C2", 1200, 1100),
        ]
        eid = proposal(a, f, ops)
        assert targets(a, eid) == [[o["target"] for o in ops]]
        assert submit(a, f, eid, ops[:1]).status_code == 422
        ok(submit(a, f, None, [ops[1]]))
        assert a.get("/api/edits/" + eid).status_code == 409
        assert submit(a, f, eid, ops, asCopy=True, project=None).status_code == 409
        with db() as c:
            assert c.one("SELECT count(*) n FROM resources WHERE kind='file'")["n"] == 1


def test_copy_once_and_do_not_mutate_foreign_proposals():
    with start() as a:
        uid, b = account(a)
        p = identity(a)
        f = file(a, "txt", text="A\nB")
        ops = [op("L1", "A", "Neu"), op("L2", "B", "Neu2")]
        eid = proposal(a, f, ops)
        mid = attach_message(a, eid)
        with db(True) as c:
            grant(c, require(c, p, f["id"]), "user", uid, ["edit", "use", "download"])
        with b:
            assert b.get("/api/edits/" + eid).status_code == 404
            assert b.delete("/api/edits/" + eid + "?ifMatch=").status_code == 404
            assert submit(b, f, eid, [ops[0]]).status_code == 404
        other = file(a, "txt", text="A\nB")
        assert submit(a, other, eid, ops).status_code == 409
        out = ok(submit(a, f, eid, ops, asCopy=True, project=None))
        assert contents(a, out["file"]) == b"Neu\nNeu2" and contents(a, f) == b"A\nB"
        assert meta(mid)["proposalState"] == "copied"
        assert meta(mid)["acceptedTargets"] == meta(mid)["proposedTargets"] == 2
        assert submit(a, f, eid, ops, asCopy=True, project=None).status_code == 409


@pytest.mark.parametrize("reject", [False, True])
def test_proposal_etag_reject_or_accept_cannot_discard_concurrent_changes(reject):
    with start() as a:
        f = file(a, "txt", text="A\nB")
        ops = [op("L1", "A", "Neu"), op("L2", "B", "Neu2")]
        eid = proposal(a, f, ops)
        path = "/api/drafts/edit:" + f["id"]
        payload = {"proposal": eid, "base": 1, "changes": ops}
        old = ok(a.put(path, json=payload))["_etag"]
        new = ok(a.put(path, json={**payload, "_ifMatch": old, "changes": ops[:1]}))["_etag"]
        url = "/api/edits/" + eid
        for stale in (old, ""):
            assert a.delete(url + "?ifMatch=" + stale).status_code == 409
            assert submit(a, f, eid, ops, _ifMatch=stale).status_code == 409
            assert submit(a, f, eid, ops, _ifMatch=stale, asCopy=True, project=None).status_code == 409
        assert submit(a, f, eid, ops).status_code == 409
        assert fetch(a, eid)["changes"] == ops and ok(a.get(path))["_etag"] == new
        if reject:
            ok(a.delete(url + "?ifMatch=" + new))
            assert a.put(path, json=payload).status_code == 409
            assert contents(a, f) == b"A\nB"
        else:
            ok(submit(a, f, eid, [ops[0]], _ifMatch=new))
            assert contents(a, f) == b"Neu\nB"
        assert not ok(a.get(path))


def test_unrelated_manual_draft_survives_reject_and_blocks_commit():
    with start() as a:
        f = file(a, "txt", text="A\nB")
        ops = [op("L1", "A", "Neu")]
        eid = proposal(a, f, ops)
        path = "/api/drafts/edit:" + f["id"]
        manual = {"base": 1, "changes": [op("L2", "B", "Manuell")]}
        tag = ok(a.put(path, json=manual))["_etag"]
        assert submit(a, f, eid, ops, _ifMatch=None).status_code == 409
        assert submit(a, f, eid, ops).status_code == 409
        ok(a.delete("/api/edits/" + eid + "?ifMatch="))
        assert ok(a.get(path))["_etag"] == tag


def test_rejected_during_prepare_cannot_be_committed(monkeypatch):
    with start() as a:
        f = file(a, "txt", text="A\nB")
        ops = [op("L1", "A", "Neu")]
        eid = proposal(a, f, ops)
        prepare = documents.prepare

        def competing(*args, **kwargs):
            result = prepare(*args, **kwargs)
            documents.reject(eid, args[0])
            return result

        monkeypatch.setattr(documents, "prepare", competing)
        assert submit(a, f, eid, ops).status_code in (404, 409)
        assert contents(a, f) == b"A\nB"


def test_newer_revision_while_making_proposal_copy_aborts_without_duplicate(monkeypatch):
    with start() as a:
        f = file(a, "txt", text="A\nB")
        ops = [op("L1", "A", "Neu")]
        eid = proposal(a, f, ops)
        prepare = documents.prepare

        def competing(*args, **kwargs):
            result = prepare(*args, **kwargs)
            p = args[0]
            updated = b"Manuell\nB"
            with db(True) as c:
                documents.store(
                    c, p, require(c, p, f["id"]), updated, render(updated, "txt"), "Andere Sitzung", base=1
                )
            return result

        monkeypatch.setattr(documents, "prepare", competing)
        assert submit(a, f, eid, ops, asCopy=True, project=None).status_code == 409
        assert contents(a, f) == b"Manuell\nB"
        with db() as c:
            assert c.one("SELECT count(*) n FROM resources WHERE kind='file'")["n"] == 1
            assert c.one("SELECT state FROM edits WHERE id=?", eid)["state"] == "pending"
