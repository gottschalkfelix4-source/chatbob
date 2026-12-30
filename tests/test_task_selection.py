"""T04–06, T11, T19–20. Precise version watches with no external delivery."""

from concurrent.futures import ThreadPoolExecutor

import openpyxl
import pytest

from server import tasks
from server.db import db, decode, encode, migrate
from server.office import binary
from server.policy import grant, make, principal, resource

from .helpers import account, ok, start
from .test_documents import change, upload
from .test_office_followup import DATA, STYLE
from .test_task_projects import exported
from .test_tasks import PREVIEW, action, draft, edit, instant, notes, save, source, state

AMOUNT = "Planung!D5"
ROW = "Planung!B3:D3"


def scoped(f, anchor=AMOUNT, rev=1, **options):
    return {**draft(f["id"], anchor=anchor, **{"changesOnly": True, **options}), "sourceRev": rev}


def modify(row, f, anchor, rev, **opts):
    return {**scoped(f, anchor, rev, **opts), "id": row["id"], "rev": row["rev"]}


def history(a, row, due):
    return a.get(f"/api/tasks/{row['id']}/runs/{due}")


def test_selected_source_is_checked_even_beyond_the_first_page_and_hidden_after_revocation():
    a = start()
    uid, b = account(a)
    f = upload(a, "Kosten.xlsx")
    with db(True) as c:
        grant(c, resource(c, f["id"]), "user", uid, ["use"])
        who = principal(c, uid)
        for i in range(251):
            make(c, who, "file", f"Notiz {i}.txt")
        c.run("UPDATE resources SET updated=1 WHERE id=?", f["id"])
    url = "/api/tasks/sources?owner=" + uid
    selected = url + "&selected=" + f["id"]
    first = ok(b.get(url))
    assert first["offset"] == 250 and f["id"] not in repr(first)
    pinned = ok(b.get(selected))
    assert pinned["offset"] == 250 and pinned["items"][:-1] == first["items"]
    assert pinned["items"][-1]["id"] == f["id"]
    assert ok(b.get(selected + "&offset=250")) == ok(b.get(url + "&offset=250"))
    with db(True) as c:
        grant(c, resource(c, f["id"]), "user", uid, ["view"])
    assert ok(b.get(selected)) == first
    with db(True) as c:
        grant(c, resource(c, f["id"]), "user", uid, [])
    assert ok(b.get(selected)) == ok(b.get(url + "&selected=missing"))


def test_scoped_preview_cannot_widen_or_change_version_and_never_uses_another_account():
    a = start()
    _, b = account(a)
    f = upload(a, "Kosten.xlsx")
    for anchor in ["", "Fehlt!C3", "Planung!R0", "Planung!A1:C100", "Planung!Diagramm 1", "P1"]:
        assert a.post(PREVIEW, json=scoped(f, anchor)).status_code == 422
    body = scoped(f, ROW)
    assert a.post(PREVIEW, json={**body, "sourceRev": None}).status_code == 422
    assert a.post(PREVIEW, json={**body, "source": None}).status_code == 422
    assert b.post(PREVIEW, json=body).status_code in (403, 404)
    result = ok(a.post(PREVIEW, json=body))
    assert result["schedule"]["anchor"] == ROW and result["source"]["rev"] == 1
    assert "Speicher" not in repr(result)
    approved = {"preview": result["preview"]}
    for other in [draft(f["id"]), scoped(f, AMOUNT)]:
        assert a.put("/api/tasks/new", json={**other, **approved}).status_code == 428
    ok(change(a, f, [DATA]))
    assert a.put("/api/tasks/new", json={**body, **approved}).status_code == 409
    assert a.put("/api/tasks/new", json={**body, **approved, "sourceRev": 2}).status_code == 428
    assert ok(a.get("/api/tasks")) == []


@pytest.mark.parametrize("event", [False, True])
def test_watch_notifies_only_on_selected_changes_across_restart_and_restores_correct_revision(event):
    a = start()
    f = upload(a, "Kosten.xlsx")
    opts = {"start": instant(-10), "repeat": "event"} if event else {}
    row = save(a, scoped(f, **opts))

    def advance():
        due = state(a)["next"]
        tasks.tick(due)
        tasks.tick(due)

    ok(change(a, f, [dict(STYLE, scope=AMOUNT)]))
    advance()
    assert notes(a) == []
    assert state(a)["runs"][0]["state"] in {"baseline", "unchanged"}
    ok(change(a, f, [{"target": "Planung!A3", "value": "Geheime Beschreibung"}], 2))
    advance()
    assert notes(a) == []
    assert state(a)["runs"][0]["state"] == "unchanged"
    ok(change(a, f, [DATA], 3))
    migrate()
    with ThreadPoolExecutor(2) as pool:
        list(pool.map(tasks.tick, [state(a)["next"]] * 2))
    notices = notes(a)
    assert len(notices) == 1
    note = notices[0]
    assert note["sourceRev"] == 4 and note["comparedRev"] == 3 and note["file"]["anchor"] == AMOUNT
    assert "Geheime Beschreibung" not in repr(notices)
    ok(change(a, f, [{"target": "Planung!B3", "value": 5}], 4))
    save(a, modify(row, f, ROW, 5, **opts))
    # A new scope receives its own baseline without replaying what was already approved.
    advance()
    assert len(notes(a)) == 1
    old = ok(history(a, row, note["due"]))
    assert old["file"]["anchor"] == AMOUNT and old["file"]["rev"] == 4
    assert old["detail"]["comparedRev"] == 3
    assert notes(a)[0]["file"]["anchor"] == AMOUNT and notes(a)[0]["sourceRev"] == 4
    current = ok(a.get(f"/api/tasks/{row['id']}/file?rev=2"))
    assert current["anchor"] == ROW and current["rev"] == 5
    with db() as c:
        evidence = c.all("SELECT detail FROM runs WHERE task=?", row["id"])
        assert all("Planung" not in r["detail"] and "Speicher" not in r["detail"] for r in evidence)


