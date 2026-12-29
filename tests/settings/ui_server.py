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
    from server.db import migrate

    from ..helpers import account, ok, provider, start

    main.ROOT = Path(__file__).resolve().parents[2] / ".local" / "settings-ui"
    assets = main.ROOT / "dist"
    if not (assets / "index.html").is_file():
        raise RuntimeError("Build with --outDir .local/settings-ui/dist first.")
    main.app.router.routes[:] = [r for r in main.app.router.routes if getattr(r, "name", "") != "web"]
    main.app.mount("/", StaticFiles(directory=assets), name="web")
    migrate()
    a = start()
    group = ok(a.post("/api/admin/groups", json={"name": "Redaktion", "priority": 20, "rights": ["web"]}))
    _, default = provider(a, "http://127.0.0.1:18448/unused", name="Werkstatt", groups=["all"])
    _, alternative = provider(
        a, "http://127.0.0.1:18448/unused2", name="Kompakt", groups=["all"], exact="example/brief"
    )
    ok(a.post("/api/admin/groups", json={**group, "defaults": {"model": default}}))
    for name in ["Mira", "Lena", "Ida", "Emil", "Klaus", "Ines"]:
        _, person = account(a, name, [group["id"]] if name != "Emil" else [])
        ok(
            person.patch(
                "/api/profile",
                json={
                    "theme": "dark",
                    "units": "metric",
                    "model": alternative,
                    "instructions": "Kurze Absätze.",
                    "memoryMode": "explicit",
                    "greet": False,
                    "zone": "UTC",
                    "ctrlEnter": True,
                },
            )
        )
    uvicorn.run(main.app, host="127.0.0.1", port=18448, access_log=False, log_level="warning")


if __name__ == "__main__":
    with TemporaryDirectory(prefix="chatbob-settings-") as workdir:
        run(workdir)
