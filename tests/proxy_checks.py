"""Opt-in local HTTPS acceptance with a staged source tree or verified image IDs.

Run from the root with python -m tests.proxy_checks. No pull or image rebuild.
Only local image runtimes, throwaway volumes, isolated browser and synthetic input.
"""

import argparse
import hashlib
import json
import re
import shutil
import socket
import subprocess
import tempfile
import time
from pathlib import Path
from uuid import uuid4

from .ops_probe import silence
from .ops_smoke import ROOT, Stack

PREFIX = "/labor/chatbob"
WEB = "chatbob-web:local"
CODE = "chatbob-code:dev"


def fingerprint(directory):
    digest = hashlib.sha256()
    for path in sorted(directory.rglob("*")):
        if path.is_file():
            digest.update(path.relative_to(directory).as_posix().encode("utf-8") + b"\0")
            digest.update(hashlib.sha256(path.read_bytes()).digest())
    return digest.hexdigest()


class Proof(Stack):
    expected_images = None

    def __init__(self, path):
        super().__init__(path, with_code=True)
        self.directory = path
        self.origin = "https://127.0.0.1:18435"
        self.url = self.origin + PREFIX
        self.env.update(
            CHATBOB_PREFIX=PREFIX,
            CHATBOB_ORIGIN=self.origin,
            CHATBOB_TLS_PORT="18435",
            CHATBOB_PORT="18436",
            CHATBOB_IMAGE=WEB,
        )
        self.env = {k: v for k, v in self.env.items() if not k.startswith("VITE_")}
        self.report["prefix"] = PREFIX

    def stage(self):
        path = self.directory
        for file in (ROOT / "server").rglob("*"):
            if file.is_file() and file.suffix in {".py", ".sql"}:
                assert not file.is_symlink() and file.resolve().is_relative_to(ROOT / "server")
                target = path / file.relative_to(ROOT)
                target.parent.mkdir(exist_ok=True, parents=True)
                shutil.copyfile(file, target)
        for file in ("deploy/code_worker.py", "tests/proxy_checks_probe.py"):
            shutil.copyfile(ROOT / file, path / Path(file).name)
        print("Building the current UI into a temporary directory", flush=True)
        subprocess.run(
            [
                "node",
                "--input-type=module",
                "-e",
                "import {build} from 'vite'; await build({envFile:false,logLevel:'error',build:{outDir:process.argv[1]}})",
                str(path / "dist"),
            ],
            cwd=ROOT,
            env=self.env,
            timeout=120,
            check=True,
        )
        assert (path / "dist" / "index.html").is_file()
        self.report["build"] = {
            "package": json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"],
            "serverSha256": fingerprint(path / "server"),
            "distSha256": fingerprint(path / "dist"),
            "codeSha256": hashlib.sha256((path / "code_worker.py").read_bytes()).hexdigest(),
            "proxySha256": hashlib.sha256((ROOT / "deploy/nginx.conf").read_bytes()).hexdigest(),
        }

        def mount(local, target):
            return {
                "type": "bind",
                "source": str(path / local),
                "target": target,
                "read_only": True,
                "bind": {"create_host_path": False},
            }

        services = {
            "app": {"volumes": [mount("server", "/app/server"), mount("dist", "/app/dist")]},
            "probe": {
                "image": WEB,
                "entrypoint": ["python", "-I", "/long.py"],
                "volumes": [mount("proxy_checks_probe.py", "/long.py")],
            },
            "code": {"image": CODE, "volumes": [mount("code_worker.py", "/worker.py")]},
            "tls": {},
        }
        for item in services.values():
            item.update(restart="no", pull_policy="never")
        overlay = path / "proof.json"
        overlay.write_text(json.dumps({"services": services}), encoding="utf-8")
        self.opts.extend(("-f", str(overlay)))

    def unused(self):
        label = "label=com.docker.compose.project=" + self.project
        for args in (("ps", "-aq"), ("volume", "ls", "-q"), ("network", "ls", "-q")):
            assert not self.docker(*args, "--filter", label)

    def launch(self):
        if not __debug__:
            raise RuntimeError("Run with Python assertions enabled")
        endpoint = self.docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}")
        if self.env.get("DOCKER_HOST") and not self.env.get("DOCKER_CONTEXT"):
            endpoint = self.env["DOCKER_HOST"]
        assert endpoint.startswith(("npipe:////./pipe/", "unix:///")), "Local Docker only"
        assert re.fullmatch("chatbob-ops-[a-f0-9]{12}", self.project)
        self.unused()
        for port in (18435, 18436):
            with socket.socket() as sock:
                sock.bind(("127.0.0.1", port))
        self.stage()
        config = json.loads(self.compose("config", "--format", "json"))
        assert config["name"] == self.project and config["networks"]["private"]["internal"]
        assert all(
            v["name"].startswith(self.project + "_") and not v.get("external")
            for v in config["volumes"].values()
        )
        for v in config["volumes"].values():
            assert not self.docker("volume", "ls", "-q", "--filter", "name=^" + v["name"] + "$")
        assert all(
            p["host_ip"] == "127.0.0.1" for s in config["services"].values() for p in s.get("ports", [])
        )
        assert config["services"]["code"]["network_mode"] == "none"
        for name in ("app", "probe"):
            assert set(config["services"][name]["networks"]) == {"private"}
        self.report["docker"] = self.docker("info", "--format", "{{.ServerVersion}} / {{.KernelVersion}}")
        self.report["compose"] = self.docker("compose", "version", "--short")
        images = {}
        services = ["app", "probe", "code", "tls"]
        if self.expected_images:
            services.append("office")
            assert config["services"]["office"]["network_mode"] == "none"
        for name in services:
            service = config["services"][name]
            assert (
                service["read_only"] and service["user"] == "10001:10001" and "ALL" in service["cap_drop"]
            )
            assert all(v["read_only"] for v in service["volumes"] if v["type"] == "bind")
            assert service["pull_policy"] == "never"
            images[name] = self.docker("image", "inspect", service["image"], "--format", "{{.Id}}")
            if self.expected_images and name in self.expected_images:
                assert images[name] == self.expected_images[name], f"Unexpected {name} image"
                if name != "probe":
                    assert all(
                        v["type"] == "volume" and v["source"] in config["volumes"]
                        for v in service["volumes"]
                    ), "No source overlays in image mode"
        self.report["runtimeImages"] = images
        self.report["runtimeImageBytes"] = {
            name: int(self.docker("image", "inspect", image, "--format", "{{.Size}}"))
            for name, image in images.items()
            if name != "probe"
        }
        self.initialized = True
        print("Launching private project", self.project, flush=True)
        self.compose(
            "up", "-d", "--wait", "--wait-timeout", "120", "--no-build", "--pull", "never", *images
        )
        for name, expected in images.items():
            container = self.compose("ps", "-q", name)
            assert self.docker("inspect", "--format", "{{.Image}}", container) == expected
            if self.expected_images and name in ("app", "code", "office"):
                mounts = json.loads(self.docker("inspect", "--format", "{{json .Mounts}}", container))
                assert all(
                    m["Type"] != "bind"
                    and m["Destination"]
                    not in ("/app", "/app/dist", "/app/server", "/worker.py", "/runtime")
                    for m in mounts
                )
        net = self.compose(
            "exec",
            "-T",
            "code",
            "python",
            "-I",
            "-c",
            "import os;print(','.join(os.listdir('/sys/class/net')))",
        )
        assert net == "lo"
        self.report["codeNetwork"] = net
        self.report["runtimePython"] = self.compose("exec", "-T", "app", "python", "--version")
        self.report["runtimeWasmtime"] = self.compose(
            "exec", "-T", "code", "/runtime/wasmtime", "--version"
        )

    def cleanup(self):
        if not getattr(self, "initialized", False):
            return
        assert re.fullmatch("chatbob-ops-[a-f0-9]{12}", self.project)
        self.compose("--profile", "maintenance", "down", "--volumes", "--timeout", "15")
        self.unused()
        self.report["testResourcesRemoved"] = True

    def setup(self, client):
        ready = client.get("boot").raise_for_status()
        assert ready.json()["setup"] and ready.headers["cache-control"] == "no-store"
        self.report["build"]["bootVersion"] = ready.json()["version"]
        if self.expected_images:
            assert self.report["build"]["bootVersion"] == self.report["build"]["package"]
        assert "default-src 'self'" in ready.headers["content-security-policy"]
        assert client.get(self.origin + "/api/ping").status_code == 404
        redirect = client.get(
            self.url, headers={"X-Forwarded-Host": "foreign.invalid", "X-Forwarded-Proto": "http"}
        )
        assert redirect.is_redirect and redirect.headers["location"] == PREFIX + "/"
        self.report["redirect"] = redirect.headers["location"]
        for headers in ({"Origin": "https://foreign.invalid"}, {"Sec-Fetch-Site": "cross-site"}):
            rejected = client.post("setup", headers=headers, json={})
            assert rejected.status_code == 403 and "no-store" in rejected.headers["cache-control"]
        code = self.compose("exec", "-T", "app", "python", "-m", "server.maintenance", "setup-code")
        opened = client.post(
            "setup", json={**self.admin, "name": "Test", "registration": "closed", "code": code}
        ).raise_for_status()
        cookie = opened.headers["set-cookie"].lower()
        assert all(k in cookie for k in ("secure", "httponly", "samesite=strict", "path=" + PREFIX + "/"))
        assert not self.compose(
            "exec", "-T", "app", "python", "-m", "server.maintenance", "setup-code", check=False
        )
        self.report["auth"] = {"secureCookie": True, "crossOriginRejected": True, "bootstrapDisabled": True}
        if self.expected_images:
            workers = client.post("admin/workers").raise_for_status().json()["workers"]
            assert all(workers[s]["state"] == "ok" for s in ("office", "code"))
            self.report["workers"] = {s: workers[s]["state"] for s in ("office", "code")}
        client.patch("admin/settings", json={"allowInternal": True, "allowCode": True}).raise_for_status()

        def fixture(name, port, idle):
            return (
                client.put(
                    "connections/new",
                    json={
                        "name": name,
                        "url": f"http://probe:{port}/v1",
                        "protocol": "chat",
                        "internal": True,
                        "forwarding": False,
                        "approved": True,
                        "idle": idle,
                    },
                )
                .raise_for_status()
                .json()["id"]
            )

        connection = fixture("Synthetic", 18589, 1)
        live = fixture("Synthetic Audio", 18590, 10)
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
        client.put(
            "services/realtime",
            json={
                "connection": live,
                "model": "voice-test",
                "transcriptionModel": "transcribe-test",
                "voice": "lang",
            },
        ).raise_for_status()
        return model

    def access(self):
        print("Checking API key creation, displayed scope and revocation in Chromium", flush=True)
        result = subprocess.run(
            ["node", "tests/proxy_checks_access.mjs", self.url, self.pin],
            check=False,
            cwd=ROOT,
            env=self.env,
            input=json.dumps(self.admin),
            capture_output=True,
            encoding="utf-8",
            timeout=75,
        )
        if result.returncode:
            message = re.search(r"Synthetic API profile check failed at [a-z]+", result.stderr)
            raise RuntimeError(message.group() if message else "Profile test could not run")
        self.report["profile"] = json.loads(result.stdout)

    def transfer(self, client):
        print("Checking synthetic PCM and large binary roundtrip", flush=True)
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
        large = silence(550)
        start = time.monotonic()
        media = client.post("files", files={"file": ("silent.wav", large)}).raise_for_status().json()["id"]
        assert client.get("files/" + media + "/download").raise_for_status().content == large
        elapsed = time.monotonic() - start
        too_large = client.post("files", files={"file": ("too-large.wav", silence(1050))})
        assert too_large.status_code == 413
        self.report["transfer"] = {
            "bytes": len(large),
            "roundtripSeconds": round(elapsed, 3),
            "oversizeStatus": 413,
        }

    def code(self, client):
        print("Checking reviewed jobs through the actual WASI worker", flush=True)
        file = (
            client.post("files", files={"file": ("Test.txt", b"10\n12\n20\n", "text/plain")})
            .raise_for_status()
            .json()
        )
        ref = {key: file[key] for key in ("id", "name", "rev")}
        self.report["code"] = {}
        for lang, text in {
            "py": 'print(sum(map(int,files["Test.txt"].split())))',
            "js": 'console.log(files["Test.txt"].trim().split("\\n").map(Number).reduce((a,b)=>a+b,0));',
        }.items():
            body = {"lang": lang, "code": text, "files": [ref]}
            plan = client.post("code/plan", json=body).raise_for_status().json()
            body.update(approval=plan["approval"], reviewed=True)
            assert client.post("code/run", json={**body, "files": []}).status_code == 428
            result = client.post("code/run", json=body).raise_for_status().json()
            assert (
                result["state"] == "done" and result["stdout"].strip() == "42" and not result["stderr"]
            ), lang
            assert client.post("code/run", json=body).status_code == 409
            self.report["code"][lang] = {"ms": result["ms"], "changedInput": 428, "replay": 409, "sum": 42}

    def stream(self, client, model):
        print("Checking unbuffered HTTPS, reconnect, complete deltas and timeout", flush=True)
        token = (
            client.post(
                "security/api",
                json={"name": "SSE", "models": [model], "actions": ["chat"], "localOnly": True},
            )
            .raise_for_status()
            .json()["token"]
        )
        headers = {"Authorization": "Bearer " + token}
        question = {"text": "synthetic-long", "request": uuid4().hex, "models": [model]}
        plan = client.post("v1/plan", headers=headers, json=question).raise_for_status().json()
        assert not plan["consent"] and plan["local"]
        start = time.monotonic()
        receipt = client.post("v1/send", headers=headers, json=question).raise_for_status().json()
        lookup = (
            client.post("v1/requests/status", headers=headers, json={"request": question["request"]})
            .raise_for_status()
            .json()
        )
        assert lookup == {"received": True, **receipt}
        path = "v1/messages/" + receipt["answers"][0]
        expected = "".join(f"{i:02} Test " * 512 for i in range(96))
        first = None
        snapshot = {}
        text = ""
        count = 0
        delta = 0
        for reconnect in (False, True):
            started = False
            params = {"delta": "true", "after": snapshot.get("seq", -1)}
            with client.stream("GET", path + "/events", headers=headers, params=params) as response:
                response.raise_for_status()
                assert response.headers["content-type"].startswith("text/event-stream")
                assert response.headers["cache-control"] == "no-store, no-transform"
                for line in response.iter_lines():
                    if not line.startswith("data: "):
                        continue
                    frame = json.loads(line[6:])
                    if "append" in frame:
                        assert (
                            started and frame["base"] == snapshot["seq"] and frame["seq"] > snapshot["seq"]
                        )
                        text += frame["append"]
                        delta += 1
                    else:
                        assert frame["text"].startswith(text)
                        text = frame["text"]
                    snapshot = frame
                    assert expected.startswith(text)
                    started = True
                    count += 1
                    if text and first is None:
                        first = time.monotonic() - start
                    if not reconnect and delta >= 3:
                        break
            assert started
        total = time.monotonic() - start
        assert snapshot["state"] == "done" and text == expected and total > 12
        assert first and first < total - 5 and count > 20 and delta > 10
        assert client.get(path, headers=headers).raise_for_status().json()["text"] == text
        self.report["sse"] = {
            "characters": len(text),
            "events": count,
            "deltas": delta,
            "reconnect": True,
            "firstTextSeconds": round(first, 3),
            "totalSeconds": round(total, 3),
        }
        session = next(
            s
            for s in client.get("sessions").raise_for_status().json()
            if s["kind"] == "api" and s["device"] == "SSE"
        )
        client.delete("sessions/" + session["id"]).raise_for_status()
        assert client.get(path, headers=headers).status_code == 401
        start = time.monotonic()
        question.update(text="timeout-test", request=uuid4().hex)
        mid = client.post("send", json=question).raise_for_status().json()["answers"][0]
        with client.stream("GET", "messages/" + mid + "/events") as response:
            response.raise_for_status()
            for line in response.iter_lines():
                if line.startswith("data: "):
                    snapshot = json.loads(line[6:])
        assert snapshot["state"] == "failed" and "Zeitüberschreitung" in str(snapshot["meta"]["error"])
        self.report["timeout"] = {
            "idleSeconds": 1,
            "seconds": round(time.monotonic() - start, 3),
            "state": "failed",
        }


