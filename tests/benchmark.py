"""Loopback, no provider credentials. Run with uv run python -m tests.benchmark."""

import asyncio
import json
import math
import multiprocessing as mp
import os
import platform
import tempfile
import time
from pathlib import Path
from statistics import median

import httpx
import psutil

from .gateway import gateway
from .helpers import HEAD, PASS, account, ok, provider, start
from .test_chat import question
from .test_documents import upload

N_ACCOUNT = 2
N_PARALLEL = 8
N_ROUNDS = 3
N_HISTORY = 1200
DELAY = 0.008
clock = time.perf_counter


def serve(home, ready, stop):
    os.environ["CHATBOB_DATA"] = home
    os.environ.pop("CHATBOB_MASTER_KEY", None)
    os.environ.pop("CHATBOB_PREFIX", None)
    os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
    import uvicorn

    from server.main import app

    async def run():
        s = uvicorn.Server(
            uvicorn.Config(app, host="127.0.0.1", port=0, access_log=False, log_level="warning")
        )
        task = asyncio.create_task(s.serve())
        while not s.started:
            if task.done():
                return await task
            await asyncio.sleep(0.05)
        ready.send(s.servers[0].sockets[0].getsockname()[1])
        while not stop.is_set():
            await asyncio.sleep(0.2)
        s.should_exit = True
        await task

    asyncio.run(run())


def seed(home, port):
    from server.chat import message
    from server.db import db, migrate
    from server.policy import make, principal

    from .fixtures import DIR, generate

    os.environ["CHATBOB_DATA"] = home
    os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
    os.environ.pop("CHATBOB_MASTER_KEY", None)
    os.environ.pop("CHATBOB_PREFIX", None)
    migrate()
    if not (DIR / "Kosten.xlsx").exists():
        generate()
    a = start()
    _, m = provider(a, f"http://127.0.0.1:{port}/team/v1", groups=["all"])
    persons = [account(a, "User" + str(i)) for i in range(N_ACCOUNT)]
    files = [upload(b, "Kosten.xlsx")["id"] for _, b in persons]
    with db(True) as c:
        for uid, _ in persons:
            p = principal(c, uid)
            for i in range(N_HISTORY):
                obj = make(c, p, "chat", "Historische Kosten " + str(i), {})
                user = message(c, obj["id"], None, "user", p, "Was kostete das Gerät?")
                ans = message(c, obj["id"], user, "assistant", p, "Die Kosten betrugen 150 Euro.", m)
                c.run("UPDATE resources SET meta=json_set(meta,'$.leaf',?) WHERE id=?", ans, obj["id"])
    for _, b in persons:
        b.close()
    a.close()
    return m, files


def stats(xs):
    if not xs:
        return None
    return {
        "n": len(xs),
        "p50": round(median(xs), 1),
        "p95": round(sorted(xs)[math.ceil(0.95 * len(xs)) - 1], 1),
        "max": round(max(xs), 1),
    }


