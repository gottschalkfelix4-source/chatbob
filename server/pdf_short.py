"""Ephemeral display of user-supplied, password-protected PDFs. No library import."""

import asyncio
import os
import re
import subprocess
import sys
import threading
import time
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import HTTPException, Request
from fastapi.responses import Response
from starlette.concurrency import run_in_threadpool

from .db import check, db, digest
from .fileguard import inspect
from .policy import current

LIMIT = 12 * 1024**2
REJECTED = "Kurzansicht nicht möglich · PDF und vorhandenes Passwort prüfen"
_slots = threading.BoundedSemaphore(2)
_lock = threading.Lock()
_recent: dict[str, list[float]] = {}


def permit(p):
    p.need("upload")
    p.need("office")
    check(p.scope is None, "Nur in der angemeldeten Anwendung")


def origin(req: Request):
    base = os.environ.get("CHATBOB_ORIGIN", str(req.base_url)).rstrip("/")
    url = urlsplit(base)
    check(
        not req.url.query
        and req.headers.getlist("origin") == [base]
        and req.headers.get("sec-fetch-site", "same-origin") == "same-origin"
        and (
            url.scheme == "https"
            or (
                url.scheme == "http"
                and url.hostname in ("localhost", "::1", "127.0.0.1")
                and req.client
                and req.client.host in ("127.0.0.1", "::1")
            )
        ),
        "Kurzansicht erfordert HTTPS oder einen lokalen Browser",
    )


def reserve(user):
    stamp = time.monotonic()
    key = digest(user)
    with _lock:
        for old in [k for k, v in _recent.items() if stamp - v[-1] >= 60]:
            del _recent[old]
        attempts = [t for t in _recent.get(key, []) if stamp - t < 60]
        check(len(attempts) < 6, "Kurzansicht · bitte eine Minute warten", 429)
        _recent[key] = [*attempts, stamp]


def raster(envelope):
    n = int.from_bytes(envelope[:2], "big")
    start = int.from_bytes(envelope[2:4], "big")
    check(0 < n <= 512 and 1 <= start <= 400 and 0 < len(envelope) - 4 - n <= LIMIT, REJECTED, 422)
    check(b"\0" not in envelope[4 : 4 + n], REJECTED, 422)
    raw = bytes(envelope[4 + n :])
    inspect(raw, "pdf")
    check(re.search(rb"/Encrypt\b", raw), "Nur für geschützte PDFs", 422)
    # No shell or user arguments. The one process receives an envelope on
    # stdin and emits only JPEGs and page indices. No inherited app secrets.
    script = Path(__file__).with_name("pdf_short_worker.py")
    try:
        job = subprocess.run(
            [sys.executable, "-I", "-B", str(script)],
            check=False,
            input=bytes(envelope),
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=12,
            cwd=script.parent,
            env={k: os.environ[k] for k in ("SYSTEMROOT", "WINDIR", "SYSTEMDRIVE") if k in os.environ},
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except (OSError, subprocess.SubprocessError):
        raise HTTPException(503, "Kurzansicht nicht verfügbar oder Zeitlimit erreicht") from None
    check(job.returncode != 11, "Startseite prüfen · höchstens 400 Seiten", 422)
    check(job.returncode != 12 and len(job.stdout) < 9 * 1024**2, "Seiten zu groß für die Kurzansicht", 413)
    check(job.returncode == 0 and job.stdout, REJECTED, 422)
    return job.stdout


async def short_preview(req: Request, p):
    permit(p)
    origin(req)
    check(req.headers.getlist("x-chatbob-owner") == [p.id], "Konto gewechselt", 409)
    check(req.headers.get("content-type") == "application/octet-stream", "PDF-Anfrage prüfen", 415)
    check(not req.headers.get("content-encoding"), "PDF-Anfrage prüfen", 415)
    check(int(req.headers.get("content-length", "0")) <= LIMIT + 516, "Kurzansicht bis 12 MiB", 413)
    reserve(p.id)
    check(_slots.acquire(blocking=False), "Kurzansicht ausgelastet · erneut versuchen", 429)
    envelope = bytearray()
    try:
        try:
            async with asyncio.timeout(25):
                async for chunk in req.stream():
                    check(len(envelope) + len(chunk) <= LIMIT + 516, "Kurzansicht bis 12 MiB", 413)
                    envelope.extend(chunk)
        except TimeoutError:
            raise HTTPException(408, "Zeitlimit der Kurzansicht erreicht") from None
        with db() as c:
            permit(current(c, p.session))
        output = await run_in_threadpool(raster, envelope)
        with db() as c:
            permit(current(c, p.session))
        return Response(output, media_type="application/json")
    finally:
        envelope[:516] = bytes(min(516, len(envelope)))
        envelope.clear()
        _slots.release()
