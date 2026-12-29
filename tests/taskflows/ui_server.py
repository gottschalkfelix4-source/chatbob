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
    from server import main, protocols, task_delivery, tasks
    from server.db import db, migrate
    from server.policy import grant, resource

    from ..helpers import account, ok, provider, start

    main.ROOT = Path(__file__).resolve().parents[2] / ".local" / "tasks-ui"
    assets = main.ROOT / "dist"
    if not (assets / "index.html").is_file():
        raise RuntimeError("Build with --outDir .local/tasks-ui/dist first.")
    main.app.router.routes[:] = [r for r in main.app.router.routes if getattr(r, "name", "") != "web"]
    main.app.mount("/", StaticFiles(directory=assets), name="web")
    migrate()
    a = start()

    def never(*args, **kwargs):
        raise AssertionError("This fixture cannot deliver messages or use providers")

    protocols.request = never
    task_delivery.request = never
    provider(a, "http://127.0.0.1:18448/unused", name="Werkstatt", groups=["all"])
    account(a, "Cleo")
    _, reader = account(a, "Marie")
    account(a, "Jules")
    body = {
        "title": "Nur für Marie",
        "schedule": {"start": "2041-01-02T08:00", "zone": "UTC", "repeat": "daily"},
    }
    plan = ok(reader.post("/api/tasks/preview", json=body))
    ok(reader.put("/api/tasks/new", json={**body, "preview": plan["preview"]}))
    for i in range(107):
        tasks.tick(plan["next"][0] + i * 86400000)

    uid, contributor = account(a, "Hanna")
    project = ok(a.post("/api/items", json={"kind": "project", "name": "Lesewerkstatt"}))
    file = ok(a.post("/api/files", files={"file": ("Rohdaten.txt", b"Nur im Test")}))
    with db(True) as c:
        grant(c, resource(c, project["id"]), "user", uid, ["use"])
        c.run("UPDATE resources SET project=? WHERE id=?", project["id"], file["id"])
    job = {
        "title": "Projektdatei prüfen",
        "source": file["id"],
        "schedule": {"start": "2040-04-04T08:30", "zone": "UTC", "project": project["id"]},
    }
    plan = ok(contributor.post("/api/tasks/preview", json=job))
    ok(contributor.put("/api/tasks/new", json={**job, "preview": plan["preview"]}))
    tasks.tick(plan["next"][0])

    uvicorn.run(main.app, host="127.0.0.1", port=18448, access_log=False, log_level="warning")


if __name__ == "__main__":
    with TemporaryDirectory(prefix="chatbob-taskflows-") as workdir:
        run(workdir)
