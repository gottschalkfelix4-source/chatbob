"""Temporary loopback-only CSV and TSV workflow. All external connections disabled."""

import os
from pathlib import Path
from tempfile import TemporaryDirectory

import uvicorn
from fastapi.staticfiles import StaticFiles

from server import main, network
from server.db import migrate

from ..helpers import ok, provider, start


async def offline(*_args, **_kwargs):
    raise AssertionError("This test never opens outbound connections")


def run():
    with TemporaryDirectory(prefix="chatbob-csv-checks-") as home:
        os.environ["CHATBOB_DATA"] = home
        os.environ.pop("CHATBOB_MASTER_KEY", None)
        os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
        migrate()
        network.resolve = offline
        main.ROOT = Path(__file__).resolve().parents[2] / ".local" / "csv-ui"
        main.app.router.routes[:] = [r for r in main.app.router.routes if getattr(r, "name", "") != "web"]
        main.app.mount("/", StaticFiles(directory=main.ROOT / "dist"), name="web")
        with start() as a:
            _, model = provider(
                a, "http://127.0.0.1:18183/disabled", manual={"context": 32768, "priceIn": 0, "priceOut": 0}
            )
            ok(a.patch("/api/profile", json={"model": model, "theme": "light"}))
        uvicorn.run(main.app, host="127.0.0.1", port=18183, access_log=False, log_level="warning")


if __name__ == "__main__":
    run()
