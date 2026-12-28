from __future__ import annotations

import asyncio
import re
import wave
from contextlib import contextmanager
from io import BytesIO

import aiohttp
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from .auth import User
from .db import check, db, decode, encode, ident, now, valid
from .documents import read
from .network import bounded, get_json, request, route
from .policy import current, policy_local, require
from .providers import external, service_for
from .quotas import record, reserve

router = APIRouter(prefix="/api")


def service_guard(p, kind, feature, scope):
    if feature == "voice":
        check(
            isinstance(scope, dict)
            and isinstance(scope.get("refs", []), list)
            and len(scope.get("refs", [])) <= 30
            and all(
                isinstance(r, dict)
                and r.get("kind") in ("chat", "project", "file")
                and isinstance(r.get("id"), str)
                and r.get("action", "view") in ("view", "use", "edit")
                and ("rev" not in r or type(r["rev"]) is int and 0 < r["rev"] <= 2**53)
                for r in scope.get("refs", [])
            ),
            "Sprachkontext prüfen",
            422,
        )

    def get(c, user):
        user.need(feature)
        local = bool(scope.get("local"))
        for ref in scope.get("refs", []):
            obj = require(c, user, ref["id"], ref.get("kind"), ref.get("action", "view"))
            if ref.get("rev") and obj["kind"] == "file":
                check(
                    c.one("SELECT 1 FROM versions WHERE object=? AND rev=?", obj["id"], ref["rev"]),
                    "Version fehlt",
                    404,
                )
            local = local or policy_local(c, obj)
        co, sv, key = service_for(c, user, kind, local, scope.get("consent"))
        if feature == "voice":
            check(
                not co["meta"].get("allowedModels") or sv["model"] in co["meta"]["allowedModels"],
                "Sprachmodell nicht freigegeben",
            )
            check(
                scope.get("connection") == co["id"]
                and scope.get("connectionRev") == co["rev"]
                and scope.get("model") == sv["model"],
                "Sprachziel geändert · erneut starten",
                409,
            )
        if feature == "knowledge":
            targets = scope.get("targets")
            target = targets.get(kind) if isinstance(targets, dict) else None
            if target or external(co):
                check(
                    isinstance(target, dict)
                    and target.get("connection") == co["id"]
                    and target.get("rev") == co["rev"]
                    and target.get("model") == sv["model"],
                    "Suchdienst geändert · Auswahl aktualisieren und erneut bestätigen",
                    409,
                )
        return co, sv, key

    with db() as c:
        co, sv, key = get(c, p)

    def guard():
        with db() as c:
            user = current(c, p.session)
            fresh, s, _ = get(c, user)
            check(fresh["id"] == co["id"] and fresh["rev"] == co["rev"] and s == sv, "Dienst geändert", 409)

    return co["meta"], sv, key, guard


class MicrophoneParser(MultiPartParser):
    # The entire request is bounded below. Do not spill temporary microphone audio to disk.
    spool_max_size = 7 * 1024 * 1024


async def microphone(req):
    async def stream():
        length = 0
        async for part in req.stream():
            length += len(part)
            check(length <= MicrophoneParser.spool_max_size, "Aufnahmegröße prüfen", 413)
            yield part

    try:
        form = await MicrophoneParser(
            req.headers, stream(), max_files=1, max_fields=2, max_part_size=16384
        ).parse()
    except MultiPartException:
        raise HTTPException(422, "Aufnahmedaten prüfen") from None
    try:
        upload = form.get("file")
        scope = form.get("scope")
        language = form.get("language", "auto")
        check(
            isinstance(upload, UploadFile) and isinstance(scope, str) and language in ("auto", "en", "de"),
            "Aufnahmedaten prüfen",
            422,
        )
        data = await upload.read(6 * 1024 * 1024 + 1)
        check(44 < len(data) <= 6 * 1024 * 1024, "Aufnahmegröße prüfen", 413)
        return data, decode(scope), language
    finally:
        await form.close()


