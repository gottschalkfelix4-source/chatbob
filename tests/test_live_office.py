"""Transient excerpts over local, isolated documents. No upstream or model required."""

import json
from io import BytesIO

from openpyxl import Workbook

from server import documents
from server.chat_files import blank_table
from server.db import db, digest, encode
from server.formats import create, render
from server.live_office import _entries, creation, edit
from server.office_generation import build
from server.policy import current, grant, require

from .helpers import account, ok, start


def identity(client):
    with db() as c:
        return current(c, digest(client.cookies["chatbob"]))


def file(person, ext, raw=None, **options):
    source = raw if raw is not None else create(ext, **options)
    return documents.create_item(person, "Entwurf." + ext, source)


def change(target, before, value):
    return {"target": target, "before": before, "value": value}


def proposal(*ops):
    return encode({"changes": ops})


def stamp(ref):
    with db() as c:
        return (
            c.one("SELECT rev,meta,updated FROM resources WHERE id=?", ref["id"]),
            c.all("SELECT rev,hash FROM versions WHERE object=?", ref["id"]),
            c.one("SELECT count(*) n FROM drafts"),
            c.one("SELECT count(*) n FROM edits"),
        )


def test_creation_streams_closed_lines_across_formats():
    formats = ["xlsx", "pptx", "docx", "pdf"]
    text = "# Angebote\n## Vergleich\n| Modell | Preis |\n|---|---:|\n| A | 12,50 |\n"
    assert creation("# Angebote", formats) is None
    title = creation("# Angebote\r\n## Noch", formats)
    assert title["title"] == "Angebote" and title["lines"] == []
    assert creation(text.split("|---")[0], formats)["headers"] == ["Modell", "Preis"]
    partial = creation(text + "| B | unvoll", formats)
    assert partial["mode"] == "create" and partial["formats"] == formats
    assert partial["sheet"] == "Vergleich"
    assert partial["headers"] == ["Modell", "Preis"] and partial["rows"] == [["A", "12,50"]]
    assert partial["headerRow"] == 1 and partial["rowStart"] == 2 and partial["rowCount"] == 1
    assert "unvoll" not in encode(partial)
    complete = creation(text + "| B | **15** |\n## Kaufempfehlung\n- **A** ist günstiger", formats, True)
    assert complete["rows"] == [["A", "12,50"], ["B", "15"]]
    assert complete["slides"][-1] == {"title": "Kaufempfehlung", "lines": ["A ist günstiger"]}
    assert complete["lines"] == ["Vergleich", "Kaufempfehlung", "• A ist günstiger"]
    assert not complete["changes"] and not complete["truncated"]


def test_json_can_pause_at_every_byte_without_exposing_a_partial_row():
    item = ['A \\" ]},', -3.4e-7, None, "üß🌍"]
    text = json.dumps({"rows": [item, item]})
    first = text.index(json.dumps(item)) + len(json.dumps(item))
    second = text.rindex(json.dumps(item)) + len(json.dumps(item))
    for i in range(first, second):
        assert _entries(text[:i], True, False) == [item]
        assert _entries(text[:i], True, True) is None
    assert _entries(text, True, True) == [item, item]


def test_creation_streams_fences_escaped_pipes_and_delimited_rows():
    text = "\x60\x60\x60markdown\n# Test\n| A | B |\n| --- | --- |\n| a\\|b | 0 |\n"
    preview = creation(text, ["xlsx"])
    assert preview["rows"] == [["a|b", "0"]]
    assert creation(text + "\x60\x60\x60", ["xlsx"], True) == preview
    assert creation("A\tB\n0\t1\n2\t3", ["xlsx"])["rows"] == [["0", "1"]]
    assert creation("A\tB\n0\t1\n2\t3", ["xlsx"], True)["rows"] == [["0", "1"], ["2", "3"]]
    assert creation("Kurzer **Text**", ["pdf"], True)["lines"] == ["Kurzer Text"]


def test_creation_truncation_latest_rows_and_no_active_content():
    rows = "".join(f"| {i} | {'a' * 500} |\n" for i in range(1, 36))
    parts = "".join(f"## Thema {i}\n- Punkt {i}\n" for i in range(1, 16))
    text = "# <script>\u202e\u0000\n|Nr|Text|\n|---|---|\n" + rows + parts
    out = creation(text, ["pptx", "xlsx"])
    assert out["rowCount"] == 35 and len(out["rows"]) == 10 and out["rowStart"] == 27
    assert out["rows"][-1][0] == "35" and out["rows"][-1][1].endswith("…")
    assert out["slides"][-1]["title"] == "Thema 15" and out["truncated"]
    assert len(out["slides"]) == 3 and len(out["lines"]) == 10
    assert "<" not in encode(out) and "\u202e" not in encode(out) and "\x00" not in out["title"]
    assert len(encode(out).encode()) < 48000
    assert creation("x" * 130001, ["docx"], True) is None
    assert creation("# Unbekannt\n", ["exe"]) is None
    assert creation("# Unbekannt\n", []) is None
    assert creation("", ["xlsx"], True) is None


