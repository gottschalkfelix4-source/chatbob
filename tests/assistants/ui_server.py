"""Isolated test application. No outgoing network and no provider credentials."""

import os
import tempfile
from pathlib import Path

import uvicorn
from fastapi.staticfiles import StaticFiles

from server import chat, main, network
from server.db import migrate
from server.protocols import Chunk
from tests.helpers import ok, provider, start
from tests.test_assistant_templates import upload


async def offline(*_args, **_kwargs):
    raise AssertionError("This test never opens outbound connections")


async def fixture_answer(cfg, key, mid, messages, settings, guard, stream):
    guard()
    reply = "5"
    if "Datenquelle" in messages[-1]["content"]:
        reply = "# Rückblick\n\n## Entwicklung\n- 12 neue Aufträge\n- Klärung erforderlich\n\n## Fazit\n- Daten gemeinsam prüfen"
    yield Chunk(reply, {"prompt_tokens": 15, "completion_tokens": 6}, "stop")


def run():
    with tempfile.TemporaryDirectory(prefix="chatbob-assistants-") as home:
        os.environ["CHATBOB_DATA"] = home
        os.environ.pop("CHATBOB_MASTER_KEY", None)
        os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
        migrate()
        network.resolve = offline
        chat.stream_response = fixture_answer
        main.ROOT = Path(__file__).resolve().parents[2] / ".local" / "assistant-tests"
        main.app.router.routes[:] = [r for r in main.app.router.routes if getattr(r, "name", "") != "web"]
        main.app.mount("/", StaticFiles(directory=main.ROOT / "dist"), name="web")
        with start() as a:
            _, model = provider(
                a, "http://127.0.0.1:18435", manual={"context": 32768, "priceIn": 0, "priceOut": 0}
            )
            ok(
                a.patch(
                    "/api/profile",
                    json={
                        "model": model,
                        "theme": "light",
                        "instructions": "Eigenes Profil 83",
                        "web": "off",
                    },
                )
            )
            ok(
                a.post(
                    "/api/files", files={"file": ("Kosten.txt", "Im März 2026 gab es 12 neue Aufträge.")}
                )
            )
            upload(a, "pptx")
            upload(a, "docx")
        uvicorn.run(main.app, host="127.0.0.1", port=18435, access_log=False, log_level="warning")


if __name__ == "__main__":
    run()
