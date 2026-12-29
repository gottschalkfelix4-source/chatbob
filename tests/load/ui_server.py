"""This isolated fixture never resolves or sends to a non-loopback provider."""

import os
import tempfile
import threading
from pathlib import Path

import psutil
import uvicorn
from fastapi.staticfiles import StaticFiles

from tests.benchmark import DELAY, N_HISTORY, seed
from tests.gateway import gateway


def run():
    with tempfile.TemporaryDirectory(prefix="chatbob-ui-load-") as home, gateway(DELAY) as upstream:
        os.environ["CHATBOB_DATA"] = home
        os.environ.pop("CHATBOB_MASTER_KEY", None)
        os.environ.pop("CHATBOB_PREFIX", None)
        _, files = seed(home, upstream.server_port)
        from server import main, network
        from server.db import check

        root = Path(__file__).resolve().parents[2] / ".local" / "load-ui"
        main.ROOT = root
        main.app.router.routes[:] = [r for r in main.app.router.routes if getattr(r, "name", "") != "web"]
        main.app.mount("/", StaticFiles(directory=root / "dist"), name="web")
        original = network.resolve

        async def local_only(url, internal=False):
            check(internal and url.startswith(f"http://127.0.0.1:{upstream.server_port}/"))
            return await original(url, internal)

        network.resolve = local_only
        process = psutil.Process()
        baseline = peak = process.memory_info().rss
        stop = threading.Event()

        def memory():
            nonlocal peak
            while not stop.wait(0.025):
                peak = max(peak, process.memory_info().rss)

        worker = threading.Thread(target=memory, daemon=True)
        worker.start()
        # Insert before the static catch-all and keep production routes unchanged.
        from fastapi.routing import APIRoute

        def metrics():
            return {
                "providerPeak": upstream.peak,
                "providerActive": upstream.active,
                "calls": upstream.calls,
                "baselineMiB": round(baseline / 2**20, 1),
                "peakMiB": round(peak / 2**20, 1),
                "historyPerAccount": N_HISTORY,
                "providerPer9CharsMs": DELAY * 1000,
                "workbooks": len(files),
            }

        main.app.router.routes.insert(
            0, APIRoute("/api/__load", metrics, methods=["GET"], include_in_schema=False)
        )
        try:
            uvicorn.run(main.app, host="127.0.0.1", port=18483, access_log=False, log_level="warning")
        finally:
            stop.set()
            worker.join(timeout=1)


if __name__ == "__main__":
    run()
