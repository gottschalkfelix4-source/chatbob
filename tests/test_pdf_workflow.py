"""T14 PDF workflow with synthetic pages, no service or external network use."""

from base64 import b64decode
from io import BytesIO

import openpyxl
import pytest
from PIL import Image
from pypdf import PdfReader

from server import documents, network
from server.db import db
from server.document_ocr import keep_native
from server.formats import page_image
from server.policy import grant, resource

from .helpers import account, ok, start
from .pdf_workflow_fixtures import sample_pdf
from .test_documents import change, get


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    async def blocked(*_a, **_k):
        pytest.fail("A PDF operation must stay local")

    monkeypatch.setattr(network, "resolve", blocked)
    monkeypatch.setattr(documents, "bridge", lambda *_: pytest.fail("Unexpected document service"))


def opened(a, angle=0):
    obj = ok(a.post("/api/files", files={"file": ("Prüfung.pdf", sample_pdf(angle=angle))}))
    return obj, "/api/files/" + obj["id"]


def test_native_titles_win_over_ocr_without_suppressing_conflicting_numbers():
    merged = keep_native("Nord · Anlage\nBetrag - 42", "Nord - Anlage\nBetrag · 42")
    assert merged.count("Anlage") == 1 and "Nord · Anlage" in merged
    assert "Betrag - 42" in merged and "Betrag · 42" in merged


def select(a, url, mode="text", pages=(1,), rev=1, **more):
    request = {"rev": rev, "mode": mode, "pages": list(pages), **more}
    return a.post(url + "/pdf/extract", json=request)


def preview(a, url, ops, base=1):
    return a.post(url + "/pdf/page", json={"base": base, "changes": ops, "page": 1})


@pytest.mark.parametrize(
    ("rotation", "rect"),
    [
        (0, [0.025, 0.78, 0.46, 0.12]),
        (90, [0.10, 0.025, 0.12, 0.46]),
        (180, [0.515, 0.10, 0.46, 0.12]),
        (270, [0.78, 0.515, 0.12, 0.46]),
    ],
)
def test_crop_offset_area_annotations_and_independent_render(rotation, rect):
    a = start()
    obj, url = opened(a, rotation)
    found = ok(select(a, url, rect=rect))
    assert found["pages"][0]["text"] == "Kontrollwert 842"
    result = select(a, url, rect=rect, format="pdf", ifMatch=found["proof"])
    assert result.status_code == 200
    output = PdfReader(BytesIO(result.content)).pages[0].extract_text()
    assert "Kontrollwert 842" in output and "Monitor" not in output
    ops = [
        {"op": "highlight", "value": "", "rect": [0.7, 0.74, 0.15, 0.07], "target": "PDF1"},
        {"op": "note", "value": "Stückzahl prüfen", "rect": [0.08, 0.22, 0.08, 0.04], "target": "PDF1"},
    ]
    draft = preview(a, url, ops)
    assert draft.status_code == 200
    assert get(a, obj) == sample_pdf(angle=rotation)
    image = Image.open(BytesIO(draft.content)).convert("RGB")
    assert image.getpixel((int(image.width * 0.76), int(image.height * 0.78))) == (255, 205, 69)
    saved = ok(change(a, obj, ops))
    assert saved["rev"] == 2
    assert saved["view"]["pages"][0]["annotations"] == [
        {"kind": "highlight", "text": ""},
        {"kind": "note", "text": "Stückzahl prüfen"},
    ]
    raw = get(a, obj, 2)
    assert draft.content == page_image(raw, 1)
    page = PdfReader(BytesIO(raw)).pages[0]
    assert len(page["/Annots"]) == 2 and page.rotation == rotation
    assert page["/Annots"][1].get_object()["/Contents"] == "Stückzahl prüfen"
    subset = ok(select(a, url, "pages", rev=2))
    exported = select(a, url, "pages", rev=2, format="pdf", ifMatch=subset["proof"])
    assert exported.status_code == 200
    page = PdfReader(BytesIO(exported.content)).pages[0]
    assert not page.get("/Annots") and page.rotation == rotation
    thumb = Image.open(BytesIO(b64decode(subset["pages"][0]["thumbnail"]))).convert("RGB")
    assert thumb.getpixel((int(thumb.width * 0.76), int(thumb.height * 0.78))) != (255, 205, 69)
    assert preview(a, url, ops).status_code == 409
    assert ok(select(a, url, rect=rect)) == found


