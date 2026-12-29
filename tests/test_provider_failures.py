"""T25. Loopback-only challenges, manual credential rotation and exactly one call per retry."""

import json
import re
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, HTTPServer
from io import BytesIO
from threading import Event, Thread
from zipfile import ZipFile

from server.db import db, folder, ident

from .helpers import account, ok, provider, start


@contextmanager
def restricted_gateway(first, second):
    calls = []
    release = Event()
    settled = Event()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            data = self.rfile.read(int(self.headers["Content-Length"]))
            auth = self.headers.get("Authorization", "")
            calls.append((auth == "Bearer " + first, auth == "Bearer " + second, self.path))
            expected = json.loads(data)["model"] == "manual" and self.path == "/team/v1/chat/completions"
            if not expected or first.encode() in data or second.encode() in data:
                self.send_error(400)
                return
            status = (401, 403, 429, 504, 200)[len(calls) - 1]
            if status == 504:
                release.wait(5)
                settled.set()
                return
            payload = (
                {"choices": [{"message": {"content": "5"}, "finish_reason": "stop"}]}
                if status == 200
                else {"debug": "Private provider detail " + auth}
            )
            body = json.dumps(payload).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("X-Debug", auth)
            self.end_headers()
            self.wfile.write(body)

    class LocalHTTPServer(HTTPServer):
        # Tests may be repeated quickly. Never bind a non-loopback interface.
        allow_reuse_address = True

    with LocalHTTPServer(("127.0.0.1", 18446), Handler) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield "http://127.0.0.1:18446/team/v1", calls, release, settled
        finally:
            release.set()
            server.shutdown()
            thread.join(5)


def test_t25_key_rotation_manual_retry_support_lookup_and_private_exports(caplog):
    first, second = "initial-" + ident(), "rotated-" + ident()
    with restricted_gateway(first, second) as (base, calls, release, settled), start() as admin:
        _, member = account(admin)
        co, mid = provider(admin, base, key=first, exact="manual", idle=1, timeout=2, groups=["all"])
        path = "/api/connections/" + co
        probe = path + "/probe"
        check = {"exact": "manual", "action": "chat", "confirmed": True}

        def private(value):
            assert all(
                pattern not in str(value)
                for pattern in (first, second, "Private provider detail", "X-Debug")
            )

        def listed():
            result = admin.get("/api/connections")
            private(result.text)
            return ok(result)["items"][0]

        item = listed()
        saved = {**item["meta"], "name": item["name"], "expectedRev": item["rev"], "approved": True}
        for index, category in enumerate(("authentication", "permission", "rate", "timeout"), 1):
            preview = ok(admin.post(probe + "/preview", json=check))
            checked = {**check, "connectionRev": preview["connectionRev"], "modelRev": preview["modelRev"]}
            assert len(calls) == index - 1
            reply = ok(admin.post(probe, json=checked))
            assert not reply["ok"] and reply["usage"]["sent"]
            if index == 4:
                release.set()
                assert settled.wait(2)
                assert "Zeitüberschreitung" in reply["error"]
            private(reply)
            code = reply["supportCode"]
            assert re.fullmatch(r"[a-f0-9]{12}", code)
            assert listed()["meta"]["tests"]["chat"]["supportCode"] == code
            assert member.get("/api/admin/health?code=" + code).status_code == 403
            report = ok(admin.post("/api/admin/diagnostics", json={"hours": 1, "code": code}))
            assert report["incident"]["source"] == "probe"
            assert report["incident"]["category"] == category
            assert all(x not in str(report) for x in (co, mid, code, base))
            private(report)
            if index == 1:
                result = admin.put(path, json={**saved, "key": second})
                private(result.text)
                assert ok(result)["rev"] > item["rev"]
                assert listed()["keySet"] and not listed()["meta"].get("tests")
                assert admin.post(probe, json=checked).status_code == 409
                assert admin.put(path, json={**saved, "key": first}).status_code == 409
            assert len(calls) == index
        done = ok(admin.post(probe, json=check))
        assert done["ok"] and done["answer"] == "5" and "supportCode" not in done
        assert [(a, b) for a, b, _ in calls] == [(True, False)] + [(False, True)] * 4
        for client in (member, admin):
            private(ok(client.get("/api/catalog")))
            with ZipFile(BytesIO(client.get("/api/profile/export").content)) as archive:
                for name in archive.namelist():
                    private(archive.read(name))
        private(ok(admin.get("/api/admin/health")))
        with db() as c:
            assert c.one("SELECT count(*) n FROM usage")["n"] == 5
            assert (
                c.one("SELECT count(*) n FROM audit WHERE action='probe.chat' AND code IS NOT NULL")["n"]
                == 4
            )
        for path in folder().glob("chatbob.sqlite*"):
            private(path.read_bytes())
        private(caplog.text)
