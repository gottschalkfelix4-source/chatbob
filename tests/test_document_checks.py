"""T11 and T14 acceptance boundaries with no live model, gateway or user material."""

from io import BytesIO
from zipfile import ZipFile

import pytest

from server import chat, documents, formats
from server.db import db, decode
from server.document_sources import MAX_BYTES, MAX_LOCATIONS, source_locations
from server.policy import grant, resource
from server.protocols import Chunk

from .document_checks_fixtures import (
    archive,
    inactive_storage,
    late_book,
    locked_pdf,
    macro_component,
    mixed_pdf,
    receipt,
    workbook_parts,
)
from .helpers import account, ok, provider, start
from .test_chat import finish, question
from .test_documents import change, get
from .test_knowledge import BUILD, QUERY, base, collection, status


def upload(a, raw, name="Belege.pdf"):
    return ok(a.post("/api/files", files={"file": (name, raw)}))


def read(a, f, rev=1):
    return ok(a.get(f"/api/files/{f['id']}/view?rev={rev}"))


def recognize(a, f, n=2, rev=1):
    return a.post(f"/api/files/{f['id']}/ocr", json={"rev": rev, "page": n})


def test_mixed_pdf_order_retry_footer_and_untouched_original(monkeypatch):
    raw = mixed_pdf(extra=True, blank=True)
    a = start()
    file = upload(a, raw)
    first = read(a, file)
    pages = first["view"]["pages"]
    assert [p["scan"] for p in pages] == [False, True, False, True, True]
    assert first["file"]["meta"]["ocrPending"] == [2, 4, 5]
    assert pages[3]["text"] == "Blatt vier"
    responses = iter([b"Beleg 4519\nBlatt vier", b"", b"Beleg 4518", b"Wiederholung"])
    calls = []

    def synthetic(png, fmt):
        assert fmt == "png" and png.startswith(b"\x89PNG")
        calls.append(fmt)
        return next(responses)

    monkeypatch.setattr(documents, "bridge", synthetic)
    assert recognize(a, file, 1).status_code == 422  # Native text must never be replaced.
    assert recognize(a, file, 6).status_code == 422
    assert not calls
    assert ok(recognize(a, file, 4))["text"] == "Beleg 4519\nBlatt vier"
    assert recognize(a, file, 5).status_code == 422
    assert ok(recognize(a, file))["anchor"] == "PDF2"
    assert ok(recognize(a, file))["cached"]
    assert len(calls) == 3
    latest = read(a, file)
    assert latest["view"]["warnings"] == latest["file"]["meta"]["warnings"] == ["OCR erforderlich · 5"]
    assert [p["page"] for p in latest["view"]["pages"] if p.get("ocr")] == [2, 4]
    assert latest["view"]["pages"][0] == pages[0] and latest["view"]["pages"][2] == pages[2]
    assert ok(recognize(a, file, 5))["text"] == "Wiederholung"
    final = read(a, file)
    assert final["view"]["warnings"] == final["file"]["meta"]["warnings"] == []
    assert not final["file"]["meta"]["ocrPending"]
    assert get(a, file) == raw
    text = a.get(f"/api/files/{file['id']}/download?rev=1&format=txt").text
    positions = [text.index(t) for t in ("Einkauf", "4518", "Abschluss", "4519", "Wiederholung")]
    assert positions == sorted(positions) and text.count("Blatt vier") == 1
    with db() as c:
        row = c.one("SELECT anchors FROM versions WHERE object=?", file["id"])
        assert [x["anchor"] for x in decode(row["anchors"])] == ["PDF1", "PDF2", "PDF3", "PDF4", "PDF5"]


