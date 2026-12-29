"""Isolated UI reference scenes; uses the same fixed local provider fixture as simple.spec."""

import asyncio
import os
from pathlib import Path

from fastapi.staticfiles import StaticFiles

from server import chat, main
from server.protocols import Chunk
from tests.ui_server import main as run


async def recording(cfg, key, mid, messages, settings, guard, stream):
    """Local chat and sheet responses for the optional video. Real editor and SSE."""
    guard()
    text = messages[-1]["content"]
    await asyncio.sleep(1.7)
    if "Speicherpreis" in text:
        assert "Planung!C3" in text and "150" in text
        yield Chunk('{"changes":[{"target":"Planung!C3","before":150,"value":165}')
        await asyncio.sleep(1.1)
        yield Chunk("]}", finish="stop")
        return
    assert "Budget" in text
    answer = (
        "Ein guter Start sind **drei Spalten** für jeden Posten.\n\n"
        "| Posten | Menge | Einzelpreis |\n|---|---:|---:|\n"
        "| Server | 2 | 1.200 € |\n| Speicher | 4 | 150 € |\n| Netzwerk | 1 | 300 € |\n\n"
        "Damit liegt das Budget bei **3.300 €**."
    )
    for i in range(0, len(answer), 6):
        guard()
        yield Chunk(answer[i : i + 6])
        await asyncio.sleep(0.06)
    yield Chunk("", finish="stop")


def serve():
    main.ROOT = Path(__file__).resolve().parents[2] / ".local" / "motion"
    main.app.router.routes[:] = [r for r in main.app.router.routes if getattr(r, "name", "") != "web"]
    main.app.mount("/", StaticFiles(directory=main.ROOT / "dist"), name="web")
    os.environ.update(CHATBOB_E2E_PORT="18234", CHATBOB_E2E_GATEWAY="18594", CHATBOB_UI_VARIANT="gateway")
    if os.getenv("CHATBOB_MOTION_TOUR") == "1":
        chat.stream_response = recording
    run()


if __name__ == "__main__":
    serve()
