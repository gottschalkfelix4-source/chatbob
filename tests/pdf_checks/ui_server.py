"""Loopback-only temporary instance. OCR accepts a single synthetic page."""

import os
from pathlib import Path
from tempfile import TemporaryDirectory

import uvicorn
from fastapi.staticfiles import StaticFiles

from server import documents, main, network
from server.db import migrate
from server.formats import page_image

from ..document_checks_fixtures import locked_pdf
from ..document_checks_worker import _isolated, ocr_bridge
from ..helpers import ok, provider, start
from ..intake_samples import odf
from ..pdf_workflow_fixtures import sample_pdf


async def offline(*_args, **_kwargs):
    raise AssertionError("This test never opens outbound connections")


def run():
    with TemporaryDirectory(prefix="chatbob-pdf-checks-") as home:
        os.environ["CHATBOB_DATA"] = home
        os.environ.pop("CHATBOB_MASTER_KEY", None)
        os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
        migrate()
        network.resolve = offline
        main.ROOT = Path(__file__).resolve().parents[2] / ".local" / "pdf-ui"
        raw = sample_pdf()
        (main.ROOT / "Anlagen.pdf").write_bytes(raw)
        (main.ROOT / "Mobil.pdf").write_bytes(sample_pdf(angle=90))
        (main.ROOT / "Gesperrt.pdf").write_bytes(locked_pdf())
        old = odf()
        (main.ROOT / "Brief.odt").write_bytes(old)
        expected = page_image(raw, 2, 2)

        def synthetic_only(data, ext):
            if ext == "odt" and data == old:
                return _isolated(
                    data,
                    "import runpy,sys; convert=runpy.run_path('/worker.py')['convert']; "
                    "sys.stdout.buffer.write(convert('odt',sys.stdin.buffer.read()))",
                )
            assert data == expected and ext == "png"
            return ocr_bridge(data, ext)

        documents.bridge = synthetic_only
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
