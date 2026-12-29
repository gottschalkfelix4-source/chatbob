"""Disposable Playwright target with isolated build output and a single loopback HTTP double."""

import os
import tempfile
from pathlib import Path

import uvicorn
from fastapi.staticfiles import StaticFiles

from deploy.office_worker import convert
from server import av, main, network
from server.db import migrate

from .av_fixtures import FFMPEG, silent_film
from .helpers import account, ok, start
from .test_research_gateway import local_gateway, provision, tool

__test__ = False


def run():
    with tempfile.TemporaryDirectory(prefix="chatbob-research-ui-") as home, local_gateway() as gateway:
        os.environ["CHATBOB_DATA"] = home
        os.environ.pop("CHATBOB_MASTER_KEY", None)
        os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
        migrate()
        original = network.resolve

        async def local_only(url, internal=False):
            if not (internal and url.startswith(gateway.base + "/")):
                raise RuntimeError("Only the controlled local double is allowed")
            return await original(url, internal)

        network.resolve = local_only
        main.ROOT = Path(__file__).resolve().parents[1] / ".local" / "research-ui"
        fixture = silent_film(main.ROOT, "webm") if FFMPEG else None

        def fixture_only(raw, task):
            if not fixture or raw != fixture or not task.startswith("av-"):
                raise ValueError("Only the generated test video is accepted")
            return convert(task, fixture)

        av.bridge = fixture_only
        main.app.router.routes[:] = [r for r in main.app.router.routes if getattr(r, "name", "") != "web"]
        main.app.mount("/", StaticFiles(directory=main.ROOT / "dist"), name="web")
        with start() as a:
            account(a, "Cleo")
            co, m = provision(a, gateway)
            ok(
                a.put(
                    "/api/models/" + m,
                    json={
                        "name": "Werkstatt",
                        "connection": co,
                        "exact": "team/chat-35b",
                        "context": 32768,
                        "caps": {"vision": {"state": "manual", "reason": "Synthetic test frames"}},
                        "priceIn": 0,
                        "priceOut": 0,
                    },
                )
            )
            for kind in ("embedding", "rerank", "stt"):
                ok(
                    a.put(
                        "/api/services/" + kind,
                        json={"connection": co, "model": "synthetic-" + kind, "unitPrice": 0.0},
                    )
                )
            docs = []
            for name, text in (
                ("Quartal.md", "# Logistik\n## Auslastung\nBericht zur Nordstrecke."),
                (
                    "Einsatz.txt",
                    "Bericht zur Südstrecke.\n" + "🍎 Material für Februar. " * 220 + "Prüfpunkt Süd 417.",
                ),
            ):
                f = ok(a.post("/api/files", files={"file": (name, text.encode())}))
                docs.append({"id": f["id"], "rev": f["rev"]})
            ok(
                a.post(
                    "/api/items",
                    json={"kind": "collection", "name": "Quartalsarchiv", "meta": {"files": docs}},
                )
            )
            ok(a.patch("/api/profile", json={"model": m, "theme": "light"}))
            ok(a.put("/api/tools/new", json=tool(co)))
            ok(
                a.put(
                    "/api/tools/new",
                    json=tool(co, name="Wissen durchsuchen", source="knowledge", auth="personal"),
                )
            )
        uvicorn.run(main.app, host="127.0.0.1", port=18183, access_log=False, log_level="warning")


if __name__ == "__main__":
    run()
