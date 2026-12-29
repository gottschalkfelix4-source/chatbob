"""Synthetic local-only media protocol fixtures. No generated user artwork or live API."""

import json
from base64 import b64decode, b64encode
from contextlib import contextmanager
from email.parser import BytesParser
from email.policy import default
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from threading import Event, Lock, Thread

from PIL import Image

from .voice.gateway import pcm

# One silent black frame, reproducible without a source file:
# ffmpeg -f lavfi -i color=c=black:s=32x24:r=1 -frames:v 1 -c:v libx264 -pix_fmt yuv420p -an -movflags +faststart test.mp4
MP4 = b64decode(
    "AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAMXbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAA+gAAQA"
    "AAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
    "AAAAAAAgAAAkF0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAA"
    "AAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAACAAAAAYAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAAAAABAAAA"
    "AAG5bWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAAQABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAAB"
    "WaWRlb0hhbmRsZXIAAAABZG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cm"
    "wgAAAAAQAAASRzdGJsAAAAwHN0c2QAAAAAAAAAAQAAALBhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAACAAGABIAAAAS"
    "AAAAAAAAAABFUxhdmM2Mi4yOC4xMDEgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAANmF2Y0MBZAAK/+EAGWdkAAqs2Ul+XARA"
    "AAADAEAAAAMAg8SJZYABAAZo6+PLIsD9+PgAAAAAEHBhc3AAAAABAAAAAQAAABRidHJ0AAAAAAAAFlAAAAAAAAAAGHN0dHM"
    "AAAAAAAAAAQAAAAEAAEAAAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAABAAAAAQAAABRzdHN6AAAAAAAAAsoAAAABAAAAFHN0Y2"
    "8AAAAAAAAAAQAAA0cAAABidWR0YQAAAFptZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAAC1pb"
    "HN0AAAAJal0b28AAAAdZGF0YQAAAAEAAAAATGF2ZjYyLjEyLjEwMQAAAAhmcmVlAAAC0m1kYXQAAAKtBgX//6ncRem95tlI"
    "t5Ys2CDZI+7veDI2NCAtIGNvcmUgMTY1IHIzMjIzIDA0ODBjYjAgLSBILjI2NC9NUEVHLTQgQVZDIGNvZGVjIC0gQ29weWx"
    "lZnQgMjAwMy0yMDI1IC0gaHR0cDovL3d3dy52aWRlb2xhbi5vcmcveDI2NC5odG1sIC0gb3B0aW9uczogY2FiYWM9MSByZW"
    "Y9MyBkZWJsb2NrPTE6MDowIGFuYWx5c2U9MHgzOjB4MTEzIG1lPWhleCBzdWJtZT03IHBzeT0xIHBzeV9yZD0xLjAwOjAuM"
    "DAgbWl4ZWRfcmVmPTEgbWVfcmFuZ2U9MTYgY2hyb21hX21lPTEgdHJlbGxpcz0xIDh4OGRjdD0xIGNxbT0wIGRlYWR6b25l"
    "PTIxLDExIGZhc3RfcHNraXA9MSBjaHJvbWFfcXBfb2Zmc2V0PS0yIHRocmVhZHM9MSBsb29rYWhlYWRfdGhyZWFkcz0xIHN"
    "saWNlZF90aHJlYWRzPTAgbnI9MCBkZWNpbWF0ZT0xIGludGVybGFjZWQ9MCBibHVyYXlfY29tcGF0PTAgY29uc3RyYWluZW"
    "RfaW50cmE9MCBiZnJhbWVzPTMgYl9weXJhbWlkPTIgYl9hZGFwdD0xIGJfYmlhcz0wIGRpcmVjdD0xIHdlaWdodGI9MSBvc"
    "GVuX2dvcD0wIHdlaWdodHA9MiBrZXlpbnQ9MjUwIGtleWludF9taW49MSBzY2VuZWN1dD00MCBpbnRyYV9yZWZyZXNoPTAg"
    "cmNfbG9va2FoZWFkPTQwIHJjPWNyZiBtYnRyZWU9MSBjcmY9MjMuMCBxY29tcD0wLjYwIHFwbWluPTAgcXBtYXg9NjkgcXB"
    "zdGVwPTQgaXBfcmF0aW89MS40MCBhcT0xOjEuMDAAgAAAABVliIQAFf/+98nvwKbr2961v2ABAPk="
)


