"""Run using stdin inside the optional Whisper container. Synthetic loopback only."""

import wave
from io import BytesIO
from time import perf_counter

import requests

URL = "http://127.0.0.1:8189/v1"
MODEL = "whisper-small"


def recognize(audio, language="de", model=MODEL):
    return requests.post(
        URL + "/audio/transcriptions",
        data={"model": model, "language": language},
        files={"file": ("sample.wav", audio, "audio/wav")},
        timeout=125,
    )


def silence(seconds):
    data = BytesIO()
    with wave.open(data, "wb") as stream:
        stream.setparams((1, 2, 16000, 0, "NONE", "NONE"))
        stream.writeframes(bytes(seconds * 32000))
    return data.getvalue()


def run():
    assert __debug__
    catalog = requests.get(URL + "/models", timeout=10).json()
    assert {row["kind"]: row["id"] for row in catalog["data"]} == {"stt": MODEL, "tts": "espeak-ng"}
    quiet = silence(1)
    assert recognize(quiet).json() == {"text": "", "language": "de", "duration": 1.0}
    assert recognize(quiet, "auto").json()["text"] == ""
    assert recognize(quiet, "fr").status_code == 422
    assert recognize(quiet, model="vosk-small").status_code == 422
    assert recognize(quiet, model="unspecified").status_code == 422
    assert recognize(b"not wav").status_code == 422
    assert recognize(quiet[:90]).status_code == 422
    assert recognize(silence(241)).status_code == 422
    print("Catalog, silence, invalid inputs and recording duration checked.", flush=True)
    for voice, language, phrase, words in (
        ("de", "de", "Heute ist ein schöner Tag.", ("heute", "tag")),
        ("en-us", "en", "Today is a beautiful day.", ("today", "day")),
        ("de", "de", "Erinnere mich am nächsten Werktag um neun Uhr an die Kostenkontrolle.", ("9", "uhr")),
        ("en-us", "auto", "Today is a beautiful day.", ("today", "day")),
    ):
        res = requests.post(
            URL + "/audio/speech", json={"model": "espeak-ng", "voice": voice, "input": phrase}, timeout=20
        )
        res.raise_for_status()
        assert res.content.startswith(b"RIFF")
        start = perf_counter()
        reply = recognize(res.content, language)
        reply.raise_for_status()
        body = reply.json()
        print(language, body, round(perf_counter() - start, 3), flush=True)
        assert body["language"] == voice[:2] and all(word in body["text"].lower() for word in words)
        assert 0 < body["duration"] < 15


if __name__ == "__main__":
    run()
