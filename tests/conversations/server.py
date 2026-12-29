"""Ephemeral users and deterministic in-process text streams, with network access blocked."""

import asyncio
import os
from tempfile import TemporaryDirectory
from uuid import uuid4

import uvicorn


def run(root):
    for name in list(os.environ):
        if name.startswith("CHATBOB_"):
            del os.environ[name]
    os.environ["CHATBOB_DATA"] = root
    os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"

    from server import chat, network
    from server.db import db, migrate, now
    from server.main import app
    from server.policy import grant, make, principal, resource
    from server.protocols import Chunk
    from tests.helpers import account, ok, provider, start
    from tests.test_tools import create

    async def blocked(*args, **kwargs):
        raise AssertionError("This fixture never uses a network provider")

    lock = asyncio.Lock()

    async def dummy(cfg, key, mid, messages, settings, guard, stream):
        async with lock:
            guard()
            text = messages[-1]["content"]
            if "@KI" in text:
                assert "Teamergebnis 476" in str(messages)
                assert "Nur-für-Lena" not in str(messages)
                assert "Andere Datei" not in str(messages)
                yield Chunk("Gruppenantwort 476")
            else:
                if "Einzige Antwort" in text:
                    previous = [m["content"] for m in messages if m["role"] == "assistant"]
                    assert previous == ["Kompakt ergibt 2."]
                yield Chunk("Kompakt ergibt 2" if mid == "second" else "Werkstatt ergibt 1")
            await asyncio.sleep(0.2)
            guard()
            yield Chunk(".", {"prompt_tokens": 25, "completion_tokens": 3}, "stop")

    network.resolve = blocked
    chat.stream_response = dummy
    migrate()
    with start() as a:
        uid, b = account(a)
        additional, n = account(a, name="Nina")
        co, m = provider(
            a, "http://127.0.0.1:18462/unused", users=[uid], manual={"priceIn": 10, "priceOut": 20}
        )
        second = ok(
            a.put(
                "/api/models/new",
                json={
                    "connection": co,
                    "name": "Kompakt",
                    "exact": "second",
                    "allowedUsers": [uid, additional],
                },
            )
        )["id"]
        ok(a.patch("/api/profile", json={"model": m}))
        ok(n.patch("/api/profile", json={"model": second}))
        n.close()
        with db(True) as c:
            p = principal(c, additional)
            stamp = now() - 1000
            for number in range(1, 514):
                row = make(c, p, "chat", "Dialog " + str(number), {"pinned": number == 1})
                c.run("UPDATE resources SET updated=? WHERE id=?", stamp + number, row["id"])
            for number in range(1, 312):
                row = make(c, p, "project", "Projekt " + str(number))
                c.run("UPDATE resources SET updated=? WHERE id=?", stamp + number, row["id"])
        create(a, co)
        ok(a.post("/api/files", files={"file": ("Prüfplan.txt", b"Zeitfenster Dienstag")}))
        ok(a.post("/api/items", json={"kind": "project", "name": "Expedition", "meta": {"isolated": True}}))
        for kind in ("stt", "tts"):
            ok(
                a.put(
                    "/api/services/" + kind,
                    json={"connection": co, "model": "synthetic-" + kind, "voice": "de"},
                )
            )
        ok(
            b.patch(
                "/api/profile",
                json={
                    "model": second,
                    "memoryMode": "auto",
                    "instructions": "Nur-für-Lena",
                    "ctrlEnter": True,
                },
            )
        )
        p = ok(
            b.post("/api/items", json={"kind": "project", "name": "Expedition", "meta": {"isolated": True}})
        )["id"]
        ok(b.post("/api/projects/" + p + "/team", json={"name": "Basislager", "request": uuid4().hex}))
        member, other = account(a, name="Mira")
        other.close()
        with db(True) as c:
            grant(c, resource(c, p), "user", member, ["view"])
        ok(b.post("/api/files", files={"file": ("privat.txt", b"Nur-fuer-Lena")}))
        ok(b.post("/api/files", data={"project": p}, files={"file": ("Befund.txt", b"Teamergebnis 476")}))
        elsewhere = ok(b.post("/api/items", json={"kind": "project", "name": "Nebenprojekt"}))["id"]
        ok(
            b.post(
                "/api/files", data={"project": elsewhere}, files={"file": ("Ablage.txt", b"Andere Datei")}
            )
        )
        b.close()

    os.environ["CHATBOB_ORIGIN"] = "http://127.0.0.1:18461"
    uvicorn.run(app, host="127.0.0.1", port=18460, access_log=False, log_level="warning")


if __name__ == "__main__":
    with TemporaryDirectory(prefix="chatbob-conversations-") as home:
        run(home)
