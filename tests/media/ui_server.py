"""Isolated test data only. Media and text gateways use ephemeral loopback ports."""

import os
from tempfile import TemporaryDirectory

import uvicorn

from server.db import migrate
from server.main import app
from tests.gateway import gateway
from tests.helpers import ok, provider, start
from tests.test_media_gateway import media_server, picture


def seed(chat, studio):
    with start() as a:
        _, mid = provider(
            a,
            chat,
            manual={
                "context": 32768,
                "output": 1024,
                "caps": {"vision": {"state": "manual", "reason": "Synthetic test fixture"}},
            },
        )
        co = ok(
            a.put(
                "/api/connections/new",
                json={
                    "name": "Testdienst",
                    "url": studio.base,
                    "protocol": "chat",
                    "internal": True,
                    "forwarding": True,
                    "approved": True,
                },
            )
        )["id"]
        for kind in ("image", "video", "audio"):
            ok(
                a.put(
                    "/api/services/" + kind,
                    json={"connection": co, "model": kind + "-fixture", "unitPrice": 0.02},
                )
            )
        ok(a.patch("/api/profile", json={"name": "Ada Beispiel", "theme": "light", "model": mid}))
        ok(
            a.post(
                "/api/files",
                files={"file": ("Referenz.png", picture("wheat", size=(640, 440)), "image/png")},
            )
        )
        ok(
            a.post(
                "/api/files", files={"file": ("Kosten.txt", "Synthetische Zahlen. 2 und 3.", "text/plain")}
            )
        )


if __name__ == "__main__":
    with (
        TemporaryDirectory(prefix="chatbob-media-") as home,
        gateway(0.025) as chat,
        media_server() as studio,
    ):
        for key in ("CHATBOB_MASTER_KEY", "CHATBOB_ORIGIN"):
            os.environ.pop(key, None)
        os.environ["CHATBOB_DATA"] = home
        os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
        migrate()
        seed(f"http://127.0.0.1:{chat.server_port}/v1", studio)
        os.environ["CHATBOB_ORIGIN"] = "http://127.0.0.1:18738"
        uvicorn.run(app, host="127.0.0.1", port=18737, access_log=False, log_level="warning")
