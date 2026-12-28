"""Build-time downloads only. Hash mismatches fail closed."""
from pathlib import Path
from hashlib import sha256
from io import BytesIO
from time import sleep
from urllib.request import urlopen
from zipfile import ZipFile

BASE = "https://alphacephei.com/vosk/models/"
PACKS = {
    "de": "b7e53c90b1f0a38456f4cd62b366ecd58803cd97cd42b06438e2c131713d5e43",
    "en-us": "30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498",
}


def fetch(lang, expected):
    pack = f"vosk-model-small-{lang}-0.15"
    for attempt in range(3):
        try:
            with urlopen(f"{BASE}{pack}.zip", timeout=120) as source:
                data = source.read(50 * 1024 * 1024)
            if sha256(data).hexdigest() != expected:
                raise RuntimeError(f"Incorrect SHA-256 for {pack}")
            break
        except OSError:
            if attempt == 2:
                raise
            sleep(1 + attempt)
    dest = Path("/models")
    with ZipFile(BytesIO(data)) as archive:
        archive.extractall(dest)
    (dest / pack).rename(dest / lang)


if __name__ == "__main__":
    for language, checksum in PACKS.items():
        fetch(language, checksum)
