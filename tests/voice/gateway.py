"""Synthetic speech fixture, restricted to loopback, with no audio device access."""

import json
import wave
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from threading import Event, Lock, Thread


def pcm(seconds=0.64, channels=1):
    out = BytesIO()
    with wave.open(out, "wb") as track:
        track.setparams((channels, 2, 16000, 0, "NONE", "not compressed"))
        track.writeframes(bytes(int(16000 * seconds) * 2 * channels))
    return out.getvalue()


class Speech(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        raw = self.rfile.read(int(self.headers["Content-Length"]))
        with self.server.lock:
            self.server.requests.append((self.path, raw))
            self.server.active += 1
            self.server.peak = max(self.server.active, self.server.peak)
            self.server.started.set()
        try:
            self.server.release.wait(timeout=5)
            if self.path == "/v1/audio/transcriptions":
                data = json.dumps({"text": self.server.text}).encode()
                mime = "application/json"
            elif self.path == "/v1/audio/speech":
                data, mime = self.server.audio, "audio/wav"
            else:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
        finally:
            with self.server.lock:
                self.server.active -= 1


@contextmanager
def speech_server():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Speech)
    server.started, server.release, server.requests, server.lock = Event(), Event(), [], Lock()
    server.release.set()
    server.base = f"http://127.0.0.1:{server.server_port}/v1"
    server.audio, server.text = pcm(), "Was steht auf dem Blatt Planung?"
    server.active = server.peak = 0
    thread = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.025}, daemon=True)
    thread.start()
    try:
        yield server
    finally:
        server.release.set()
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)