class CandidateProof(Proof):
    """Run the actual artifacts. Only the diagnostic service receives a script."""

    def __init__(self, path, args):
        super().__init__(path)
        self.tag = args.image_tag
        self.expected_images = {
            "app": args.web_id,
            "probe": args.web_id,
            "office": args.office_id,
            "code": args.code_id,
        }

    def stage(self):
        path = self.directory
        web = "chatbob-ops-web:" + self.tag
        office = "chatbob-ops-office:" + self.tag
        code = "chatbob-ops-code:" + self.tag
        self.env.update(CHATBOB_IMAGE=web, CHATBOB_OFFICE_IMAGE=office)
        script = path / "proxy_checks_probe.py"
        shutil.copyfile(ROOT / "tests/proxy_checks_probe.py", script)
        services = {
            "app": {"image": web},
            "office": {"image": office},
            "code": {"image": code},
            "tls": {},
            "probe": {
                "image": web,
                "entrypoint": ["python", "-I", "/long.py"],
                "volumes": [
                    {
                        "type": "bind",
                        "source": str(script),
                        "target": "/long.py",
                        "read_only": True,
                        "bind": {"create_host_path": False},
                    }
                ],
            },
        }
        for item in services.values():
            item.update(restart="no", pull_policy="never")
        overlay = path / "candidate.json"
        overlay.write_text(json.dumps({"services": services}), encoding="utf-8")
        self.opts.extend(("-f", str(overlay)))
        self.report["build"] = {
            "tag": self.tag,
            "package": self.tag.split("-")[0],
            "sourceOverlays": False,
            "proxySha256": hashlib.sha256((ROOT / "deploy/nginx.conf").read_bytes()).hexdigest(),
        }

    def launch(self):
        super().launch()
        self.report["officeNetwork"] = self.compose(
            "exec",
            "-T",
            "office",
            "python",
            "-I",
            "-c",
            "import os;print(','.join(os.listdir('/sys/class/net')))",
        )
        assert self.report["officeNetwork"] == "lo"
        self.report["libreoffice"] = self.compose("exec", "-T", "office", "libreoffice", "--version")
        self.report["tesseract"] = self.compose(
            "exec", "-T", "office", "tesseract", "--version"
        ).splitlines()[0]
        self.report["nginx"] = self.compose("exec", "-T", "tls", "sh", "-c", "nginx -v 2>&1")
        # Inspect only the shipped source and asset directories, never mutable data.
        self.report["build"].update(
            json.loads(
                self.compose(
                    "exec",
                    "-T",
                    "app",
                    "python",
                    "-I",
                    "-c",
                    r"""
from pathlib import Path
import os,hashlib,json
assert os.geteuid()==10001
root=Path('/app')
assert {p.name for p in root.iterdir()}=={'dist','server','.venv'}
def digest(path):
    h=hashlib.sha256()
    for file in sorted(path.rglob('*')):
        assert not file.is_symlink()
        assert file.name not in ('.local','.data','setup.txt','secrets','__pycache__')
        assert not file.name.startswith('.env') and '.sqlite' not in file.name
        assert not file.name.endswith(('.key','.pem','.cba','.cbp','.cvk','.p12','.pfx','.secret','.token'))
        if file.is_file():
            h.update(file.relative_to(path).as_posix().encode('utf-8')+b'\0')
            h.update(hashlib.sha256(file.read_bytes()).digest())
    return h.hexdigest()
print(json.dumps(dict(serverSha256=digest(root/'server'),distSha256=digest(root/'dist'))))
""",
                )
            )
        )
        for worker in ("office", "code"):
            self.report["build"][worker + "Sha256"] = self.compose(
                "exec",
                "-T",
                worker,
                "python",
                "-I",
                "-c",
                "import hashlib,os,pathlib; assert os.geteuid()==10001; print(hashlib.sha256(pathlib.Path('/worker.py').read_bytes()).hexdigest())",
            )

    def transfer(self, client):
        # Reuse the Office, OCR, FFmpeg and offline probes of the local smoke test.
        oid, original = Stack.transfer(self, client)
        self.office_file = (oid, original)

    def restart_office(self, client):
        from io import BytesIO

        from pypdf import PdfReader

        oid, original = self.office_file
        self.compose("start", "--wait", "--wait-timeout", "70", "office")
        workers = client.post("admin/workers").raise_for_status().json()["workers"]
        assert workers["office"]["state"] == "ok"
        assert client.get("files/" + oid + "/download").raise_for_status().content == original
        pdf = client.get("files/" + oid + "/download?format=pdf").raise_for_status().content
        pages = PdfReader(BytesIO(pdf)).pages
        text = "\n".join(page.extract_text() for page in pages)
        assert "Speicher" in text and "Netzwerk" in text
        self.report["officeRestart"] = {
            "state": "ok",
            "pdfPages": len(pages),
            "originalUnchanged": True,
            "expectedText": True,
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--image-tag", help="Local chatbob-ops-{web,office,code} tag, requires all three SHA-256 IDs"
    )
    for role in ("web", "office", "code"):
        parser.add_argument("--" + role + "-id")
    args = parser.parse_args()
    ids = [args.web_id, args.office_id, args.code_id]
    image_mode = any(value is not None for value in (args.image_tag, *ids))
    if image_mode and (
        not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9._-]{1,60})?", args.image_tag or "")
        or not all(re.fullmatch(r"sha256:[0-9a-f]{64}", v or "") for v in ids)
    ):
        parser.error("Provide the complete --image-tag, --web-id, --office-id and --code-id")
    with tempfile.TemporaryDirectory(prefix="chatbob-proof-") as directory:
        proof = CandidateProof(Path(directory), args) if image_mode else Proof(Path(directory))
        try:
            proof.launch()
            proof.browser()
            with proof.client() as client:
                model = proof.setup(client)
                proof.access()
                proof.websocket(client)
                proof.code(client)
                proof.transfer(client)
                proof.stream(client, model)
                proof.report["resources"] = proof.stats(("app", "tls", "probe"))
                if isinstance(proof, CandidateProof):
                    proof.restart_office(client)
                    proof.report["afterOfficeRestart"] = proof.stats(("app", "tls", "probe", "office"))
        finally:
            proof.cleanup()
        print(json.dumps(proof.report, indent=2))


if __name__ == "__main__":
    main()
