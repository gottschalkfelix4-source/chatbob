"""Synthetic silence, solid-color video and loopback-only speech/vision adapters."""

import base64

import pytest
from fastapi import HTTPException, Request

from deploy.office_worker import convert
from server import av, network
from server.db import db, decode, encode
from server.fileguard import picture
from server.policy import grant, resource
from server.services import clean_wave

from .av_fixtures import FFMPEG, silent_film
from .helpers import PASS, account, client, ok, provider, start
from .test_research_gateway import local_gateway

AUDIO = {"rev": 1, "mode": "audio", "language": "de"}


def silence(seconds=34, rate=8000):
    return av.clip(rate, bytes(round(seconds * rate) * 2))


@pytest.fixture(autouse=True)
def local_only(monkeypatch):
    resolver = network.resolve

    async def resolve(url, internal=False):
        assert internal and url.startswith("http://127.0.0.1:")
        return await resolver(url, internal)

    def missing(*_args):
        raise HTTPException(503, "No worker configured for this test")

    monkeypatch.setattr(network, "resolve", resolve)
    monkeypatch.setattr(av, "bridge", missing)


def setup(a, g, vision=True, unit=0.02):
    manual = {
        "caps": {"vision": {"state": "manual", "reason": "Controlled test"}} if vision else {},
        "priceIn": 4.0,
        "priceOut": 6.0,
    }
    co, m = provider(a, g.base, manual=manual)
    ok(a.put("/api/services/stt", json={"connection": co, "model": "synthetic-stt", "unitPrice": unit}))
    return co, m


def upload(a, raw=None, name="Protokoll.wav", **kw):
    return ok(a.post("/api/files", files={"file": (name, raw or silence())}, data=kw))


def url(f):
    return "/api/files/" + f["id"] + "/timeline"


def preview(a, f, body=AUDIO):
    plan = ok(a.post(url(f) + "/preview", json=body))
    return plan, {**body, "approval": plan["approval"], "consent": True}


def run(a, f, body):
    return a.post(url(f) + "/run", json=body)


def read(a, f):
    return ok(a.get(url(f) + "?rev=1"))["entries"]


def usage():
    with db() as c:
        return [decode(r["counters"]) for r in c.all("SELECT counters FROM usage")]


def test_playback_accepts_single_bounded_ranges_and_rechecks_access():
    a = start()
    data = silence()
    f = upload(a, data)
    path = url(f) + "/media?rev=1"
    uid, b = account(a)
    assert b.get(path, headers={"Range": "bytes=5-12"}).status_code == 404
    with db(True) as c:
        grant(c, resource(c, f["id"]), "user", uid, ["view"])
    info = b.head(path)
    assert info.status_code == 200 and info.headers["Content-Length"] == str(len(data))
    assert info.headers["Accept-Ranges"] == "bytes" and info.headers["Content-Type"] == "audio/wav"
    assert b.get(path).content == data
    for spec, first, stop in (
        ("4-12", 4, 13),
        ("12-", 12, len(data)),
        ("-80", len(data) - 80, len(data)),
        ("0-99999999", 0, len(data)),
    ):
        response = b.get(path, headers={"Range": "bytes=" + spec})
        assert (
            response.status_code == 206
            and response.headers["Content-Range"] == f"bytes {first}-{stop - 1}/{len(data)}"
        )
        assert response.content == data[first:stop]
    for bad in ("-", "2-1", "999999999-", "1-3,6-7", "-0", "foo"):
        assert b.get(path, headers={"Range": "bytes=" + bad}).status_code == 416
    with db(True) as c:
        grant(c, resource(c, f["id"]), "user", uid, [])
    assert b.get(path, headers={"Range": "bytes=-80"}).status_code == 404