def test_cumulative_partial_drafts_validate_and_recompute_dependencies(monkeypatch):
    with start() as a:
        p = identity(a)
        ref = file(p, "xlsx", example=True)
        before = stamp(ref)
        ref["anchor"] = "Planung!B2:B3"
        calls = []
        real = documents.prepare

        def observed(person, oid, base, ops, anchor, ai, **kwargs):
            calls.append((oid, base, ops, anchor, ai))
            return real(person, oid, base, ops, anchor, ai, **kwargs)

        monkeypatch.setattr(documents, "prepare", observed)
        a1 = change("Planung!B2", 2, "4")
        a2 = change("Planung!B3", 4, 5)
        prefix = '{"changes":[' + encode(a1)
        assert edit(p, ref, prefix[:-1]) is None
        first = edit(p, ref, prefix)
        assert first["rows"][0] == ["Server", "4", "1200", "4800"]
        assert first["changes"][0] == {"target": "Planung!B2", "before": "2", "value": "4", "direct": True}
        assert any(
            c["target"] == "Planung!D2" and not c["direct"] and c["value"] == "4800"
            for c in first["changes"]
        )
        assert edit(p, ref, prefix + "," + encode(a2)[:-1]) == first
        assert edit(p, ref, prefix, final=True) is None
        second = edit(p, ref, prefix + "," + encode(a2))
        assert second == edit(p, ref, proposal(a1, a2), final=True)
        assert second["rows"][1] == ["Speicher", "5", "150", "750"]
        assert second["rows"][-1][-1] == "5850"
        assert second["headers"] == ["Posten", "Menge", "Einzelpreis", "Gesamt"]
        assert calls[-1] == (ref["id"], 1, [a1, a2], ref["anchor"], True)
        assert stamp(ref) == before


def test_fill_uses_real_header_and_only_complete_valid_rows():
    with start() as a:
        p = identity(a)
        _, raw = build("xlsx", "# Kundenliste", "Kundenvorlage")
        table = blank_table(render(raw, "xlsx"))
        ref = file(p, "xlsx", raw)
        before = stamp(ref)
        row = ["0042", 'A ]} "Name"', None, "0123", None, None, "Aktiv", None]
        row2 = ["0043", "Weitere", None, None, None, None, None, None]
        prefix = '{"rows":[' + encode(row)
        assert edit(p, ref, prefix[:-1], table) is None
        one = edit(p, ref, prefix + ',["0043","unvoll', table)
        assert one["headers"][0] == "Kundennr." and one["headerRow"] == 3
        assert one["rows"] == [[v or "" for v in row]] and one["rowStart"] == 4
        assert one["changes"][0]["target"] == "Kontakte!A4"
        assert "unvoll" not in encode(one)
        final = encode({"rows": [row, row2]})
        assert edit(p, ref, final, table, True)["rows"][1][0] == "0043"
        assert edit(p, ref, final, {**table, "start": 5}, True) is None
        assert edit(p, {**ref, "anchor": "Kontakte!A4"}, final, table, True) is None
        for bad in ([row[:-1]], [row] * 31, [["=2+2", *row[1:]]], [row, [True, *row[1:]]]):
            assert edit(p, ref, encode({"rows": bad}), table, True) is None
        assert edit(p, ref, final) is None
        assert stamp(ref) == before


def test_draft_parser_rejects_bad_json_and_invalid_closed_edits():
    with start() as a:
        p = identity(a)
        ref = file(p, "docx", title="Test", text="Ausgang\nUnverändert")
        ref["anchor"] = "P2"
        before = stamp(ref)
        op = change("P2", "Ausgang", 'Neue "}],{\\ Zeile')
        clean = proposal(op)
        prefix = clean[:-2]
        wrapped = "\x60\x60\x60json\n" + clean + "\n\x60\x60\x60"
        out = edit(p, ref, wrapped, final=True)
        assert out["lines"] == ["Test", op["value"], "Unverändert"] and out["latestLine"] == 2
        assert out["mode"] == "edit" and out["formats"] == ["docx"]
        assert out["title"] == ref["name"]
        assert out == edit(p, ref, prefix + ',{"target":"P3","before":"Un')
        assert out == edit(p, ref, prefix + ',{"target":"P3","before":"\\u00')
        for bad in (
            prefix + ",{}",
            prefix + ",]",
            prefix + ',{"x":!}',
            prefix + ",true",
            clean + " Weiter",
            clean[:-1] + ',"extra":1}',
            clean[:-1] + ',"changes":[]}',
            '{"changes":[{"target":"P2","before":"Ausgang","value":2,"value":1}]}',
            '{"changes":[{"target":"P2","before":"Ausgang","value":NaN}]}',
            '{"changes":[{"target":"P2","before":"Ausgang","value":1e9999}]}',
            '{"other":' + clean + "}",
            '{"rows":[]}',
            encode([op]),
            "Vorschlag " + clean,
            proposal(op, op),
            proposal({**op, "op": "set"}),
            proposal({**op, "before": "Falsch"}),
            proposal({**op, "value": "=2+2"}),
            proposal({**op, "value": "Ausgang"}),
            proposal(op, change("P3", "Unverändert", "Außerhalb")),
            "x" * 250001,
        ):
            assert edit(p, ref, bad) is None
        assert stamp(ref) == before


