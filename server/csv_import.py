"""Transient CSV preview. No file, index, temporary task or provider request is created."""

import json
from typing import Annotated

from fastapi import APIRouter, Form, HTTPException, UploadFile

from .auth import User
from .csv_summary import CsvSelection, run
from .db import check, db
from .fileguard import filename, inspect
from .policy import current
from .sheets import csv_content

router = APIRouter(prefix="/api")


@router.post("/csv/preview")
def preview(p: User, file: UploadFile, options: Annotated[str, Form(max_length=18000)] = "{}"):
    p.need("upload")
    ext = filename(file.filename)
    check(ext in ("csv", "tsv"), "CSV oder TSV wählen", 422)
    raw = file.file.read(4 * 1024 * 1024 + 1)
    inspect(raw, ext)
    try:
        opts = json.loads(options)
    except (ValueError, TypeError, RecursionError):
        raise HTTPException(422, "Ungültige Importoptionen") from None
    data = csv_content(raw, ext, opts, preview=True)
    with db() as c:
        current(c, p.session).need("upload")
    return data


@router.post("/files/{oid}/csv/summary")
def summary(oid: str, body: CsvSelection, p: User):
    return run(p, oid, body)
