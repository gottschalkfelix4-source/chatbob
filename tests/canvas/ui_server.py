"""Temporary offline browser instance. The UI tests never call a model or worker."""

import os
import tempfile
from pathlib import Path

import uvicorn
from fastapi.staticfiles import StaticFiles

from server import main, network
from server.db import migrate
from tests.helpers import ok, provider, start

from .samples import sample_obj, text_stl, wheel


async def offline(*_args, **_kwargs):
    raise AssertionError("This test never opens outbound connections")


def run():
    with tempfile.TemporaryDirectory(prefix="chatbob-canvas-") as home:
        os.environ["CHATBOB_DATA"] = home
        os.environ.pop("CHATBOB_MASTER_KEY", None)
        os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
        migrate()
        network.resolve = offline
        main.ROOT = Path(__file__).resolve().parents[2] / ".local" / "canvas-checks"
        samples = main.ROOT
        samples.mkdir(exist_ok=True, parents=True)
        for name, data in [("Rad.stl", wheel()), ("Block.obj", sample_obj()), ("Dreieck.stl", text_stl())]:
            (samples / name).write_bytes(data)
        main.app.router.routes[:] = [r for r in main.app.router.routes if getattr(r, "name", "") != "web"]
        main.app.mount("/", StaticFiles(directory=main.ROOT / "dist"), name="web")
        with start() as a:
            _, model = provider(
                a,
                "http://127.0.0.1:18426",
                manual={"context": 32768, "priceIn": 0, "priceOut": 0},
            )
            ok(a.patch("/api/profile", json={"model": model, "theme": "light"}))
        uvicorn.run(main.app, host="127.0.0.1", port=18425, access_log=False, log_level="warning")


if __name__ == "__main__":
    run()