def test_preserve_ocr_across_annotation_rotation_restore_and_older_files(monkeypatch):
    a = start()
    f = upload(a, mixed_pdf(extra=True))
    with db(True) as c:
        c.run("UPDATE resources SET meta=json_remove(meta, '$.ocrPending') WHERE id=?", f["id"])
    calls = []

    def synthetic(data, ext):
        calls.append(ext)
        return b"Gesamt 300 EUR"

    monkeypatch.setattr(documents, "bridge", synthetic)
    assert "Blatt vier" in ok(recognize(a, f, 4))["text"]
    assert read(a, f)["file"]["meta"]["ocrPending"] == [2]
    ops = [{"target": "PDF1", "op": "rotate", "value": 90}]
    preview = ok(change(a, f, ops, act="preview"))
    assert preview["view"]["pages"][3]["ocr"]
    saved = ok(change(a, f, ops))
    assert saved["rev"] == 2 and saved["view"]["pages"][3]["ocr"]
    assert recognize(a, f, 2).status_code == 409
    assert calls == ["png"]
    ok(recognize(a, f, 2, 2))
    assert read(a, f, 1)["view"]["pages"][1]["scan"]
    assert read(a, f, 2)["view"]["pages"][1]["ocr"]
    ops = [{"op": "highlight", "target": "PDF2", "value": ""}]
    assert ok(change(a, f, ops, base=2))["view"]["pages"][1]["ocr"]
    rev = ok(a.post(f"/api/files/{f['id']}/restore", json={"rev": 1, "base": 3}))["rev"]
    restored = read(a, f, rev)
    assert restored["view"]["pages"][1]["scan"] and restored["view"]["pages"][3]["ocr"]
    assert restored["file"]["meta"]["warnings"] == ["OCR erforderlich · 2"]
    assert get(a, f, 1) == get(a, f, rev)


def test_ocr_view_permissions_and_commit_races(monkeypatch):
    a = start()
    uid, b = account(a)
    f = upload(a, mixed_pdf())

    def share(actions):
        with db(True) as c:
            grant(c, resource(c, f["id"]), "user", uid, actions)

    def revoke(*args):
        share([])
        return b"Never store after revocation"

    monkeypatch.setattr(documents, "bridge", revoke)
    share(["use"])
    assert recognize(b, f).status_code == 404
    share(["edit"])
    assert recognize(b, f).status_code == 404
    assert read(a, f)["view"]["pages"][1]["scan"]

    def advance(*args):
        ok(change(a, f, [{"target": "PDF1", "op": "rotate", "value": 90}]))
        return b"Never store in a newer revision"

    monkeypatch.setattr(documents, "bridge", advance)
    assert recognize(a, f).status_code == 409
    assert read(a, f, 1)["view"]["pages"][1]["scan"]
    assert read(a, f, 2)["view"]["pages"][1]["scan"]


def test_ocr_strict_page_and_version_bounds_before_worker(monkeypatch):
    a = start()
    f = upload(a, mixed_pdf())
    monkeypatch.setattr(documents, "bridge", lambda *args: pytest.fail("worker must not run"))
    assert a.get(f"/api/files/{f['id']}/view?rev=0").status_code == 422
    assert a.get(f"/api/files/{f['id']}/view?rev=2").status_code == 404
    for data in [
        {"page": None},
        {"page": -1},
        {"page": 401},
        {"page": "2"},
        {"page": True},
        {"page": 2, "rev": []},
        {"page": 2, "rev": 0},
        {"page": 2, "url": "rejected"},
    ]:
        assert a.post(f"/api/files/{f['id']}/ocr", json=data).status_code == 422


def test_image_ocr_safe_limits_and_unchanged_bytes(monkeypatch):
    a = start()
    raw = receipt()
    f = upload(a, raw, "Beleg.png")
    assert not f["meta"]["searchable"]
    outputs = iter([b"....", b"A" * 500000, b"Beleg 4518\nGesamt 660 EUR"])
    monkeypatch.setattr(documents, "bridge", lambda *args: next(outputs))
    assert recognize(a, f, 2).status_code == 422
    assert recognize(a, f, 1).status_code == 422
    assert recognize(a, f, 1).status_code == 413
    assert not read(a, f)["file"]["meta"]["searchable"]
    got = ok(recognize(a, f, 1))
    assert got["anchor"] == "Bild"
    assert read(a, f)["view"]["ocrText"] == got["text"]
    assert read(a, f)["file"]["meta"]["searchable"]
    assert get(a, f) == raw


