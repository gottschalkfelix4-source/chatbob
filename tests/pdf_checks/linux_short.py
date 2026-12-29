"""Run only the raster helper in a disposable, offline Linux runtime."""

import json
import os
import re
import subprocess
from base64 import b64decode
from hashlib import sha256
from io import BytesIO
from pathlib import Path

from PIL import Image

from ..document_checks_fixtures import locked_pdf


def check():
    image = os.environ.get("CHATBOB_PDF_CHECK_IMAGE", "chatbob-web:local")
    tag = subprocess.check_output(
        ["docker", "image", "inspect", "--format", "{{.Id}}", "--", image], text=True
    ).strip()
    assert re.fullmatch(r"sha256:[0-9a-f]{64}", tag)
    source = (Path(__file__).resolve().parents[2] / "server/pdf_short_worker.py").read_text(
        encoding="utf-8"
    )
    supplied = b"synthetic-local-test"
    body = len(supplied).to_bytes(2, "big") + (2).to_bytes(2, "big") + supplied + locked_pdf()
    completed = subprocess.run(
        [
            "docker",
            "run",
            "--pull=never",
            "--rm",
            "-i",
            "--network=none",
            "--read-only",
            "--cap-drop=ALL",
            "--security-opt=no-new-privileges",
            "--pids-limit=32",
            "--cpus=1",
            "--memory=512m",
            "--memory-swap=512m",
            "--user=10001:10001",
            "--no-healthcheck",
            "--entrypoint=python",
            tag,
            "-I",
            "-B",
            "-c",
            "import os; os.environ.clear()\n" + source,
        ],
        input=body,
        capture_output=True,
        check=True,
        timeout=25,
    )
    assert supplied not in completed.stdout and supplied not in completed.stderr
    result = json.loads(completed.stdout)
    assert result["count"] == 3 and result["start"] == 2 and len(result["pages"]) == 2
    for encoded in result["pages"]:
        image = Image.open(BytesIO(b64decode(encoded)))
        assert image.format == "JPEG" and max(image.size) <= 1601
    print(tag, "worker sha256", sha256(source.encode()).hexdigest(), "2 isolated pages")


if __name__ == "__main__":
    check()