def test_rotate_then_annotate_unsaved_draft_matches_download():
    a = start()
    obj, url = opened(a)
    ops = [
        {"op": "rotate", "value": 90, "target": "PDF1"},
        {"op": "highlight", "target": "PDF1", "value": "", "rect": [0.22, 0.36, 0.25, 0.07]},
    ]
    draft = preview(a, url, ops)
    assert draft.status_code == 200
    image = Image.open(BytesIO(draft.content))
    assert image.width < image.height
    assert image.getpixel((int(image.width * 0.3), int(image.height * 0.38))) == (255, 205, 69)
    ok(change(a, obj, ops))
    assert page_image(get(a, obj, 2), 1) == draft.content
    assert get(a, obj, 1) == sample_pdf()


def test_preserve_native_text_on_long_mixed_page_and_bind_ocr_revision(monkeypatch):
    a = start()
    obj, url = opened(a)
    assert obj["meta"]["ocrPending"] == [2]
    pages = ok(a.get(url + "/view"))["view"]["pages"]
    assert pages[1]["mixed"] and len(pages[1]["text"]) > 80 and not pages[2]["scan"]
    with db(True) as c:
        c.run("UPDATE resources SET meta=json_set(meta,'$.ocrPending',json('[]')) WHERE id=?", obj["id"])
    initial = ok(select(a, url, pages=[2]))
    assert initial["pages"][0]["scan"] and not initial["pages"][0]["ocr"]
    assert a.post(url + "/ocr", json={"page": 3, "rev": 1}).status_code == 422
    calls = []

    def recognize(data, ext):
        assert ext == "png" and page_image(sample_pdf(), 2, 2) == data
        calls.append(ext)
        return b"Beleg 4518\nArtikel   Nummer   Preis\nSpeicher   00081   660 EUR"

    monkeypatch.setattr(documents, "bridge", recognize)
    for cached in (False, True):
        response = ok(a.post(url + "/ocr", json={"page": 2, "rev": 1}))
        assert response["cached"] == cached
        assert "Prüfnummer Nord 1749" in response["text"] and "660 EUR" in response["text"]
    assert calls == ["png"]
    assert select(a, url, pages=[2], ifMatch=initial["proof"], format="txt").status_code == 409
    latest = ok(select(a, url, pages=[2]))
    assert latest["pages"][0]["ocr"] and not latest["pages"][0]["scan"]
    assert select(a, url, pages=[2], rect=[0.02, 0.1, 0.5, 0.5]).status_code == 422
    out = select(a, url, pages=[2], ifMatch=latest["proof"], format="pdf")
    assert out.status_code == 200
    text = PdfReader(BytesIO(out.content)).pages[0].extract_text()
    assert "OCR" in text and "660 EUR" in text and "Prüfnummer Nord 1749" in text
    table = ok(select(a, url, "tables", [2]))
    assert table["pages"][0]["tables"][0][1] == ["Speicher", "00081", "660 EUR"]
    assert get(a, obj) == sample_pdf()


def test_ocr_omits_overlays_and_warns_about_unsupported_pdf_fonts(monkeypatch):
    a = start()
    obj, url = opened(a)
    ok(change(a, obj, [{"op": "highlight", "target": "PDF2", "value": "", "rect": [0.1, 0.4, 0.7, 0.15]}]))

    def recognize(data, ext):
        assert ext == "png" and data == page_image(sample_pdf(), 2, 2)
        return "Text __eins__ mit 檔案".encode()

    monkeypatch.setattr(documents, "bridge", recognize)
    ok(a.post(url + "/ocr", json={"rev": 2, "page": 2}))
    source = ok(select(a, url, pages=[2], rev=2))
    assert source["fontWarning"]
    text = select(a, url, pages=[2], rev=2, format="txt", ifMatch=source["proof"])
    assert "Text __eins__ mit 檔案" in text.text
    report = select(a, url, pages=[2], rev=2, format="pdf", ifMatch=source["proof"])
    assert report.status_code == 200
    assert "__eins__" in PdfReader(BytesIO(report.content)).pages[0].extract_text()


