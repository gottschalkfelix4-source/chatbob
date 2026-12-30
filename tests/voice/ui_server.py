"""Dedicated loopback-only browser fixture. No user account, file, or provider inputs."""

import os
from tempfile import TemporaryDirectory

import uvicorn

from server.db import migrate
from server.main import app
from tests.gateway import gateway
from tests.helpers import account, ok, provider, start

from .gateway import pcm, speech_server


def seed(chat, voice):
    with start() as a:
        group = ok(
            a.post(
                "/api/admin/groups",
                json={
                    "name": "Sprachprüfung",
                    "priority": 10,
                    "rights": ["chat", "voice", "upload", "office", "tasks"],
                },
            )
        )["id"]
        _, mid = provider(a, chat, groups=[group], manual={"context": 32768, "output": 1024})
        ok(a.patch("/api/admin/settings", json={"allowInternal": True}))
        co = ok(
            a.put(
                "/api/connections/new",
                json={
                    "name": "Sprache",
                    "url": voice,
                    "protocol": "chat",
                    "internal": True,
                    "forwarding": False,
                    "approved": True,
                },
            )
        )["id"]
        for kind, name in (("stt", "vosk-small"), ("tts", "espeak-ng")):
            ok(a.put("/api/services/" + kind, json={"connection": co, "model": name, "voice": "de"}))
        # A workbook attached to a draft is intentionally restored on login.
        # Keep the transcript tests' drafts out of the admin's microphone tests.
        for name in ("Mara", "Emil", "Klara"):
            _, member = account(a, name, [group])
            with member:
                ok(
                    member.patch(
                        "/api/profile",
                        json={
                            "model": mid,
                            "theme": "dark",
                            "speechLang": "de",
                            "silence": 750 if os.getenv("CHATBOB_LOCAL_VOICE_TEST") == "1" else 300,
                            "threshold": 0.02,
                        },
                    )
                )
        ok(
            a.patch(
                "/api/profile",
                json={
                    "name": "Ada Beispiel",
                    "memoryMode": "explicit",
                    "theme": "dark",
                    "model": mid,
                    "silence": 750 if os.getenv("CHATBOB_LOCAL_VOICE_TEST") == "1" else 300,
                    "threshold": 0.02,
                    "speechLang": "de",
                },
            )
        )


if __name__ == "__main__":
    with (
        TemporaryDirectory(prefix="chatbob-speech-") as home,
        gateway(0.025) as chat,
        speech_server() as speech,
    ):
        for key in ("CHATBOB_MASTER_KEY", "CHATBOB_ORIGIN"):
            os.environ.pop(key, None)
        os.environ["CHATBOB_DATA"] = home
        os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
        migrate()
        speech.audio = pcm(10)
        voice = "http://127.0.0.1:18639/v1" if os.getenv("CHATBOB_LOCAL_VOICE_TEST") == "1" else speech.base
        seed(f"http://127.0.0.1:{chat.server_port}/v1", voice)
        os.environ["CHATBOB_ORIGIN"] = "http://127.0.0.1:18638"
        uvicorn.run(app, host="127.0.0.1", port=18637, access_log=False, log_level="warning")
