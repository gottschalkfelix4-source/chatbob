"""Repeatable self-contained web-process sample. No provider, GPU or separate model server."""

import json
import os
import sys
import time
from pathlib import Path
from tempfile import TemporaryDirectory


def measure(directory):
    # Set the root before importing any application module. Never inspect a live
    # installation, report host capacity or use inherited keys and connections.
    for name in list(os.environ):
        if name.startswith("CHATBOB_"):
            del os.environ[name]
    os.environ.update(
        CHATBOB_DATA=directory,
        CHATBOB_BRIDGE=str(Path(directory) / "office-missing"),
        CHATBOB_CODE_BRIDGE=str(Path(directory) / "code-missing"),
    )
    from server import chat, monitor, network, protocols, providers
    from server.db import migrate
    from tests.helpers import ok, provider, start
    from tests.test_chat import finish, question

    origin = "http://127.0.0.1:18446/isolated"

    async def resolve(url, internal=False):
        assert url == origin and internal
        return ["127.0.0.1"]

    def reject(*args, **kwargs):
        raise AssertionError("Unexpected network attempt")

    count = 0

    async def response(cfg, key, model, messages, settings, guard, stream):
        nonlocal count
        guard()
        count += 1
        yield protocols.Chunk(
            "Ein synthetischer Satz.", {"prompt_tokens": 50, "completion_tokens": 8}, "stop"
        )

    providers.resolve = resolve
    network.request = network.resolve = protocols.request = reject
    chat.stream_response = response
    migrate()

    with start() as admin:
        _, mid = provider(admin, origin, manual={"priceIn": 10, "priceOut": 20})
        before = ok(admin.get("/api/admin/health"))
        started, cpu = time.monotonic(), time.process_time()
        monitor.PROCESS = monitor.ProcessSample(started, cpu)
        source = b"Sample line 123\n" * 512
        for index in range(24):
            if index % 6 == 0:
                ok(admin.post("/api/files", files={"file": (f"Text-{index}.txt", source, "text/plain")}))
            request = question(mid, "Einfache Testfrage " + str(index))
            ok(admin.post("/api/plan", json=request))
            answer = finish(admin, ok(admin.post("/api/send", json=request)))[0]
            assert answer["state"] == "done"
        after = ok(admin.get("/api/admin/health"))
        sampled = after["process"]
        assert count == 24 and after["files"]["count"] == 4 and after["files"]["bytes"] == 4 * len(source)
        assert not after["outbound"]["wait"]["count"]
        print(
            json.dumps(
                {
                    "platform": sys.platform,
                    "python": after["python"],
                    "sqlite": after["sqlite"],
                    "turns": count,
                    "files": after["files"],
                    "cpuSeconds": round(time.process_time() - cpu, 3),
                    "cpuPercent": sampled["cpuPercent"],
                    "sampleSeconds": sampled["sampleSeconds"],
                    "elapsedSeconds": round(time.monotonic() - started, 3),
                    "rssBefore": before["process"]["rss"],
                    "rssAfter": sampled["rss"],
                    "rssPeak": sampled["rssPeak"],
                    "databaseBefore": before["bytes"],
                    "databaseAfter": after["bytes"],
                    "networkSamples": after["outbound"]["wait"]["count"],
                },
                indent=2,
            )
        )


if __name__ == "__main__":
    with TemporaryDirectory(prefix="chatbob-web-sample-") as directory:
        measure(directory)