def test_local_preview_then_two_distinct_pcm_slices_stable_titles_and_safe_vtt():
    a = start()
    with local_gateway() as g:
        setup(a, g)
        g.speech = "Hinweis <b> Text\n\n --> Eintrag & Zitat"
        f = upload(a)
        assert not read(a, f)
        plan, b = preview(a, f)
        assert plan["calls"] == 2 and plan["budget"] == {"minutes": 34 / 60, "cost": 0.04}
        assert plan["parts"] == [
            {"start": 0, "end": 30, "bytes": 480044},
            {"start": 30, "end": 34, "bytes": 64044},
        ]
        assert plan["endpoint"] == g.base + "/v1/audio/transcriptions" and not plan["external"]
        assert run(a, f, AUDIO).status_code == 428 and not g.calls and not usage()
        output = ok(run(a, f, b))
        assert output["entries"] == read(a, f)
        assert [x["anchor"] for x in output["entries"]] == ["00:00:00 · A", "00:00:30 · A"]
        assert all(x["text"] == g.speech for x in output["entries"])
        assert len(g.calls) == 2
        for n, item in enumerate(g.calls):
            raw = item["data"]
            assert item["path"] == "/v1/audio/transcriptions"
            assert b"synthetic-stt" in raw and b"clip.wav" in raw and b"Protokoll" not in raw
            assert clean_wave(raw[raw.index(b"RIFF") :], 31)[1] == [30, 4][n]
        assert run(a, f, b).status_code == 428 and len(g.calls) == 2
        rows = usage()
        assert len(rows) == 2 and all(r["cost"] == 0.02 and "_held" not in r for r in rows)
        sub = a.get(url(f) + ".vtt?rev=1")
        assert sub.status_code == 200 and sub.text.startswith("WEBVTT\n\n00:00:00.000 --> 00:00:30.000")
        assert "00:00:30.000 --> 00:00:34.000" in sub.text
        assert "<b>" not in sub.text and "&lt;b&gt;" in sub.text and sub.text.count("-->") == 2
        assert a.get("/api/files/" + f["id"] + "/preview?rev=1").content == silence()


def test_legacy_transcription_cannot_overwrite_reviewed_timeline_or_bypass_use():
    a = start()
    with local_gateway() as g:
        co, _ = setup(a, g)
        uid, b = account(a)
        f = upload(a)
        path = "/api/files/" + f["id"] + "/transcribe"
        payload = {
            "connection": co,
            "connectionRev": 1,
            "model": "synthetic-stt",
            "consent": True,
            "refs": [],
        }
        with db(True) as c:
            grant(c, resource(c, f["id"]), "user", uid, ["edit"])
        assert b.post(path, json=payload).status_code == 404
        assert a.post(path, json={**payload, "rev": 2}).status_code == 409 and not g.calls
        ok(a.post(path, json=payload))
        assert read(a, f)[0]["anchor"] == "0:00"

        def intervene():
            with db(True) as c:
                c.run("UPDATE versions SET anchors='[]' WHERE object=?", f["id"])

        g.on_speech = intervene
        assert a.post(path, json=payload).status_code == 409 and not read(a, f)
        g.on_speech = None
        _, body = preview(a, f)
        ok(run(a, f, body))
        assert len(read(a, f)) == 2
        g.calls.clear()
        assert a.post(path, json=payload).status_code == 409 and not g.calls


def test_plan_bound_to_session_service_file_language_cost_and_existing_excerpts():
    a = start()
    with local_gateway() as g:
        co, _ = setup(a, g)
        f = upload(a)
        other = upload(a, name="Andere.wav")
        _, b = preview(a, f)
        again = client()
        ok(again.post("/api/login", json={"email": "admin@example.test", "password": PASS}))
        assert run(again, f, b).status_code == 409
        assert run(a, other, b).status_code == 409
        assert run(a, f, {**b, "language": "en"}).status_code == 409
        assert run(a, f, {**b, "consent": False}).status_code == 428
        ok(a.put("/api/services/stt", json={"connection": co, "model": "other", "unitPrice": 0.03}))
        assert run(a, f, b).status_code == 409
        _, b = preview(a, f)
        with db(True) as c:
            c.run(
                "UPDATE versions SET anchors=? WHERE object=?",
                encode([{"anchor": "0:00", "text": "Alt"}]),
                f["id"],
            )
        assert run(a, f, b).status_code == 409
        plan, _ = preview(a, f)
        assert plan["replace"] == 1 and not g.calls and not usage()
        assert a.get(url(f) + ".vtt?rev=1").status_code == 409


def test_decline_use_or_download_permission_external_local_override_and_active_project():
    a = start()
    with local_gateway() as g:
        co, _ = setup(a, g)
        uid, b = account(a)
        f = upload(a)
        with db(True) as c:
            grant(c, resource(c, f["id"]), "user", uid, ["edit"])
        assert read(b, f) == []
        assert b.post(url(f) + "/preview", json=AUDIO).status_code == 404
        assert b.get(url(f) + ".vtt?rev=1").status_code == 404
        with db(True) as c:
            grant(c, resource(c, f["id"]), "user", uid, ["edit", "use"])
        _, request = preview(b, f)
        with db(True) as c:
            grant(c, resource(c, f["id"]), "user", uid, [])
        assert run(b, f, request).status_code == 404
        assert b.get(url(f) + "?rev=1").status_code == 404
        local = upload(a, name="Lokal.wav", local="true")
        project = ok(a.post("/api/items", json={"kind": "project", "name": "Intern", "local": True}))
        with db(True) as c:
            c.run("UPDATE resources SET meta=json_set(meta,'$.forwarding',1) WHERE id=?", co)
        assert a.post(url(local) + "/preview", json=AUDIO).status_code == 403
        assert a.post(url(f) + "/preview", json={**AUDIO, "project": project["id"]}).status_code == 403
        plan, _ = preview(a, f)
        assert plan["external"] and not g.calls