def test_ocr_index_invalidation_and_exact_source_metadata(monkeypatch):
    async def answer(cfg, key, mid, messages, settings, guard, stream):
        guard()
        assert "Beleg 4518" in messages[-1]["content"]
        yield Chunk("Auf Seite 2 steht 660 EUR.", finish="stop")

    monkeypatch.setattr(chat, "stream_response", answer)
    monkeypatch.setattr(documents, "bridge", lambda *_: b"Beleg 4518 Gesamt 660 EUR")
    with start() as a:
        _, mid = provider(a, "http://127.0.0.1:18423", manual={"context": 32768})
        f = upload(a, mixed_pdf())
        col = collection(a, f)
        ok(a.post(BUILD, json=base(col)))
        assert status(a, col)["items"][0]["lexical"]["state"] == "ready"
        ok(recognize(a, f))
        assert status(a, col)["items"][0]["lexical"]["state"] == "missing"
        hit = ok(a.post(QUERY, json=base(col, query="4518")))[0]
        assert hit["ocr"] and hit["anchor"] == "PDF2"
        request = question(mid, "Wie hoch ist der Beleg?", files=[{"id": f["id"], "rev": 1}])
        msg = finish(a, ok(a.post("/api/send", json=request)))[0]
        assert msg["state"] == "done"
        ref = next(x for x in msg["meta"]["context"] if x.get("kind") == "file")
        assert ref["sources"] == ["PDF1", "PDF2", "PDF3"] and ref["ocrSources"] == ["PDF2"]
        assert ref["rev"] == 1 and ref["id"] == f["id"]


def test_late_selection_and_sheet_range_validate_against_the_real_prompt(monkeypatch):
    observed = []

    async def answer(cfg, key, mid, messages, settings, guard, stream):
        guard()
        observed.append(messages[-1]["content"])
        yield Chunk("Plan!West (2026)!AA173", finish="stop")

    monkeypatch.setattr(chat, "stream_response", answer)
    with start() as a:
        _, mid = provider(a, "http://127.0.0.1:18423", manual={"context": 32768})
        f = upload(a, late_book(), "Regionen.xlsx")
        for selected in ("", "Plan!West (2026)!AA173", "Plan!West (2026)!AA173:AB173"):
            q = question(mid, "Prüfpunkt", files=[{"id": f["id"], "rev": 1, "anchor": selected}])
            msg = finish(a, ok(a.post("/api/send", json=q)))[0]
            assert msg["state"] == "done"
            ref = next(x for x in msg["meta"]["context"] if x.get("kind") == "file")
            assert ref["sources"][0] == (selected or "Übersicht!A1")
            assert "Plan!West (2026)!AA173" in ref["sources"]
            assert "Prüfpunkt" not in repr(ref)
            assert "ocrSources" not in observed[-1] and "sources" not in observed[-1]
            assert "Plan!West (2026)!AA173" in observed[-1]


def test_source_location_ceiling_deduplication_and_unavailable_ranges():
    anchors = [{"anchor": f"Planung!B{i}"} for i in range(1, 1002)]
    picked = source_locations(anchors, "Planung!B999")["sources"]
    assert picked[0] == "Planung!B999" and len(set(picked)) == len(picked) == MAX_LOCATIONS
    assert "Planung!B1:B3" not in source_locations([anchors[0], anchors[2]], "Planung!B1:B3")["sources"]
    assert source_locations(anchors, "Planung!B1:ZZ99999")["sources"][0] == "Planung!B1"
    wide = [{"anchor": "Ü" * 31 + f"!B{i}"} for i in range(1, 1000)]
    assert sum(len(s.encode()) for s in source_locations(wide, "")["sources"]) <= MAX_BYTES


