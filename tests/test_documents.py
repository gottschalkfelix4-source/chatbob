from io import BytesIO

import openpyxl
import pytest
from docx import Document
from pptx import Presentation

from server import chat
from server.db import encode
from server.protocols import Chunk

from .fixtures import DIR, generate
from .helpers import PASS, account, client, ok, provider, start
from .test_chat import finish, question


@pytest.fixture(scope="module", autouse=True)
def samples():
    if not (DIR / "Kosten.xlsx").exists():
        generate()


def upload(a, name):
    return ok(a.post("/api/files", files={"file": (name, (DIR / name).read_bytes())}))


def change(a, f, ops, base=1, act="commit", **kw):
    return a.post(
        "/api/files/" + f["id"] + "/" + act, json={"base": base, "changes": ops, "ack": True, **kw}
    )


def get(a, f, rev=None):
    r = a.get("/api/files/" + f["id"] + "/download", params={"rev": rev} if rev else {})
    assert r.status_code == 200
    return r.content


def test_T10_docx():
    a = start()
    f = upload(a, "Bericht.docx")
    ops = [{"target": "P2", "value": "Geänderter Absatz."}]
    out = ok(change(a, f, ops))
    assert len(out["changes"]) == 1
    d = Document(BytesIO(get(a, f)))
    assert d.paragraphs[1].text == "Geänderter Absatz."
    assert d.paragraphs[0].style.name == "Heading 1" and d.paragraphs[3].style.name == "Heading 2"
    assert d.sections[0].header.paragraphs[0].text == "Testlabor · 2026"
    assert d.tables[0].cell(1, 0).text == "Server" and len(d.inline_shapes) == 1
    assert get(a, f, 1) == (DIR / "Bericht.docx").read_bytes()


def test_T11_T13_xlsx():
    a = start()
    f = upload(a, "Kosten.xlsx")
    b = client()
    ok(b.post("/api/login", json={"email": "admin@example.test", "password": PASS}))
    ops = [{"target": "Planung!C3", "before": 150, "value": 165}]
    draft = ok(change(a, f, ops, act="preview"))
    assert [i["target"] for i in draft["changes"] if i["direct"]] == ["Planung!C3"]
    a1, a2 = draft["view"]["sheets"]
    assert a1["cells"]["D3"]["value"] == 660 and a1["cells"]["D5"]["value"] == 3360
    assert a2["cells"]["B1"]["value"] == 3360 and a1["charts"][0]["data"][1]["value"] == 660
    assert openpyxl.load_workbook(BytesIO(get(a, f)), data_only=True).active["D5"].value == 3300
    ok(change(a, f, ops))
    raw = get(a, f)
    roundtrip = ok(a.post("/api/files", files={"file": ("Kosten2.xlsx", raw)}))
    reloaded = openpyxl.load_workbook(BytesIO(get(a, roundtrip)))
    assert reloaded.active["D3"].value == "=B3*C3" and reloaded.active["D5"].value == "=SUM(D2:D4)"
    assert reloaded["Bericht"]["B1"].value == "=Planung!D5" and len(reloaded.active._charts) == 1
    assert change(b, f, ops).status_code == 409
    manual = [{"target": "Planung!B3", "before": 4, "value": 5}]
    ok(change(a, f, manual, 2))
    book = openpyxl.load_workbook(BytesIO(get(a, f)), data_only=True)
    assert book["Planung"]["D5"].value == book["Bericht"]["B1"].value == 3525
    assert change(b, f, ops, 2).status_code == 409
    assert ok(a.post("/api/files/" + f["id"] + "/restore", json={"base": 3, "rev": 1}))["rev"] == 4
    assert get(a, f) == (DIR / "Kosten.xlsx").read_bytes()


def test_T12_slides():
    a = start()
    f = upload(a, "Vortrag.pptx")
    p = Presentation(BytesIO(get(a, f)))
    s = p.slides[2]
    name = "S" + str(s.slide_id)
    ops = [
        {"target": name + "." + str(s.shapes.title.shape_id), "value": "Neue Folie 3"},
        {"target": name, "op": "moveSlide", "value": 0},
    ]
    ok(change(a, f, ops))
    out = Presentation(BytesIO(get(a, f)))
    assert out.slides[0].shapes.title.text == "Neue Folie 3" and out.slides[1].shapes.title.text == "Budget"
    assert p.slide_width == out.slide_width and p.slide_height == out.slide_height
    assert out.slides[0].notes_slide.notes_text_frame.text == "Notiz 3"
    assert out.slides[0].slide_layout.name == s.slide_layout.name and len(out.slide_masters) == len(
        p.slide_masters
    )


