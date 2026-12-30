"""CPU transcription with whisper.cpp. Input and output never leave the pipes."""

import audioop
import json
import subprocess
import wave
from io import BytesIO
from pathlib import Path

from fastapi import HTTPException

CLI = "/usr/local/bin/whisper-cli"
WEIGHTS = "/models/whisper.bin"


def ready():
    if Path(WEIGHTS).stat().st_size != 190085487:
        raise RuntimeError("Whisper model unavailable")
    subprocess.run(
        [CLI, "--version"],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        timeout=5,
        check=True,
    )


def recognize(pcm, language):
    if language not in {"auto", "de", "en"}:
        raise HTTPException(422, "Unsupported input language")
    # The caller already checked the WAV and converted it to mono 16 kHz.
    seconds = len(pcm) / 32000
    empty = {"language": language, "duration": seconds, "text": ""}
    if seconds < 0.2 or audioop.rms(pcm, 2) < 32 or audioop.max(pcm, 2) < 160:
        return empty
    clean = BytesIO()
    with wave.open(clean, "wb") as stream:
        stream.setparams((1, 2, 16000, 0, "NONE", "NONE"))
        stream.writeframes(pcm)
    # 50 encoder frames per second plus padding, rounded up to 64.
    # Longer recordings use the native sliding window.
    frames = ((len(pcm) // 640 + 96 + 63) // 64) * 64
    window = ["-ac", str(frames), "-nt"] if frames < 1500 else []
    command = [
        CLI,
        "-t",
        "3",
        "--no-gpu",
        "-l",
        language,
        "-m",
        WEIGHTS,
        *window,
        "-bs",
        "3",
        "-bo",
        "3",
        "-nf",
        "-sns",
        "-np",
        "-oj",
        "-of",
        "-",
        "-f",
        "-",
    ]
    try:
        job = subprocess.run(
            command,
            input=clean.getvalue(),
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=115,
            check=True,
        )
        if len(job.stdout) > 2_000_000:
            raise ValueError()
        data = json.loads(job.stdout)
        actual = data["result"]["language"]
        if actual not in {"de", "en"} or (language != "auto" and actual != language):
            return empty
        text = " ".join(s["text"].strip() for s in data["transcription"]).strip()
        if len(text) > 100_000:
            raise ValueError()
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError, AttributeError):
        raise HTTPException(503, "Transcription unavailable") from None
    return {"text": text, "language": actual, "duration": seconds}
