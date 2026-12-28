"""Disposable browser acceptance server. No user DB, uploaded media or live provider."""

import os
from contextlib import asynccontextmanager
from tempfile import TemporaryDirectory
from types import SimpleNamespace

import uvicorn

from .checks_gateway import HOST, MODEL, checks_gateway


def run(temp):
    from server import documents, network, task_delivery
    from server.db import migrate
    from server.main import app
    from tests.document_checks_worker import ocr_bridge
    from tests.helpers import account, ok, provider, start
    from tests.test_tasks import push_key

    resolver = network.resolve

    async def loopback(url, internal=False):
        assert internal and url.startswith(HOST + "/v1/")
        return await resolver(url, internal)

    network.resolve = loopback
    documents.bridge = ocr_bridge
    migrate()
    with checks_gateway() as gateway:
        gateway.subscription, read_push = push_key()

        @asynccontextmanager
        async def send_push(cfg, key, url, guard, **packet):
            assert url == gateway.subscription["endpoint"]
            guard()
            gateway.push.append(read_push(packet))

            async def chunks(size):
                yield b"{}"

            yield SimpleNamespace(status=201, content=SimpleNamespace(iter_chunked=chunks))

        task_delivery.request = send_push
        with start() as admin:
            group = ok(
                admin.post(
                    "/api/admin/groups",
                    json={
                        "name": "Testgruppe",
                        "priority": 10,
                        "rights": ["chat", "office", "upload", "knowledge", "tasks", "voice"],
                    },
                )
            )["id"]
            co, model = provider(
                admin,
                HOST + "/v1",
                exact=MODEL,
                groups=[group],
                manual={
                    "context": 65536,
                    "output": 1024,
                    "caps": {"vision": {"state": "unknown"}},
                },
            )
            for kind, name in (("stt", "vosk-small"), ("tts", "espeak-ng")):
                ok(
                    admin.put(
                        "/api/services/" + kind, json={"connection": co, "model": name, "voice": "de"}
                    )
                )
            ok(
                admin.put(
                    "/api/task-channels/config",
                    json={"push": True, "contact": "postmaster@example.test", "pushPrice": 0},
                )
            )
            settings = {
                "model": model,
                "theme": "dark",
                "speechLang": "de",
            }
            # Keep the application defaults in the primary acceptance run.
            # The older, more sensitive test profile is a separate comparison.
            if os.environ.get("VOICE_CHECKS_SENSITIVE") == "1":
                settings.update(threshold=0.02, silence=700)
            ok(admin.patch("/api/profile", json=settings))
            for name in ("Lena", "Max", "Jana", "Mira", "Leo"):
                _, user = account(admin, name, [group])
                with user:
                    ok(user.patch("/api/profile", json=settings))
                    if name == "Leo":
                        ok(user.patch("/api/profile", json={"voicePreview": True}))
        os.environ["CHATBOB_ORIGIN"] = "http://127.0.0.1:18461"
        gateway.app = uvicorn.Server(
            uvicorn.Config(app, host="127.0.0.1", port=18460, access_log=False, log_level="warning")
        )
        gateway.app.run()
        temp.cleanup()
        gateway.cleaned.set()


if __name__ == "__main__":
    temp = TemporaryDirectory(prefix="chatbob-voice-checks-")
    with temp as home:
        for key in list(os.environ):
            if key.startswith("CHATBOB_"):
                del os.environ[key]
        os.environ["CHATBOB_DATA"] = home
        os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
        run(temp)
