"""Local panel checks with synthetic messages and the isolated Office renderer."""

import asyncio
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Lock

import uvicorn


def run(root):
    for name in list(os.environ):
        if name.startswith("CHATBOB_"):
            del os.environ[name]
    os.environ["CHATBOB_DATA"] = root
    os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
    worker = Path(root) / "test-office"
    worker.touch()
    os.environ["CHATBOB_BRIDGE"] = str(worker)
    from server import chat, documents, network
    from server.db import migrate
    from server.main import app
    from server.protocols import Chunk
    from tests.helpers import ok, provider, start
    from tests.officeview.ui_server import bridge

    lock = Lock()

    def render(data, ext):
        with lock:
            return bridge(data, ext)

    async def offline(*args, **kwargs):
        raise AssertionError("This test never contacts a provider")

    async def stream(cfg, key, mid, messages, settings, guard, stream):
        guard()
        text = messages[-1]["content"]
        if "Langer Lesetest" in text:
            for n in range(1, 53):
                if n in (1, 19, 38):
                    yield Chunk(f"## Abschnitt {n:02d}\n\n")
                yield Chunk(
                    f"**Absatz {n:02d}** "
                    + "In dieser Zeile stehen mehrere Hinweise zum Prüfen und Bearbeiten der aktuellen Rechnung. "
                    * 5
                    + "\n\n"
                )
            yield Chunk("Ende des Lesetests.", finish="stop")
        elif "Erstelle eine Datei" in text:
            yield Chunk("# Einkauf\n\n## Material\n\n| Artikel | Menge |\n|---|---:|\n| Papier | 12 |")
            await asyncio.sleep(0.35)
            guard()
            yield Chunk("\n| Ordner | 7 |\n", finish="stop")
        else:
            yield Chunk("Die Datei ist eingegangen.", finish="stop")

    network.resolve = offline
    chat.stream_response = stream
    documents.bridge = render
    migrate()
    with start() as admin:
        _, model = provider(
            admin, "http://127.0.0.1:18462/unused", manual={"context": 65536, "output": 8192}
        )
        ok(admin.patch("/api/profile", json={"model": model}))
    os.environ["CHATBOB_ORIGIN"] = "http://127.0.0.1:18461"
    uvicorn.run(app, host="127.0.0.1", port=18460, access_log=False, log_level="warning")


if __name__ == "__main__":
    with TemporaryDirectory(prefix="chatbob-panels-") as home:
        run(home)
