"""T21: actual loopback TCP, forwarding simulation, no DNS or API outside this fixture."""

import asyncio
import socket
from http.server import HTTPServer
from io import BytesIO
from threading import Lock, Thread

import pytest
from docx import Document
from fastapi import HTTPException
from PIL import Image

from server import network
from server.db import db

from .gateway import Handler
from .helpers import ok, provider, start
from .test_boundaries import chat
from .test_chat import question
from .test_helpers import configure, confirm, run
from .test_voice import stt, tts


class Receiver(HTTPServer):
    def get_request(self):
        pair = super().get_request()
        self.connections.append(1)
        return pair


class Recorder(Handler):
    """Record only path and credential presence. Never retain a payload or credential."""

    def handle_one_request(self):
        try:
            super().handle_one_request()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            return

    def do_GET(self):
        self.server.arrivals.append((self.path, bool(self.headers.get("Authorization"))))
        super().do_GET()

    def do_POST(self):
        self.server.arrivals.append((self.path, bool(self.headers.get("Authorization"))))
        if self.path.startswith("/redirect/"):
            self.rfile.read(int(self.headers.get("Content-Length", 0)))
            self.send_response(307)
            self.send_header("Location", self.server.base + "/sink")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if self.path.startswith("/helper/") and self.server.offline:
            self.rfile.read(int(self.headers.get("Content-Length", 0)))
            self.send({"error": "discarded upstream text"}, 503)
            return
        super().do_POST()


@pytest.fixture
def lab(monkeypatch, tmp_path):
    # No persistent worker socket is consulted, even on a developer machine.
    monkeypatch.setenv("CHATBOB_BRIDGE", str(tmp_path / "absent.sock"))
    real_getaddrinfo = socket.getaddrinfo
    attempted = []

    def only_loopback(host, *args, **kwargs):
        if host not in ("127.0.0.1", "::1"):
            attempted.append("nonlocal-dns")
            raise OSError("Unconfigured DNS in test")
        return real_getaddrinfo(host, *args, **kwargs)

    monkeypatch.setattr(socket, "getaddrinfo", only_loopback)
    original = socket.socket.connect

    def connect(peer, address):
        if isinstance(address, tuple) and address[0] not in ("127.0.0.1", "::1"):
            attempted.append("nonlocal-connect")
            raise OSError("Not a loopback socket")
        return original(peer, address)

    monkeypatch.setattr(socket.socket, "connect", connect)
    with Receiver(("127.0.0.1", 18446), Recorder) as server:
        server.arrivals = []
        server.connections = []
        server.base = "http://127.0.0.1:18446"
        server.lock = Lock()
        server.delay = 0.001
        server.active = server.peak = server.calls = 0
        server.offline = False
        thread = Thread(target=server.serve_forever, args=(0.01,), daemon=True)
        thread.start()
        try:
            yield server
        finally:
            server.shutdown()
            thread.join(timeout=3)
            assert not attempted and not thread.is_alive()
            assert server.peak <= 1


def relay(a, lab):
    # A connection marked forwarding is subject to the same data-target policy as
    # a public HTTPS provider. The receiver cannot send anything off-machine.
    address = lab.base + "/relay"
    co, model = provider(
        a,
        address,
        name="Simulierter Weiterleiter",
        manual={"caps": {"vision": {"state": "manual", "reason": "Testbild"}}},
    )
    ok(
        a.put(
            "/api/connections/" + co,
            json={
                "name": "Simulierter Weiterleiter",
                "url": address,
                "protocol": "chat",
                "internal": True,
                "approved": True,
                "forwarding": True,
            },
        )
    )
    for kind in ("ocr", "title", "summary", "memory", "embedding", "rerank", "tts", "stt"):
        configure(a, co, kind)
    return co, model


def project_file(a, pid, name, content):
    return ok(a.post("/api/files", data={"project": pid}, files={"file": (name, content)}))["id"]