def clean_wave(data, limit):
    """Check actual PCM duration and strip metadata before contacting the speech service."""
    try:
        with wave.open(BytesIO(data), "rb") as wav:
            samples = wav.getnframes()
            rate = wav.getframerate()
            check(
                wav.getnchannels() == 1
                and wav.getsampwidth() == 2
                and wav.getcomptype() == "NONE"
                and 8000 <= rate <= 96000
                and 0.1 < samples / rate <= limit,
                "Mono-PCM-WAV mit 16 Bit und gültiger Länge erforderlich",
                422,
            )
            pcm = wav.readframes(samples)
            check(len(pcm) == samples * 2, "Aufnahme unvollständig", 422)
        dest = BytesIO()
        with wave.open(dest, "wb") as w:
            w.setparams((1, 2, rate, samples, "NONE", "not compressed"))
            w.writeframes(pcm)
        return dest.getvalue(), samples / rate
    except (wave.Error, EOFError, OverflowError):
        raise HTTPException(422, "WAV-Aufnahme prüfen") from None


@contextmanager
def voice_budget(p, sv, seconds, guard, measured=False):
    """Atomically account for all simultaneous speech requests, including those still queued."""
    from .policy import resource

    started = now()
    jid = ident()
    guard()
    with db(True) as c:
        user = current(c, p.session)
        user.need("voice")
        conn = resource(c, sv["connection"], "connection")
        reservation, _ = reserve(c, user, {"minutes": seconds / 60, "cost": sv.get("unitPrice")}, conn=conn)
        reservation["_held"] = True
        record(
            c,
            jid,
            {"owner": p.id, "model": sv["connection"], "reservation": reservation},
            measured,
            0,
            None,
        )
    sent = False

    def before_send():
        nonlocal sent
        guard()
        sent = True

    try:
        yield before_send
    finally:
        with db(True) as c:
            if sent:
                c.run(
                    "UPDATE usage SET duration=?,counters=json_remove(counters,'$._held') WHERE id=?",
                    now() - started,
                    jid,
                )
            else:
                c.run("DELETE FROM usage WHERE id=?", jid)


async def cancellable(req, coroutine, guard=None):
    task = asyncio.create_task(coroutine)
    try:
        while not task.done():
            if await req.is_disconnected():
                raise HTTPException(499, "Abgebrochen")
            if guard:
                guard()
            await asyncio.wait({task}, timeout=0.2)
        return await task
    finally:
        if not task.done():
            task.cancel()
        await asyncio.gather(task, return_exceptions=True)


async def recognize(data, name, mime, p, scope, language, req, seconds=None, extra_guard=None):
    cfg, sv, key, guard = service_guard(p, "stt", "voice", scope)
    if extra_guard is not None:
        service_check = guard

        def guarded():
            service_check()
            extra_guard()

        guard = guarded
    form = aiohttp.FormData()
    form.add_field("file", data, filename=name, content_type=mime)
    form.add_field("model", sv["model"])
    if language in ("de", "en"):
        form.add_field("language", language)
    # A compressed upload does not provide a trustworthy duration in this adapter.
    # A hard limit then requires a PCM WAV. Account for an estimate otherwise.
    if seconds is None:
        from .quotas import ceilings

        check(
            not any("minutes" in limits for _, limits, _ in ceilings(p))
            and "minutes" not in cfg.get("limits", {}),
            "Bei Minutenlimit bitte PCM-WAV hochladen",
            422,
        )
    with voice_budget(p, sv, seconds or len(data) / 16000, guard, seconds is not None) as before:
        result = await cancellable(
            req, get_json(cfg, key, route(cfg, "stt"), guard=before, data=form), guard
        )
    guard()
    check(
        isinstance(result, dict) and isinstance(result.get("text"), str), "Kein Transkript empfangen", 502
    )
    check(len(result["text"]) <= 100000, "Transkript überschreitet die Längengrenze", 413)
    return {"text": result["text"].strip(), "duration": seconds or result.get("duration")}


@router.post("/voice/stt")
async def stt(p: User, req: Request):
    p.need("voice")
    data, scope, language = await microphone(req)
    wave_data, seconds = clean_wave(data, 125)
    return await recognize(wave_data, "clip.wav", "audio/wav", p, scope, language, req, seconds)


