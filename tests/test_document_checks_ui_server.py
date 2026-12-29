"""Disposable document-only Playwright server. No external gateway, keys, data or services."""

import os
import tempfile
from pathlib import Path

import uvicorn
from fastapi.staticfiles import StaticFiles

from server import chat, documents, main, network
from server.db import encode, migrate
from server.protocols import Chunk
from server.sheets import new_book

from .document_checks_fixtures import late_book, locked_pdf, macro_component, mixed_pdf, receipt
from .document_checks_worker import ocr_bridge
from .helpers import ok, provider, start
from .test_slide_objects import deck
from .test_table_math import wide

__test__ = False


async def offline(*_args, **_kwargs):
    raise AssertionError("This test never opens outbound connections")


async def fixture_answer(cfg, key, mid, messages, settings, guard, stream):
    guard()
    source = messages[-1]["content"]
    if "Diagrammtitel" in source and "Planung!Diagramm 1" in source:
        assert "Planung!C3" not in source
        response = encode(
            {
                "changes": [
                    {"target": "Planung!Diagramm 1", "before": "Kosten je Posten", "value": "Investitionen"}
                ]
            }
        )
    elif "S258.3.r2c2" in source:
        assert "Vertrauliche Notiz" not in source and "Geschützter Test" not in source
        response = encode(
            {"changes": [{"target": "S258.3.r2c2", "before": "12 Pakete", "value": "14 Pakete"}]}
        )
    elif "Umsatz.xlsx" in source:
        assert "23860.2" in source and "Nicht übertragen" not in source
        response = "Die Summe für Projekt A!B2:B1201 beträgt 23.860,20 Euro."
    elif "Speicherpreis" in source:
        response = encode({"changes": [{"target": "Planung!C3", "before": 150, "value": 165}]})
    elif "Plan!West (2026)!AA173" in source:
        response = "Der Prüfpunkt steht im zweiten Blatt bei 'Plan!West (2026)'!AA173."
    elif "Beleg 4518" in source:
        assert "660 EUR" in source and "PDF2" in source
        response = "Auf Seite 2 steht der Beleg 4518 für Speicher. Gesamtbetrag 660 EUR."
    elif "Planung!C3" in source:
        assert "Planung!B3" in source
        response = (
            "Der Einzelpreis in Planung!C3 stieg um 15 €. Bei vier Stück in Planung!B3 macht das 60 € mehr."
        )
    else:
        response = "Die Auswahl wurde geprüft."
    yield Chunk(response, {"prompt_tokens": 200, "completion_tokens": 40}, "stop")


def run():
    from .test_word_content import newsletter

    with tempfile.TemporaryDirectory(prefix="chatbob-document-checks-") as home:
        os.environ["CHATBOB_DATA"] = home
        os.environ.pop("CHATBOB_MASTER_KEY", None)
        os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
        migrate()
        network.resolve = offline
        chat.stream_response = fixture_answer
        documents.bridge = ocr_bridge
        main.ROOT = Path(__file__).resolve().parents[1] / ".local" / "document-checks"
        samples = main.ROOT / "fixtures"
        samples.mkdir(exist_ok=True, parents=True)
        for name, data in {
            "Belege.pdf": mixed_pdf(),
            "Konvolut.pdf": mixed_pdf(extra=True, blank=True),
            "Beleg.png": receipt(),
            "Gesperrt.pdf": locked_pdf(),
            "Inaktiv.xlsx": macro_component(),
            "Kosten.xlsx": new_book(True),
            "Einkauf.pptx": deck(),
            "Umsatz.xlsx": wide(),
            "Einkauf.docx": newsletter(),
            "Regionen.xlsx": late_book(),
        }.items():
            (samples / name).write_bytes(data)
        main.app.router.routes[:] = [r for r in main.app.router.routes if getattr(r, "name", "") != "web"]
        main.app.mount("/", StaticFiles(directory=main.ROOT / "dist"), name="web")
        with start() as a:
            _, model = provider(
                a,
                "http://127.0.0.1:18423",
                manual={"context": 32768, "priceIn": 0, "priceOut": 0},
            )
            ok(a.patch("/api/profile", json={"model": model, "theme": "light"}))
        uvicorn.run(main.app, host="127.0.0.1", port=18422, access_log=False, log_level="warning")


if __name__ == "__main__":
    run()
