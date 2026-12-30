"""Local-only fixture. Real Vosk/eSpeak speech, deterministic text-only protocol double."""

import asyncio
import json
import os
import re
import subprocess
import wave
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from threading import Event, Lock, Thread
from time import perf_counter

SPEECH = "/v1/audio/speech"
STT = "/v1/audio/transcriptions"
CHAT = "/v1/chat/completions"
MODEL = "fixture/text-only"
HOST = "http://127.0.0.1:18462"
# Pass the real multipart/JSON body to the image's ASGI app over stdin, never a
# published port. Starting a fresh isolated process also tests cold STT startup.
INVOKE = """
import asyncio
import sys
sys.path.insert(0, "/service")
import speech
async def invoke():
    raw = sys.stdin.buffer.read()
    path, mime = sys.argv[1:]
    scope = {
        "type":"http","asgi":{"version":"3.0", "spec_version":"2.4"},
        "http_version":"1.1","method":"POST","scheme":"http","path":path,
        "headers":[(b"content-type",mime.encode()),(b"content-length",str(len(raw)).encode())],
        "query_string":b"","server":("127.0.0.1",8189),"client":("127.0.0.1",0),
    }
    async def receive():
        return {"type":"http.request","body":raw,"more_body":False}
    async def send(frame):
        if frame["type"]=="http.response.start":
            assert frame["status"]==200,frame["status"]
        if frame["type"]=="http.response.body":
            sys.stdout.buffer.write(frame.get("body", b""))
    if path.endswith("/transcriptions"):
        async with speech.app.router.lifespan_context(speech.app):
            await speech.app(scope, receive, send)
    else:
        await speech.app(scope, receive, send)
asyncio.run(invoke())
"""


def cpu(path, mime, raw):
    assert path in {STT, SPEECH}
    image = os.environ.get("TEST_CHATBOB_VOICE_IMAGE", "chatbob-voice:check")
    if not re.fullmatch(r"chatbob-voice:[A-Za-z0-9][A-Za-z0-9_.-]{0,80}", image):
        raise ValueError("Invalid local Chatbob voice test image")
    return subprocess.run(
        [
            "docker",
            "run",
            "--rm",
            "--pull=never",
            "-i",
            "--network=none",
            "--read-only",
            "--cap-drop=ALL",
            "--security-opt=no-new-privileges",
            "--pids-limit=96",
            "--cpus=2",
            "--memory=1500m",
            "--memory-swap=1500m",
            "--user=10003:10003",
            "--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=64m",
            "-e",
            "OMP_NUM_THREADS=1",
            "-e",
            "OPENBLAS_NUM_THREADS=1",
            "--entrypoint=python",
            image,
            "-I",
            "-B",
            "-c",
            INVOKE,
            path,
            mime,
        ],
        input=raw,
        capture_output=True,
        check=True,
        timeout=60,
    ).stdout


def sample(text, voice="de"):
    return cpu(
        SPEECH,
        "application/json",
        json.dumps({"model": "espeak-ng", "voice": voice, "input": text, "speed": 0.95}).encode(),
    )