@router.post("/voice/tts")
async def tts(p: User, req: Request, body: dict):
    cfg, sv, key, guard = service_guard(p, "tts", "voice", body)
    text = valid(body["text"], 3500)
    speed = body.get("speed", 1)
    check(type(speed) in (float, int) and 0.5 <= speed <= 2, "Tempo prüfen", 422)
    selected = body.get("voice") or sv["voice"]
    check(
        isinstance(selected, str) and re.fullmatch(r"[\w .:+-]{1,80}", selected), "Stimmauswahl prüfen", 422
    )
    payload = {
        "model": sv["model"],
        "voice": selected,
        "input": text,
        "speed": speed,
        "response_format": "wav",
    }

    async def synthesize(before):
        async with request(cfg, key, route(cfg, "tts"), guard=before, json=payload) as resp:
            data = await bounded(resp, 20 * 1024 * 1024)
        guard()
        check(
            len(data) > 44
            and (
                data.startswith(b"RIFF")
                and data[8:12] == b"WAVE"
                or data.startswith((b"ID3", b"\xff\xfb", b"\xff\xf3", b"\xff\xf2", b"OggS"))
            ),
            "Ungültige Audioantwort",
            502,
        )
        mime = (
            "audio/wav"
            if data.startswith(b"RIFF")
            else "audio/ogg"
            if data.startswith(b"OggS")
            else "audio/mpeg"
        )
        return Response(data, media_type=mime)

    with voice_budget(p, sv, len(text) / (12 * speed), guard) as before:
        return await cancellable(req, synthesize(before), guard)


@router.post("/files/{oid}/transcribe")
async def transcribe(oid: str, p: User, body: dict, req: Request):
    p.need("voice")
    # Compatibility route for clients expecting one transcript. Never overwrite a reviewed timeline.
    with db() as c:
        f, row = read(c, p, oid, action="edit")
        require(c, p, oid, "file", "use")
        p.need("office")
        check(
            f["meta"]["type"] == "audio" and len(row["data"]) <= 24 * 1024 * 1024, "Audiodatei prüfen", 422
        )
        check(body.get("rev", row["rev"]) == row["rev"], "Datei geändert", 409)
        check(
            not any(a.get("origin") for a in decode(row["anchors"])),
            "Zeitmarken vorhanden · Transkript über die Medienzeitleiste erneuern",
            409,
        )

    def verify(c):
        user = current(c, p.session)
        user.need("voice")
        user.need("office")
        obj = require(c, user, oid, "file", "edit")
        require(c, user, oid, "file", "use")
        fresh = c.one("SELECT anchors,hash FROM versions WHERE object=? AND rev=?", oid, row["rev"])
        check(
            obj["rev"] == row["rev"]
            and fresh
            and fresh["hash"] == row["hash"]
            and fresh["anchors"] == row["anchors"],
            "Datei oder Transkript geändert",
            409,
        )

    def guard():
        with db() as c:
            verify(c)

    refs = [{"id": oid, "kind": "file", "action": a, "rev": row["rev"]} for a in ("edit", "use")]
    opts = {**body, "refs": refs}
    data, seconds = clean_wave(row["data"], 240) if f["meta"]["ext"] == "wav" else (row["data"], None)
    res = await recognize(
        data,
        "clip." + f["meta"]["ext"],
        f["meta"]["mime"],
        p,
        opts,
        body.get("language"),
        req,
        seconds,
        extra_guard=guard,
    )
    check(res["text"], "Keine Sprache erkannt · bisheriger Text bleibt erhalten", 422)
    with db(True) as c:
        verify(c)
        c.run(
            "UPDATE versions SET anchors=? WHERE object=? AND rev=?",
            encode([{"anchor": "0:00", "text": res["text"]}]),
            oid,
            row["rev"],
        )
        c.run("DELETE FROM knowledge_index WHERE file=? AND rev=?", oid, row["rev"])
        c.run("UPDATE resources SET meta=json_set(meta,'$.searchable',1),updated=? WHERE id=?", now(), oid)
    return res


# Kept under this router to preserve the established /api/knowledge/query contract.
from .knowledge import router as knowledge_router

router.include_router(knowledge_router)
