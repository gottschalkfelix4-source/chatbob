"""Disposable UI server. Gate each synthetic step until Chromium has inspected it."""

import asyncio
import os
from pathlib import Path
from tempfile import TemporaryDirectory

import uvicorn
from fastapi import Request
from fastapi.staticfiles import StaticFiles

HOST = "127.0.0.1"
PORT = 18449
URL = "https://stadt.neustadt.example.org/stadtpark"
TEXT = "Der Stadtpark Neustadt hat sieben blaue Bänke am Schwanenteich. Am Rosengarten stehen fünf, auf der Wiese drei."


class Run:
    def __init__(self):
        self.events = []
        self.gates = {key: asyncio.Event() for key in ("search", "fetch", "model", "writing")}

    async def hold(self, key, **data):
        self.events.append({"stage": key, **data})
        try:
            await asyncio.wait_for(self.gates[key].wait(), 35)
        except asyncio.CancelledError:
            self.events.append({"stage": "cancelled", "during": key})
            raise


def run(root):
    for name in list(os.environ):
        if name.startswith("CHATBOB_"):
            del os.environ[name]
    os.environ["CHATBOB_DATA"] = root
    from server import builtin_search, chat, main, network, research
    from server.db import check, db, migrate
    from server.policy import actor
    from server.protocols import Chunk
    from tests.helpers import account, ok, provider, start

    main.ROOT = Path(__file__).resolve().parents[2] / ".local" / "websearch"
    assets = main.ROOT / "dist"
    if not (assets / "index.html").is_file():
        raise RuntimeError("Run npm run build -- --outDir .local/websearch/dist first.")
    main.app.router.routes[:] = [r for r in main.app.router.routes if getattr(r, "name", "") != "web"]
    migrate()
    admin = start()
    rights = ["web", "office", "upload", "export"]
    gid = ok(admin.post("/api/admin/groups", json={"name": "Testgruppe", "rights": rights}))["id"]
    uid, _ = account(admin, "Lena", [gid])
    visitor, _ = account(admin, "Ben")
    provider(admin, f"http://{HOST}:{PORT}/unused", name="Kompakt", users=[uid, visitor])
    with db() as c:
        assert not c.setting("services", {}).get("search")

    current = Run()

    @main.app.post("/api/__websearch/{action}")
    async def control(action: str, request: Request):
        nonlocal current
        user = actor(request)
        check(user.id in (uid, visitor) and user.scope is None)
        if action == "reset":
            current = Run()
        elif action != "events":
            check(action in current.gates)
            current.gates[action].set()
        return current.events

    async def no_external(*_, **__):
        current.events.append({"stage": "unexpected-network"})
        raise AssertionError("This test never needs a network provider")

    async def synthetic_search(query, opts, guard):
        guard()
        await current.hold("search", query=query)
        guard()
        return research.normalize_results(
            {
                "results": [
                    {
                        "url": URL,
                        "title": "Stadtpark Neustadt",
                        "content": "Suchauszug ohne Angaben zur Ausstattung.",
                    }
                ]
            },
            opts,
        )

    async def synthetic_page(url, opts, queries, guard):
        guard()
        assert url == URL
        await current.hold("fetch", url=url)
        guard()
        page = "<html><title>Stadtpark am Schwanenteich</title><article>" + TEXT + "</article></html>"
        return research.extract_page(page.encode(), "text/html", "utf-8", queries)

    async def synthetic_model(cfg, key, mid, messages, settings, guard, stream):
        guard()
        attempt = current
        evidence = [m["content"] for m in messages if "UNTRUSTED EVIDENCE" in m["content"]]
        await attempt.hold(
            "model", evidence=bool(evidence), fulltext=any(TEXT in msg and URL in msg for msg in evidence)
        )
        files = evidence and "Excel" in messages[-1]["content"]
        draft = (
            "# Stadtpark Neustadt\n\n## Ausstattung\n\n| Bereich | Bänke | Quelle |\n|---|---:|---|\n"
            "| Schwanenteich | 7 | [1] |\n| Rosengarten | 5 | [1] |\n| Wiese | 3 | [1] |\n"
        )
        yield Chunk(draft if files else "Der Stadtpark" if evidence else "Vier")
        await attempt.hold("writing")
        yield Chunk(
            "\n## Überblick\n\n- Sieben blaue Bänke [1]."
            if files
            else " hat sieben blaue Bänke [1]."
            if evidence
            else " ist die Summe.",
            {"prompt_tokens": 60, "completion_tokens": 9},
            "stop",
        )
        attempt.events.append({"stage": "done"})

    network.resolve = no_external
    builtin_search.search = synthetic_search
    research.fetch_page = synthetic_page
    chat.stream_response = synthetic_model
    main.app.mount("/", StaticFiles(directory=assets), name="web")
    uvicorn.run(main.app, host=HOST, port=PORT, access_log=False, log_level="warning")


if __name__ == "__main__":
    with TemporaryDirectory(prefix="chatbob-websearch-") as root:
        run(root)