def picture(color="teal", fmt="PNG", size=(128, 96)):
    out = BytesIO()
    Image.new("RGB", size, color).save(out, fmt)
    return out.getvalue()


class Endpoint(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, data, mime="application/json", status=200):
        if not isinstance(data, bytes):
            data = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def do_GET(self):
        self.server.calls.append(("GET", self.path, {}))
        if self.path == "/v1/videos/job_wait":
            return self.send({"id": "job_wait", "status": "in_progress", "progress": 37})
        if self.path == "/v1/videos/job_1/content":
            return self.send(MP4, "video/mp4")
        if self.path == "/v1/videos/job_1":
            self.server.polled.set()
            if self.server.mode == "changed-id":
                return self.send({"id": "other", "status": "completed"})
            status = "in_progress" if self.server.mode.startswith("pending") else "completed"
            return self.send({"status": status, "progress": 73})
        return self.send({}, status=404)

    def do_POST(self):
        raw = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        fields = {}
        if self.headers.get("Content-Type", "").startswith("multipart"):
            envelope = b"Content-Type: " + self.headers["Content-Type"].encode() + b"\r\n\r\n" + raw
            for part in BytesParser(policy=default).parsebytes(envelope).iter_parts():
                name = part.get_param("name", header="content-disposition")
                if part.get_filename():
                    fields.setdefault(name, []).append(part.get_payload(decode=True))
                else:
                    fields[name] = part.get_content()
        elif raw:
            fields = json.loads(raw)
        self.server.calls.append(("POST", self.path, fields))
        if self.path in ("/v1/videos/job_1/cancel", "/v1/videos/job_wait/cancel"):
            self.server.cancelled.set()
            if self.server.mode == "pending-refused":
                return self.send({}, status=405)
            if self.server.mode == "pending-mismatched":
                return self.send({"id": "other", "status": "cancelled"})
            if self.server.mode == "pending-ignored":
                return self.send({"status": "running"})
            return self.send({"status": "cancelled"})
        with self.server.lock:
            self.server.started.set()
            self.server.active += 1
            self.server.peak = max(self.server.active, self.server.peak)
        try:
            self.server.release.wait(timeout=6)
            if self.server.mode == "link":
                return self.send({"data": [{"url": "https://example.invalid/blocked.png"}]})
            if self.server.mode == "invalid":
                return self.send({"id": "../../outside", "status": "queued"})
            if self.server.mode == "text":
                return self.send({"description": "A test description"})
            if self.server.mode == "bad":
                return self.send(b"RIFF1234WAVE", "audio/wav")
            if self.path == "/v1/videos":
                if fields["prompt"] == "Prüfauftrag bis zum Abbruch":
                    return self.send({"id": "job_wait", "status": "queued"})
                return self.send({"id": "job_1", "status": "queued"})
            if self.path == "/v1/audio/generations":
                return self.send(pcm(0.5), "audio/wav")
            if self.path in ("/v1/images/generations", "/v1/images/edits"):
                fmt = fields.get("output_format", "png").upper()
                result = picture("steelblue" if self.path.endswith("edits") else "teal", fmt)
                if self.server.mode == "secret-raw":
                    return self.send(result + self.headers["Authorization"].encode(), "image/png")
                if self.server.mode == "secret-license":
                    return self.send(
                        {"b64_json": b64encode(result).decode(), "license": self.headers["Authorization"]}
                    )
                return self.send(
                    {"data": [{"b64_json": b64encode(result).decode()}], "license": "Synthetic fixture"}
                )
            return self.send({}, status=404)
        finally:
            with self.server.lock:
                self.server.active -= 1


@contextmanager
def media_server():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Endpoint)
    server.started, server.release, server.polled, server.cancelled = Event(), Event(), Event(), Event()
    server.release.set()
    server.active = server.peak = 0
    server.calls, server.mode, server.lock = [], "", Lock()
    server.base = f"http://127.0.0.1:{server.server_port}/v1"
    thread = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.025}, daemon=True)
    thread.start()
    try:
        yield server
    finally:
        server.release.set()
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)
