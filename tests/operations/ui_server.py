"""Seed a prefix-only test service. Never open a socket to a model or identity provider."""

import os
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace

import uvicorn
from fastapi.staticfiles import StaticFiles
from fastapi.testclient import TestClient

PREFIX = "/labor/arbeitsraum"


def run(root):
    port = int(os.environ.get("CHATBOB_TEST_OPS_PORT", "18445"))
    if port not in (18445, 18447, 18448, 18449):
        raise ValueError("Choose an operations test port")
    for name in list(os.environ):
        if name.startswith("CHATBOB_"):
            del os.environ[name]
    os.environ.update(
        CHATBOB_DATA=root,
        CHATBOB_PREFIX=PREFIX,
        CHATBOB_BRIDGE=str(Path(root) / "missing.sock"),
        CHATBOB_CODE_BRIDGE=str(Path(root) / "missing-code.sock"),
    )
    from server import chat, main, monitor, network, protocols, providers
    from server.db import db, migrate, now, setup_code
    from server.policy import make, principal

    from ..helpers import HEAD, PASS, ok, provider
    from ..test_ops_monitor import job
    from ..test_tasks import draft, instant, save

    main.ROOT = Path(__file__).resolve().parents[2] / ".local" / "operations-ui"
    assets = main.ROOT / "dist"
    if not (assets / "chatbob.webmanifest").is_file():
        raise RuntimeError("Build with --outDir .local/operations-ui/dist first.")
    main.app.router.routes[:] = [r for r in main.app.router.routes if getattr(r, "name", "") != "web"]
    main.app.mount(PREFIX + "/", StaticFiles(directory=assets), name="web")
    migrate()

    async def resolve(url, internal=False):
        assert internal and url == "https://inferenz.example.test/team/v1"
        return ["127.0.0.1"]

    def reject(*args, **kwargs):
        raise AssertionError("Unexpected provider")

    async def budget(cfg, key, model, messages, settings, guard, stream):
        assert model.startswith("quota-check/") and not key
        guard()
        yield protocols.Chunk("Lokale Testantwort", {"prompt_tokens": 40, "completion_tokens": 3}, "stop")

    providers.resolve = resolve
    chat.stream_response = budget
    network.request = protocols.request = network.resolve = reject
    # Keep workstation details out of the documentation, including host disk availability.
    monitor.storage_metrics = lambda: (SimpleNamespace(free=24 * 1024**3, total=64 * 1024**3), 512 * 1024)
    monitor.system = lambda: {
        "cpuSeconds": 2.4,
        "cpuPercent": 4.5,
        "sampleSeconds": 10,
        "aliveSeconds": 30,
        "rss": 96 * 1024**2,
        "rssPeak": 110 * 1024**2,
        "memoryUsed": 128 * 1024**2,
        "memoryLimit": 2 * 1024**3,
        "memoryPeak": 156 * 1024**2,
        "memoryFree": 1920 * 1024**2,
        "cpuLimit": 3,
    }

    class ScopedClient:
        def __init__(self):
            self.client = TestClient(main.app, headers=HEAD)

        def __getattr__(self, method):
            return lambda path, **kw: getattr(self.client, method)(PREFIX + path, **kw)

    a = ScopedClient()
    ok(
        a.post(
            "/api/setup",
            json={
                "name": "Ada Beispiel",
                "email": "admin@example.test",
                "password": PASS,
                "code": setup_code(),
                "registration": "closed",
            },
        )
    )
    ok(a.post("/api/admin/groups", json={"name": "Projektteam", "rights": ["chat", "tasks"]}))
    group = ok(
        a.post(
            "/api/admin/groups",
            json={
                "name": "Redaktion",
                "rights": ["chat", "web", "office", "upload", "knowledge", "tasks"],
                "limits": {"messages": 300},
            },
        )
    )
    uid = ok(
        a.post(
            "/api/admin/accounts",
            json={
                "name": "Mira Beispiel",
                "email": "mira@example.test",
                "password": PASS,
                "groups": [group["id"]],
            },
        )
    )["id"]
    conn, model = provider(
        a,
        "https://inferenz.example.test/team/v1",
        groups=[group["id"]],
        name="Werkstatt",
        limits={"concurrent": 3},
    )
    existing = ok(a.get("/api/connections"))["items"][0]
    ok(
        a.put(
            "/api/connections/" + conn,
            json={
                **existing["meta"],
                "name": "Teaminferenz",
                "approved": True,
                "expectedRev": existing["rev"],
            },
        )
    )
    ok(a.post("/api/admin/groups", json={**group, "defaults": {"model": model}}))
    save(a, draft(title="Redaktionsplan prüfen"))
    save(a, draft(title="Unterlagen für das Team vorbereiten", start=instant(300), repeat="weekly"))
    with db(True) as c:
        thread = make(c, principal(c, uid), "chat", "Nachmittagsplanung")["id"]
        counts = {
            "messages": 1,
            "groups": ["all", group["id"]],
            "connection": conn,
            "input": 123,
            "output": 21,
            "cost": 0.001,
        }
        job(c, uid, model, thread, "done", now() - 1000, counts, queueMs=30, providerFirstMs=90)
        c.audit(None, "probe.models", conn, "ProviderBusy", "abcdef012345")
        c.run("INSERT INTO drafts VALUES(?,?,?,?)", uid, "scratch", "{}", now() - 8 * 86400000)
    ok(a.post("/api/logout"))
    a.client.close()
    uvicorn.run(main.app, host="127.0.0.1", port=port, access_log=False, log_level="warning")


if __name__ == "__main__":
    with TemporaryDirectory(prefix="chatbob-operations-") as root:
        run(root)
