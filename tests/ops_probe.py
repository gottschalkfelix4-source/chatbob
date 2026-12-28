"""A single, deterministic, localhost-only test adapter on a private Compose network."""

import io
import json
import time
import wave
from http.server import BaseHTTPRequestHandler, HTTPServer


def silence(seconds=1):
    stream = io.BytesIO()
    with wave.open(stream, "wb") as w:
        w.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        w.writeframes(bytes(seconds * 32000))
    return stream.getvalue()


class Probe(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def send(self, body, mime):
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def json(self, data):
        self.send(json.dumps(data).encode(), "application/json")

    def do_GET(self):
        if self.path == "/v1/models":
            self.json({"data": [{"id": "test/stream"}]})
        else:
            self.send_error(404)

    def do_POST(self):
        assert not self.headers.get("Authorization")
        length = int(self.headers["Content-Length"])
        assert length < 7 * 1024 * 1024
        raw = self.rfile.read(length)
        if self.path == "/v1/audio/transcriptions":
            assert silence() in raw
            self.json({"text": "Testsignal"})
        elif self.path == "/v1/audio/speech":
            assert json.loads(raw)["input"] == "Testsignal"
            self.send(silence(), "audio/wav")
        elif self.path == "/v1/chat/completions":
            request = json.loads(raw)
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            if "timeout-test" in request["messages"][-1]["content"]:
                time.sleep(2.5)
                return
            for i in range(16):
                part = {"delta": {"content": "Test0123" * 1024}}
                self.wfile.write(("data: " + json.dumps({"choices": [part]}) + "\n\n").encode())
                self.wfile.flush()
                time.sleep(0.09)
            self.wfile.write(b"data: [DONE]\n\n")
        else:
            self.send_error(404)


if __name__ == "__main__":
    HTTPServer(("0.0.0.0", 18589), Probe).serve_forever()
