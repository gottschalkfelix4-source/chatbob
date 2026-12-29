"""No external access. All credentials and documents are synthetic and local."""

from base64 import b64decode
from io import BytesIO

import pytest
from PIL import Image
from pypdf import PdfReader, PdfWriter

from server import documents, network, pdf_short
from server.db import db, now
from server.office import new_doc
from server.policy import current, grant, make, resource

from .document_checks_fixtures import locked_pdf, mixed_pdf
from .helpers import account, ok, start
from .intake_samples import odf
from .test_documents import get

PATH = "/api/files/protected-preview"
KNOWN = b"synthetic-local-test"
ORIGIN = "https://testserver"


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    async def blocked(*_a, **_k):
        pytest.fail("No network calls for file intake")

    monkeypatch.setattr(network, "resolve", blocked)
    monkeypatch.delenv("CHATBOB_ORIGIN", raising=False)
    monkeypatch.setattr(pdf_short, "_recent", {})


def files():
    with db() as c:
        return c.all("SELECT id FROM resources WHERE kind='file'")


def request(a, raw, first=1, token=KNOWN, **headers):
    uid = ok(a.get("/api/boot"))["user"]["id"]
    envelope = len(token).to_bytes(2, "big") + first.to_bytes(2, "big") + token + raw
    return a.post(
        ORIGIN + PATH,
        content=envelope,
        headers={
            "Origin": ORIGIN,
            "X-Chatbob-Owner": uid,
            "Content-Type": "application/octet-stream",
            **headers,
        },
    )


def test_password_is_supplied_explicitly_and_never_used_for_import(monkeypatch, tmp_path, caplog):
    a = start()
    raw = locked_pdf()

    def no_default(*_a, **_k):
        pytest.fail("Importing must not try to open an encrypted PDF")

    monkeypatch.setattr(PdfReader, "_handle_encryption", no_default)
    before = files()
    ordinary = a.post("/api/files", files={"file": ("Lokal.pdf", raw)})
    assert ordinary.status_code == 422 and "PDF geschützt" in ordinary.text
    result = request(a, raw, first=2)
    assert result.headers["cache-control"] == "no-store"
    assert KNOWN not in result.content
    payload = ok(result)
    assert set(payload) == {"pages", "count", "start"}
    assert payload["start"] == 2 and payload["count"] == 3 and len(payload["pages"]) == 2
    for encoded in payload["pages"]:
        image = Image.open(BytesIO(b64decode(encoded)))
        assert image.format == "JPEG" and max(image.size) <= 1601
    assert files() == before
    assert KNOWN.decode() not in caplog.text
    for path in tmp_path.rglob("*"):
        if path.is_file():
            assert KNOWN not in path.read_bytes()
            assert raw not in path.read_bytes()


def test_no_worker_without_password_origin_account_and_format(monkeypatch):
    a = start()
    raw = locked_pdf()

    def no_worker(*_a, **_k):
        pytest.fail("Bad input must be rejected before the renderer")

    monkeypatch.setattr(pdf_short.subprocess, "run", no_worker)
    assert request(a, raw, Origin="https://other.invalid").status_code == 403
    assert request(a, raw, **{"X-Chatbob-Owner": "other"}).status_code == 409
    assert request(a, raw, **{"Content-Type": "application/json"}).status_code == 415
    assert a.post(PATH, content=b"empty", headers={"Origin": "http://testserver"}).status_code == 403
    assert request(a, raw, token=b"").status_code == 422
    assert request(a, raw, token=b"\0").status_code == 422
    assert request(a, raw, first=0).status_code == 422
    assert request(a, mixed_pdf()).status_code == 422
    assert request(a, raw[:-10]).status_code == 422
    assert request(a, raw, first=401).status_code == 422
    assert request(a, raw).status_code == 429
    assert files() == []


def test_preview_rechecks_session_and_never_forwards_a_late_result(monkeypatch):
    a = start()

    def sign_out(_envelope):
        with db(True) as c:
            c.run("DELETE FROM sessions")
        return b'{"pages":["SENSITIVE_RESULT"]}'

    monkeypatch.setattr(pdf_short, "raster", sign_out)
    result = request(a, locked_pdf())
    assert result.status_code == 401 and "SENSITIVE_RESULT" not in result.text
    assert files() == []


def test_preview_shows_only_six_pages_per_explicit_request_and_no_inherited_secrets(monkeypatch):
    a = start()
    writer = PdfWriter()
    for _ in range(9):
        writer.add_blank_page(width=100, height=100)
    writer.encrypt(KNOWN.decode())
    raw = BytesIO()
    writer.write(raw)
    run = pdf_short.subprocess.run
    launches = []

    def checked(cmd, **options):
        assert KNOWN.decode() not in str(cmd)
        assert "CHATBOB_DATA" not in options["env"] and "CHATBOB_SETUP_CODE" not in options["env"]
        assert not options.get("shell") and options["timeout"] == 12
        launches.append(1)
        return run(cmd, **options)

    monkeypatch.setattr(pdf_short.subprocess, "run", checked)
    first = ok(request(a, raw.getvalue()))
    assert first["count"] == 9 and len(first["pages"]) == 6 and len(launches) == 1
    tail = ok(request(a, raw.getvalue(), first=7))
    assert tail["start"] == 7 and len(tail["pages"]) == 3 and len(launches) == 2
    assert files() == []


