"""Synthetic files only. Run the existing Office image without networking or host mounts."""

import asyncio
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory

import uvicorn
from fastapi.staticfiles import StaticFiles

WORKER = """
import sys, socket, socketserver, threading, runpy
handler=runpy.run_path('/worker.py')['Job']
path='/tmp/office.sock'
with socketserver.UnixStreamServer(path,handler) as server:
    worker=threading.Thread(target=server.handle_request)
    worker.start()
    with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as client:
        client.connect(path)
        client.sendall(sys.stdin.buffer.read())
        with client.makefile("rb") as stream:
            n=int(stream.readline(40))
            assert 0<n<48*1024*1024
            output=stream.read(n)
            assert len(output)==n and output.startswith(b'%PDF')
            sys.stdout.buffer.write(output)
    worker.join()
"""


def bridge(data, ext):
    from tests.document_checks_worker import _isolated

    assert ext in ("docx", "xlsx", "pptx")
    return _isolated(f"{ext} {len(data)}\n".encode() + data, WORKER)


def run(root):
    for name in list(os.environ):
        if name.startswith("CHATBOB_"):
            del os.environ[name]
    os.environ["CHATBOB_DATA"] = root
    from server import chat, documents, main, network
    from server.db import migrate
    from server.protocols import Chunk
    from tests.helpers import provider, start

    main.ROOT = Path(__file__).resolve().parents[2] / ".local" / "office-browser"
    main.app.router.routes[:] = [r for r in main.app.router.routes if getattr(r, "name", "") != "web"]
    main.app.mount("/", StaticFiles(directory=main.ROOT / "dist"), name="web")
    migrate()
    admin = start()
    provider(admin, "http://127.0.0.1:18453/unused")

    async def offline(*_, **__):
        raise AssertionError("Unexpected provider")

    async def stream(cfg, key, mid, messages, settings, guard, stream):
        guard()
        if "Populate the blank spreadsheet" in messages[0]["content"]:
            rows = [
                [
                    f"K{i:03}",
                    f"Beispiel {i}",
                    "Max Muster",
                    None,
                    f"test{i}@example.org",
                    None,
                    "Aktiv",
                    None,
                ]
                for i in range(1, 11)
            ]
            yield Chunk(json.dumps({"rows": rows}), finish="stop")
        elif "kunden vorlage" in messages[-1]["content"]:
            yield Chunk(
                "# Kundenliste\n\n## Kontakte\n\n| Kundennr. | Firma | Kontaktperson | Telefon | E-Mail | Anschrift | Status | Notizen |\n|---|---|---|---|---|---|---|---|",
                finish="stop",
            )
        elif "Python" in messages[-1]["content"]:
            yield Chunk("```python\nprint(12)\n")
            await asyncio.sleep(1)
            yield Chunk("```", finish="stop")
        else:
            yield Chunk("# Einkauf\n\n## Material\n\n")
            await asyncio.sleep(1)
            yield Chunk("| Artikel | Menge |\n|---|---:|\n| Papier | 12 |", finish="stop")

    chat.stream_response = stream
    network.resolve = offline
    documents.bridge = bridge
    uvicorn.run(main.app, host="127.0.0.1", port=18453, access_log=False, log_level="warning")


if __name__ == "__main__":
    with TemporaryDirectory(prefix="office-preview-") as root:
        run(root)
