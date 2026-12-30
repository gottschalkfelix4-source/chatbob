"""Run with no network except the loopback in an isolated speech container."""

import json
import wave
from io import BytesIO
from time import perf_counter

import requests

base = "http://127.0.0.1:8189"
samples = [
    ("de", "de", "Guten Morgen. Wie geht es dir heute?"),
    ("en", "en-us", "Good morning. Please check the server costs on Monday."),
    ("auto", "de", "Heute ist ein schöner Tag."),
    ("auto", "en-us", "Today is a beautiful day."),
    ("de", "de", "Mia prüft am Freitag um acht Uhr den Bericht für 150 Euro."),
    ("de", "de", "Servus, wie geht's euch in München?"),
    ("de", "de", "Der Server für die IT kostet 300 Euro."),
    ("de", "de", "Markiere Werte über sechshundert Euro grün."),
    ("de", "de", "Hebe Werte über sechshundertfünfundzwanzig Euro grün hervor."),
    ("en", "en-us", "Highlight values over six hundred in green."),
    ("de", "de", "Erhöhe nur den Speicherpreis um zehn Prozent. Lass alle Formeln stehen."),
    ("de", "de", "Prüfe jeden Freitag um neun Uhr die markierte Zelle."),
]
assert {m["id"] for m in requests.get(base + "/v1/models", timeout=10).json()["data"]} == {
    "vosk-small",
    "espeak-ng",
}
for pos, (lang, voice, phrase) in enumerate(samples):
    started = perf_counter()
    r = requests.post(
        base + "/v1/audio/speech", json={"model": "espeak-ng", "input": phrase, "voice": voice}, timeout=30
    )
    r.raise_for_status()
    with wave.open(BytesIO(r.content), "rb") as wav:
        assert wav.getnchannels() == 1 and wav.getsampwidth() == 2
        seconds = wav.getnframes() / wav.getframerate()
        assert 1 < seconds < 60
        assert len(wav.readframes(wav.getnframes())) == wav.getnframes() * 2
    tts = perf_counter()
    req = requests.post(
        base + "/v1/audio/transcriptions",
        data={"model": "vosk-small", "language": lang},
        files={"file": ("voice.wav", r.content, "audio/wav")},
        timeout=60,
    )
    req.raise_for_status()
    transcribed = req.json()
    print(
        json.dumps(
            {
                "input": phrase,
                "requested": lang,
                "result": transcribed,
                "tts_ms": round((tts - started) * 1000),
                "stt_ms": round((perf_counter() - tts) * 1000),
            },
            ensure_ascii=False,
        ),
        flush=True,
    )
    assert transcribed["text"]
    assert transcribed["language"] == (voice[:2] if lang == "auto" else lang)
    if pos == 0:
        assert "morgen" in transcribed["text"] or "heute" in transcribed["text"]
    if pos == 1:
        assert "morning" in transcribed["text"] or "monday" in transcribed["text"]