@pytest.mark.parametrize(
    ("name", "raw"),
    [
        ("Alt.odt", odf(kind="spreadsheet")),
        ("Alt.ods", odf(kind="spreadsheet", body="text")),
        ("Alt.odp", odf(kind="presentation", manifest="text/plain")),
        ("Alt.odt", odf(hazard="<office:applet/>")),
        ("Alt.odt", odf(hazard="<office:object-ole/>")),
    ],
)
def test_odf_type_and_inactive_components_blocked_before_import(name, raw):
    a = start()
    assert a.post("/api/files", files={"file": (name, raw)}).status_code == 422
    assert files() == []


def prepared(a, **fields):
    value = odf()
    obj = ok(a.post("/api/files", files={"file": ("Brief.odt", value)}, data=fields))
    return obj, "/api/files/" + obj["id"] + "/convert"


def test_explicit_import_enforces_source_rights_and_keeps_scope(monkeypatch):
    a = start()
    uid, b = account(a)
    original, url = prepared(a, local="true")

    def share(*actions):
        with db(True) as c:
            grant(c, resource(c, original["id"]), "user", uid, list(actions))

    calls = []

    def convert(raw, ext):
        assert raw == odf_bytes and ext == "odt"
        calls.append(ext)
        return new_doc("Abnahme", "Prüfnummer Nord 1749")

    odf_bytes = get(a, original)
    for fmt in ("txt", "pdf"):
        assert a.get(url.replace("/convert", "/download"), params={"format": fmt}).status_code == 422
    monkeypatch.setattr(documents, "bridge", convert)
    assert original["meta"]["readonly"] and not original["meta"]["searchable"]
    body = {"rev": 1, "project": None}
    assert b.post(url, json=body).status_code == 404
    share("use")
    assert b.post(url, json=body).status_code == 404
    share("download")
    assert b.post(url, json=body).status_code == 404
    share("use", "download")
    assert b.post(url).status_code == 428
    assert b.post(url, json={**body, "rev": 2}).status_code == 409
    assert b.post(url, json={**body, "project": "elsewhere"}).status_code == 409
    assert b.post(url, json={**body, "local": False}).status_code == 422
    assert not calls
    copy = ok(b.post(url, json=body))
    assert calls == ["odt"]
    assert copy["id"] != original["id"] and copy["local"] and copy["owner"] == uid
    assert copy["meta"]["conversion"] == {"from": "odt", "rev": 1}
    assert copy["meta"]["searchable"] and copy["meta"]["origin"] == "conversion"
    assert get(a, original) == odf_bytes
    assert a.get("/api/files/" + copy["id"] + "/view").status_code == 404

    def revoke(raw, ext):
        share("use")
        return convert(raw, ext)

    monkeypatch.setattr(documents, "bridge", revoke)
    assert b.post(url, json=body).status_code == 404
    assert len(files()) == 2


def test_temporary_import_expires_with_original_and_permissions_are_rechecked(monkeypatch):
    a = start()
    original, url = prepared(a, temporary="true")
    expires = now() + 60000
    with db(True) as c:
        c.run("UPDATE resources SET expires=? WHERE id=?", expires, original["id"])
    body = {"rev": 1, "project": None}
    converted = new_doc("Abnahme", "Prüfung")
    monkeypatch.setattr(documents, "bridge", lambda *_: converted)
    copy = ok(a.post(url, json=body))
    assert copy["expires"] == expires

    def changed(*_):
        with db(True) as c:
            c.run("UPDATE resources SET local=1 WHERE id=?", original["id"])
        return converted

    monkeypatch.setattr(documents, "bridge", changed)
    assert a.post(url, json=body).status_code == 409
    assert len(files()) == 2


def test_import_must_stay_in_same_writable_project(monkeypatch):
    a = start()
    uid, b = account(a)
    with db(True) as c:
        owner = current(c, c.one("SELECT id FROM sessions ORDER BY created LIMIT 1")["id"])
        project = make(c, owner, "project", "Projekt", local=True)
        grant(c, project, "user", uid, ["view", "use", "download"])
    original, url = prepared(a, project=project["id"])
    body = {"rev": 1, "project": project["id"]}
    monkeypatch.setattr(documents, "bridge", lambda *_: new_doc("Abnahme", "Freigabe"))
    assert b.post(url, json=body).status_code == 404
    with db(True) as c:
        grant(c, project, "user", uid, ["edit", "use", "download"])
    assert b.post(url, json={**body, "project": None}).status_code == 409
    copy = ok(b.post(url, json=body))
    assert copy["project"] == project["id"] and copy["local"]
    assert copy["rev"] == 1 and copy["id"] != original["id"]


def test_failed_conversion_keeps_original_and_never_creates_a_broken_copy(monkeypatch):
    a = start()
    original, url = prepared(a)
    data = get(a, original)
    monkeypatch.setattr(documents, "bridge", lambda *_: b"not an Office document")
    assert a.post(url, json={"rev": 1, "project": None}).status_code == 422
    assert get(a, original) == data and len(files()) == 1