def test_text_tables_and_page_outputs_are_limited_to_the_reviewed_selection():
    a = start()
    _, url = opened(a)
    selection = ok(select(a, url, "tables"))
    block = selection["pages"][0]["tables"][0]
    assert block == [
        ["Artikel", "Nummer", "Preis"],
        ["Monitor", "00017", "300,00 EUR"],
        ["Speicher", "00023", "660,00 EUR"],
        ["=2+2", "00029", "0,00 EUR"],
    ]
    result = select(a, url, "tables", format="xlsx", ifMatch=selection["proof"])
    assert result.status_code == 200
    sheet = openpyxl.load_workbook(BytesIO(result.content)).active
    assert sheet["A4"].data_type == "s" and sheet["A4"].value == "=2+2"
    assert sheet["B2"].value == "00017"
    report = select(a, url, "tables", format="pdf", ifMatch=selection["proof"])
    assert report.status_code == 200
    text = PdfReader(BytesIO(report.content)).pages[0].extract_text()
    assert "660,00 EUR" in text and "8597" not in text
    assert select(a, url, "pages", [1, 2], format="pdf", ifMatch=selection["proof"]).status_code == 409
    pages = ok(select(a, url, "pages", [1, 2]))
    assert [item["page"] for item in pages["pages"]] == [1, 2]
    for item in pages["pages"]:
        thumb = Image.open(BytesIO(b64decode(item["thumbnail"])))
        assert 250 <= max(thumb.size) <= 257
    exported = select(a, url, "pages", [1, 2], format="pdf", ifMatch=pages["proof"])
    assert exported.status_code == 200
    pdf = PdfReader(BytesIO(exported.content))
    assert len(pdf.pages) == 2
    assert all("8597" not in p.extract_text() for p in pdf.pages)
    assert "Prüfnummer Nord 1749" in pdf.pages[1].extract_text()
    for seq in ([], [1, 1], [0], [2, 1], [True], [4], list(range(1, 32))):
        assert select(a, url, pages=seq).status_code == 422
    assert select(a, url, mode="tables", rect=[0, 0, 0.2, 0.3]).status_code == 422
    assert select(a, url, format="txt").status_code == 409
    assert select(a, url, format="xlsx").status_code == 422
    assert select(a, url, pages=[2, 3], rect=[0, 0, 0.5, 0.5]).status_code == 422
    assert select(a, url, rect=[0, 0, 0.5, 2]).status_code == 422
    assert select(a, url, unknown="Extra").status_code == 422
    for changes in [
        [{"op": "rotate", "target": "1", "value": 90}],
        [{"op": "rotate", "target": "PDF1", "value": 180}],
        [{"op": "note", "target": "PDF1", "value": " "}],
        [{"op": "highlight", "target": "PDF1", "rect": [False, 0, 0.1, 0.3]}],
    ]:
        assert preview(a, url, changes).status_code == 422


def test_download_use_and_edit_are_independent_and_rechecked_after_processing(monkeypatch):
    a = start()
    obj, url = opened(a)
    uid, b = account(a)

    def share(*actions):
        with db(True) as c:
            grant(c, resource(c, obj["id"]), "user", uid, list(actions))

    share("view", "use")
    assert select(b, url).status_code == 404
    share("download")
    assert select(b, url, "pages").status_code == 200
    assert b.get(url + "/download").content == sample_pdf()
    assert b.get(url + "/download?format=txt").status_code == 404
    assert select(b, url, "text").status_code == 404
    assert select(b, url, "tables").status_code == 404
    share("download", "use")
    assert "Kontrollwert 842" in b.get(url + "/download?format=txt").text
    ops = [{"op": "rotate", "target": "PDF1", "value": 90}]
    assert preview(b, url, ops).status_code == 404
    selection = ok(select(b, url))
    original = documents.safe_extract

    def revoked(*args):
        data = original(*args)
        share("download")
        return data

    monkeypatch.setattr(documents, "safe_extract", revoked)
    assert select(b, url, format="txt", ifMatch=selection["proof"]).status_code == 404
    assert b.get(url + "/download").content == sample_pdf()
    assert b.get(url + "/download?format=txt").status_code == 404
    share("download", "use")
    original_decode = documents.decode

    def remove_use(*args):
        data = original_decode(*args)
        share("download")
        return data

    with monkeypatch.context() as during:
        during.setattr(documents, "decode", remove_use)
        assert b.get(url + "/download?format=txt").status_code == 404
    assert b.get(url + "/download").content == sample_pdf()
    share("edit")
    render = documents.page_image

    def revoke_preview(*args):
        data = render(*args)
        share("view")
        return data

    monkeypatch.setattr(documents, "page_image", revoke_preview)
    assert preview(b, url, ops).status_code == 404
