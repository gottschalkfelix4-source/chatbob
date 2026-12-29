"""Real OOXML round trips with artificial data. No provider, office process or network."""

from io import BytesIO

import pytest
from docx import Document
from pptx import Presentation
from pptx.util import Inches

from server import documents
from server.db import db, encode
from server.office import binary
from server.policy import grant, resource

from .helpers import account, ok, start
from .test_assistants import endpoint, share

VALUES = {
    "{{Thema}}": "Winter & Frühling",
    "{{Zeitraum:period}}": "2026-01-01 – 2026-03-31",
    "{{Menge:number}}": "12,5",
    "{{Team:choice|Rot|Blau}}": "Rot",
    "{{Stand:date}}": "2026-04-04",
}


def deck():
    d = Presentation()
    s = d.slides.add_slide(d.slide_layouts[1])
    s.shapes.title.text = "Überblick · {{Thema}}"
    s.shapes.title.text_frame.paragraphs[0].runs[0].font.bold = True
    s.placeholders[
        1
    ].text = "Zeit {{Zeitraum:period}}\nMenge {{Menge:number}}\n{{Team:choice|Rot|Blau}} · {{Stand:date}}"
    second = d.slides.add_slide(d.slide_layouts[1])
    second.shapes.title.text = "{{Thema}}"
    second.placeholders[1].text = "Unveränderte Folie 2"
    return d


def letter():
    d = Document()
    d.add_heading("Bericht {{Thema}}", 1)
    p = d.add_paragraph()
    p.add_run("Menge ")
    p.add_run("{{Menge:number}}").bold = True
    p.add_run(" Stück")
    d.add_paragraph("{{Zeitraum:period}}")
    cell = d.add_table(rows=1, cols=1).cell(0, 0)
    cell.text = "{{Team:choice|Rot|Blau}} · {{Stand:date}}"
    d.add_paragraph("Anhang {{Thema}}")
    return d


def upload(a, ext="pptx", obj=None, **options):
    raw = binary(obj or (deck() if ext == "pptx" else letter()))
    return ok(a.post("/api/files", files={"file": ("Grundlage." + ext, raw)}, data=options))


def create(a, f):
    meta = {"fields": {"mode": "copy"}, "text": "Lokale Kopie", "files": [{"id": f["id"], "rev": f["rev"]}]}
    return ok(a.post("/api/items", json={"kind": "template", "name": "Ausfüllen", "meta": meta}))


def prepare(a, t):
    body = {"rev": t["rev"]}
    form = ok(a.post(endpoint(t, "document-fields"), json=body))
    assert {s["key"] for s in form["fields"]} == set(VALUES)
    data = {**body, "name": "Ergebnis", "values": VALUES, "stamp": form["stamp"]}
    preview = ok(a.post(endpoint(t, "preview-copy"), json=data))
    assert preview["changes"]
    return {**data, "approval": preview["approval"], "reviewed": True, "ack": True}


@pytest.mark.parametrize("ext", ["docx", "pptx"])
def test_real_copy_exact_style_and_replay(ext):
    with start() as a:
        f = upload(a, ext, local=True)
        probe = ok(a.get("/api/assistants/document-fields/" + f["id"] + "?rev=1"))
        assert len(probe["fields"]) == len(VALUES)
        t = create(a, f)
        assert a.post(endpoint(t, "resolve"), json={"rev": 1}).status_code == 422
        body = prepare(a, t)
        route = endpoint(t, "apply-copy")
        assert a.post(route, json={**body, "reviewed": False}).status_code == 428
        assert a.post(route, json={**body, "name": "Anders"}).status_code == 428
        assert a.post(route, json={**body, "values": {**VALUES, "{{Thema}}": "Neu"}}).status_code == 428
        assert ok(a.get("/api/items?kind=file"))["count"] == 1
        copied = ok(a.post(route, json=body))["file"]
        assert copied["name"] == "Ergebnis." + ext and copied["id"] != f["id"] and copied["local"]
        assert a.post(route, json=body).status_code == 409
        with db() as c:
            raw = c.one("SELECT data FROM versions WHERE object=?", copied["id"])["data"]
            assert resource(c, f["id"])["rev"] == 1
            assert (
                "{{Menge:number}}"
                in c.one("SELECT anchors FROM versions WHERE object=?", f["id"])["anchors"]
            )
            assert not c.one("SELECT 1 FROM messages")
        if ext == "docx":
            document = Document(BytesIO(raw))
            assert document.paragraphs[0].text == "Bericht Winter & Frühling"
            assert document.paragraphs[1].runs[1].bold and document.paragraphs[1].runs[1].text == "12,5"
            assert document.tables[0].cell(0, 0).text == "Rot · 2026-04-04"
            assert document.paragraphs[-1].text == "Anhang Winter & Frühling"
        else:
            slides = Presentation(BytesIO(raw)).slides
            assert len(slides) == 2
            assert slides[0].shapes.title.text_frame.paragraphs[0].runs[0].font.bold
            assert "12,5" in slides[0].placeholders[1].text
            assert slides[1].shapes.title.text == "Winter & Frühling"
            assert slides[1].placeholders[1].text == "Unveränderte Folie 2"


