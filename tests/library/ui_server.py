"""Serve a private library with multiple catalog pages. Never touch live data."""

import os
from pathlib import Path
from tempfile import TemporaryDirectory

import uvicorn
from fastapi.staticfiles import StaticFiles


def run(home):
    for name in list(os.environ):
        if name.startswith("CHATBOB_"):
            del os.environ[name]
    os.environ["CHATBOB_DATA"] = home
    os.environ["CHATBOB_BRIDGE"] = str(Path(home) / "absent.sock")
    from server import main
    from server.db import db, migrate
    from server.policy import make
    from tests.helpers import account, ok, provider, start
    from tests.test_library import upload
    from tests.test_move_review import seed_private_chat
    from tests.test_provenance import identity

    main.ROOT = Path(__file__).resolve().parents[2] / ".local" / "library-ui"
    assets = main.ROOT / "dist"
    if not (assets / "index.html").is_file():
        raise RuntimeError("Run npm run build -- --outDir .local/library-ui/dist first.")
    main.app.router.routes[:] = [r for r in main.app.router.routes if getattr(r, "name", "") != "web"]
    migrate()
    client = start()
    provider(client, "http://127.0.0.1:18484/unused")
    uid, _ = account(client, "Robin")
    account(client, "Marie")
    with db(True) as c:
        c.run("UPDATE accounts SET name='Marie' WHERE id=?", uid)
    doc = upload(client, "Archivplan.md", "# Archivplan\n\nErste Testfassung")
    ok(client.patch("/api/items/" + doc["id"], json={"meta": {"folder": "Jahr/2026", "tags": ["Büro"]}}))
    for n in range(63):
        upload(client, f"Artikel-{n:02}.txt", f"Testtext {n}")
    for width in (360, 1366):
        for label in ("Planung", "Übersicht"):
            upload(client, f"{label}-{width}.txt", f"Gleicher Inhalt {width}")
        with db(True) as c:
            p = identity(c, client)
            make(c, p, "project", f"Ziel {width}", {"instructions": "Nur sachliche Fragen."})
            seed_private_chat(c, p, doc, f" {width}")
    main.app.mount("/", StaticFiles(directory=assets), name="web")
    uvicorn.run(main.app, host="127.0.0.1", port=18484, access_log=False, log_level="warning")


if __name__ == "__main__":
    with TemporaryDirectory(prefix="chatbob-library-") as root:
        run(root)
