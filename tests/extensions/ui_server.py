"""Offline application with synthetic trial and local, in-memory tool responses."""

import os
import tempfile
from pathlib import Path

import uvicorn
from fastapi.staticfiles import StaticFiles

from server import chat, main, network, tools
from server.db import migrate
from server.protocols import Chunk
from tests.helpers import account, ok, provider, start
from tests.test_assistants import review, run_trial, save, share
from tests.test_extension_directory import LOCAL, release, template
from tests.test_tools import create


async def offline(*_args, **_kwargs):
    raise AssertionError("This test never opens outbound connections")


async def fixture_answer(cfg, key, mid, messages, settings, guard, stream):
    guard()
    yield Chunk("Freigabe im lokalen Test.", {"prompt_tokens": 15, "completion_tokens": 6}, "stop")


async def fixture_tool(_cfg, _key, _target, _spec, args, guard, submit):
    guard()
    submit()
    return {"answer": "Lokales Suchergebnis · " + args["query"]}


def seed():
    with start() as a:
        co, model = provider(
            a, LOCAL, groups=["all"], manual={"context": 32768, "priceIn": 0, "priceOut": 0}
        )
        ok(a.patch("/api/profile", json={"model": model, "theme": "light"}))
        for name in ["Wochenplan", "Projektnotiz"]:
            obj = template(
                a,
                name,
                text="Schreibe eine kurze Zusammenfassung über {{Thema}}.",
                description="Eine kompakte Notiz mit frei wählbarem Thema.",
            )
            ok(share(a, obj, "all", audience="group"))
            if name == "Projektnotiz":
                release(a, obj)
        obj = template(a, "Teamkalender")
        for name in ("Irma", "Lin"):
            uid, _ = account(a, name)
            ok(share(a, obj, uid))
        team = ok(a.post("/api/admin/groups", json={"name": "Seminar"}))["id"]
        ok(share(a, obj, team, audience="group"))
        obj = save(
            a, model, description="Antwortet mit kurzen Sätzen und schlägt einen nächsten Schritt vor."
        )
        run_trial(a, obj, model)
        published = ok(review(a, obj))
        ok(share(a, published, "all", audience="group"))
        release(a, published)
        tool = create(a, co, groups=["all"])
        release(a, tool)


def run():
    with tempfile.TemporaryDirectory(prefix="chatbob-directory-") as home:
        os.environ["CHATBOB_DATA"] = home
        os.environ.pop("CHATBOB_MASTER_KEY", None)
        os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
        migrate()
        network.resolve = offline
        chat.stream_response = fixture_answer
        tools.invoke = fixture_tool
        main.ROOT = Path(__file__).resolve().parents[2] / ".local" / "extension-checks"
        main.app.router.routes[:] = [r for r in main.app.router.routes if getattr(r, "name", "") != "web"]
        main.app.mount("/", StaticFiles(directory=main.ROOT / "dist"), name="web")
        seed()
        uvicorn.run(main.app, host="127.0.0.1", port=18427, access_log=False, log_level="warning")


if __name__ == "__main__":
    run()