def test_real_inactive_ooxml_components_rejected_before_render_or_storage(monkeypatch):
    a = start()
    raw = macro_component()
    with ZipFile(BytesIO(raw)) as z:
        assert b"macroEnabled" in z.read("[Content_Types].xml")
        assert b"vbaProject.bin" in z.read("xl/_rels/workbook.xml.rels")
        assert z.read("xl/vbaProject.bin") == inactive_storage()
    monkeypatch.setattr(documents, "bridge", lambda *args: pytest.fail("must not convert"))
    original = formats._view

    def reject_office(data, ext, opts):
        # Encryption is detected by the PDF reader before page extraction.
        if ext == "pdf":
            return original(data, ext, opts)
        pytest.fail("must not render Office documents")

    monkeypatch.setattr(formats, "_view", reject_office)
    for name, data, status_code, message in [
        ("Test.xlsm", raw, 415, "Makros"),
        ("Test.xlsx", raw, 422, "Makrokomponenten"),
        ("Test.xls", inactive_storage(), 422, "Makrokomponenten"),
        ("Test.doc", inactive_storage("Macros"), 422, "Makrokomponenten"),
        ("Test.ppt", inactive_storage("_VBA_PROJECT_CUR"), 422, "Makrokomponenten"),
        ("Defekt.docx", b"PK\x03\x04", 422, "beschädigt"),
        ("Defekt.xls", b"\xd0\xcf\x11\xe0", 422, "Altformat"),
        ("Gesperrt.pdf", locked_pdf(), 422, "PDF geschützt"),
    ]:
        r = a.post("/api/files", files={"file": (name, data)})
        assert r.status_code == status_code and message in r.json()["detail"], (name, r.text)
    with db() as c:
        assert not c.one("SELECT 1 FROM versions")
        assert not c.one("SELECT 1 FROM resources WHERE kind='file'")


def test_independent_manifest_relationship_part_and_nested_document_checks():
    a = start()
    parts = workbook_parts()
    rel = "xl/_rels/workbook.xml.rels"
    link = b'<Relationship Type="https://example.invalid/xlMacroSheet" Id="rId910" Target="sheet.xml"/>'
    for name, value in [
        ("xl/vbaProject.bin", inactive_storage()),
        ("xl/macrosheets/sheet.xml", b"<empty/>"),
        ("xl/activeX/placeholder.xml", b"<empty/>"),
        ("xl/embeddings/object.bin", b""),
        (rel, parts[rel].replace(b"</Relationships>", link + b"</Relationships>")),
        (
            "[Content_Types].xml",
            b'<Types><Default ContentType="application/vnd.ms-office.vbaProject"/></Types>',
        ),
        (
            "[Content_Types].xml",
            '<Types><Default ContentType="application/vnd.ms-excel.sheet.macroEnabled.main+xml"/></Types>'.encode(
                "utf-16"
            ),
        ),
    ]:
        r = a.post("/api/files", files={"file": ("Test.xlsx", archive({**parts, name: value}))})
        assert r.status_code == 422 and "gesperrt" in r.json()["detail"]
    nested = archive(
        {
            "ppt/presentation.xml": b"<empty/>",
            "[Content_Types].xml": b"<Types/>",
            "ppt/embeddings/book.xlsx": macro_component(),
        }
    )
    assert "Makrokomponenten" in a.post("/api/files", files={"file": ("Folien.pptx", nested)}).text
    scripts = archive({"content.xml": b"<document/>", "Scripts/placeholder.xml": b"<empty/>"})
    assert "Makrokomponenten" in a.post("/api/files", files={"file": ("Brief.odt", scripts)}).text
    events = archive({"content.xml": b"<document><event-listener/></document>"})
    assert "Makrokomponenten" in a.post("/api/files", files={"file": ("Brief.odt", events)}).text
    assert upload(a, archive(parts), "Kosten.xlsx")["meta"]["searchable"]


def test_presentation_and_embedded_workbooks_share_one_document_budget():
    a = start()
    chart = archive({**workbook_parts(), **{f"note{i}.txt": b"synthetic" for i in range(900)}})
    sample = archive(
        {
            "ppt/presentation.xml": b"<empty/>",
            "[Content_Types].xml": b"<Types/>",
            "ppt/embeddings/first.xlsx": chart,
            "ppt/embeddings/second.xlsx": chart,
        }
    )
    r = a.post("/api/files", files={"file": ("Beispiel.pptx", sample)})
    assert r.status_code == 413 and "Entpacktes Dokument" in r.text
