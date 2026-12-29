"""Atomic, grounded file output with a loopback-only model and search service."""

from io import BytesIO

import pytest
from fastapi import HTTPException
from openpyxl import load_workbook
from pptx import Presentation

from server import chat, chat_files, file_sources, network, office_generation
from server.db import db
from server.protocols import Chunk

from .helpers import account, ok, provider, start
from .test_chat import finish, question
from .test_research_gateway import local_gateway, provision

PROMPT = "Recherchiere die aktuellen Preise für zehn verschiedene Solarmodule, erstelle mir eine Excel-Vergleichstabelle mit Diagrammen und eine PowerPoint mit einer Kaufempfehlung."
CONTENT = """# Vergleich

## Anteile

| Herkunft | Anteil | Quelle |
|---|---:|---|
| Stadt | 41 | [1] |
| Institut | 58 | [2] |

## Bewertung

- Stadt und Institut weichen voneinander ab [1] [2].
"""


def test_search_once_build_both(monkeypatch):
    resolver = network.resolve

    async def local(url, internal=False):
        assert internal and url.startswith("http://127.0.0.1:")
        return await resolver(url, internal)

    monkeypatch.setattr(network, "resolve", local)
    with local_gateway() as g, start() as a:
        _, m = provision(a, g)
        g.answer = CONTENT
        q = question(m, PROMPT, web="auto", search={"fulltext": False})
        plan = ok(a.post("/api/plan", json=q))
        assert plan["formats"] == ["xlsx", "pptx"]
        assert plan["search"]["queries"] == ["aktuellen Preise zehn verschiedene Solarmodule"]
        sent = ok(a.post("/api/send", json={**q, "approval": plan["approval"]}))
        reply = finish(a, sent, 15)[0]
        assert reply["state"] == "done", reply["meta"].get("error")
        meta = reply["meta"]
        assert [x["path"] for x in g.calls] == ["/search", "/v1/chat/completions"]
        files = meta["outputs"]
        assert len(files) == 2 and meta["generated"] == files[0]
        assert meta["chartRequested"] and [f["outline"]["charts"] for f in files] == [1, 1]
        steps = meta["steps"]
        assert [e["phase"] for e in steps][-6:] == [
            "compose",
            "build",
            "preview",
            "build",
            "preview",
            "save",
        ]
        assert [e["ext"] for e in steps if e["phase"] == "build"] == plan["formats"]
        assert [e["ms"] for e in steps] == sorted(e["ms"] for e in steps)
        assert meta["durationMs"] >= steps[-1]["ms"]
        assert not any(key in meta for key in ("phase", "currentExt", "draftPreview"))
        assert "Solarmodule" not in str(steps)
        urls = ["/api/files/" + ref["id"] + "/download?rev=1" for ref in files]
        book = load_workbook(BytesIO(a.get(urls[0]).content))
        deck = Presentation(BytesIO(a.get(urls[1]).content))
        assert book.active["B2"].value == 41 and book.active["C2"].value == "[1]"
        assert book["Quellen"]["C2"].value == meta["sources"][0]["url"]
        assert any(
            meta["sources"][0]["url"] in shape.text
            for slide in deck.slides
            for shape in slide.shapes
            if shape.has_text_frame
        )
        assert ok(a.post("/api/send", json={**q, "approval": plan["approval"]})) == sent
        _, b = account(a)
        for url in urls:
            assert b.get(url).status_code in (403, 404)
        with db(True) as c:
            assert c.one("select count(*) n from resources where kind='file'")["n"] == 2
            c.run("update resources set deleted=1 where id=?", files[0]["id"])
        refs = finish(a, sent)[0]["meta"]
        assert refs["generated"] == refs["outputs"][0] == {"blocked": True}
        assert refs["outputs"][1] == files[1]


@pytest.mark.parametrize("stage", ["build", "save"])
def test_second_file_failure_rolls_back_first(stage, monkeypatch):
    async def model(cfg, key, mid, messages, settings, guard, stream):
        guard()
        yield Chunk(CONTENT, finish="stop")

    monkeypatch.setattr(chat, "stream_response", model)
    module, key = (office_generation, "build") if stage == "build" else (chat_files, "attach")
    real = getattr(module, key)
    count = 0

    def fail(*args, **kwargs):
        nonlocal count
        count += 1
        if count == 2:
            raise HTTPException(413, "Speicherlimit")
        return real(*args, **kwargs)

    monkeypatch.setattr(module, key, fail)
    with start() as a:
        _, m = provider(a, "http://127.0.0.1:18581")
        q = question(m, "Erstelle ein Word-Dokument und eine PDF")
        r = finish(a, ok(a.post("/api/send", json=q)), 15)[0]
        assert count == 2
        assert r["state"] == "interrupted" and "Speicherlimit" in r["meta"]["error"]
        assert not {"generated", "outputs", "draftPreview"}.intersection(r["meta"])
        with db() as c:
            assert not c.one("select 1 from resources where kind='file'")
            assert not c.one("select 1 from versions")


def test_only_completed_bounded_draft_rows():
    excerpt = file_sources.preview(CONTENT.split("Institut")[0] + "truncated", "xlsx")
    assert excerpt["title"] == "Vergleich"
    assert excerpt["rows"] == [["Herkunft", "Anteil", "Quelle"], ["Stadt", "41", "[1]"]]
    assert file_sources.preview("incomplete", "docx") == {}
    assert len(file_sources.preview("# Title\n" + ("y" * 200 + "\n") * 50, "docx")["lines"]) == 4
