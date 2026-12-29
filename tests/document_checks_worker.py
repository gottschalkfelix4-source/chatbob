"""Isolated OCR hook for local acceptance tests with synthetic PNGs only."""

import os
import re
import subprocess

from fastapi import HTTPException


def office_image(default: str = "chatbob-office:local") -> str:
    """Use only a local, explicitly tagged Chatbob test image, never a remote registry."""
    image = os.environ.get("TEST_CHATBOB_OFFICE_IMAGE", default)
    if not re.fullmatch(r"chatbob-office:[A-Za-z0-9][A-Za-z0-9_.-]{0,80}", image):
        raise ValueError("Invalid local Chatbob Office test image")
    return image


def _isolated(data: bytes, script: str) -> bytes:
    """Start an ephemeral worker with no network, ports, credentials or mounted files."""
    try:
        job = subprocess.run(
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
                "--pids-limit=64",
                "--cpus=1",
                "--memory=512m",
                "--memory-swap=512m",
                "--user=10001:10001",
                "--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=128m",
                "--no-healthcheck",
                "--entrypoint=python",
                office_image(),
                "-I",
                "-c",
                script,
            ],
            input=data,
            check=True,
            capture_output=True,
            timeout=65,
        )
    except (OSError, subprocess.SubprocessError) as error:
        raise HTTPException(503, "Lokaler Office-Testworker nicht verfügbar") from error
    return job.stdout


def ocr_bridge(data: bytes, ext: str) -> bytes:
    if ext != "png" or not data.startswith(b"\x89PNG\r\n\x1a\n"):
        raise HTTPException(422, "Testworker akzeptiert ausschließlich PNG")
    return _isolated(
        data,
        "import runpy,sys; convert=runpy.run_path('/worker.py')['convert']; "
        "sys.stdout.buffer.write(convert('png',sys.stdin.buffer.read()))",
    )
