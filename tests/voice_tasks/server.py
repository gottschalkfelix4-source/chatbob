"""Ephemeral static app and a loopback-only speech fixture. No outside traffic."""

import json
import os
from http.server import ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event, Lock, Thread

import uvicorn

from tests.voice.gateway import Speech, pcm

HOST = "http://127.0.0.1:18475"
APP = "http://127.0.0.1:18474"
PHRASES = [
    "Beobachte „Kosten.txt“ jeden Freitag um neun Uhr auf Änderungen.",
    "Verschiebe meine Erinnerung an den Kostenbericht auf morgen um halb sechs abends.",
    "Bearbeite die Erinnerung an den Kostenbericht.",
]


class Commands(Speech):
    def do_GET(self):
        if self.path != "/checks":
            return self.send_error(404)
        with self.server.lock:
            data = json.dumps(
                {"calls": [path for path, _ in self.server.requests], "peak": self.server.peak}
            ).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        if self.path == "/v1/audio/transcriptions":
            self.server.text = next(self.server.script, "Ende.")
        super().do_POST()


def run(root):
    for key in list(os.environ):
        if key.startswith("CHATBOB_"):
            del os.environ[key]
    os.environ["CHATBOB_DATA"] = root
    os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
    from server import db as database

    default = database.ROOT
    database.ROOT = Path(".local/voice-tasks").resolve()
    from server import main, network

    assert (main.ROOT / "dist" / "index.html").is_file()
    database.ROOT = default
    from tests.helpers import account, ok, provider, start

    resolve = network.resolve

    async def loopback(url, internal=False):
        assert internal and url.startswith(HOST + "/v1/")
        return await resolve(url, internal)

    network.resolve = loopback
    database.migrate()
    with start() as a:
        _, other = account(a, "Berta")
        other.close()
        connection, model = provider(a, HOST + "/v1", manual={"context": 65536, "output": 1024})
        ok(
            a.patch(
                "/api/profile",
                json={
                    "model": model,
                    "memoryMode": "explicit",
                    "zone": "Europe/Berlin",
                    "speechLang": "de",
                    "silence": 320,
                },
            )
        )
        for kind in ("stt", "tts"):
            ok(
                a.put(
                    "/api/services/" + kind,
                    json={"connection": connection, "model": "synthetic-" + kind, "voice": "de"},
                )
            )
    os.environ["CHATBOB_ORIGIN"] = APP
    with ThreadingHTTPServer(("127.0.0.1", 18475), Commands) as server:
        server.started, server.release, server.lock = Event(), Event(), Lock()
        server.release.set()
        server.audio, server.requests, server.script = pcm(), [], iter(PHRASES)
        server.active = server.peak = 0
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            uvicorn.run(main.app, host="127.0.0.1", port=18474, access_log=False, log_level="warning")
        finally:
            server.shutdown()
            thread.join(timeout=2)


if __name__ == "__main__":
    with TemporaryDirectory(prefix="chatbob-voice-tasks-") as home:
        run(home)