def test_T21_project_local_inheritance_preview_voice_titles_and_index_rechecked(lab):
    with start() as a:
        _, model = provider(a, lab.base + "/local")
        _, external = relay(a, lab)
        services = ok(a.get("/api/catalog"))["services"]
        project = ok(a.post("/api/items", json={"kind": "project", "name": "T21 Testprojekt"}))["id"]
        text = project_file(a, project, "Test.txt", b"Rechnung Aufwand Testbeleg")
        png = BytesIO()
        Image.new("RGB", (48, 32), "white").save(png, format="PNG")
        image = project_file(a, project, "Bild.png", png.getvalue())
        office = BytesIO()
        document = Document()
        document.add_paragraph("Ein Testdokument")
        document.save(office)
        doc = project_file(a, project, "Datei.docx", office.getvalue())
        data, resp = chat(a, model, project=project)
        assert resp["state"] == "done"
        title = {"kind": "title", "source": data["chat"], "leaf": resp["id"]}
        ocr = {"kind": "ocr", "source": image, "rev": 1, "page": 1}
        stale_title = confirm(a, title)
        stale_ocr = confirm(a, ocr)
        index = {"files": [{"id": text, "rev": 1}], "semantic": True, "consent": True, "targets": services}
        stale_index = ok(a.post("/api/knowledge/preview/rebuild", json=index))
        # Verify the detector using an intentionally authorized, neutral positive control.
        control = ok(a.post("/api/files", files={"file": ("Kontrolle.txt", b"Abrechnung")}))
        assert ok(
            a.post(
                "/api/knowledge/query",
                json={**index, "files": [{"id": control["id"]}], "query": "Abrechnung", "rerank": True},
            )
        )
        assert [uri for uri, _ in lab.arrivals] == [
            "/local/v1/chat/completions",
            "/relay/v1/embeddings",
            "/relay/v1/rerank",
        ]
        assert len(lab.connections) == 3
        lab.arrivals.clear()
        lab.connections.clear()
        ok(a.patch("/api/items/" + project, json={"local": True}))
        # Only the project is local. Individual files and the existing chat still inherit it.
        for req, old in ((title, stale_title), (ocr, stale_ocr)):
            assert run(a, req, old).status_code == 403
            assert a.post("/api/helpers/preview", json=req).status_code == 403
        assert a.post("/api/helpers/preview", json={**title, "kind": "summary"}).status_code == 403
        assert a.post("/api/plan", json=question(external, project=project)).status_code == 403
        assert (
            a.post(
                "/api/knowledge/rebuild", json={**index, "approval": stale_index["approval"]}
            ).status_code
            == 403
        )
        assert (
            a.post("/api/knowledge/query", json={**index, "query": "Rechnung", "rerank": True}).status_code
            == 403
        )
        assert ok(a.post("/api/knowledge/rebuild", json={"files": [{"id": text}]}))["files"] == 1
        assert ok(a.post("/api/knowledge/query", json={"files": [{"id": text}], "query": "Rechnung"}))[0][
            "text"
        ].startswith("Rechnung")
        for kind, ref in (("chat", data["chat"]), ("project", project), ("file", text)):
            for operation, call in (("tts", tts), ("stt", stt)):
                item = services[operation]
                scope = {
                    "connection": item["connection"],
                    "connectionRev": item["rev"],
                    "model": item["model"],
                    "consent": True,
                    "local": False,
                    "refs": [{"id": ref, "kind": kind}],
                }
                assert call(a, scope).status_code == 403
        assert a.get("/api/files/" + image + "/preview").content.startswith(b"\x89PNG")
        failed = a.get("/api/files/" + doc + "/preview")
        assert failed.status_code == 503
        code = failed.headers["X-Support-Code"]
        assert ok(a.get("/api/admin/health?code=" + code))["incident"]["category"] == "unavailable"
        assert not lab.arrivals and not lab.connections
        assert chat(a, model, project=project)[1]["state"] == "done"
        assert [uri for uri, _ in lab.arrivals] == ["/local/v1/chat/completions"]


