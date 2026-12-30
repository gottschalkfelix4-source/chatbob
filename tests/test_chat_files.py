"""Chat file contracts with a local provider double and real Office codecs."""

import threading

import pytest
from fastapi import HTTPException

from server import chat, chat_files, documents, office_generation
from server.db import db
from server.protocols import Chunk

from .helpers import account, ok, provider, start
from .test_chat import finish, question


@pytest.mark.parametrize(
    ("text", "ext"),
    [
        ("Erstelle mir eine Excel-Datei mit den Kosten", "xlsx"),
        ("Erstell dazu eine Worddatei", "docx"),
        ("Bitte eine Präsentation über Natur", "pptx"),
        ("Mach daraus ein Dokument", "docx"),
        ("Schreib mir ein PDF", "pdf"),
        ("Export this spreadsheet as a PDF", "pdf"),
        ("Wandle dieses PDF in ein Word-Dokument um", "docx"),
        ("Bitte als .xlsx", "xlsx"),
        ("Erstelle keine Excel-Tabelle", None),
        ("Kannst du mir erklären, wie man ein PDF erstellt?", None),
        ("Wie erstelle ich eine Excel-Tabelle?", None),
        ("Bitte fasse diese PDF zusammen", None),
        ("Schreibe Python-Code zum Erstellen einer Excel-Datei", None),
        ("How to create a Word document", None),
        ("Erstelle eine Website", None),
        ("Beispiel\n> Erstelle eine Präsentation", None),
        ("Wie groß ist die Datei?", None),
    ],
)
def test_intent(text, ext):
    assert chat_files.requested_file(text) == ext


def test_fill_approved_template_coordinates_only():
    from server.formats import render

    _, data = office_generation.build("xlsx", "# Kundenliste", "Erstelle eine Excel Kundenvorlage")
    parsed = render(data, "xlsx")
    table = chat_files.blank_table(parsed)
    assert table == {"sheet": "Kontakte", "start": 4, "end": 33, "columns": 8}
    row = ["0042", "Beispiel", "Ada", None, None, None, "Aktiv", None]
    changes = chat_files.fill_operations(table, [row] * 10)
    assert changes[0] == {"target": "Kontakte!A4", "before": None, "value": "0042"}
    assert changes[-1]["target"] == "Kontakte!G13"
    for bad in ([row] * 31, [row[:-1]], [["=1+1", *row[1:]]], [[True, *row[1:]]]):
        with pytest.raises(HTTPException):
            chat_files.fill_operations(table, bad)
    parsed["sheets"][0]["cells"]["A4"]["raw"] = "occupied"
    assert chat_files.blank_table(parsed) is None


@pytest.fixture
def model(monkeypatch):
    phases = []
    write = chat.write_part

    def track(*args, **kwargs):
        phases.append(kwargs.get("phase"))
        write(*args, **kwargs)

    monkeypatch.setattr(chat, "write_part", track)

    async def stream(cfg, key, mid, messages, settings, guard, stream):
        guard()
        yield Chunk("# Einkauf\n\n## Material\n\n| Artikel | Menge |\n| --- | ---: |\n| Papier | 12 |")
        yield Chunk(
            "\n",
            {"prompt_tokens": 40, "completion_tokens": 25},
            "length" if "abbrechen" in messages[-1]["content"] else "stop",
        )

    monkeypatch.setattr(chat, "stream_response", stream)
    return phases


