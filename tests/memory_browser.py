"""Isolated browser fixture for T17. Starts no AI provider or gateway."""

import os
from pathlib import Path
from tempfile import TemporaryDirectory

import uvicorn
from fastapi.staticfiles import StaticFiles


def run(root):
    for name in list(os.environ):
        if name.startswith("CHATBOB_"):
            del os.environ[name]
    os.environ["CHATBOB_DATA"] = root
    from server import chat, main
    from server.db import migrate
    from server.protocols import Chunk

    from .helpers import account, ok, provider, start

    main.ROOT = Path(__file__).resolve().parents[1] / ".local" / "memory-browser"
    assets = main.ROOT / "dist"
    if not (assets / "index.html").is_file():
        raise RuntimeError("Run npm run build -- --outDir .local/memory-browser/dist first.")
    main.app.router.routes[:] = [r for r in main.app.router.routes if getattr(r, "name", "") != "web"]
    main.app.mount("/", StaticFiles(directory=assets), name="web")

    async def dummy(cfg, key, mid, messages, settings, guard, stream):
        guard()
        yield Chunk("Arbeitsmappe geprüft.", {"prompt_tokens": 60, "completion_tokens": 2}, "stop")

    chat.stream_response = dummy
    migrate()
    a = start()
    users = {name: account(a, name) for name in ("Lena", "Mira", "Anton", "Jana", "Emma")}
    _, m = provider(
        a, "http://127.0.0.1:18440/unused", name="Kompakt", users=[uid for uid, _ in users.values()]
    )
    for name, (_, client) in users.items():
        ok(
            client.patch(
                "/api/profile", json={"model": m, "memoryMode": "off" if name == "Lena" else "auto"}
            )
        )
    ok(users["Jana"][1].patch("/api/profile", json={"historySearch": True}))
    uvicorn.run(main.app, host="127.0.0.1", port=18440, access_log=False, log_level="warning")


if __name__ == "__main__":
    with TemporaryDirectory(prefix="chatbob-t17-") as workdir:
        run(workdir)
