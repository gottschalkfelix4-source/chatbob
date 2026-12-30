"""Two ephemeral accounts, replayable speech, and a gated spreadsheet edit over SSE."""

import json
import os
from http.server import ThreadingHTTPServer
from tempfile import TemporaryDirectory
from threading import Event, Lock, Thread

import uvicorn

from tests.voice.gateway import Speech, pcm

HOST = "http://127.0.0.1:18462"
MODEL = "budget-lab"
PHRASES = [
    "Wie hoch sind die geplanten Gesamtkosten?",
    "Erhöhe im markierten Bereich nur den Einzelpreis für Speicher um zehn Prozent.",
    "Wie berechnet sich die neue Gesamtsumme?",
    "Erinnere mich am nächsten Werktag um 9 Uhr an die Kostenkontrolle.",
]
ANSWERS = [
    "Die geplanten Gesamtkosten betragen 3.300 Euro.",
    '{"changes":[{"target":"Planung!C3","before":150,"value":165}]}',
    "Die Summe in Planung!D5 beträgt 3.525 Euro. Speicher kostet 5 × 165 = 825 Euro. Server 2.400 Euro, Speicher 825 Euro und Netzwerk 300 Euro ergeben zusammen 3.525 Euro.",
]


class Workshop(Speech):
    def do_GET(self):
        if self.path == "/finish":
            self.server.finish.set()
        elif self.path != "/checks":
            return self.send_error(404)
        with self.server.lock:
            data = json.dumps(
                {
                    "calls": [path for path, _ in self.server.requests],
                    "models": self.server.models,
                    "prompts": self.server.prompts,
                    "peak": self.server.peak,
                }
            ).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def event(self, data):
        self.wfile.write(("data: " + json.dumps(data) + "\n\n").encode())
        self.wfile.flush()

    def do_POST(self):
        if self.path == "/selection":
            self.server.script = iter(
                [
                    "Prüfe jeden Freitag um neun Uhr, ob sich die markierte Zelle geändert hat. Melde dich nur bei Änderungen."
                ]
            )
            self.send_response(204)
            self.end_headers()
            return
        if self.path == "/check-selection":
            from server.db import db
            from server.tasks import tick

            with db() as c:
                [row] = c.all("""SELECT next FROM tasks WHERE state='active'
                    AND json_extract(schedule,'$.anchor')='Planung!D5'
                    AND json_extract(schedule,'$.repeat')='weekly'
                    AND json_extract(schedule,'$.channel')='internal'""")
            tick(row["next"])
            tick(row["next"])
            self.send_response(204)
            self.end_headers()
            return
        if self.path == "/due":
            # Trigger only the once-only internal job in this disposable database.
            # The production scheduler and the system clock are untouched.
            from server.db import db
            from server.tasks import tick

            with db() as c:
                [row] = c.all("SELECT schedule,next FROM tasks WHERE state='active'")
                cfg = json.loads(row["schedule"])
                assert cfg["repeat"] == "once" and cfg["channel"] == "internal"
            tick(row["next"])
            tick(row["next"] + 7 * 86400000)
            self.send_response(204)
            self.end_headers()
            return
        if self.path == "/v1/audio/transcriptions":
            self.server.text = next(self.server.script, "Ende.")
        if self.path != "/v1/chat/completions":
            return super().do_POST()
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        with self.server.lock:
            i = len(self.server.models)
            self.server.requests.append((self.path, None))
            self.server.models.append(body["model"])
            self.server.prompts.append(body["messages"])
            self.server.active += 1
            self.server.peak = max(self.server.active, self.server.peak)
        try:
            if i >= len(ANSWERS) or body["model"] != MODEL or not body["stream"]:
                return self.send_error(422)
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            text = ANSWERS[i]
            self.event({"choices": [{"delta": {"content": text[:-1]}}]})
            if i == 1:
                self.server.finish.wait(30)
            self.event({"choices": [{"delta": {"content": text[-1:]}}]})
            self.event(
                {
                    "choices": [{"delta": {}, "finish_reason": "stop"}],
                    "usage": {"prompt_tokens": 250, "completion_tokens": 40},
                }
            )
            self.wfile.write(b"data: [DONE]\n\n")
        finally:
            with self.server.lock:
                self.server.active -= 1


def run(home):
    for name in list(os.environ):
        if name.startswith("CHATBOB_"):
            del os.environ[name]
    os.environ["CHATBOB_DATA"] = home
    os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
    from server import network
    from server.db import migrate
    from server.main import app
    from tests.helpers import account, ok, provider, start

    resolve = network.resolve

    async def loopback(url, internal=False):
        assert internal and url.startswith(HOST + "/v1/")
        return await resolve(url, internal)

    network.resolve = loopback
    migrate()
    with start() as a:
        group = ok(
            a.post(
                "/api/admin/groups",
                json={
                    "name": "Testgruppe",
                    "priority": 10,
                    "rights": ["chat", "office", "upload", "knowledge", "tasks", "voice"],
                },
            )
        )["id"]
        uid, b = account(a, groups=[group])
        limits = {"context": 65536, "output": 1024}
        co, first = provider(a, HOST + "/v1", manual=limits)
        for name, exact, users in [("Büromodell", MODEL, []), ("Kompakt", "second", [uid])]:
            model = ok(
                a.put(
                    "/api/models/new",
                    json={"connection": co, "name": name, "exact": exact, "allowedUsers": users, **limits},
                )
            )["id"]
        for kind in ("stt", "tts"):
            ok(
                a.put(
                    "/api/services/" + kind,
                    json={"connection": co, "model": "synthetic-" + kind, "voice": "de"},
                )
            )
        ok(
            a.patch(
                "/api/profile",
                json={"model": first, "zone": "Europe/Berlin", "speechLang": "de", "silence": 450},
            )
        )
        ok(b.patch("/api/profile", json={"model": model}))
        b.close()

    os.environ["CHATBOB_ORIGIN"] = "http://127.0.0.1:18461"
    with ThreadingHTTPServer(("127.0.0.1", 18462), Workshop) as service:
        service.started, service.release, service.finish = Event(), Event(), Event()
        service.release.set()
        service.audio = pcm(0.65)
        service.requests, service.models, service.prompts = [], [], []
        service.lock = Lock()
        service.script = iter(PHRASES)
        service.active = service.peak = 0
        thread = Thread(target=service.serve_forever, daemon=True)
        thread.start()
        try:
            uvicorn.run(app, host="127.0.0.1", port=18460, access_log=False, log_level="warning")
        finally:
            service.finish.set()
            service.shutdown()
            thread.join(timeout=2)


if __name__ == "__main__":
    with TemporaryDirectory(prefix="chatbob-workday-") as home:
        run(home)