def test_revocation_while_first_excerpt_in_flight_never_writes_or_sends_another():
    a = start()
    with local_gateway() as g:
        setup(a, g)
        f = upload(a)
        _, b = preview(a, f)

        def revoke():
            with db(True) as c:
                c.set("services", {})

        g.on_speech = revoke
        r = run(a, f, b)
        assert r.status_code == 409 and len(g.calls) == 1 and not read(a, f)
        assert len(usage()) == 1 and "_held" not in usage()[0]
        assert run(a, f, b).status_code == 428


def test_interrupted_or_empty_analysis_keeps_previous_anchors_and_prevents_replay(monkeypatch):
    a = start()
    with local_gateway() as g:
        setup(a, g)
        f = upload(a)
        _, b = preview(a, f)
        ok(run(a, f, b))
        previous = read(a, f)
        g.speech = ""
        plan, b = preview(a, f)
        assert plan["replace"] == 2
        assert run(a, f, b).status_code == 422 and previous == read(a, f)
        g.calls.clear()
        _, b = preview(a, f)

        async def changed(_):
            return bool(g.calls)

        monkeypatch.setattr(Request, "is_disconnected", changed)
        assert run(a, f, b).status_code == 499 and len(g.calls) == 1
        assert run(a, f, b).status_code == 428 and previous == read(a, f)


def test_quota_preflight_includes_all_segments_and_unknown_cost_blocks_when_limited():
    a = start()
    with local_gateway() as g:
        co, _ = setup(a, g)
        f = upload(a)
        with db(True) as c:
            c.run("UPDATE accounts SET limits=?", encode({"minutes": 0.51}))
        assert a.post(url(f) + "/preview", json=AUDIO).status_code == 429
        with db(True) as c:
            c.run("UPDATE accounts SET limits=?", encode({"cost": 0.03}))
        assert a.post(url(f) + "/preview", json=AUDIO).status_code == 429
        ok(a.put("/api/services/stt", json={"connection": co, "model": "synthetic-stt"}))
        assert a.post(url(f) + "/preview", json=AUDIO).status_code == 429
        assert not g.calls and not usage()


def test_audio_boundaries_clips_and_absent_worker(monkeypatch):
    assert [v.end for v in av.extract_audio(silence(30.05), "wav")] == [30.05]
    assert len(av.extract_audio(silence(600), "wav")) == 20
    with pytest.raises(HTTPException) as too_long:
        av.extract_audio(silence(600.25), "wav")
    assert too_long.value.status_code == 422
    a = start()
    with local_gateway() as g:
        setup(a, g)
        f = upload(a, b"ID3" + bytes(64), "Ton.mp3")
        assert a.post(url(f) + "/preview", json=AUDIO).status_code == 503
        monkeypatch.setattr(av, "bridge", lambda *_: silence(601))
        assert a.post(url(f) + "/preview", json=AUDIO).status_code == 422
        assert a.post(url(f) + "/preview", json={**AUDIO, "points": [1]}).status_code == 422
        assert a.post(url(f) + "/preview", json={**AUDIO, "rev": 2}).status_code == 409
        assert not g.calls


@pytest.fixture
def film(tmp_path):
    if not FFMPEG:
        pytest.skip("Synthetic media generation requires ffmpeg")

    def make(ext="mp4"):
        return silent_film(tmp_path, ext)

    return make


def frames(m):
    return {
        "rev": 1,
        "mode": "frames",
        "model": m,
        "question": "Welche Farbe ist sichtbar?",
        "points": [1, 0],
    }


