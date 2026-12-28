"""Disposed after each Playwright run, using synthetic guest accounts only."""

import asyncio
import os
import re
from pathlib import Path
from tempfile import TemporaryDirectory

import uvicorn


async def serve(app, marker):
    http = uvicorn.Server(
        uvicorn.Config(app, host="127.0.0.1", port=18463, log_level="warning", access_log=False)
    )
    run = asyncio.create_task(http.serve())
    while marker.exists() and not run.done():
        await asyncio.sleep(0.1)
    http.should_exit = True
    await run


def setup(marker):
    from server import network
    from server.db import migrate
    from server.main import app
    from tests.helpers import account, ok, start

    async def offline(*args, **kwargs):
        raise AssertionError("This application may not contact any provider")

    network.resolve = offline
    migrate()
    with start() as admin:
        for name in ("Lena", "Max", "Ina"):
            _, user = account(admin, name)
            ok(user.patch("/api/profile", json={"theme": "dark"}))
            if name == "Ina":
                ok(user.patch("/api/profile", json={"startOfWeek": "sunday"}))
    os.environ["CHATBOB_ORIGIN"] = "http://127.0.0.1:18464"
    asyncio.run(serve(app, marker))


if __name__ == "__main__":
    run_id = os.environ["EVENT_UI_RUN"]
    assert re.fullmatch(r"[a-f0-9-]{36}", run_id)
    root = Path(__file__).resolve().parents[2] / ".local" / "event-checks"
    root.mkdir(exist_ok=True, parents=True)
    marker = root / (run_id + ".running")
    marker.touch(exist_ok=False)
    try:
        with TemporaryDirectory(prefix="data-", dir=root) as home:
            for key in list(os.environ):
                if key.startswith("CHATBOB_"):
                    del os.environ[key]
            os.environ["CHATBOB_DATA"] = home
            os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
            setup(marker)
    finally:
        marker.unlink(missing_ok=True)
        (root / (run_id + ".stop")).unlink(missing_ok=True)
