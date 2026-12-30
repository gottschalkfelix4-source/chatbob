"""All default tests use synthetic loopback services and ephemeral accounts."""

import json
import os
from concurrent.futures import ThreadPoolExecutor

import pytest

from server.db import db, decode
from server.providers import effective_routes

from .helpers import account, ok, provider, start
from .voice.gateway import pcm, speech_server


def configure(client, url, **settings):
    connection, _ = provider(client, url, **settings)
    for service, model in (("stt", "vosk-small"), ("tts", "espeak-ng")):
        ok(
            client.put(
                "/api/services/" + service, json={"connection": connection, "model": model, "voice": "de"}
            )
        )
    services = ok(client.get("/api/catalog"))["services"]
    return {
        kind: {
            "connection": item["connection"],
            "model": item["model"],
            "connectionRev": item["rev"],
            "consent": True,
        }
        for kind, item in services.items()
    }


def stt(client, scope, data=None, language="de"):
    return client.post(
        "/api/voice/stt",
        data={"language": language, "scope": json.dumps(scope)},
        files={"file": ("personally-named.wav", pcm() if data is None else data, "audio/wav")},
    )


def tts(client, scope, **options):
    return client.post("/api/voice/tts", json={**scope, "text": "Guten Morgen", **options})


def test_speech_presets_show_the_exact_destinations():
    for engine in ("voice", "whisper"):
        url = f"http://{engine}:8189/v1"
        cfg = {"url": url, "protocol": "chat", "routes": {}}
        routes = effective_routes(cfg)
        assert routes["stt"] == url + "/audio/transcriptions"
        assert routes["tts"] == url + "/audio/speech"
        for alternate in (url + "/other", url.replace(":8189", ".invalid:8189")):
            assert {"tts", "stt"}.isdisjoint(effective_routes({**cfg, "url": alternate}))


def test_voice_private_recordings_and_usage():
    with speech_server() as speech, start() as a:
        services = configure(a, speech.base)
        res = tts(a, services["tts"], speed=1.25, voice="de+f3")
        assert res.status_code == 200 and res.content == speech.audio
        result = ok(stt(a, services["stt"], res.content + b"hidden-data"))
        assert result["text"] == speech.text and result["duration"] == 0.64
        assert [x[0] for x in speech.requests] == ["/v1/audio/speech", "/v1/audio/transcriptions"]
        assert json.loads(speech.requests[0][1]) == {
            "input": "Guten Morgen",
            "model": "espeak-ng",
            "speed": 1.25,
            "voice": "de+f3",
            "response_format": "wav",
        }
        body = speech.requests[1][1]
        assert b"vosk-small" in body and b"clip.wav" in body
        assert b"personally-named" not in body and b"hidden-data" not in body
        with db() as c:
            assert not c.all("SELECT 1 FROM versions")
            assert not c.all("SELECT 1 FROM messages")
            rows = c.all("SELECT counters,measured FROM usage ORDER BY at")
            assert sorted(x["measured"] for x in rows) == [0, 1]
            assert all(decode(x["counters"])["minutes"] > 0 for x in rows)
            assert all("Guten Morgen" not in x["counters"] for x in rows)


def test_voice_rejects_malformed_and_stale_input_before_dispatch():
    with speech_server() as speech, start() as a:
        services = configure(a, speech.base)
        t, s = services["tts"], services["stt"]
        assert stt(a, None).status_code == 422
        assert stt(a, s, pcm(channels=2)).status_code == 422
        assert stt(a, s, pcm()[:-50]).status_code == 422
        assert stt(a, s, pcm(126)).status_code == 422
        assert stt(a, s, bytes(8 * 1024 * 1024)).status_code == 413
        assert stt(a, s, language="zz").status_code == 422
        assert stt(a, {**s, "refs": [{"id": "test", "kind": "file", "rev": []}]}).status_code == 422
        assert stt(a, {**s, "model": "another"}).status_code == 409
        assert tts(a, {**t, "connectionRev": 42}).status_code == 409
        assert tts(a, t, speed=0).status_code == 422
        assert tts(a, t, speed=True).status_code == 422
        assert tts(a, t, voice="../file").status_code == 422
        assert not speech.requests
        speech.audio = b"text instead of speech" * 10
        assert tts(a, t).status_code == 502


