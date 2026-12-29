"""Loopback-only UI and gateway fixture. Never reuse installation or user data."""

import os
from tempfile import TemporaryDirectory

import uvicorn

from tests.gateway import gateway


def main():
    with TemporaryDirectory(prefix="chatbob-accessibility-") as home, gateway(0.035, 18462):
        for key in list(os.environ):
            if key.startswith("CHATBOB_"):
                del os.environ[key]
        os.environ["CHATBOB_DATA"] = home
        os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
        from tests.ui_server import app, migrate, seed

        migrate()
        seed("http://127.0.0.1:18462")
        os.environ["CHATBOB_ORIGIN"] = "http://127.0.0.1:18461"
        uvicorn.run(app, host="127.0.0.1", port=18460, access_log=False, log_level="warning")


if __name__ == "__main__":
    main()