async def run(base, m, files, process, gw, home):
    metrics = {
        k: []
        for k in (
            "ack",
            "queue",
            "providerFirst",
            "sseFirst",
            "complete",
            "historyPage",
            "officePreview",
            "stopAck",
            "stopVisible",
        )
    }
    process = psutil.Process(process.pid)
    baseline = process.memory_info().rss
    memory = []
    disk = []

    def footprint():
        return sum(f.stat().st_size for f in Path(home).glob("chatbob.sqlite*") if f.exists())

    def cpu():
        values = process.cpu_times()
        return values.user + values.system

    disk.append(footprint())
    began = clock()
    initial_cpu = cpu()
    sessions = [
        httpx.AsyncClient(base_url=base, headers=HEAD, timeout=60, trust_env=False)
        for _ in range(N_ACCOUNT)
    ]
    for i, client in enumerate(sessions):
        ok(await client.post("/api/login", json={"email": f"user{i}@example.test", "password": PASS}))
    active = True
    failures = []

    async def measure():
        while active:
            memory.append(process.memory_info().rss)
            try:
                disk.append(footprint())
            except FileNotFoundError:
                pass
            await asyncio.sleep(0.025)

    async def one(i, stop=False):
        client = sessions[i % N_ACCOUNT]
        at = clock()
        req = question(m, "lange Antwort" if stop else "Erkläre die Kostenarten")
        job = ok(await client.post("/api/send", json=req))
        if not stop:
            metrics["ack"].append((clock() - at) * 1000)
        mid = job["answers"][0]
        first = stopping = None
        async with client.stream("GET", f"/api/messages/{mid}/events") as resp:
            resp.raise_for_status()
            async for line in resp.aiter_lines():
                if not line.startswith("data: "):
                    continue
                msg = json.loads(line[6:])
                if msg.get("text") and first is None:
                    first = clock()
                    if stop:
                        stopping = clock()
                        ok(await client.post(f"/api/messages/{mid}/stop"))
                        metrics["stopAck"].append((clock() - stopping) * 1000)
                if msg["state"] not in ("waiting", "running"):
                    if stop:
                        assert msg["state"] == "stopped"
                        metrics["stopVisible"].append((clock() - stopping) * 1000)
                    else:
                        assert msg["state"] == "done" and "Arbeitsmappe" in msg["text"], msg.get("state")
                        metrics["sseFirst"].append((first - at) * 1000)
                        metrics["complete"].append((clock() - at) * 1000)
                        metrics["queue"].append(msg["meta"]["queueMs"])
                        metrics["providerFirst"].append(msg["meta"]["providerFirstMs"])
                    return
            raise AssertionError("stream closed before final status")

    async def history():
        for i in range(10):
            at = clock()
            data = ok(
                await sessions[i % N_ACCOUNT].get("/api/items?kind=chat&limit=60&offset=" + str(i * 60))
            )
            assert len(data["items"]) == 60 and data["count"] >= N_HISTORY
            metrics["historyPage"].append((clock() - at) * 1000)
            await asyncio.sleep(0.06)

    async def office():
        for i in range(8):
            idx = i % N_ACCOUNT
            at = clock()
            data = ok(
                await sessions[idx].post(
                    "/api/files/" + files[idx] + "/preview",
                    json={"base": 1, "changes": [{"target": "Planung!C3", "before": 150, "value": 165}]},
                )
            )
            assert data["view"]["sheets"][1]["cells"]["B1"]["value"] == 3360
            metrics["officePreview"].append((clock() - at) * 1000)
            await asyncio.sleep(0.055)

    sampler = asyncio.create_task(measure())
    try:
        for _ in range(N_ROUNDS):
            answers = await asyncio.gather(
                *[one(i) for i in range(N_PARALLEL)], office(), history(), return_exceptions=True
            )
            failures.extend(type(r).__name__ for r in answers if isinstance(r, BaseException))
        peak = gw.peak
        for i in range(20):
            await one(i, True)
            # Do not let the next timing include cleanup of the cancelled synthetic stream.
            while gw.active:
                await asyncio.sleep(0.002)
    finally:
        active = False
        await sampler
        for client in sessions:
            await client.aclose()
    elapsed = clock() - began
    used = cpu() - initial_cpu
    return {
        "utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "host": platform.system() + " " + platform.release(),
        "python": platform.python_version(),
        "logicalCpus": psutil.cpu_count(),
        "memoryGiB": round(psutil.virtual_memory().total / 2**30, 1),
        "workers": 1,
        "accounts": N_ACCOUNT,
        "perAccountHistory": N_HISTORY,
        "parallel": N_PARALLEL,
        "rounds": N_ROUNDS,
        "gatewayDelayPer9CharactersMs": DELAY * 1000,
        "upstreamPeak": peak,
        "errorCount": len(failures),
        "errors": failures,
        "serverBaselineMiB": round(baseline / 2**20, 1),
        "wallSeconds": round(elapsed, 2),
        "serverCpuSeconds": round(used, 2),
        "serverAverageLogicalCores": round(used / elapsed, 3),
        "dbBaselineMiB": round(disk[0] / 2**20, 2),
        "dbPeakMiB": round(max(disk) / 2**20, 2),
        "serverPeakMiB": round(max(memory) / 2**20, 1),
        "latencyMs": {k: stats(v) for k, v in metrics.items()},
    }


def main():
    with tempfile.TemporaryDirectory(prefix="chatbob-bench-") as home, gateway(DELAY) as gw:
        m, files = seed(home, gw.server_port)
        ctx = mp.get_context("spawn")
        rx, tx = ctx.Pipe(duplex=False)
        stop = ctx.Event()
        child = ctx.Process(target=serve, args=(home, tx, stop))
        child.start()
        try:
            if not rx.poll(45):
                raise RuntimeError("Test server failed to start")
            port = rx.recv()
            result = asyncio.run(run(f"http://127.0.0.1:{port}", m, files, child, gw, home))
            out = json.dumps(result, indent=2)
            Path("docs/load.json").write_text(out + "\n", encoding="utf-8")
            print(out)
            assert result["errorCount"] == 0 and result["upstreamPeak"] == 1
        finally:
            stop.set()
            child.join(10)
            if child.is_alive():
                child.terminate()
                child.join()


if __name__ == "__main__":
    main()