def test_voice_files_local_only_consent_and_revocation():
    with speech_server() as speech, start() as a:
        services = configure(a, speech.base, forwarding=True)
        s, t = services["stt"], services["tts"]
        fid = ok(
            a.post("/api/files", data={"local": True}, files={"file": ("test.wav", pcm(), "audio/wav")})
        )["id"]
        ref = {"id": fid, "kind": "file", "rev": 1}
        assert stt(a, {**s, "consent": False}).status_code == 428
        assert stt(a, {**s, "local": True}).status_code == 403
        assert stt(a, {**s, "refs": [ref]}).status_code == 403
        assert tts(a, {**t, "refs": [ref]}).status_code == 403
        assert a.post(f"/api/files/{fid}/transcribe", json={**s, "refs": []}).status_code == 403
        assert not speech.requests
        g = ok(a.post("/api/admin/groups", json={"name": "Sprache", "rights": ["voice"]}))["id"]
        _, b = account(a, groups=[g])
        try:
            assert stt(b, {**s, "refs": [ref]}).status_code == 404
            assert b.post(f"/api/files/{fid}/transcribe", json=s).status_code == 404
            assert not speech.requests
        finally:
            b.close()
        assert tts(a, t).status_code == 200


def test_voice_rechecks_permissions_while_provider_is_blocked():
    with speech_server() as speech, start() as a, ThreadPoolExecutor(max_workers=1) as pool:
        t = configure(a, speech.base)["tts"]
        speech.release.clear()
        slow = pool.submit(tts, a, t)
        try:
            assert speech.started.wait(3)
            with db(True) as c:
                c.run("UPDATE resources SET rev=rev+1 WHERE id=?", t["connection"])
            assert slow.result(timeout=3).status_code == 409
        finally:
            speech.release.set()
        assert len(speech.requests) == 1


def test_voice_budget_is_reserved_before_dispatch():
    with speech_server() as speech, start() as a, ThreadPoolExecutor(max_workers=1) as pool:
        s = configure(a, speech.base, limits={"minutes": 0.015})["stt"]
        speech.release.clear()
        slow = pool.submit(stt, a, s)
        try:
            assert speech.started.wait(3)
            assert stt(a, s).status_code == 429
        finally:
            speech.release.set()
        assert ok(slow.result(timeout=3))["text"] == speech.text
        assert len(speech.requests) == 1


@pytest.mark.skipif(
    os.getenv("CHATBOB_LOCAL_VOICE_TEST") != "1", reason="Start the isolated local speech fixture"
)
def test_voice_docker_loopback():
    with start() as a:
        # Exercise the same discovery and assignment as the Docker speech
        # shortcut. No manual service setup and no artificial chat profile.
        ok(a.patch("/api/admin/settings", json={"allowInternal": True}))
        co = ok(
            a.put(
                "/api/connections/new",
                json={
                    "name": "Chatbob Sprache",
                    "url": "http://127.0.0.1:18639/v1",
                    "internal": True,
                    "forwarding": False,
                    "autoServices": True,
                    "allowedModels": ["vosk-small", "espeak-ng"],
                    "approved": True,
                },
            )
        )
        path = "/api/connections/" + co["id"] + "/probe"
        request = {"action": "models", "connectionRev": co["rev"]}
        assert ok(a.post(path, json=request))["assigned"] == {"stt": "vosk-small", "tts": "espeak-ng"}
        assert ok(a.post(path, json=request))["assigned"] == {}
        catalog = ok(a.get("/api/catalog"))
        assert not catalog["models"]
        services = {}
        for kind in ("stt", "tts"):
            service = catalog["services"][kind]
            assert not service["external"] and service["connection"] == co["id"]
            services[kind] = {"connection": co["id"], "connectionRev": co["rev"], "model": service["model"]}
        for voice, text, word in (
            ("de", "Heute ist ein schöner Tag.", "tag"),
            ("en-us", "Today is a beautiful day.", "day"),
        ):
            res = tts(a, services["tts"], text=text, voice=voice)
            assert res.status_code == 200 and res.content.startswith(b"RIFF")
            result = ok(stt(a, services["stt"], res.content, "auto"))
            assert word in result["text"].lower()
            fid = ok(a.post("/api/files", files={"file": ("sample.wav", res.content, "audio/wav")}))["id"]
            body = {**services["stt"], "language": voice[:2]}
            again = ok(a.post(f"/api/files/{fid}/transcribe", json=body))
            assert word in again["text"].lower()
            print(voice, len(res.content), result, again)
