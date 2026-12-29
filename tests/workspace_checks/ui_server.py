"""Disposable app with synthetic files, inert evaluator and in-memory public pages."""

import json
import os
import tempfile
from pathlib import Path
from types import SimpleNamespace

import uvicorn
from fastapi.staticfiles import StaticFiles

from server import browser_space, code, main, network
from server.db import db, migrate
from tests import browser_fixture as site
from tests.helpers import ok, provider, start


async def offline(*_args, **_kwargs):
    raise AssertionError("This test never opens outbound connections")


async def fixture_worker(data):
    # No execution. Return a deterministic description of what would reach WASI.
    packet = json.loads(data)
    assert set(packet) == {"files", "lang", "code"} and packet["code"] == "# lokale Prüfung"
    assert packet["files"] == {"Notiz.txt": "Nur ausgewählte Daten"}
    return {"state": "done", "stdout": "Auswahl bestätigt", "stderr": "", "ms": 10}


def run():
    with tempfile.TemporaryDirectory(prefix="chatbob-workspace-") as home:
        os.environ["CHATBOB_DATA"] = home
        os.environ.pop("CHATBOB_MASTER_KEY", None)
        os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
        migrate()
        network.resolve = offline
        browser_space.request = site.read
        browser_space.resolve = site.resolve
        code.SOCKET = SimpleNamespace(is_socket=lambda: True)
        code.run_worker = fixture_worker
        main.ROOT = Path(__file__).resolve().parents[2] / ".local" / "workspace-checks"
        main.app.router.routes[:] = [r for r in main.app.router.routes if getattr(r, "name", "") != "web"]
        main.app.mount("/", StaticFiles(directory=main.ROOT / "dist"), name="web")
        with start() as a:
            _, model = provider(
                a, "http://127.0.0.1:18435", manual={"context": 32768, "priceIn": 0, "priceOut": 0}
            )
            ok(a.patch("/api/profile", json={"model": model, "theme": "light", "web": "off"}))
            ok(a.post("/api/files", files={"file": ("Notiz.txt", "Nur ausgewählte Daten")}))
            ok(a.post("/api/files", files={"file": ("Privat.txt", "Keine Auswahl")}))
            content = (
                "Bereich;Kosten\n"
                + "\n".join(f"Nord;{n}" for n in range(55))
                + "\nWest;500\nSumme;1985\nNord;fehlt\n"
            )
            ok(a.post("/api/files", files={"file": ("Prüfdaten.csv", content)}))
            with db(True) as c:
                c.set("allowCode", True)
        uvicorn.run(main.app, host="127.0.0.1", port=18435, access_log=False, log_level="warning")


if __name__ == "__main__":
    run()