@pytest.mark.parametrize(
    ("ext", "kind"), [("docx", "document"), ("xlsx", "sheet"), ("pptx", "slides"), ("pdf", "pdf")]
)
def test_real_file_and_preview(model, ext, kind):
    with start() as a:
        _, m = provider(a, "http://127.0.0.1:18581")
        q = question(m, "Erstelle eine Datei als " + ext, local=True, temporary=True)
        assert ok(a.post("/api/plan", json=q))["generate"] == ext
        d = ok(a.post("/api/send", json=q))
        r = finish(a, d, 15)[0]
        assert r["state"] == "done", r["meta"].get("error")
        assert r["text"] == "Datei erstellt."
        f = r["meta"]["generated"]
        assert f["rev"] == 1 and f["type"] == kind and f["name"].endswith("." + ext)
        assert {"view", "download"}.issubset(f["actions"])
        url = "/api/files/" + f["id"]
        view = ok(a.get(url + "/view?rev=1"))
        assert view["view"]["type"] == kind and view["file"]["local"]
        raw = a.get(url + "/download?rev=1")
        assert raw.status_code == 200 and raw.content.startswith(b"%PDF" if ext == "pdf" else b"PK")
        if ext == "pdf":
            assert a.get(url + "/preview?scale=0.55").content.startswith(b"\x89PNG")
        assert "compose" in model and model[-2:] == ["build", "preview"]
        assert "phase" not in r["meta"]
        assert ok(a.post("/api/send", json=q))["answers"] == d["answers"]
        with db() as c:
            assert c.one("select count(*) n from resources where kind='file'")["n"] == 1
            assert (
                view["file"]["expires"]
                == c.one("select expires from resources where id=?", d["chat"])["expires"]
            )
        _, b = account(a)
        assert b.get(url + "/download").status_code in (403, 404)
        with db(True) as c:
            assert c.one("select text from messages where id=?", r["id"])["text"] == "Datei erstellt."
            c.run("update resources set deleted=1 where id=?", f["id"])
        assert finish(a, d)[0]["meta"]["generated"] == {"blocked": True}
        assert finish(a, d)[0]["text"] == "Datei nicht verfügbar."


def test_generated_status_is_history_not_an_edit_response(model, monkeypatch):
    with start() as api:
        _, mid = provider(api, "http://127.0.0.1:18581")
        request = question(mid, "Erstelle eine Excel-Datei mit den Spalten Artikel und Menge.")
        initial = finish(api, ok(api.post("/api/send", json=request)), 15)[0]
        assert initial["text"] == "Datei erstellt."
        sheet = initial["meta"]["generated"]
        seen = []

        async def edit(cfg, key, model, messages, settings, guard, stream):
            guard()
            seen.extend(messages)
            yield Chunk('{"theme":"blue"}', finish="stop")

        monkeypatch.setattr(chat, "stream_response", edit)
        change = question(
            mid,
            "Mach die Formatierung schön.",
            chat=initial["chat"],
            parent=initial["id"],
            edit=True,
            files=[{"id": sheet["id"], "rev": sheet["rev"]}],
        )
        response = finish(api, ok(api.post("/api/send", json=change)), 15)[0]
        assert response["meta"].get("proposal")
        history = [item["content"] for item in seen if item["role"] == "assistant"]
        assert len(history) == 1 and "Earlier file operation status" in history[0]
        assert "Papier" not in str(seen) and "Datei erstellt." in history[0]
        assert seen[-1]["content"].endswith(change["text"])
        assert ok(api.get("/api/files/" + sheet["id"] + "/view?rev=1"))["file"]["rev"] == 1


def test_quota_and_truncation_leave_no_partial_file(model, monkeypatch):
    def reject(*args):
        raise HTTPException(413, "Speicherlimit erreicht")

    monkeypatch.setattr(documents, "file_budget", reject)
    with start() as a:
        _, m = provider(a, "http://127.0.0.1:18581")
        for suffix, error in [("abbrechen", "Ausgabelimit"), ("ausgeben", "Speicherlimit")]:
            q = question(m, "Erstelle ein PDF " + suffix)
            r = finish(a, ok(a.post("/api/send", json=q)))[0]
            assert error in r["meta"]["error"] and r["state"] == "interrupted"
            assert "generated" not in r["meta"]
        with db() as c:
            assert not c.one("select 1 from resources where kind='file'")


def test_stop_during_build(model, monkeypatch):
    entered, release = threading.Event(), threading.Event()
    real = office_generation.build

    def blocked(*args):
        entered.set()
        release.wait(5)
        return real(*args)

    monkeypatch.setattr(office_generation, "build", blocked)
    with start() as a:
        _, m = provider(a, "http://127.0.0.1:18581")
        q = question(m, "Erstelle ein PDF")
        d = ok(a.post("/api/send", json=q))
        try:
            assert entered.wait(4)
            ok(a.post("/api/messages/" + d["answers"][0] + "/stop"))
        finally:
            release.set()
        assert finish(a, d)[0]["state"] == "stopped"
    with db() as c:
        assert not c.one("select 1 from resources where kind='file'")
