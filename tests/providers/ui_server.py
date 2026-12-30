"""One temporary instance, no gateway, no seeded secrets, no external calls."""

import os
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import uvicorn
from fastapi import HTTPException
from fastapi.staticfiles import StaticFiles


def run(root, first=False):
    for name in list(os.environ):
        if name.startswith("CHATBOB_"):
            del os.environ[name]
    os.environ["CHATBOB_DATA"] = root
    os.environ["CHATBOB_BRIDGE"] = str(Path(root) / "missing.sock")
    if first:
        os.environ["CHATBOB_SETUP_CODE"] = "synthetic-setup-only-42"
    from server import chat, main, protocols, providers
    from server.db import migrate

    from ..helpers import account, ok, provider, start

    main.ROOT = Path(__file__).resolve().parents[2] / ".local" / "provider-ui"
    assets = main.ROOT / "dist"
    if not (assets / "index.html").is_file():
        raise RuntimeError("Build with --outDir .local/provider-ui/dist first.")
    main.app.router.routes[:] = [r for r in main.app.router.routes if getattr(r, "name", "") != "web"]
    main.app.mount("/", StaticFiles(directory=assets), name="web")
    migrate()
    port = 18447 if first else 18449
    a = None if first else start()
    if a is not None:
        # A separate operator for the evidence suite keeps each account within
        # the same login budget an actual operator gets.
        uid, other = account(a, "evidence")
        other.close()
        ok(a.patch("/api/admin/accounts/" + uid, json={"role": "admin"}))
    base = f"http://127.0.0.1:{port}/mock/"
    discoveries = {}

    async def resolve(url, internal=False):
        if url == "http://voice:8189/v1":
            assert internal
            return ["127.0.0.1"]
        assert internal and url.startswith(base)
        return ["127.0.0.1"]

    async def listing(cfg, key, url, method, guard):
        if url == "http://voice:8189/v1/models":
            assert method == "GET" and not key and cfg["internal"] and not cfg["forwarding"]
            guard()
            return {"data": [{"id": "vosk-small", "kind": "stt"}, {"id": "espeak-ng", "kind": "tts"}]}
        assert url.startswith(base) and method == "GET"
        guard()
        if url == base + "manual/team/v1/models":
            raise HTTPException(502, "Anbieter verweigert Zugriff")
        if url.startswith(base + "evidence-"):
            count = discoveries[url] = discoveries.get(url, 0) + 1
            row = {"id": "local/sample", "mode": "chat"}
            if count == 2:
                return {"data": [row]}
            if count == 3:
                return {"data": []}
            return {
                "data": [
                    {
                        **row,
                        "max_input_tokens": 1048576,
                        "max_output_tokens": 65536,
                        "supported_parameters": [
                            "temperature",
                            "max_completion_tokens" if count == 1 else "max_tokens",
                        ],
                        "supports_streaming": True,
                        "supports_vision": False,
                    }
                ]
            }
        return {
            "data": [
                {
                    "id": "local/sample",
                    "mode": "chat",
                    "max_input_tokens": 1048576,
                    "max_output_tokens": 65536,
                    "supported_parameters": ["temperature", "top_p"],
                },
                {"id": "extra/" + cfg["url"].split("/")[-1], "mode": "chat"},
            ]
        }

    async def reply(cfg, key, mid, messages, settings, guard, stream):
        if cfg["url"] == base + "manual/team/v1":
            assert mid == "local/sample" and not stream
        elif cfg["url"] == base + "diagnose":
            assert mid == "local/sample" and not stream and settings["max_tokens"] in (5, 16)
            assert cfg["_outputField"]["name"] == "max_completion_tokens"
        else:
            assert cfg["url"] == base + "probe" and mid == "local/sample" and settings["max_tokens"] == 16
        assert messages == [{"role": "user", "content": "Answer briefly: 2+3=?"}]
        guard()
        if settings["max_tokens"] == 5:
            yield protocols.Chunk(
                "Abgeschnittenes Fragment",
                {"prompt_tokens": 12, "completion_tokens": 5},
                "max_completion_tokens",
            )
            return
        yield protocols.Chunk("5", {"prompt_tokens": 12, "completion_tokens": 1}, "stop")

    async def conversation(cfg, key, mid, messages, settings, guard, stream):
        if cfg["url"] == base + "budget":
            assert settings == {"max_tokens": 16, "temperature": 0}
            assert cfg["_outputField"]["name"] == "max_completion_tokens"
        else:
            assert cfg["url"] == base + "manual/team/v1"
        assert mid == "local/sample"
        assert messages[-1] == {"role": "user", "content": "Wie viel ist 2 + 3?"}
        guard()
        yield protocols.Chunk(
            "Werkstattprobe ergibt fünf.", {"prompt_tokens": 14, "completion_tokens": 5}, "stop"
        )

    def reject(*args, **kwargs):
        raise AssertionError("Unexpected provider")

    providers.resolve = resolve
    protocols.get_json = listing
    protocols.stream_response = reply
    chat.stream_response = conversation
    protocols.request = reject
    for name in () if first else ("Nord", "Sued", "Vorschau", "Probe", "Sperre"):
        path = name.lower()
        co, _ = provider(
            a,
            base + path,
            name=name,
            exact="local/sample",
            manual={
                "params": {"temperature": 0.7},
                "priceIn": 10,
                "priceOut": 20,
                "output": 16,
                "limits": {"messages": 1},
            }
            if path == "probe"
            else {"params": {"temperature": 0.7}},
        )
        if path in ("sued", "vorschau"):
            ok(a.post("/api/connections/" + co + "/probe", json={}))
    uvicorn.run(main.app, host="127.0.0.1", port=port, access_log=False, log_level="warning")


if __name__ == "__main__":
    with TemporaryDirectory(prefix="chatbob-provider-") as workdir:
        run(workdir, first="--first" in sys.argv)
