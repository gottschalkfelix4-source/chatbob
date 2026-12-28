"""Generate the optional German speech fixture, exclusively on loopback."""

import json
import wave
from http.client import HTTPConnection
from io import BytesIO
from pathlib import Path


def main():
    directory = Path(__file__).resolve().parents[2] / ".local" / "voice-build"
    directory.mkdir(exist_ok=True, parents=True)
    target = directory / "heute-ist-ein-schoener-tag.wav"
    client = HTTPConnection("127.0.0.1", 18639, timeout=15)
    try:
        phrase = {"model": "espeak-ng", "voice": "de", "input": "Heute ist ein schöner Tag."}
        client.request(
            "POST",
            "/v1/audio/speech",
            body=json.dumps(phrase),
            headers={"Content-Type": "application/json"},
        )
        response = client.getresponse()
        if response.status != 200:
            raise RuntimeError(f"Local speech fixture failed with status {response.status}")
        data = response.read(1024 * 1024)
    finally:
        client.close()
    with wave.open(BytesIO(data), "rb") as wav:
        if not (
            wav.getnchannels() == 1
            and wav.getsampwidth() == 2
            and 1 < wav.getnframes() / wav.getframerate() < 5
            and len(wav.readframes(wav.getnframes())) == 2 * wav.getnframes()
        ):
            raise ValueError("Invalid local test recording")
    if target.exists() and target.read_bytes() != data:
        raise FileExistsError("A different recording already exists at the fixture path.")
    if not target.exists():
        with target.open("xb") as file:
            file.write(data)
    print(target.name, len(data), "bytes")


if __name__ == "__main__":
    main()
