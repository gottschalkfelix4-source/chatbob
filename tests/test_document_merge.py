from io import BytesIO

import openpyxl
import pytest
from docx import Document
from pptx import Presentation

from .fixtures import DIR, generate
from .helpers import account, ok, start
from .test_documents import change, get, upload


@pytest.fixture(scope="module", autouse=True)
def samples():
    if not (DIR / "Kosten.xlsx").exists():
        generate()


def test_T13_merge_disjoint_versions_does_not_touch_either_copy_until_confirmed():
    with start() as api:
        f = upload(api, "Kosten.xlsx")
        path = "/api/drafts/edit:" + f["id"]
        mine = [{"target": "Planung!B3", "value": 8}, {"target": "Planung!B3", "value": 5}]
        theirs = [{"target": "Planung!C3", "value": 165}]
        tag = ok(api.put(path, json={"base": 1, "changes": mine}))["_etag"]
        ok(change(api, f, theirs))
        first = get(api, f, 2)
        plan = ok(change(api, f, mine, act="merge", _ifMatch=tag))
        assert plan["base"] == 2 and plan["original"] == 1 and plan["_etag"] == tag
        assert plan["cells"] == [
            {
                "target": "Planung!B3",
                "mine": 5,
                "current": 4,
                "before": 4,
                "theirs": 4,
                "conflict": False,
                "otherDraft": False,
                "choice": "mine",
            }
        ]
        assert ok(api.get(path))["changes"] == mine
        body = {"base": 2, "changes": mine[-1:], "_ifMatch": tag}
        assert api.put(path, json=body).status_code == 409
        draft = ok(api.put(path, json={**body, "_resolveBase": 1}))
        assert get(api, f) == first
        assert change(api, f, mine, base=2, _ifMatch=tag).status_code == 409
        ok(change(api, f, mine[-1:], base=2, _ifMatch=draft["_etag"]))
        assert not ok(api.get(path))
        book = openpyxl.load_workbook(BytesIO(get(api, f)), data_only=True)
        assert book["Planung"]["D5"].value == book["Bericht"]["B1"].value == 3525
        assert get(api, f, 2) == first
        assert get(api, f, 1) == (DIR / "Kosten.xlsx").read_bytes()


def test_T13_merge_marks_overlapping_values_and_detects_a_third_edit():
    with start() as api:
        f = upload(api, "Kosten.xlsx")
        path = "/api/drafts/edit:" + f["id"]
        mine = [{"target": "Planung!C3", "value": 180}]
        theirs = [{"target": "Planung!C3", "value": 165}, {"target": "Planung!B3", "value": 5}]
        tag = ok(api.put(path, json={"base": 1, "changes": theirs}))["_etag"]
        plan = ok(change(api, f, mine, act="merge"))
        other, keep = plan["cells"]
        assert other == {
            "target": "Planung!C3",
            "before": 150,
            "current": 150,
            "theirs": 165,
            "mine": 180,
            "choice": None,
            "conflict": True,
            "otherDraft": True,
        }
        assert not keep["conflict"] and keep["choice"] == "theirs"
        snapshot = ok(api.get(path))
        assert snapshot["_etag"] == tag == plan["_etag"]
        tag2 = ok(api.put(path, json={"base": 1, "changes": theirs[:1], "_ifMatch": tag}))["_etag"]
        assert api.put(path, json={"base": 1, "changes": mine, "_ifMatch": tag}).status_code == 409
        ok(change(api, f, theirs[:1], _ifMatch=tag2))
        newer = ok(change(api, f, mine, act="merge"))
        assert newer["_etag"] is None
        assert newer["cells"][0] == {**other, "current": 165, "otherDraft": False}
        assert get(api, f) == get(api, f, 2)
        _, stranger = account(api)
        assert change(stranger, f, mine, act="merge").status_code == 404


def test_T13_merge_rejects_restores_structural_edits_malformed_targets_and_proposals():
    with start() as api:
        f = upload(api, "Kosten.xlsx")
        ops = [{"target": "Planung!C3", "value": 160}]
        ok(change(api, f, ops))
        assert change(api, f, ops, act="merge", proposal="fake").status_code == 409
        assert change(api, f, ops, act="merge", base=2).status_code == 409
        for changes in (
            [],
            [None],
            [{"target": "Planung!C3:D5", "value": 42}],
            [{"target": "Planung!C3", "op": "sort", "value": True}],
            [{"target": "Foreign!A2", "value": True}],
        ):
            assert change(api, f, changes, act="merge").status_code == 422
        ok(change(api, f, [{"target": "Planung!C3", "op": "bold", "value": True}], base=2))
        assert change(api, f, ops, act="merge").status_code == 409
        ok(api.post("/api/files/" + f["id"] + "/restore", json={"base": 3, "rev": 2}))
        assert change(api, f, ops, act="merge", base=3).status_code == 409


@pytest.mark.parametrize("filename", ["Bericht.docx", "Vortrag.pptx"])
def test_T13_text_target_identity_is_checked(filename):
    with start() as api:
        f = upload(api, filename)
        old = get(api, f)
        if filename.endswith("pptx"):
            slides = Presentation(BytesIO(old)).slides
            a, b = (f"S{s.slide_id}.{s.shapes.title.shape_id}" for s in list(slides)[:2])
        else:
            a, b = "P2", "P1"
        ops = [{"target": a, "value": "Mein Absatz"}, {"target": b, "value": "Mein Titel"}]
        ok(change(api, f, [{"target": a, "value": "Anderer Absatz"}]))
        plan = ok(change(api, f, ops, act="merge"))
        conflict, separate = plan["cells"]
        assert conflict["conflict"] and conflict["theirs"] == "Anderer Absatz"
        assert not separate["conflict"] and separate["choice"] == "mine"
        assert (
            change(api, f, [{"target": "Nonexistent", "value": "Ungültig"}], act="merge").status_code == 409
        )
        ok(change(api, f, ops[1:], base=2))
        new = BytesIO(get(api, f))
        if filename.endswith("pptx"):
            p = Presentation(new)
            assert p.slides[1].shapes.title.text == "Mein Titel"
            assert p.slides[0].shapes.title.text == "Anderer Absatz"
        else:
            d = Document(new)
            assert d.paragraphs[0].text == "Mein Titel"
            assert d.paragraphs[1].text == "Anderer Absatz"
        assert get(api, f, 1) == old


def test_draft_read_bound_to_active_account():
    with start() as api:
        f = upload(api, "Kosten.xlsx")
        path = "/api/drafts/edit:" + f["id"]
        data = {"base": 1, "changes": [{"target": "Planung!B3", "value": 82}]}
        ok(api.put(path, json=data))
        rejected = api.get(path, params={"actor": "another-account"})
        assert rejected.status_code == 409
        assert "Planung!" not in rejected.text
        assert ok(api.get(path, params={"actor": f["owner"]}))["changes"] == data["changes"]