def test_scope_and_revocation_between_planning_and_commit():
    with start() as a:
        uid, b = account(a)
        project = ok(a.post("/api/items", json={"kind": "project", "name": "Team"}))
        f = upload(a, project=project["id"])
        t = create(a, f)
        body = prepare(a, t)
        ok(share(a, t, uid))
        with b:
            assert b.post(endpoint(t, "document-fields"), json={"rev": 1}).status_code == 404
            with db(True) as c:
                grant(c, resource(c, project["id"]), "user", uid, ["view", "use", "edit"])
            assert b.post(endpoint(t, "document-fields"), json={"rev": 1}).status_code == 404
            with db(True) as c:
                grant(c, resource(c, project["id"]), "user", uid, ["view", "use", "edit", "download"])
            assert b.post(endpoint(t, "apply-copy"), json=body).status_code == 409
            proposal = prepare(b, t)
            assert (
                b.post(
                    endpoint(t, "apply-copy"), json={**proposal, "approval": body["approval"]}
                ).status_code
                == 428
            )
            copy = ok(b.post(endpoint(t, "apply-copy"), json=proposal))["file"]
            assert copy["project"] == project["id"] and copy["owner"] == uid
            next_copy = prepare(b, t)
            with db(True) as c:
                grant(c, resource(c, project["id"]), "user", uid, [])
            assert b.post(endpoint(t, "apply-copy"), json=next_copy).status_code == 404
        ok(a.patch("/api/items/" + t["id"], json={"rev": 1, "name": "Änderung"}))
        assert a.post(endpoint(t, "apply-copy"), json=body).status_code == 409


def test_checked_typed_fields_and_preservation_guard(monkeypatch):
    with start() as a:
        f = upload(a)
        t = create(a, f)
        body = prepare(a, t)
        preview = {k: v for k, v in body.items() if k in ("rev", "name", "values", "stamp")}
        for key, value in [
            ("{{Zeitraum:period}}", "2026-04-01 – 2026-03-01"),
            ("{{Stand:date}}", "2026-02-31"),
            ("{{Menge:number}}", "=1+2"),
            ("{{Thema}}", "{{Menge:number}}"),
            ("{{Fremd}}", "Beispiel"),
            ("{{Team:choice|Rot|Blau}}", "Grün"),
        ]:
            assert (
                a.post(
                    endpoint(t, "preview-copy"), json={**preview, "values": {**VALUES, key: value}}
                ).status_code
                == 422
            )
        normal = documents.prepare

        def damaged(*args, **kwargs):
            raw, view, diff = normal(*args, **kwargs)
            doc = Presentation(BytesIO(raw))
            doc.slides[0].shapes.title.text_frame.paragraphs[0].runs[0].font.bold = False
            return binary(doc), view, diff

        monkeypatch.setattr(documents, "prepare", damaged)
        assert a.post(endpoint(t, "apply-copy"), json=body).status_code == 409
        assert ok(a.get("/api/items?kind=file"))["count"] == 1


def test_project_membership_and_new_source_revision_require_new_preview():
    with start() as a:
        gid = ok(a.post("/api/admin/groups", json={"name": "Projektleser"}))["id"]
        sub = ok(a.post("/api/admin/groups", json={"name": "Teilgruppe", "parents": [gid]}))["id"]
        project = ok(a.post("/api/items", json={"kind": "project", "name": "Abstimmung"}))
        f = upload(a, project=project["id"])
        t = create(a, f)
        with db(True) as c:
            grant(c, resource(c, project["id"]), "group", gid, ["view"])
        body = prepare(a, t)
        _, reader = account(a, groups=[sub])
        reader.close()
        assert a.post(endpoint(t, "apply-copy"), json=body).status_code == 409
        fresh = prepare(a, t)
        ok(
            a.post(
                "/api/files/" + f["id"] + "/commit",
                json={
                    "base": 1,
                    "ack": True,
                    "changes": [{"target": "S257.3", "value": "Geänderte zweite Folie"}],
                },
            )
        )
        assert a.post(endpoint(t, "apply-copy"), json=fresh).status_code == 409
        current = ok(a.post(endpoint(t, "document-fields"), json={"rev": 1}))
        assert current["source"]["rev"] == 1 and current["source"]["current"] == 2
        assert ok(a.get("/api/items?kind=file"))["count"] == 1


def test_reject_unsupported_or_split_markers():
    with start() as a:
        note = deck()
        note.slides[0].notes_slide.notes_text_frame.text = "{{Notiz}}"
        grid = deck()
        grid.slides[0].shapes.add_table(1, 1, Inches(1), Inches(1), Inches(1), Inches(1)).table.cell(
            0, 0
        ).text = "{{Tabelle}}"
        hidden = letter()
        hidden.add_comment(hidden.paragraphs[0].runs[0], text="{{Kommentar}}", author="Beispiel")
        split = letter()
        p = split.add_paragraph()
        p.add_run("{{Hal")
        p.add_run("b}}").bold = True
        for ext, doc in [("docx", hidden), ("docx", split), ("pptx", note), ("pptx", grid)]:
            f = upload(a, ext, doc)
            err = a.get("/api/assistants/document-fields/" + f["id"] + "?rev=1")
            assert err.status_code == 422, encode(err.json())