def answer(data, trace):
    messages = data["messages"]
    flat = json.dumps(messages, ensure_ascii=False)
    assert data["model"] == MODEL
    assert all(isinstance(m["content"], str) for m in messages)
    assert "image_url" not in flat and "data:image/" not in flat
    again = any(m["role"] == "assistant" for m in messages)
    files = all(v in flat for v in ("Planung!C3", "Planung!D5", "3300"))
    image = bool(re.search(r"2400\s*Euro", flat, re.IGNORECASE))
    trace.append(
        {
            "kind": "chat",
            "model": data["model"],
            "again": again,
            "image": image,
            "files": files,
            "messages": messages,
        }
    )
    if "2+3" in messages[-1]["content"]:
        text = "5"
    elif again and files:
        text = (
            "Das Blatt Planung nennt insgesamt 3300 Euro für zwei Server, vier Speichermodule "
            "und das Netzwerk mit allen im Blatt angegebenen Positionen."
        )
    elif image and files:
        text = (
            "Zum Betrag von 2400 Euro auf dem Beleg kommen laut Tabelle 600 Euro für Speicher und "
            "300 Euro für das Netzwerk hinzu, insgesamt also 3300 Euro."
        )
    elif files:
        text = "Das Blatt Planung nennt 3300 Euro und enthält verschiedene Einzelpositionen für den Einkauf und die Lieferung."
    else:
        text = "Dies ist eine längere synthetische Antwort zur Prüfung der Sprachausgabe in diesem privaten Testgespräch."
    meta = {"usage": {"prompt_tokens": 140, "completion_tokens": 45}}
    if not data.get("stream"):
        return "application/json", json.dumps(
            {
                "choices": [
                    {"index": 0, "message": {"role": "assistant", "content": text}, "finish_reason": "stop"}
                ],
                **meta,
            }
        ).encode()
    chunks = [
        {"choices": [{"index": 0, "delta": {"content": text[i : i + 17]}}]} for i in range(0, len(text), 17)
    ]
    chunks.append({"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}], **meta})
    return "text/event-stream", b"".join(
        b"data: " + json.dumps(packet).encode() + b"\n\n" for packet in chunks
    ) + b"data: [DONE]\n\n"


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        return

    def send(self, raw, mime="application/json", code=200):
        if not isinstance(raw, bytes):
            raw = json.dumps(raw).encode()
        self.send_response(code)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(raw)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def do_GET(self):
        if self.path == "/_checks/trace":
            return self.send({"calls": self.server.trace, "peak": self.server.peak})
        if self.path == "/_checks/subscription":
            return self.send(self.server.subscription)
        if self.path == "/_checks/push":
            return self.send(self.server.push)
        if self.path in self.server.samples:
            return self.send(self.server.samples[self.path], "audio/wav")
        return self.send({}, code=404)

    def do_POST(self):
        from server import task_delivery
        from server.tasks import tick

        if self.headers.get("Origin"):
            return self.send({}, code=403)
        if self.path == "/_checks/finish":
            run_id = os.getenv("VOICE_CHECKS_ID")
            if not run_id or self.headers.get("X-Checks-Run") != run_id:
                return self.send({}, code=403)
            self.server.app.should_exit = True
            return self.send({}, code=200 if self.server.cleaned.wait(12) else 503)
        size = int(self.headers["Content-Length"])
        assert 0 < size < 10 * 1024 * 1024
        raw = self.rfile.read(size)
        if self.path == "/_checks/tick":
            tick(int(json.loads(raw)["at"]))
            asyncio.run(task_delivery.dispatch_once())
            return self.send({"ok": True})
        if self.path not in {STT, SPEECH, CHAT}:
            return self.send({}, code=404)
        with self.server.lock:
            self.server.active += 1
            self.server.peak = max(self.server.peak, self.server.active)
        try:
            trace = self.server.trace
            if self.path == CHAT:
                mime, body = answer(json.loads(raw), trace)
            else:
                started = perf_counter()
                body = cpu(self.path, self.headers["Content-Type"], raw)
                elapsed = 1000 * (perf_counter() - started)
                if self.path == STT:
                    mime = "application/json"
                    trace.append({"kind": "stt", "text": json.loads(body)["text"], "coldMs": elapsed})
                else:
                    mime = "audio/wav"
                    with wave.open(BytesIO(body), "rb") as wav:
                        length = wav.getnframes() / wav.getframerate()
                        assert any(wav.readframes(wav.getnframes()))
                    trace.append(
                        {
                            "kind": "tts",
                            "text": json.loads(raw)["input"],
                            "duration": length,
                            "coldMs": elapsed,
                        }
                    )
        finally:
            with self.server.lock:
                self.server.active -= 1
        self.send(body, mime)


@contextmanager
def checks_gateway():
    with ThreadingHTTPServer(("127.0.0.1", 18462), Handler) as server:
        server.trace = []
        server.active = server.peak = 0
        server.lock = Lock()
        server.cleaned = Event()
        server.daemon_threads = False
        server.samples = {
            "/_checks/0.wav": sample("Wie hoch ist der Betrag?"),
            "/_checks/1.wav": sample("Wie hoch ist der Preis?"),
        }
        if os.environ.get("VOICE_CHECKS_VARIETY") == "1":
            prompts = (
                ("Was steht in der Tabelle?", "de"),
                ("Moment, welche Zahl ist richtig?", "de+f3"),
                ("Wie hoch ist der Preis?", "de+m3"),
                ("Wie hoch ist der Preis?", "de+f3"),
                ("Stopp, einen Moment bitte.", "de"),
                ("Eine Frage zur Summe.", "de+f3"),
                ("Wie viel kostet das Netzwerk?", "de+m3"),
                ("Ist die Rechnung vollständig?", "de"),
                ("Wann wurde die Rechnung erstellt?", "de+f3"),
                ("Halt, was kostet der Speicher?", "de+m3"),
            )
            for i, (text, voice) in enumerate(prompts, 2):
                server.samples[f"/_checks/{i}.wav"] = sample(text, voice)
        server.push = []
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            yield server
        finally:
            server.shutdown()
            worker.join()
