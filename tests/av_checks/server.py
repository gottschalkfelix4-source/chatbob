"""Local-only fixture. All uploads, accounts, API replies and media are synthetic."""

import os
from http.server import ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

import uvicorn

from tests.av_checks.fixture import fixture, worker


def main():
    for key in list(os.environ):
        if key.startswith("CHATBOB_"):
            del os.environ[key]
    with TemporaryDirectory(prefix="chatbob-timeline-") as home:
        os.environ["CHATBOB_DATA"] = home
        os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
        from server import av, network
        from server.db import migrate
        from server.main import app
        from tests.helpers import ok, start
        from tests.test_av import setup, upload
        from tests.test_research_gateway import SyntheticHandler

        clip = fixture(Path(home))
        av.bridge = worker(clip)
        allowed = network.resolve

        async def loopback(url, internal=False):
            assert internal and url.startswith("http://127.0.0.1:18462/")
            return await allowed(url, internal)

        network.resolve = loopback
        migrate()
        with ThreadingHTTPServer(("127.0.0.1", 18462), SyntheticHandler) as upstream:
            upstream.base = "http://127.0.0.1:18462"
            upstream.calls = []
            upstream.answer = "Die eingeblendete Summe ist 385 EUR."
            upstream.speech = "Nur ein Test mit synthetischer Stille."
            job = Thread(target=upstream.serve_forever, daemon=True)
            job.start()
            try:
                with start() as a:
                    _, model = setup(a, upstream)
                    ok(a.patch("/api/profile", json={"model": model, "theme": "dark"}))
                    upload(a, clip, "Rechnung.webm")
                    upload(a, clip, "Mobil.webm")
                os.environ["CHATBOB_ORIGIN"] = "http://127.0.0.1:18461"
                uvicorn.run(app, host="127.0.0.1", port=18460, access_log=False, log_level="warning")
            finally:
                upstream.shutdown()
                job.join(2)


if __name__ == "__main__":
    main()
