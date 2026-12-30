"""Opt-in proof of the whole local stack. Run with uv run python -m tests.ops_smoke."""

from __future__ import annotations

import argparse
import base64
import datetime as dt
import hashlib
import ipaddress
import json
import os
import platform
import re
import secrets
import socket
import ssl
import subprocess
import tempfile
import time
from pathlib import Path
from uuid import uuid4

import httpx
from cryptography import x509
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives import serialization as sr
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID
from websockets.exceptions import InvalidStatus
from websockets.sync.client import connect

from .ops_probe import silence

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "tests" / "fixtures"
PREFIX = "/chatbob"


def test_certificate(directory):
    """Make an ephemeral test-only certificate. Do not install it in any trust store."""
    directory.mkdir(mode=0o755)
    directory.chmod(0o755)  # Only this child of the 0700 test directory is mounted.
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Chatbob test")])
    now = dt.datetime.now(dt.UTC)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - dt.timedelta(minutes=5))
        .not_valid_after(now + dt.timedelta(hours=2))
        .add_extension(
            x509.SubjectAlternativeName(
                [x509.IPAddress(ipaddress.ip_address("127.0.0.1")), x509.DNSName("localhost")]
            ),
            False,
        )
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), True)
        .add_extension(x509.ExtendedKeyUsage([x509.ExtendedKeyUsageOID.SERVER_AUTH]), True)
        .sign(key, hashes.SHA256())
    )
    chain = directory / "fullchain.pem"
    chain.write_bytes(cert.public_bytes(sr.Encoding.PEM))
    pk = directory / "privkey.pem"
    pk.write_bytes(key.private_bytes(sr.Encoding.PEM, sr.PrivateFormat.PKCS8, sr.NoEncryption()))
    for path in (chain, pk):
        path.chmod(0o644)
    pin = key.public_key().public_bytes(sr.Encoding.DER, sr.PublicFormat.SubjectPublicKeyInfo)
    return ssl.create_default_context(cafile=str(chain)), base64.b64encode(
        hashlib.sha256(pin).digest()
    ).decode()


def ports():
    with socket.socket() as a, socket.socket() as b:
        a.bind(("127.0.0.1", 0))
        b.bind(("127.0.0.1", 0))
        return str(a.getsockname()[1]), str(b.getsockname()[1])


