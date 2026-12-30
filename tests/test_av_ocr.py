"""OCR operates without a configured model, grants no access and never overwrites unrelated markers."""

import os
import re

import pytest

from server import av, network
from server.db import db, encode
from server.document_sources import source_locations
from server.policy import grant, resource

from .av_checks.fixture import fixture, jpeg, worker
from .helpers import PASS, account, client, ok, start
from .test_av import preview, read, run, upload, url, usage

OCR = {"mode": "ocr", "rev": 1, "points": [4, 0]}
VIDEO = b"\x00\x00\x00\x18ftypisom\x00\x00\x00\x01isommp42"


@pytest.fixture(autouse=True)
def isolated(monkeypatch):
    visits = []

    def forbidden(*args, **kwargs):
        pytest.fail("OCR must not require a provider")

    def bridge(data, operation):
        visits.append(operation)
        if operation == "png":
            assert data.startswith(b"\x89PNG")
            return b"REFERENCE 4711" if visits.count("png") % 2 else b"SUMME 385 EUR"
        assert data == VIDEO
        return jpeg("TEST")

    for attr in ("service_for", "get_model", "reserve", "recognize", "describe"):
        monkeypatch.setattr(av, attr, forbidden)
    monkeypatch.setattr(network, "resolve", forbidden)
    monkeypatch.setattr(av, "bridge", bridge)
    return visits


def review(a, f, body=OCR):
    plan, b = preview(a, f, body)
    b["readings"] = [v["text"] for v in plan["parts"]]
    return plan, b


def test_ocr_offline_review_immutable_ticket_replay_and_source_anchors(isolated):
    a = start()
    f = upload(a, VIDEO, "Demo.mp4", local="true")
    plan, b = review(a, f)
    assert plan["local"] and not plan["external"] and not plan["endpoint"]
    assert plan["connection"] is None and plan["calls"] == 0 and plan["budget"] == {"cost": 0}
    assert [v["start"] for v in plan["parts"]] == [0, 4]
    assert b["readings"] == ["REFERENCE 4711", "SUMME 385 EUR"]
    assert not read(a, f) and not usage()
    with db() as c:
        data = c.one("SELECT data FROM tickets WHERE kind='timeline'")["data"]
        # The stored value is only the fingerprint. Its hex digits can include "4711".
        assert re.fullmatch(r"[a-f0-9]{64}", data)
        assert all(text not in data for text in b["readings"])
    other = upload(a, VIDEO, "Kopie.mp4")
    again = client()
    ok(again.post("/api/login", json={"email": "admin@example.test", "password": PASS}))
    assert run(again, f, b).status_code == 409
    assert run(a, other, b).status_code == 409
    for changes in (
        {"points": [1, 4]},
        {"readings": []},
        {"readings": b["readings"][::-1]},
        {"readings": ["custom", "words"]},
    ):
        assert run(a, f, {**b, **changes}).status_code == 409
    assert run(a, f, {**b, "consent": False}).status_code == 428
    entries = ok(run(a, f, b))["entries"]
    assert run(a, f, b).status_code == 428 and read(a, f) == entries
    assert isolated == ["av-frame-0-mp4", "av-frame-4-mp4", "png", "png"]
    assert [a["anchor"] for a in entries] == ["00:00:00 · OCR", "00:00:04 · OCR"]
    assert all(v["origin"] == "ocr" and v["ocr"] for v in entries)
    located = source_locations(entries, entries[-1]["anchor"])
    assert located["sources"] == located["ocrSources"] == ["00:00:04 · OCR", "00:00:00 · OCR"]
    assert a.get(url(f) + ".vtt?rev=1").status_code == 409
    assert not usage()


def test_stale_review_and_unreadable_frames_preserve_audio_and_vision(monkeypatch):
    a = start()
    f = upload(a, VIDEO, "Demo.mp4")
    _, stale = review(a, f)
    markers = [
        {"anchor": "00:00:00 · A", "origin": "audio", "start": 0, "end": 6, "text": "Gesprochene Worte"},
        {"anchor": "00:00:04 · V", "origin": "frames", "start": 4, "end": 5, "text": "Blauer Hintergrund"},
    ]
    with db(True) as c:
        c.run("UPDATE versions SET anchors=? WHERE object=?", encode(markers), f["id"])
    assert run(a, f, stale).status_code == 409
    plan, b = review(a, f)
    assert plan["replace"] == 0
    assert len(ok(run(a, f, b))["entries"]) == 4
    before = read(a, f)
    assert all(v in before for v in markers)
    plan, b = review(a, f, {**OCR, "points": [4]})
    assert plan["replace"] == 1
    vtt = a.get(url(f) + ".vtt?rev=1").text
    assert "Gesprochene Worte" in vtt and "SUMME" not in vtt
    monkeypatch.setattr(av, "bridge", lambda raw, task: b"\x00 \n" if task == "png" else jpeg("BLANK"))
    assert a.post(url(f) + "/preview", json=OCR).status_code == 422
    assert read(a, f) == before


def test_missing_rights_and_midflight_revocation(isolated):
    a = start()
    f = upload(a, VIDEO, "Demo.mp4")
    uid, b = account(a)
    with db(True) as c:
        grant(c, resource(c, f["id"]), "user", uid, ["edit", "use"])
        c.run("UPDATE groups SET rights=? WHERE id='all'", encode(["upload", "office"]))
    assert b.post(url(f) + "/preview", json=OCR).status_code == 403
    assert not isolated
    with db(True) as c:
        c.run("UPDATE groups SET rights=? WHERE id='all'", encode(["upload", "office", "knowledge"]))
    _, proof = review(b, f)
    with db(True) as c:
        grant(c, resource(c, f["id"]), "user", uid, [])
    assert run(b, f, proof).status_code == 404
    assert not read(a, f)


def test_wrong_media_or_unexpected_model_parameters_rejected_before_decode(isolated):
    a = start()
    f = upload(a, VIDEO, "Demo.mp4")
    wav = upload(a)
    assert a.post(url(wav) + "/preview", json=OCR).status_code == 422
    for bad in (
        {"points": []},
        {"points": [1, 1]},
        {"points": [-1]},
        {"points": [0, 1, 2, 3, 4, 5, 6]},
        {"question": "send"},
        {"model": "remote"},
        {"readings": ["forged"]},
        {"language": "de"},
    ):
        assert a.post(url(f) + "/preview", json={**OCR, **bad}).status_code == 422
    assert not isolated


@pytest.mark.skipif(
    os.getenv("CHATBOB_AV_OCR_TEST") != "1", reason="Requires networkless local OCR image and ffmpeg"
)
def test_real_local_ffmpeg_and_tesseract_roundtrip(monkeypatch, tmp_path):
    a = start()
    clip = fixture(tmp_path)
    monkeypatch.setattr(av, "bridge", worker(clip))
    f = upload(a, clip, "rechnung.webm")
    plan, b = review(a, f)
    assert plan["calls"] == 0 and "4711" in b["readings"][0] and "385" in b["readings"][1]
    result = ok(run(a, f, b))
    assert [v["text"] for v in result["entries"]] == b["readings"]
    assert not usage()
