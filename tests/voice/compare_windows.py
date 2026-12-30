"""Opt-in comparison of two local recognizers using the same synthetic PCM recordings."""

import argparse
import base64
import json
import re
import subprocess
from math import ceil
from pathlib import Path
from statistics import median

PHRASES = [
    "Erhöhe nur den Speicherpreis um zehn Prozent. Lass alle Formeln stehen.",
    (
        "Warum sind das 60 Euro mehr? Erkläre mir in einem Satz, wie die Menge und der alte und neue "
        "Einzelpreis für Speicher zusammenhängen."
    ),
    "Hebe Werte über sechshundertfünfundzwanzig Euro grün hervor.",
    "Erinnere mich am nächsten Werktag um neun Uhr an die Kostenkontrolle.",
    "Heute ist ein schöner Tag.",
    "Mia prüft am Freitag um acht Uhr den Bericht für 150 Euro.",
    "Servus, wie geht es euch in München?",
    "Der Server für die IT kostet 300 Euro.",
    "Prüfe jeden Freitag um neun Uhr die markierte Zelle.",
]
NUMBERS = {
    "8": "acht",
    "9": "neun",
    "10": "zehn",
    "60": "sechzig",
    "150": "einhundertfünfzig",
    "300": "dreihundert",
    "625": "sechshundertfünfundzwanzig",
}
# Use the common runtime in the extended image with either backend selected.
# No ports, data volumes, audio devices or access to the application.
PROBE = """
import asyncio, base64, json, sys, time
from speech import app, lifespan, transcribe, STT_MODEL
async def run():
    async with lifespan(app):
        for line in sys.stdin.buffer:
            wav = base64.b64decode(line.strip(), validate=True)
            now = time.perf_counter()
            result = transcribe(wav, 'de')
            elapsed = round(1000 * (time.perf_counter() - now), 1)
            print(json.dumps(dict(model=STT_MODEL, text=result["text"], ms=elapsed)), flush=True)
asyncio.run(run())
"""


def normalized(text):
    text = text.casefold().replace("%", " prozent ").replace("€", " euro ")
    words = re.findall(r"\d+|[a-zäöü]+", text)
    return "".join(NUMBERS.get(w, w) for w in words)


def synthesize(voice, text):
    sound = subprocess.check_output(
        [
            "pwsh.exe",
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-File",
            str(Path(__file__).with_name("windows_sample.ps1")),
            "-Voice",
            voice,
        ],
        input=text.encode("utf-8"),
        timeout=30,
    ).strip()
    if not base64.b64decode(sound, validate=True).startswith(b"RIFF"):
        raise ValueError("Invalid synthetic WAV")
    return sound


def recognize(image, audio, whisper):
    command = [
        "docker",
        "run",
        "--rm",
        "--pull=never",
        "--network=none",
        "--read-only",
        "--no-healthcheck",
        "--memory=2200m",
        "--cpus=3",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--pids-limit=96",
        "-e",
        "CHATBOB_WHISPER=" + str(int(whisper)),
        "-i",
        image,
        "python",
        "-c",
        PROBE,
    ]
    outputs = subprocess.check_output(command, input=b"\n".join(audio), timeout=600)
    return [json.loads(row) for row in outputs.splitlines()]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image", default="chatbob-vorschau-whisper:local")
    parser.add_argument("--voice", action="append", help="Name of an installed German Windows voice")
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    if not re.fullmatch(r"[a-z0-9][a-z0-9_.-]*-whisper:local", args.image):
        parser.error("Use a local Compose image ending in -whisper:local")
    voices = args.voice or ["Microsoft Hedda Desktop"]
    rows = [{"voice": voice, "input": phrase} for phrase in PHRASES for voice in voices]
    print(f"Generating {len(rows)} synthetic recordings in memory", flush=True)
    audio = [synthesize(row["voice"], row["input"]) for row in rows]
    metrics = {}
    for model in ("vosk-small", "whisper-small"):
        print("Measuring", model, flush=True)
        results = recognize(args.image, audio, model == "whisper-small")
        for row, result in zip(rows, results, strict=True):
            if result["model"] != model:
                raise ValueError("Unexpected recognition service")
            row[model] = {
                "text": result["text"],
                "ms": result["ms"],
                "match": normalized(row["input"]) == normalized(result["text"]),
            }
        times = sorted(row[model]["ms"] for row in rows)
        metrics[model] = {
            "n": len(rows),
            "normalizedMatches": sum(row[model]["match"] for row in rows),
            "medianMs": round(median(times), 1),
            "p95Ms": times[ceil(0.95 * len(times)) - 1],
        }
    print(json.dumps(metrics, ensure_ascii=False))
    if args.report:
        with args.report.open("x", encoding="utf-8", newline="\n") as out:
            json.dump(
                {"language": "de", "metrics": metrics, "samples": rows}, out, ensure_ascii=False, indent=2
            )
            out.write("\n")


if __name__ == "__main__":
    main()
