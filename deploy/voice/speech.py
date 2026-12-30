"""Private CPU-only speech service with a small OpenAI-compatible API.
The application is the only permitted peer. This service is never published.
"""
import asyncio
import audioop
from contextlib import asynccontextmanager
from io import BytesIO
import json
import os
import re
import struct
import subprocess
from typing import Annotated, Literal
import wave

from fastapi import FastAPI, UploadFile, Form, HTTPException, Request
from fastapi.responses import Response, JSONResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool
from vosk import Model, KaldiRecognizer, SetLogLevel

TTS_MODEL = "espeak-ng"
WHISPER = os.getenv("CHATBOB_WHISPER") == "1"
STT_MODEL = "whisper-small" if WHISPER else "vosk-small"
LIMIT = 25 * 1024 * 1024
MAX_SECONDS = 240
models = {}
serial = asyncio.Lock()
GRAMMAR = {
    "de": set("der die das den dem ein eine einen einer und oder aber in zu auf mit von am im für an ich du er sie es wir ihr ist sind war hat haben was wie wo wann nicht sich".split()),
    "en": set("the a an and or but in on of with at to for from by i you he she it we they is are was were has have did do does what how where when not this that".split()),
}


@asynccontextmanager
async def lifespan(_):
    if WHISPER:
        import whisper_local

        whisper_local.ready()
        models[STT_MODEL] = whisper_local
    else:
        SetLogLevel(-1)
        models["de"] = Model("/models/de")
        models["en"] = Model("/models/en-us")
    yield
    models.clear()


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.middleware("http")
async def restricted(req: Request, call_next):
    if req.method == "POST":
        size = req.headers.get("content-length", "")
        if not size.isdecimal() or not 1 <= int(size) <= LIMIT:
            return JSONResponse({"detail": "Payload too large"}, status_code=413)
    out = await call_next(req)
    out.headers["Cache-Control"] = "no-store"
    return out


@app.get("/health")
def health():
    return {"ok": bool(models)}


@app.get("/v1/models")
def available():
    # These are service roles, not two chat models. The administrator chooses
    # whether the model list may populate still-unassigned service slots.
    return {
        "object": "list",
        "data": [
            {"id": TTS_MODEL, "object": "model", "owned_by": "local", "kind": "tts"},
            {"id": STT_MODEL, "object": "model", "owned_by": "local", "kind": "stt"},
        ],
    }


class Speech(BaseModel):
    model: Literal["espeak-ng"]
    input: str = Field(min_length=1, max_length=3500)
    voice: Literal["de", "en", "en-us", "de+f3", "de+m3", "en-us+f3", "en-us+m3", "alloy"] = "de"
    speed: float = Field(default=1, ge=.5, le=2)
    response_format: Literal["wav"] = "wav"


def synthesize(s: Speech):
    # Plain text via stdin. No shell, phoneme brackets, SSML or file access.
    text = re.sub(r"[\x00-\x1f\[\]]", " ", s.input)
    lang = "de" if s.voice == "alloy" else s.voice
    command = ["espeak-ng", "--stdin", "--stdout", "-b", "1", "-v", lang, "-s", str(int(s.speed*158))]
    try:
        audio = subprocess.run(command, input=text.encode("utf-8"), stdout=subprocess.PIPE,
                               stderr=subprocess.DEVNULL, check=True, timeout=15).stdout
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
        raise HTTPException(503, "Speech unavailable") from exc
    # espeak pipes use a placeholder length. Correct both RIFF fields for browsers.
    if audio[:4] != b"RIFF" or audio[36:40] != b"data" or len(audio) < 46:
        raise HTTPException(502, "Speech failed")
    if len(audio) > 20 * 1024 * 1024:
        raise HTTPException(413, "Please shorten the phrase")
    return audio[:4]+struct.pack("<I", len(audio)-8)+audio[8:40]+struct.pack("<I", len(audio)-44)+audio[44:]


@app.post("/v1/audio/speech")
async def speech(body: Speech):
    async with serial:
        return Response(await run_in_threadpool(synthesize, body), media_type="audio/wav")


def pcm_audio(data: bytes):
    try:
        with wave.open(BytesIO(data), "rb") as source:
            rate = source.getframerate()
            n = source.getnframes()
            if source.getnchannels() != 1 or source.getsampwidth() != 2 or not 8000 <= rate <= 96000:
                raise ValueError()
            if not 0 < n <= rate * MAX_SECONDS:
                raise ValueError()
            pcm = source.readframes(n)
            if len(pcm) != n * 2:
                raise ValueError()
    except (wave.Error, EOFError, ValueError):
        raise HTTPException(422, "Expected mono PCM WAV, 16 bit, 8–96 kHz, max 240 s") from None
    if rate != 16000:
        pcm, _ = audioop.ratecv(pcm, 2, 1, rate, 16000, None)
    return pcm


def decode(pcm, lang):
    rec = KaldiRecognizer(models[lang], 16000)
    rec.SetWords(True)
    parts = []
    for pos in range(0, len(pcm), 8000):
        if rec.AcceptWaveform(pcm[pos:pos+8000]):
            parts.append(json.loads(rec.Result()))
    parts.append(json.loads(rec.FinalResult()))
    words = [word for p in parts for word in p.get("result", [])]
    # Compare confidence weighted by covered speech. This is a DE/EN heuristic.
    score = sum(w.get("conf", 0) * (w["end"]-w["start"]) for w in words)
    return score, lang, " ".join(w["word"] for w in words)


def transcribe(data, language):
    pcm = pcm_audio(data)
    if WHISPER:
        return models[STT_MODEL].recognize(pcm, language)
    langs = ("de", "en") if language == "auto" else (language,)
    ranked = sorted((decode(pcm, lang) for lang in langs), reverse=True)
    if len(ranked)==2 and ranked[1][0] >= .92 * ranked[0][0]:
        # Near-identical acoustic scores can alternate on short clips. Compare
        # common function words from both languages only to break a close tie.
        def grammar_score(candidate):
            acoustic, lang, transcript = candidate
            other = "de" if lang == "en" else "en"
            words = transcript.lower().split()
            balance = sum((word in GRAMMAR[lang])-(word in GRAMMAR[other]) for word in words)
            return balance/max(1, len(words)), acoustic
        ranked.sort(key=grammar_score, reverse=True)
    _, lang, text = ranked[0]
    return {"text": text.strip(), "language": lang, "duration": len(pcm)/32000}


@app.post("/v1/audio/transcriptions")
async def transcription(file: UploadFile, model: Annotated[Literal["vosk-small", "whisper-small"], Form()],
                        language: Annotated[Literal["auto", "de", "en"], Form()] = "auto"):
    if model != STT_MODEL:
        raise HTTPException(422, "Unknown transcription model")
    async with serial:
        data = await file.read(LIMIT+1)
        if len(data) > LIMIT:
            raise HTTPException(413, "Too large")
        return await run_in_threadpool(transcribe, data, language)
