import json

import pytest

from server import documents
from server.db import db
from server.sheets import new_book

from .helpers import ok, start
from .test_review import identity

HEADER = {"Accept": "application/x-ndjson"}


def records(r):
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("application/x-ndjson")
    assert r.headers["cache-control"] == "no-store" and r.headers["x-accel-buffering"] == "no"
    return [json.loads(line) for line in r.iter_lines()]


def test_T03_streamed_and_legacy_uploads_are_interoperable_and_bind_the_owner():
    with start() as api:
        owner = identity(api).id
        data = {"file": ("Kostenprüfung.xlsx", new_book(True))}
        path = "/api/files"
        assert api.post(path, headers={**HEADER, "X-Chatbob-Owner": "other"}, files=data).status_code == 409
        assert ok(api.get("/api/items?kind=file"))["count"] == 0
        steps = records(api.post(path, headers={**HEADER, "X-Chatbob-Owner": owner}, files=data))
        assert [r["phase"] for r in steps] == ["inspect", "extract", "save", "ready"]
        assert all(set(r) == {"phase"} for r in steps[:-1])
        result = steps[-1]["file"]
        assert result["meta"]["searchable"] and result["rev"] == 1 and result["owner"] == owner
        assert api.get(path + "/" + result["id"] + "/download").content == data["file"][1]
        assert ok(api.post(path, files=data))["duplicate"] == result["id"]
        assert ok(api.get("/api/items?kind=file"))["count"] == 2


@pytest.mark.parametrize(
    "filename,raw", [("Leer.txt", b""), ("Kaputt.xlsx", b"NotAZip"), ("Code.exe", b"bad")]
)
def test_bad_files_never_report_success(filename, raw):
    with start() as api:
        steps = records(api.post("/api/files", headers=HEADER, files={"file": (filename, raw)}))
        assert [r["phase"] for r in steps] == ["inspect", "failed"]
        assert steps[-1]["detail"] and steps[-1]["status"] in (400, 413, 415, 422)
        assert not ok(api.get("/api/items?kind=file"))["count"]


def test_T06_session_checked_again_before_persistence(monkeypatch):
    with start() as api:
        user = identity(api)
        parse = documents.render_inspected

        def revoke(*args):
            parsed = parse(*args)
            with db(True) as c:
                c.run("DELETE FROM sessions WHERE id=?", user.session)
            return parsed

        monkeypatch.setattr(documents, "render_inspected", revoke)
        steps = records(api.post("/api/files", headers=HEADER, files={"file": ("Plan.txt", b"Sicher")}))
        assert [r["phase"] for r in steps] == ["inspect", "extract", "save", "failed"]
        assert steps[-1]["status"] in (401, 403)
        with db() as c:
            assert not c.one("SELECT 1 FROM resources WHERE kind='file'")


def test_internal_parser_error_is_sanitized(monkeypatch):
    with start() as api:

        def broken(*args):
            raise RuntimeError("internal-library-path-or-user-text")

        monkeypatch.setattr(documents, "render_inspected", broken)
        steps = records(api.post("/api/files", headers=HEADER, files={"file": ("Test.txt", b"Private")}))
        assert [r["phase"] for r in steps] == ["inspect", "extract", "failed"]
        assert steps[-1]["status"] == 500 and "internal-library" not in str(steps)
        assert not ok(api.get("/api/items?kind=file"))["count"]