def test_revoke_redacts_versions_and_prior_runs_and_stops_before_reading_any_values(monkeypatch):
    a = start()
    uid, b = account(a)
    f = upload(a, "Kosten.xlsx")
    with db(True) as c:
        grant(c, resource(c, f["id"]), "user", uid, ["use"])
    row = save(b, scoped(f, ROW))
    ok(change(a, f, [DATA]))
    tasks.tick(row["next"])
    note = notes(b)[0]
    assert note["file"]["anchor"] == ROW
    assert not notes(a)
    assert "Planung" not in repr(exported(b))
    assert history(a, row, note["due"]).status_code == 404
    with db(True) as c:
        grant(c, resource(c, f["id"]), "user", uid, [])
    monkeypatch.setattr("server.task_selection._records", lambda *_: pytest.fail("read after revocation"))
    tasks.tick(state(b)["next"])
    assert state(b)["state"] == "failed"
    assert b.get(f"/api/tasks/{row['id']}/file?rev=1").status_code == 404
    for value in [state(b), notes(b), ok(history(b, row, note["due"])), exported(b)]:
        for hidden in ["Planung", "Kosten.xlsx", "comparedRev", "sourceRev"]:
            assert hidden not in repr(value)
    assert not notes(a)


def test_selected_text_is_by_unicode_position_and_unavailable_ranges_never_fall_back():
    a = start()
    f = source(a)
    row = save(a, scoped(f, "L1 · 2–3"))
    edit(a, f, "🌳lt außerhalb")
    tasks.tick(row["next"])
    assert not notes(a)
    edit(a, f, "🌳ab außerhalb", 2)
    tasks.tick(state(a)["next"])
    assert notes(a)[0]["file"]["anchor"] == "L1 · 2–3"
    edit(a, f, "!", 3)
    tasks.tick(state(a)["next"])
    assert state(a)["state"] == "failed"
    assert "Markierung" in notes(a)[0]["text"] and "file" not in notes(a)[0]


def test_empty_cells_and_non_computable_formulas_are_distinct():
    a = start()
    book = openpyxl.Workbook()
    book.active["A1"] = "=SOME_UNSUPPORTED_FUNCTION(B1)"
    book.active["B1"] = 10
    f = ok(a.post("/api/files", files={"file": ("Test.xlsx", binary(book))}))
    assert a.post(PREVIEW, json=scoped(f, "Sheet!A1")).status_code == 422
    ok(a.post(PREVIEW, json=scoped(f, "Sheet!A1", changesOnly=False)))
    row = save(a, scoped(f, "Sheet!C1"))
    ok(change(a, f, [{"target": "Sheet!C1", "value": 0}]))
    tasks.tick(row["next"])
    assert notes(a)[0]["file"]["anchor"] == "Sheet!C1"


def test_plain_reminder_with_location_rechecks_the_new_version_without_requiring_changes():
    a = start()
    f = upload(a, "Bericht.docx")
    row = save(a, scoped(f, "P2", repeat="once", changesOnly=False))
    ok(action(a, row, "now"))
    assert notes(a)[0]["file"]["anchor"] == "P2"
    assert "comparedRev" not in notes(a)[0]
    tasks.tick(row["next"])
    assert len(notes(a)) == 2 and state(a)["state"] == "done"


@pytest.mark.parametrize("ext,delim", [("csv", ";"), ("tsv", "\t")])
def test_empty_delimiters_after_an_unrelated_edit_do_not_trigger_a_watch(ext, delim):
    a = start()
    data = f"Name{delim}Zahl\nErster{delim}5\n".encode()
    f = ok(a.post("/api/files", files={"file": (f"Zahlen.{ext}", data)}))
    row = save(a, scoped(f, "Daten!C2"))
    ok(change(a, f, [{"target": "Daten!D2", "value": "Zusatz"}]))
    tasks.tick(row["next"])
    assert not notes(a)
    ok(change(a, f, [{"target": "Daten!C2", "value": 0}], 2))
    tasks.tick(state(a)["next"])
    assert notes(a)[0]["comparedRev"] == 2


def test_formula_result_uses_structured_evidence_even_when_text_looks_like_a_status():
    a = start()
    book = openpyxl.Workbook()
    book.active["B1"] = "Prüffall (nicht neu berechnet)"
    book.active["A1"] = "=B1"
    f = ok(a.post("/api/files", files={"file": ("Status.xlsx", binary(book))}))
    row = save(a, scoped(f, "Sheet!A1"))
    ok(change(a, f, [{"target": "Sheet!B1", "value": "Anderer Text"}]))
    tasks.tick(row["next"])
    assert notes(a)[0]["comparedRev"] == 1


def test_legacy_formula_evidence_keeps_the_baseline_without_rewriting_history():
    a = start()
    f = upload(a, "Kosten.xlsx")
    with db(True) as c:
        parts = decode(c.one("SELECT anchors FROM versions WHERE object=?", f["id"])["anchors"])
        for part in parts:
            part.pop("calculation", None)
            part.pop("result", None)
        c.run("UPDATE versions SET anchors=? WHERE object=?", encode(parts), f["id"])
    row = save(a, scoped(f))
    ok(change(a, f, [dict(STYLE, scope=AMOUNT)]))
    tasks.tick(row["next"])
    assert not notes(a)
    ok(change(a, f, [DATA], 2))
    tasks.tick(state(a)["next"])
    assert notes(a)[0]["comparedRev"] == 2