def test_edit_actual_presentation_text_and_csv():
    with start() as a:
        p = identity(a)
        ref = file(p, "pptx", title="Vortrag", text="Einstieg\n---\nEnde")
        parsed = ok(a.get(f"/api/files/{ref['id']}/view"))["view"]
        last = parsed["slides"][1]
        shape = next(s for s in last["shapes"] if s["text"] == "Ende")
        ops = [change(shape["id"], "Ende", "Fazit"), change(last["id"] + ".notes", "", "Erläuterung")]
        result = edit(p, ref, proposal(*ops), final=True)
        assert result["slides"] == [{"title": "Vortrag · 2", "lines": ["Fazit", "Erläuterung"]}]
        ref = file(p, "txt", text="\n".join(f"Absatz {i}" for i in range(1, 41)))
        out = edit(p, ref, proposal(change("L37", "Absatz 37", "Neu")), final=True)
        assert out["truncated"] and out["lines"][out["latestLine"] - 1] == "Neu"
        ref = file(p, "csv", text="Name;Wert\nArtikel;3\n")
        out = edit(p, ref, proposal(change("Daten!B2", "3", "17")), final=True)
        assert out["rows"][-1] == ["Artikel", "17"]
        ref = file(p, "pdf", text="Ausgang")
        assert edit(p, ref, proposal(change("PDF1", "Ausgang", "Fehler"))) is None


def test_edit_wide_and_long_sheet_tracks_last_cell_and_bounds_changes():
    with start() as a:
        p = identity(a)
        book = Workbook()
        sheet = book.active
        for i in range(1, 31):
            sheet[f"M{i}"] = f"Wert {i}"
        raw = BytesIO()
        book.save(raw)
        ref = file(p, "xlsx", raw.getvalue())
        ops = [change(f"Sheet!M{i}", f"Wert {i}", f"Neu {i}") for i in range(1, 31)]
        out = edit(p, ref, proposal(*ops), final=True)
        assert out["rowCount"] == 30 and out["rowStart"] == 21 and out["colStart"] == 6
        assert out["headers"] == [] and out["headerRow"] == 0 and out["rows"][-1][-1] == "Neu 30"
        assert out["changeCount"] == 30 and len(out["changes"]) == 12 and out["truncated"]
        assert out["changes"][-1]["target"] == "Sheet!M30"


def test_recheck_revocation_and_version_while_preparing(monkeypatch):
    with start() as a:
        p = identity(a)
        uid, b = account(a)
        guest = identity(b)
        ref = file(p, "txt", text="Privat")
        text = proposal(change("L1", "Privat", "Geändert"))
        assert edit(guest, ref, text) is None
        with db(True) as c:
            grant(c, require(c, p, ref["id"]), "user", uid, ["view", "use"])
        assert edit(guest, ref, text) is None
        with db(True) as c:
            grant(c, require(c, p, ref["id"]), "user", uid, ["edit"])
        assert edit(guest, ref, text) is None
        with db(True) as c:
            grant(c, require(c, p, ref["id"]), "user", uid, ["edit", "use"])
        assert edit(guest, ref, text)["lines"] == ["Geändert"]
        real = documents.prepare

        def revoke(*args, **kwargs):
            result = real(*args, **kwargs)
            with db(True) as c:
                grant(c, require(c, p, ref["id"]), "user", uid, [])
            return result

        monkeypatch.setattr(documents, "prepare", revoke)
        assert edit(guest, ref, text) is None

        def commit(*args, **kwargs):
            result = real(*args, **kwargs)
            with db(True) as c:
                documents.store(c, p, require(c, p, ref["id"]), result[0], result[1], "Version 2", base=1)
            return result

        monkeypatch.setattr(documents, "prepare", commit)
        assert edit(p, ref, text) is None
        assert edit(p, ref, text) is None
        with db() as c:
            assert require(c, p, ref["id"])["rev"] == 2
            assert not c.one("SELECT 1 FROM edits")