@pytest.mark.parametrize("ext", ["mp4", "webm"])
def test_worker_frames_and_audio_are_isolated_serial_and_can_coexist(film, monkeypatch, ext):
    a = start()
    data = film(ext)

    def dispatch(raw, task):
        assert data == raw
        return convert(task, raw)

    monkeypatch.setattr(av, "bridge", dispatch)
    with local_gateway() as g:
        _, m = setup(a, g)
        g.answer = "Das Standbild ist blau."
        f = upload(a, data, "Aufnahme." + ext)
        assert f["meta"]["type"] == "video" and f["meta"]["mime"] == "video/" + ext
        plan, b = preview(a, f, frames(m))
        assert len(plan["parts"]) == 2 and plan["budget"]["messages"] == 2
        assert plan["budget"]["cost"] > 0 and not g.calls
        assert all(v["image"].startswith("data:image/png;base64,") for v in plan["parts"])
        assert run(a, f, {**b, "points": [0]}).status_code == 409 and not g.calls
        result = ok(run(a, f, b))
        assert [v["anchor"] for v in result["entries"]] == ["00:00:00 · V", "00:00:01 · V"]
        assert len(g.calls) == 2
        for call in g.calls:
            assert call["path"] == "/v1/chat/completions"
            content = call["data"]["messages"][-1]["content"]
            assert content[0]["text"] == b["question"]
            header, image = content[1]["image_url"]["url"].split(",")
            assert header == "data:image/jpeg;base64"
            picture(base64.b64decode(image), "jpg")
        plan, b = preview(a, f)
        assert plan["replace"] == 0 and plan["calls"] == 1
        assert len(ok(run(a, f, b))["entries"]) == 3
        assert data not in g.calls[-1]["data"]
        assert len(usage()) == 3 and all("_held" not in v for v in usage())
        plan, b = preview(a, f, {**frames(m), "points": [1]})
        assert plan["replace"] == 1
        assert len(ok(run(a, f, b))["entries"]) == 3


def test_no_vision_or_unapproved_points_use_neither_worker_nor_model(film, monkeypatch):
    a = start()
    f = upload(a, film(), "Synthetisch.mp4")

    def forbidden(*args):
        raise AssertionError("should reject before extraction")

    monkeypatch.setattr(av, "bridge", forbidden)
    with local_gateway() as g:
        _, m = setup(a, g, vision=False)
        for points in ([0], [], [-1], [1, 1], [True], [1.25], [36000], list(range(7))):
            bad = {**frames(m), "points": points}
            assert a.post(url(f) + "/preview", json=bad).status_code == 422
        assert not g.calls


def test_worker_accepts_only_fixed_operations_and_rejects_bad_ranges():
    for value in (
        "av-input-video",
        "av-frame-+1-mp4",
        "av-frame-0-wav",
        "av-frame-0.1-webm",
        "av-frame-36000-webm",
        "av-frame-1-mp4/",
        "av-audio-xlsx",
        "av-audio-mp4\n",
    ):
        with pytest.raises(ValueError):
            convert(value, b"test")


def test_preview_stops_if_local_extraction_changes_or_all_slots_are_busy(film, monkeypatch):
    a = start()
    data = film()
    f = upload(a, data, "Webinar.mp4")
    with local_gateway() as g:
        _, m = setup(a, g)
        with av.SLOTS, av.SLOTS:
            assert a.post(url(f) + "/preview", json=frames(m)).status_code == 429
        image = convert("av-frame-0-mp4", data)
        monkeypatch.setattr(av, "bridge", lambda *_: image)
        _, b = preview(a, f, frames(m))
        # A local worker must produce the exact approved bytes, even if both versions decode.
        monkeypatch.setattr(av, "bridge", lambda *_: image + b"changed")
        assert run(a, f, b).status_code == 409
        assert not g.calls and not usage()
        monkeypatch.setattr(av, "bridge", lambda *_: b"not an image")
        assert run(a, f, b).status_code == 422
        assert not g.calls and not usage()


def test_changed_service_during_frame_queue_releases_unspent_reservation(film, monkeypatch):
    a = start()
    data = film()
    f = upload(a, data, "Videodatei.mp4")
    image = convert("av-frame-0-mp4", data)
    monkeypatch.setattr(av, "bridge", lambda *_: image)
    with local_gateway() as g:
        _, m = setup(a, g)
        _, b = preview(a, f, frames(m))
        original = network.resolve

        async def change(url, internal=False):
            with db(True) as c:
                c.run("UPDATE resources SET rev=rev+1 WHERE id=?", m)
            return await original(url, internal)

        monkeypatch.setattr(network, "resolve", change)
        assert run(a, f, b).status_code == 409 and not usage() and not g.calls
        assert run(a, f, b).status_code == 428 and not read(a, f)
