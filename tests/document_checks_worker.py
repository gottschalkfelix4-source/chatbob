"""Isolated OCR hook for local acceptance tests with synthetic PNGs only."""

import subprocess

from fastapi import HTTPException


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
                "chatbob-office:local",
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
