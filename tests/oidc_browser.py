"""Opt-in Chromium smoke test. Both the app and issuer run on local TLS sockets."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import shutil
import socket
import subprocess
import tempfile
import threading
import time
from pathlib import Path
from unittest.mock import patch

import uvicorn

from .ops_smoke import ROOT
from .ops_smoke import test_certificate as local_certificate


def run(root, frontend):
    for key in list(os.environ):
        if key.startswith("CHATBOB_"):
            del os.environ[key]
    prefix = "/chatbob"
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        origin = f"https://localhost:{port}"
        os.environ.update(
            CHATBOB_DATA=str(root / "data"), CHATBOB_ORIGIN=origin, CHATBOB_PREFIX=prefix, CHATBOB_HTTPS="1"
        )
        if not (frontend / "index.html").is_file():
            raise SystemExit("Build the web app with npm run build first")
        shutil.copytree(frontend, root / "dist")
        from server import db, oidc
        from server.chat import message
        from server.policy import make, principal

        # The temporary frontend and data directory belong to this subprocess only.
        db.ROOT = root
        from fastapi.testclient import TestClient

        from server.main import app

        from .test_oidc import ADMIN, MAIL, PASS, Issuer

        issuer = Issuer(root)
        issuer.browser_callback = origin + prefix + "/oidc/callback"
        worker = threading.Thread(target=issuer.serve_forever, args=(0.01,), daemon=True)
        worker.start()
        appcert = root / "app"
        _, app_pin = local_certificate(appcert)
        original = oidc.network_cfg
        navigations = []
        public_reads = []

        async def record_headers(scope, receive, send):
            # Inspect the actual request at the server, after Chromium has attached Fetch Metadata.
            if scope["type"] == "http":
                headers = dict(scope["headers"])
                site = headers.get(b"sec-fetch-site")
                if scope["path"] == prefix + "/":
                    navigations.append(site)
                if scope["path"] == prefix + "/api/links/open":
                    public_reads.append(
                        (scope["method"], site, b"cookie" in headers, b"referer" in headers)
                    )
            await app(scope, receive, send)

        config = uvicorn.Config(
            record_headers,
            host="127.0.0.1",
            port=port,
            log_level="error",
            access_log=False,
            proxy_headers=False,
            ssl_keyfile=str(appcert / "privkey.pem"),
            ssl_certfile=str(appcert / "fullchain.pem"),
        )
        server = uvicorn.Server(config)

        def serve():
            with asyncio.Runner(loop_factory=asyncio.SelectorEventLoop) as runner:
                runner.run(server.serve(sockets=[sock]))

        api = threading.Thread(target=serve, daemon=True)
        api.start()
        try:
            for _ in range(150):
                if server.started:
                    break
                time.sleep(0.05)
            assert server.started
            with patch.object(oidc, "network_cfg", lambda *a: {**original(*a), "ca": issuer.ca}):
                admin = TestClient(app, headers={"X-Chatbob": "1", "Origin": origin}, base_url=origin)

                def operator(path, **values):
                    response = admin.post(prefix + "/api/" + path, json=values)
                    assert response.status_code == 200, path

                operator(
                    "setup",
                    name="Ada",
                    email=ADMIN,
                    password=PASS,
                    code=db.setup_code(),
                    registration="pending",
                )
                operator("admin/accounts", name="Lena", email=MAIL, password=PASS)
                with db.db(True) as c:
                    actor = principal(c, c.one("SELECT id FROM accounts WHERE role='admin'")["id"])
                    chat = make(c, actor, "chat", "Nicht öffentlicher Testtitel")
                    root_message = message(c, chat["id"], None, "user", actor, "Nicht ausgewählter Text")
                    reply = message(
                        c,
                        chat["id"],
                        root_message,
                        "assistant",
                        actor,
                        "Öffentlicher Absatz\nprivate@example.test\nEnde",
                    )
                    c.run(
                        "UPDATE resources SET meta=json_set(meta,'$.leaf',?) WHERE id=?", reply, chat["id"]
                    )
                approved = admin.patch(prefix + "/api/admin/settings", json={"allowInternal": True})
                assert approved.status_code == 200
                payload = {
                    "url": origin + prefix + "/",
                    "provider": issuer.base,
                    "pin": app_pin + "," + issuer.pin,
                    "admin": ADMIN,
                    "email": MAIL,
                    "password": PASS,
                    "client": issuer.client,
                    "secret": issuer.secret,
                }
                browser = subprocess.run(
                    ["node", "tests/oidc_browser.mjs"],
                    cwd=ROOT,
                    input=json.dumps(payload),
                    text=True,
                    capture_output=True,
                    encoding="utf-8",
                    errors="replace",
                    check=False,
                    timeout=140,
                )
                if browser.returncode:
                    raise RuntimeError(browser.stderr[-600:])
                assert b"cross-site" in navigations, navigations
                assert len(public_reads) >= 3 and all(
                    item == ("POST", b"same-origin", False, False) for item in public_reads
                ), public_reads
                assert len([p for method, p in issuer.calls if method == "POST"]) == 2
                print(browser.stdout.strip())
        finally:
            server.should_exit = True
            api.join(8)
            issuer.shutdown()
            issuer.server_close()
            worker.join(3)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--frontend", type=Path, default=ROOT / "dist")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="chatbob-sso-") as directory:
        run(Path(directory), args.frontend)


if __name__ == "__main__":
    main()
