"""Disposable browser fixture for opt-in direct audio. Never accesses a live host."""

import os
from tempfile import TemporaryDirectory

import uvicorn

from server.db import migrate
from server.main import app
from tests.helpers import ok, start
from tests.test_realtime import configure

from .realtime_gateway import realtime_server

if __name__ == "__main__":
    with TemporaryDirectory(prefix="chatbob-rt-") as home, realtime_server() as speech:
        for key in ("CHATBOB_MASTER_KEY", "CHATBOB_ORIGIN"):
            os.environ.pop(key, None)
        os.environ["CHATBOB_DATA"] = home
        os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
        migrate()
        with start() as a:
            configure(a, speech, forwarding=True)
            ok(
                a.patch(
                    "/api/profile",
                    json={
                        "name": "Ada Beispiel",
                        "theme": "light",
                        "silence": 300,
                        "threshold": 0.02,
                        "speechLang": "de",
                    },
                )
            )
        os.environ["CHATBOB_ORIGIN"] = "http://127.0.0.1:18838"
        uvicorn.run(app, host="127.0.0.1", port=18837, access_log=False, log_level="warning")
