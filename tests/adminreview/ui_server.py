"""One temporary instance, no gateway, no seeded secrets, no external calls."""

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
    from server import main
    from server.db import db, migrate, now
    from server.policy import make, principal

    from ..helpers import account, ok, provider, start
    from ..test_ops_monitor import job

    main.ROOT = Path(__file__).resolve().parents[2] / ".local" / "adminreview-ui"
    assets = main.ROOT / "dist"
    if not (assets / "index.html").is_file():
        raise RuntimeError("Build with --outDir .local/adminreview-ui/dist first.")
    main.app.router.routes[:] = [r for r in main.app.router.routes if getattr(r, "name", "") != "web"]
    main.app.mount("/", StaticFiles(directory=assets), name="web")
    migrate()
    a = start()
    group = ok(a.post("/api/admin/groups", json={"name": "Redaktion", "rights": ["web"]}))
    uid, _ = account(a, "Mira", [group["id"]])
    account(a, "Sven")
    conn, model = provider(
        a,
        "http://127.0.0.1:18449/unused",
        name="Gruppe Intern",
        groups=[group["id"]],
        limits={"concurrent": 3},
    )
    ok(a.post("/api/admin/groups", json={**group, "defaults": {"model": model}}))
    ok(a.post("/api/admin/tickets/invite", json={"email": "guest@example.test", "groups": [group["id"]]}))
    with db(True) as c:
        thread = make(c, principal(c, uid), "chat", "Interner Testinhalt")["id"]
        counts = {
            "messages": 1,
            "groups": ["all", group["id"]],
            "connection": conn,
            "input": 123,
            "output": 21,
            "cost": 2.5,
        }
        task = job(c, uid, model, thread, "done", now() - 1000, counts, queueMs=30, providerFirstMs=90)
        c.audit(None, "job.error", task, "TimeoutError", "abcdef012345")
        c.run("UPDATE audit SET at=? WHERE code='abcdef012345'", now() - 172800000)
        c.run("INSERT INTO drafts VALUES(?,?,?,?)", uid, "scratch", "{}", now() - 4 * 86400000)
    uvicorn.run(main.app, host="127.0.0.1", port=18449, access_log=False, log_level="warning")


if __name__ == "__main__":
    with TemporaryDirectory(prefix="chatbob-adminreview-") as workdir:
        run(workdir)