class Stack:
    def __init__(self, path, with_code=False, with_voice=False):
        self.project = "chatbob-ops-" + uuid4().hex[:12]
        self.ssl, self.pin = test_certificate(path / "tls")
        port, tls_port = ports()
        self.origin = "https://127.0.0.1:" + tls_port
        self.url = self.origin + PREFIX
        self.env = {k: v for k, v in os.environ.items() if not k.startswith(("COMPOSE_", "CHATBOB_"))}
        env_file = path / "empty.env"
        env_file.touch()
        self.env.update(
            CHATBOB_PORT=port,
            CHATBOB_TLS_PORT=tls_port,
            CHATBOB_PREFIX=PREFIX,
            CHATBOB_ORIGIN=self.origin,
            CHATBOB_TLS_CERT_DIR=str(path / "tls"),
        )
        self.opts = [
            "compose",
            "--env-file",
            str(env_file),
            "-p",
            self.project,
            "-f",
            "compose.yaml",
            "-f",
            "deploy/proxy.yaml",
            "-f",
            "tests/ops_overlay.yaml",
        ]
        self.report = {"timestamp": dt.datetime.now(dt.UTC).isoformat(timespec="seconds")}
        self.optional = ("code",) if with_code else ()
        self.addons = self.optional
        if with_voice:
            self.opts.extend(("-f", "deploy/voice/compose.yaml", "-f", "tests/ops_voice.yaml"))
            self.addons += ("voice",)
        if with_code:
            self.opts.extend(("--profile", "code"))
        self.admin = {"email": "operator@example.test", "password": secrets.token_urlsafe(28)}

    def docker(self, *args, data=None, check=True, timeout=300):
        result = subprocess.run(
            ["docker", *args],
            check=False,
            cwd=ROOT,
            env=self.env,
            input=data,
            capture_output=True,
            timeout=timeout,
            encoding="utf-8",
            errors="replace",
        )
        if check and result.returncode:
            # Never include passwords, setup codes, logs or document bodies.
            raise RuntimeError(
                f"Docker returned {result.returncode} for {args[0]}: {result.stderr[-1100:]}"
            )
        return result.stdout.strip()

    def compose(self, *args, **kwargs):
        return self.docker(*self.opts, *args, **kwargs)

    def launch(self):
        endpoint = self.docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}")
        if self.env.get("DOCKER_HOST") and not self.env.get("DOCKER_CONTEXT"):
            endpoint = self.env["DOCKER_HOST"]
        assert endpoint.startswith(("npipe:////./pipe/", "unix:///")), "Local Docker only"
        assert not self.docker("ps", "-aq", "--filter", "label=com.docker.compose.project=" + self.project)
        assert not self.docker(
            "volume", "ls", "-q", "--filter", "label=com.docker.compose.project=" + self.project
        )
        config = json.loads(self.compose("config", "--format", "json"))
        assert config["name"] == self.project and config["networks"]["private"]["internal"]
        assert all(v["name"].startswith(self.project + "_") for v in config["volumes"].values())
        assert all(
            p["host_ip"] == "127.0.0.1" for s in config["services"].values() for p in s.get("ports", [])
        )
        assert config["services"]["office"]["network_mode"] == "none"
        if self.optional:
            assert config["services"]["code"]["network_mode"] == "none"
        if "voice" in self.addons:
            assert config["networks"]["speech"]["internal"]
            assert set(config["services"]["app"]["networks"]) == {"private", "speech"}
            speech = config["services"]["voice"]
            assert set(speech["networks"]) == {"speech"} and not speech.get("ports")
            assert speech["read_only"] and "ALL" in speech["cap_drop"]
        for service in ("app", "office", "tls", *self.optional):
            item = config["services"][service]
            assert item["read_only"] and item["user"] == "10001:10001" and "ALL" in item["cap_drop"]
        self.report["docker"] = self.docker("info", "--format", "{{.ServerVersion}} / {{.KernelVersion}}")
        self.report["compose"] = self.docker("compose", "version", "--short")
        self.report["platform"] = platform.system()
        self.report["engineCpu"] = int(self.docker("info", "--format", "{{.NCPU}}"))
        self.report["engineRamBytes"] = int(self.docker("info", "--format", "{{.MemTotal}}"))
        self.report["imagesBytes"] = {}
        self.initialized = True
        print("Building isolated test stack", self.project, flush=True)
        started = time.monotonic()
        self.compose("build", "--quiet", "app", "office", *self.addons, timeout=1800)
        self.report["buildSeconds"] = round(time.monotonic() - started, 2)
        for tag in ("web", "office", *self.addons):
            self.report["imagesBytes"][tag] = int(
                self.docker(
                    "image", "inspect", self.project + "-" + tag + ":local", "--format", "{{.Size}}"
                )
            )
        started = time.monotonic()
        self.compose("up", "-d", "--wait", "--wait-timeout", "120", "--no-build")
        self.report["startSeconds"] = round(time.monotonic() - started, 2)
        self.report["officeNetwork"] = self.compose(
            "exec",
            "-T",
            "office",
            "python",
            "-c",
            "import os; print(','.join(os.listdir('/sys/class/net')))",
        )
        assert self.report["officeNetwork"] == "lo"
        # Check the shipped application files, without reading any mounted secrets.
        self.report["isolation"] = json.loads(
            self.compose(
                "exec",
                "-T",
                "app",
                "python",
                "-c",
                """import json, os, pathlib
root = pathlib.Path('/app')
assert os.geteuid() == 10001
assert {p.name for p in root.iterdir()} == {'dist', 'server', '.venv'}
for tree in ('dist','server'):
    for path in (root / tree).rglob('*'):
        assert path.name not in ('.local','.data','setup.txt','secrets','__pycache__')
        assert not path.name.startswith('.env')
        assert not path.name.endswith(('.key','.pem','.cba','.cbp','.cvk','.p12','.pfx','.secret','.token'))
        assert '.sqlite' not in path.name
print(json.dumps(dict(uid=os.geteuid(),unexpectedAppFiles=0)))
""",
            )
        )
        self.report["libreoffice"] = self.compose("exec", "-T", "office", "libreoffice", "--version")
        self.report["tesseract"] = self.compose(
            "exec", "-T", "office", "tesseract", "--version"
        ).splitlines()[0]
        self.report["nginx"] = self.compose("exec", "-T", "tls", "sh", "-c", "nginx -v 2>&1")
        self.report["idle"] = self.stats()

    def stats(self, services=("app", "office", "tls")):
        result = {}
        for service in (*services, *self.addons):
            values = self.compose(
                "exec",
                "-T",
                service,
                "sh",
                "-c",
                "cd /sys/fs/cgroup && cat memory.current memory.peak && awk '/^usage_usec /{print $2}' cpu.stat",
            )
            current, peak, cpu = map(int, values.splitlines())
            result[service] = {
                "currentBytes": current,
                "peakBytes": peak,
                "cpuSeconds": round(cpu / 1e6, 3),
            }
        return result

    def cleanup(self):
        if not getattr(self, "initialized", False):
            return
        assert re.fullmatch("chatbob-ops-[a-f0-9]{12}", self.project)
        # Compose omits volumes referenced only by services in inactive profiles.
        self.compose("--profile", "maintenance", "down", "--volumes", "--timeout", "15")
        for tag in ("web", "office", *self.addons):
            self.docker("image", "rm", self.project + "-" + tag + ":local", check=False)
        assert not self.docker(
            "volume", "ls", "-q", "--filter", "label=com.docker.compose.project=" + self.project
        )
        self.report["testVolumesRemoved"] = True

    def client(self):
        return httpx.Client(
            base_url=self.url + "/api/",
            verify=self.ssl,
            headers={"X-Chatbob": "1", "Origin": self.origin},
            timeout=90,
            trust_env=False,
        )

    def browser(self):
        print("Checking TLS and prefix in Chromium", flush=True)
        result = subprocess.run(
            ["node", "tests/ops_browser.mjs", self.url, self.pin],
            check=False,
            cwd=ROOT,
            env=self.env,
            capture_output=True,
            timeout=75,
            encoding="utf-8",
            errors="replace",
        )
        if result.returncode:
            raise RuntimeError("Browser check failed: " + result.stderr[-1000:])
        self.report["browser"] = json.loads(result.stdout)

    def local_speech(self, client):
        print("Checking manual Excel work before setup and the local speech shortcut", flush=True)
        result = subprocess.run(
            ["node", "tests/ops_voice.mjs", self.url, self.pin],
            input=json.dumps(self.admin),
            cwd=ROOT,
            env=self.env,
            check=False,
            capture_output=True,
            timeout=75,
            encoding="utf-8",
            errors="replace",
        )
        if result.returncode:
            raise RuntimeError("First workbook or speech setup failed: " + result.stderr[-1000:])
        self.report["speechSetup"] = json.loads(result.stdout)
        catalog = client.get("catalog").raise_for_status().json()
        assert not catalog["models"]

        def route(kind):
            slot = catalog["services"][kind]
            assert not slot["external"]
            return {"connection": slot["connection"], "connectionRev": slot["rev"], "model": slot["model"]}

        wav = (
            client.post(
                "voice/tts", json={**route("tts"), "text": "Heute ist ein schöner Tag.", "voice": "de"}
            )
            .raise_for_status()
            .content
        )
        assert wav.startswith(b"RIFF")
        text = (
            client.post(
                "voice/stt",
                files={"file": ("sample.wav", wav, "audio/wav")},
                data={"language": "de", "scope": json.dumps(route("stt"))},
            )
            .raise_for_status()
            .json()["text"]
        )
        assert "tag" in text.lower()
        self.report["speechSetup"].update(germanKeyword=True, wavBytes=len(wav))

    def setup(self, client):
        ready = client.get("boot").raise_for_status()
        assert ready.json()["setup"]
        assert (
            ready.headers["cache-control"] == "no-store"
            and "default-src 'self'" in ready.headers["content-security-policy"]
        )
        assert client.get(self.origin + "/api/ping").status_code == 404
        assert (
            client.post("setup", headers={"Origin": "https://foreign.example.test"}, json={}).status_code
            == 403
        )
        assert client.post("setup", headers={"Sec-Fetch-Site": "cross-site"}, json={}).status_code == 403
        code = self.compose("exec", "-T", "app", "python", "-m", "server.maintenance", "setup-code")
        opened = client.post(
            "setup", json={**self.admin, "name": "Test", "registration": "closed", "code": code}
        ).raise_for_status()
        cookie = opened.headers["set-cookie"].lower()
        assert all(k in cookie for k in ("secure", "httponly", "samesite=strict", "path=/chatbob/"))
        assert not self.compose(
            "exec", "-T", "app", "python", "-m", "server.maintenance", "setup-code", check=False
        )
        self.report["auth"] = {"secureCookie": True, "crossOriginRejected": True, "bootstrapDisabled": True}
        workers = client.post("admin/workers").raise_for_status().json()["workers"]
        assert workers["office"]["state"] == "ok"
        assert workers["code"]["state"] == ("ok" if self.optional else "absent")
        self.report["workers"] = workers
        if "voice" in self.addons:
            self.local_speech(client)
        else:
            client.patch("admin/settings", json={"allowInternal": True}).raise_for_status()
        connection = (
            client.put(
                "connections/new",
                json={
                    "name": "Synthetic",
                    "url": "http://probe:18589/v1",
                    "protocol": "chat",
                    "internal": True,
                    "forwarding": False,
                    "approved": True,
                    "idle": 1,
                },
            )
            .raise_for_status()
            .json()["id"]
        )
        model = (
            client.put(
                "models/new", json={"name": "Offline", "connection": connection, "exact": "test/stream"}
            )
            .raise_for_status()
            .json()["id"]
        )
        for kind in ("stt", "tts"):
            client.put(
                "services/" + kind,
                json={"connection": connection, "model": "test/" + kind, "voice": "test"},
            ).raise_for_status()
        return model

    def websocket(self, client):
        print("Checking WSS upgrade and authentication without an upstream connection", flush=True)
        endpoint = self.url.replace("https://", "wss://", 1) + "/api/voice/realtime"
        cookie = client.build_request("GET", "voice/realtime").headers["cookie"]
        options = {"ssl": self.ssl, "proxy": None, "open_timeout": 5, "close_timeout": 2}
        for origin, headers in ((self.origin, {}), ("https://foreign.invalid", {"Cookie": cookie})):
            try:
                with connect(endpoint, origin=origin, additional_headers=headers, **options):
                    raise AssertionError("Unexpected unauthenticated or foreign WebSocket upgrade")
            except InvalidStatus as e:
                assert e.response.status_code == 403
        with connect(endpoint, origin=self.origin, additional_headers={"Cookie": cookie}, **options) as ws:
            assert ws.response.status_code == 101
            ws.send("0" * 32)
            reply = json.loads(ws.recv(timeout=5))
            assert reply["type"] == "error" and reply["status"] == 428
        # A regular HTTP endpoint must never enter the WebSocket server.
        normal = client.get("ping", headers={"Connection": "Upgrade", "Upgrade": "websocket"})
        assert normal.status_code == 200
        self.report["websocket"] = {
            "status": 101,
            "missingLogin": 403,
            "crossOrigin": 403,
            "invalidTicket": 428,
            "regularHttp": normal.status_code,
        }

    def av(self):
        print("Checking a synthetic three-second video in the networkless worker", flush=True)
        ffmpeg = self.compose("exec", "-T", "office", "ffmpeg", "-version")
        self.report["ffmpeg"] = ffmpeg.splitlines()[0]
        self.report["ffmpegGplEnabled"] = "--enable-gpl" in ffmpeg
        self.report["av"] = json.loads(
            self.compose(
                "exec",
                "-T",
                "office",
                "python",
                "-I",
                "-c",
                r"""
import io, json, pathlib, socket, subprocess, tempfile, wave
with tempfile.TemporaryDirectory() as work:
    target = pathlib.Path(work) / 'fixture.mp4'
    subprocess.run(['ffmpeg','-nostdin','-hide_banner','-loglevel','error','-f','lavfi','-i',
                    'color=c=blue:s=64x48:r=1:d=3','-f','lavfi','-i','anullsrc=r=16000:cl=mono',
                    '-t','3','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-movflags',
                    '+faststart','-threads','1',str(target)],check=True,timeout=12)
    sample = target.read_bytes()

def job(fmt):
    with socket.socket(socket.AF_UNIX) as s:
        s.settimeout(35)
        s.connect('/bridge/office.sock')
        s.sendall(f'{fmt} {len(sample)}\n'.encode() + sample)
        with s.makefile('rb') as r:
            length = int(r.readline(32))
            assert 0 < length < 200000
            data = r.read(length)
            assert len(data) == length
            return data

audio, frame = job('av-audio-mp4'), job('av-frame-1-mp4')
with wave.open(io.BytesIO(audio), 'rb') as wav:
    assert wav.getframerate()==16000 and wav.getsampwidth()==2 and wav.getnchannels()==1
    assert 47000 <= wav.getnframes() < 50000
    assert not any(wav.readframes(wav.getnframes()))
assert frame.startswith(b'\xff\xd8') and frame.endswith(b'\xff\xd9')
print(json.dumps(dict(audioBytes=len(audio),frameBytes=len(frame),pcmRate=16000,channels=1)))
""",
                timeout=90,
            )
        )

    def transfer(self, client):
        print("Checking STT/TTS transport, large uploads, PDF and OCR", flush=True)
        setup = client.get("catalog").raise_for_status().json()["services"]

        def route(service):
            slot = setup[service]
            return {"connection": slot["connection"], "connectionRev": slot["rev"], "model": slot["model"]}

        recording = silence()
        transcript = (
            client.post(
                "voice/stt",
                files={"file": ("synthetic.wav", recording, "audio/wav")},
                data={"scope": json.dumps(route("stt"))},
            )
            .raise_for_status()
            .json()
        )
        assert transcript["text"] == "Testsignal"
        spoken = client.post(
            "voice/tts", json={**route("tts"), "text": transcript["text"]}
        ).raise_for_status()
        assert spoken.content == recording and spoken.headers["content-type"] == "audio/wav"
        self.report["voice"] = {"pcmBytes": len(recording), "transport": "synthetic"}

        def upload(name, data):
            return client.post("files", files={"file": (name, data)}).raise_for_status().json()["id"]

        large = silence(550)
        start = time.monotonic()
        media = upload("silent.wav", large)
        assert client.get("files/" + media + "/download").raise_for_status().content == large
        self.report["transfer"] = {
            "bytes": len(large),
            "roundtripSeconds": round(time.monotonic() - start, 3),
        }
        too_large = client.post("files", files={"file": ("too-large.wav", silence(1050))})
        assert too_large.status_code == 413
        self.report["transfer"]["oversizeStatus"] = too_large.status_code
        xlsx = (FIXTURES / "Kosten.xlsx").read_bytes()
        oid = upload("Kosten.xlsx", xlsx)
        start = time.monotonic()
        pdf = client.get("files/" + oid + "/download?format=pdf").raise_for_status()
        assert pdf.content.startswith(b"%PDF-")
        self.report["pdf"] = {"bytes": len(pdf.content), "seconds": round(time.monotonic() - start, 3)}
        pic = upload("Beleg.png", (FIXTURES / "Beleg.png").read_bytes())
        start = time.monotonic()
        ocr = client.post("files/" + pic + "/ocr", json={"page": 1}).raise_for_status().json()
        assert "2400" in ocr["text"]
        self.report["ocr"] = {"expectedText": True, "seconds": round(time.monotonic() - start, 3)}
        self.av()
        self.report["beforeOfficeStop"] = self.stats()
        self.compose("stop", "office")
        stopped = client.post("admin/workers").raise_for_status().json()["workers"]
        assert stopped["office"]["state"] in ("absent", "offline")
        self.report["stoppedOffice"] = stopped["office"]["state"]
        assert client.get("files/" + oid + "/download?format=pdf").status_code == 503
        return oid, xlsx

    def stream(self, client, model):
        print("Checking SSE while office is down, provider idle timeout", flush=True)
        for slow in (False, True):
            start = time.monotonic()
            question = {
                "text": "timeout-test" if slow else "synthetic",
                "request": uuid4().hex,
                "models": [model],
            }
            mid = client.post("send", json=question).raise_for_status().json()["answers"][0]
            first = None
            event = {}
            n = 0
            with client.stream("GET", "messages/" + mid + "/events") as response:
                response.raise_for_status()
                assert response.headers["content-type"].startswith("text/event-stream")
                for line in response.iter_lines():
                    if line.startswith("data: "):
                        n += 1
                        event = json.loads(line[6:])
                        if event.get("text") and first is None:
                            first = time.monotonic() - start
            total = time.monotonic() - start
            if slow:
                assert event["state"] == "failed" and "Zeitüberschreitung" in str(event["meta"]["error"])
                self.report["timeout"] = {"idleSeconds": 1, "seconds": round(total, 3), "state": "failed"}
            else:
                assert event["state"] == "done", event["meta"].get("error")
                assert (
                    event["text"] == "Test0123" * (1024 * 16) and first and total - first > 0.3 and n >= 3
                )
                self.report["sse"] = {
                    "officeOffline": True,
                    "characters": len(event["text"]),
                    "events": n,
                    "firstTextSeconds": round(first, 3),
                    "totalSeconds": round(total, 3),
                }

    def watch(self, client, oid):
        tomorrow = dt.datetime.now(dt.UTC) + dt.timedelta(days=1)
        body = {
            "title": "Kontrolle",
            "source": oid,
            "sourceRev": 1,
            "schedule": {
                "anchor": "Planung!D5",
                "changesOnly": True,
                "zone": "UTC",
                "start": tomorrow.replace(tzinfo=None).isoformat(timespec="minutes"),
                "repeat": "daily",
            },
        }
        plan = client.post("tasks/preview", json=body).raise_for_status().json()
        task = client.put("tasks/new", json={**body, "preview": plan["preview"]}).raise_for_status().json()
        client.post("tasks/" + task["id"] + "/now", json={"rev": task["rev"]}).raise_for_status()
        assert client.get("notifications").raise_for_status().json() == []
        return task

    def check_watch(self, client, oid, task):
        [restored] = client.get("tasks").raise_for_status().json()
        assert restored["id"] == task["id"] and restored["next"] == task["next"]
        assert restored["schedule"]["anchor"] == "Planung!D5"
        assert restored["state"] == "active" and restored["runs"][0]["state"] == "baseline"
        edit = {"base": 1, "changes": [{"target": "Planung!C3", "value": 165}], "ack": True}
        client.post("files/" + oid + "/commit", json=edit).raise_for_status()
        for _ in range(2):
            client.post("tasks/" + task["id"] + "/now", json={"rev": task["rev"]}).raise_for_status()
        [note] = client.get("notifications").raise_for_status().json()
        assert note["file"]["id"] == oid and note["file"]["anchor"] == "Planung!D5"
        assert note["comparedRev"] == 1 and note["sourceRev"] == 2
        self.report["restoredWatch"] = {
            "baselinePreserved": True,
            "schedulePreserved": True,
            "selectedTotalChanged": True,
            "notificationsAfterTwoChecks": 1,
        }

    def recover(self, client, file_check):
        print("Checking encrypted archives, rollback and re-authentication", flush=True)
        oid, xlsx = file_check
        task = self.watch(client, oid)
        secret, vault_secret = secrets.token_urlsafe(28), secrets.token_urlsafe(28)

        def ops(*args, pw=secret):
            return json.loads(self.compose("run", "--rm", "-T", "ops", *args, "--stdin", data=pw + "\n"))

        archive = "/backups/test.cba"
        start = time.monotonic()
        snap = ops("backup", archive)
        assert ops("verify", archive)["snapshot"] == snap["snapshot"]
        ops("key-backup", "/backups/key.cvk", pw=vault_secret)
        policy = ops("checkpoint", "/backups/permissions.cbp")
        assert ops("verify", "/backups/permissions.cbp", "--policy")["snapshot"] >= snap["snapshot"]
        tested = ops(
            "drill",
            archive,
            "--policy",
            "/backups/permissions.cbp",
            "--vault",
            "/backups/key.cvk",
            pw=secret + "\n" + vault_secret,
        )
        assert tested["snapshot"] == snap["snapshot"] and tested["policy"] == policy["snapshot"]
        self.report["backup"] = {
            "bytes": snap["bytes"],
            "offlineDrill": True,
            "allChecksSeconds": round(time.monotonic() - start, 3),
        }
        screen = client.get("admin/backups").raise_for_status().json()
        assert screen["last"]["backup"] == snap and screen["last"]["drill"] == tested
        assert screen["cleanup"]["recent"] is True
        self.report["cleanup"] = {"recent": True, "durationMs": screen["cleanup"]["durationMs"]}
        self.report["beforeRecovery"] = self.stats(("app", "tls"))
        self.compose("stop", "app")
        start = time.monotonic()
        restored = ops("restore", archive, "--to", "/data/recovered")
        assert restored["snapshot"] == snap["snapshot"]
        self.report["backup"]["restoreSeconds"] = round(time.monotonic() - start, 3)
        self.env["CHATBOB_SLOT"] = "recovered"
        check = json.loads(self.compose("run", "--rm", "-T", "ops", "doctor"))
        assert check["integrity"] == check["references"] == check["vault"] == "ok"
        self.report["database"] = {
            k: check[k] for k in ("integrity", "schema", "sqlite", "references", "vault")
        }
        self.compose("up", "-d", "--wait", "--wait-timeout", "120", "--no-build", "app", "office", "tls")
        assert client.get("admin/backups").status_code == 401
        client.post("login", json=self.admin).raise_for_status()
        assert client.get("files/" + oid + "/download").raise_for_status().content == xlsx
        self.check_watch(client, oid, task)
        status = client.get("admin/backups").raise_for_status().json()
        assert status["last"]["restore"]["snapshot"] == snap["snapshot"]
        self.report["database"].update(
            sizeBytes=status["size"], originalFileMatches=True, oldSessionRejected=True
        )
        self.report["afterRecovery"] = self.stats()

    def run(self):
        try:
            self.launch()
            self.browser()
            with self.client() as client:
                model = self.setup(client)
                self.websocket(client)
                file_check = self.transfer(client)
                self.stream(client, model)
                health = client.get("admin/health").raise_for_status().json()
                assert health["activity"]["errors"] == 1 and health["activity"]["finished"] == 2
                assert health["timing"]["providerFirst"]["count"] == 1
                assert health["process"]["memoryFree"] > 0
                self.report["monitor"] = {key: health[key] for key in ("activity", "timing", "process")}
                self.recover(client, file_check)
        finally:
            self.cleanup()
        return self.report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, help="Optional new path for the sanitized JSON result")
    parser.add_argument(
        "--with-code", action="store_true", help="Include the isolated code worker and verify PONG"
    )
    parser.add_argument(
        "--with-voice", action="store_true", help="Test the bundled speech service over its private network"
    )
    args = parser.parse_args()
    if not (FIXTURES / "Kosten.xlsx").is_file() or not (FIXTURES / "Beleg.png").is_file():
        from .fixtures import generate

        generate()
    with tempfile.TemporaryDirectory(prefix="chatbob-local-proof-") as folder:
        result = Stack(Path(folder), with_code=args.with_code, with_voice=args.with_voice).run()
    report = json.dumps(result, indent=2, ensure_ascii=False)
    print(report)
    if args.report:
        with args.report.open("x", encoding="utf-8") as output:
            output.write(report + "\n")


if __name__ == "__main__":
    main()