def test_T05_T14_files():
    a = start()
    _, b = account(a)
    for name in ("Beleg.png", "Bericht.docx", "Kosten.xlsx", "Vortrag.pptx", "Scan.pdf", "Daten.csv"):
        f = upload(a, name)
        for action in ("view", "versions", "download?rev=1", "preview"):
            assert b.get("/api/files/" + f["id"] + "/" + action).status_code == 404
        assert ok(b.get("/api/search", params={"q": name})) == []
        assert ok(b.get("/api/items?kind=file")) == {"items": [], "count": 0}
    assert b.post("/api/files", files={"file": ("bad.docx", b"PK\x03\x04")}).status_code == 422
    assert (
        b.post(
            "/api/files", files={"file": ("Gesperrt.pdf", (DIR / "Gesperrt.pdf").read_bytes())}
        ).status_code
        == 422
    )
    assert (
        b.post("/api/files", files={"file": ("Macro.xlsm", (DIR / "Kosten.xlsx").read_bytes())}).status_code
        == 415
    )
    f = upload(a, "Scan.pdf")
    d = ok(a.get("/api/files/" + f["id"] + "/view"))
    assert d["view"]["pages"][1]["scan"] and not d["view"]["pages"][0]["scan"]
    ok(change(a, f, [{"op": "highlight", "target": "PDF1", "value": ""}]))
    assert a.get("/api/files/" + f["id"] + "/preview").content.startswith(b"\x89PNG")
    f = upload(a, "Daten.csv")
    ok(change(a, f, [{"target": "Daten!C2", "value": "Düsseldorf"}]))
    result = get(a, f).decode("utf-8-sig")
    assert (
        "001;" in result
        and "Düsseldorf" in result
        and "'=3+4" in result
        and '"Obergeschoss\nrechts"' in result
    )


def test_T13_ai_discard_and_validation(monkeypatch):
    with start() as a:
        _, m = provider(a, "http://127.0.0.1:18581")
        f = upload(a, "Kosten.xlsx")
        target = ["Planung!C3"]

        async def edit(cfg, key, mid, messages, settings, guard, stream):
            guard()
            yield Chunk(
                encode({"changes": [{"target": target[0], "before": 150, "value": 165}]}), finish="stop"
            )

        monkeypatch.setattr(chat, "stream_response", edit)

        def request():
            q = question(
                m, "10 Prozent", edit=True, files=[{"id": f["id"], "rev": 1, "anchor": "Planung!C3"}]
            )
            return finish(a, ok(a.post("/api/send", json=q)))[0]

        proposal = request()["meta"]["proposal"]
        assert ok(a.get("/api/edits/" + proposal))["base"] == 1
        ok(a.delete("/api/edits/" + proposal))
        assert get(a, f) == (DIR / "Kosten.xlsx").read_bytes()
        target[0] = "Planung!B3"
        assert "proposal" not in request()["meta"]
        target[0] = "Planung!C3"
        eid = request()["meta"]["proposal"]
        ok(change(a, f, [{"target": "Planung!B3", "value": 5}]))
        assert a.get("/api/edits/" + eid).status_code == 409
        ok(a.delete("/api/edits/" + eid))
        assert openpyxl.load_workbook(BytesIO(get(a, f))).active["B3"].value == 5


def test_T13_conflicting_draft_guard_and_safe_save_as_copy():
    a = start()
    b = client()
    ok(b.post("/api/login", json={"email": "admin@example.test", "password": PASS}))
    f = upload(a, "Kosten.xlsx")
    p = "/api/drafts/edit:" + f["id"]
    one = {"base": 1, "changes": [{"target": "Planung!C3", "before": 150, "value": 165}]}
    two = {"base": 1, "changes": [{"target": "Planung!C3", "before": 150, "value": 170}]}
    tag = ok(a.put(p, json=one))["_etag"]
    assert tag and ok(b.get(p))["_etag"] == tag
    assert b.put(p, json={**two, "_ifMatch": None}).status_code == 409
    assert b.put(p, json={"_ifMatch": None}).status_code == 409
    assert ok(a.get(p))["changes"] == one["changes"]
    tag2 = ok(b.put(p, json={**two, "_ifMatch": tag}))["_etag"]
    assert tag2 != tag
    assert change(a, f, one["changes"], _ifMatch=tag).status_code == 409
    ok(change(b, f, two["changes"], _ifMatch=tag2))
    assert not ok(a.get(p))
    assert change(a, f, one["changes"], _ifMatch=tag).status_code == 409
    assert change(a, f, one["changes"], asCopy=True).status_code == 428
    assert change(a, f, one["changes"], asCopy=True, decision=True, project="other").status_code == 428
    out = ok(change(a, f, one["changes"], asCopy=True, decision=True, project=None, _ifMatch=tag))
    assert out["rev"] == 1 and out["file"]["id"] != f["id"]
    assert openpyxl.load_workbook(BytesIO(get(a, f))).active["C3"].value == 170
    assert openpyxl.load_workbook(BytesIO(get(a, out["file"]))).active["C3"].value == 165
    assert openpyxl.load_workbook(BytesIO(get(a, f, 1))).active["C3"].value == 150
    _, c = account(a)
    for doc in (f, out["file"]):
        assert c.get("/api/files/" + doc["id"] + "/download").status_code == 404
    assert (
        c.put(
            "/api/drafts/home:new:base", json={"_owner": f["owner"], "text": "stale queued draft"}
        ).status_code
        == 409
    )
    assert not ok(c.get("/api/drafts/home:new:base"))
