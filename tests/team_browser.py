"""Ephemeral browser fixture with local in-process generation and no network providers."""

import asyncio
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

import uvicorn
from fastapi.staticfiles import StaticFiles


def run(root):
    for name in list(os.environ):
        if name.startswith("CHATBOB_"):
            del os.environ[name]
    os.environ["CHATBOB_DATA"] = root
    from server import chat, main
    from server.db import db, migrate
    from server.policy import grant, resource
    from server.protocols import Chunk

    from .helpers import account, ok, provider, start

    main.ROOT = Path(__file__).resolve().parents[1] / ".local" / "team-browser"
    assets = main.ROOT / "dist"
    if not (assets / "index.html").is_file():
        raise RuntimeError("Run npm run build -- --outDir .local/team-browser/dist first.")
    main.app.router.routes[:] = [r for r in main.app.router.routes if getattr(r, "name", "") != "web"]
    main.app.mount("/", StaticFiles(directory=assets), name="web")

    async def dummy(cfg, key, mid, messages, settings, guard, stream):
        guard()
        assert "Nur-für-Lena" not in str(messages)
        assert "@KI" in messages[-1]["content"]
        yield Chunk("Gruppenantwort")
        await asyncio.sleep(0.8)
        guard()
        yield Chunk(" ist fertig.", {"prompt_tokens": 60, "completion_tokens": 2}, "stop")

    chat.stream_response = dummy
    migrate()
    a = start()
    users = [account(a, name) for name in ("Lena", "Mira", "Ben", "Rita")]
    co, m = provider(a, "http://127.0.0.1:18445/unused", name="Kompakt", users=[uid for uid, _ in users])
    for _, client in users:
        ok(
            client.patch(
                "/api/profile", json={"model": m, "memoryMode": "auto", "instructions": "Nur-für-Lena"}
            )
        )
    b = users[0][1]
    pid = ok(b.post("/api/items", json={"kind": "project", "name": "Expedition"}))["id"]
    with db(True) as c:
        grant(c, resource(c, pid), "user", users[1][0], ["edit"])
        grant(c, resource(c, pid), "user", users[2][0], ["view"])
        c.run("UPDATE resources SET meta=json_set(meta,'$.forwarding',1) WHERE id=?", co)
    room = ok(b.post("/api/projects/" + pid + "/team", json={"name": "Basislager", "request": uuid4().hex}))
    ok(
        b.post(
            "/api/team/" + room["id"] + "/messages",
            json={"text": "Orientierung im Basislager", "base": 0, "request": uuid4().hex},
        )
    )
    uvicorn.run(main.app, host="127.0.0.1", port=18445, access_log=False, log_level="warning")


if __name__ == "__main__":
    with TemporaryDirectory(prefix="chatbob-team-") as workdir:
        run(workdir)