def test_T21_helper_outage_no_fallback_explicit_retry_and_revalidation(lab, monkeypatch):
    with start() as a:
        _, model = provider(a, lab.base + "/local")
        relay(a, lab)
        helper, helper_model = provider(a, lab.base + "/helper")
        configure(a, helper, "title")
        project = ok(a.post("/api/items", json={"kind": "project", "name": "Nur lokal", "local": True}))[
            "id"
        ]
        data, response = chat(a, model, project=project)
        request = {"kind": "title", "source": data["chat"], "leaf": response["id"]}
        plan = confirm(a, request)
        assert plan["external"] is False
        lab.offline = True
        failed = run(a, request, plan)
        assert failed.status_code == 502
        assert "discarded upstream text" not in failed.text
        assert run(a, request, plan).status_code == 428
        assert [x[0] for x in lab.arrivals] == ["/local/v1/chat/completions", "/helper/v1/chat/completions"]
        with db() as c:
            assert c.one("SELECT count(*) n FROM usage WHERE model=?", helper_model)["n"] == 1
            assert not c.one("SELECT 1 FROM usage WHERE json_extract(counters,'$._held')=1")
        assert chat(a, model, project=project)[1]["state"] == "done"
        lab.offline = False
        assert ok(run(a, request, confirm(a, request)))["text"] == "5"
        assert [x[0] for x in lab.arrivals] == [
            "/local/v1/chat/completions",
            "/helper/v1/chat/completions",
        ] * 2
        assert len(lab.connections) == 4

        # A local helper now forwards data. Simulate the change after entering the queue,
        # just before the existing outbound guard re-checks. No connection may open.
        original = network.resolve

        async def change_while_waiting(url, internal=False):
            ips = await original(url, internal)
            with db(True) as c:
                c.run(
                    "UPDATE resources SET meta=json_set(meta,'$.forwarding',1),rev=rev+1 WHERE id=?", helper
                )
            return ips

        monkeypatch.setattr(network, "resolve", change_while_waiting)
        denied = run(a, request, confirm(a, request))
        assert denied.status_code == 403
        assert a.post("/api/helpers/preview", json=request).status_code == 403
        assert len(lab.connections) == len(lab.arrivals) == 4
        with db() as c:
            assert c.one("SELECT count(*) n FROM usage WHERE model=?", helper_model)["n"] == 2
            assert not c.one("SELECT 1 FROM usage WHERE json_extract(counters,'$._held')=1")


def test_T21_redirect_service_port_and_dns_change_never_forward_credentials(lab, monkeypatch):
    async def probe():
        target = lab.base + "/redirect/request"
        cfg = {"internal": True, "ips": ["127.0.0.1"], "url": lab.base}
        with pytest.raises(HTTPException) as redirect:
            async with network.request(cfg, "synthetic-only", target, json={}):
                pytest.fail("Redirect should not yield a body")
        assert redirect.value.status_code == 502 and "Weiterleitung" in redirect.value.detail
        assert lab.arrivals == [("/redirect/request", True)]
        for endpoint in (lab.base + "/sink", "http://127.0.0.1:2375/", "https://metadata.google.internal/"):
            with pytest.raises(HTTPException):
                await network.resolve(endpoint, False)
        with pytest.raises(HTTPException):
            await network.resolve("http://127.0.0.1:2375/", True)
        with pytest.raises(HTTPException):
            async with network.request({**cfg, "ips": ["127.0.0.2"]}, "synthetic-only", target, json={}):
                pytest.fail("Address differs from approved set")

        async def mixed(*args, **kwargs):
            return [
                (socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, 443))
                for ip in ("127.0.0.1", "169.254.169.254")
            ]

        with monkeypatch.context() as m:
            m.setattr(asyncio.get_running_loop(), "getaddrinfo", mixed)
            with pytest.raises(HTTPException):
                await network.resolve("https://synthetic.invalid/", True)
        assert len(lab.connections) == len(lab.arrivals) == 1

    asyncio.run(probe())
