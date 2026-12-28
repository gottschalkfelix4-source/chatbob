"""Run a new ephemeral UI fixture. Deliberately excludes all production credentials."""

import os
import tempfile

import uvicorn

from server.chat import message
from server.db import db, migrate, now
from server.main import app
from server.policy import make, principal

from .fixtures import DIR, generate
from .gateway import gateway
from .helpers import account, ok, provider, start
from .test_documents import upload


def seed(base):
    if not (DIR / "Kosten.xlsx").exists():
        generate()
    a = start()
    g = ok(
        a.post(
            "/api/admin/groups",
            json={
                "name": "Lokal",
                "rights": ["chat", "office", "upload", "knowledge", "memory", "tasks", "voice"],
                "priority": 10,
            },
        )
    )["id"]
    h = ok(
        a.post(
            "/api/admin/groups",
            json={"name": "Recherche", "rights": ["web", "research", "tools"], "priority": 5},
        )
    )["id"]
    co, m = provider(
        a,
        base + "/team/v1",
        groups=[g],
        manual={"context": 32768, "output": 1024, "params": {"temperature": 0.6}},
    )
    provider(a, base + "/private/v1", "responses", name="Redaktion", groups=[h])
    provider(a, base + "/fast", "chat", name="Kompakt", exact="lab/compact", groups=[g])
    _, b = account(a, "Lena", [g, h])
    _, c = account(a, "Max", [g])
    ok(
        a.patch(
            "/api/profile",
            json={"name": "Ada Beispiel", "theme": "light", "memoryMode": "explicit", "model": m},
        )
    )
    ok(a.put("/api/memory/new", json={"text": "Beträge in Euro mit zwei Nachkommastellen anzeigen."}))
    ok(a.put("/api/memory/new", json={"text": "Für Projektberichte einen knappen Stil verwenden."}))
    for name in ("Bericht.docx", "Vortrag.pptx", "Daten.csv", "Kosten.xlsx", "Scan.pdf", "Beleg.png"):
        upload(a, name)
    uid = ok(a.get("/api/boot"))["user"]["id"]
    if os.getenv("CHATBOB_UI_VARIANT") == "gateway":
        ok(a.patch("/api/profile", json={"theme": "dark"}))
        with db(True) as cur:
            cur.run("UPDATE resources SET meta=json_set(meta,'$.forwarding',1) WHERE id=?", co)
            cur.run(
                """UPDATE resources SET meta=json_set(meta,
                   '$.effort',json_array('none','low','high','max'),
                   '$.params.reasoning_effort','high') WHERE id=?""",
                m,
            )
    with db(True) as cur:
        p = principal(cur, uid)
        for name in ["Werkstatt", "Büroumzug"]:
            make(cur, p, "project", name, {"instructions": "", "knowledge": False})
        for i, name in enumerate(
            [
                "Kosten nach Abteilung",
                "Entwurf für die Projektmappe",
                "Angebote vergleichen",
                "Notizen zur Übergabe",
                "Serverbedarf 2027",
            ]
        ):
            chat = make(cur, p, "chat", name, {"pinned": i == 4})
            root = message(cur, chat["id"], None, "user", p, name)
            tip = message(
                cur,
                chat["id"],
                root,
                "assistant",
                p,
                "Welche Daten möchtest du einbeziehen?",
                m,
                {"origin": {"model": "Werkstatt", "provider": "Labor"}},
            )
            cur.run(
                "UPDATE resources SET updated=?,meta=json_set(meta,'$.leaf',?) WHERE id=?",
                now() - i * 50000000,
                tip,
                chat["id"],
            )
    from datetime import datetime, timedelta

    for i, title in enumerate(["Serverkosten prüfen", "Monatsbericht vorbereiten", "Projektbesprechung"]):
        start_date = (
            (datetime.now() + timedelta(days=i + 1))
            .replace(hour=8 + i, minute=30, second=0, microsecond=0)
            .isoformat()
        )
        task = {
            "title": title,
            "schedule": {"start": start_date, "zone": "Europe/Berlin", "repeat": "weekly" if i else "once"},
        }
        plan = ok(a.post("/api/tasks/preview", json=task))
        ok(a.put("/api/tasks/new", json={**task, "preview": plan["preview"]}))
    a.close()
    b.close()
    c.close()


def main():
    with (
        tempfile.TemporaryDirectory(prefix="chatbob-ui-") as home,
        gateway(0.035, int(os.getenv("CHATBOB_E2E_GATEWAY", "18583"))) as server,
    ):
        os.environ["CHATBOB_DATA"] = home
        os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
        os.environ.pop("CHATBOB_MASTER_KEY", None)
        migrate()
        if not os.getenv("CHATBOB_UNSEEDED"):
            seed(f"http://127.0.0.1:{server.server_port}")
        uvicorn.run(
            app,
            host="127.0.0.1",
            port=int(os.getenv("CHATBOB_E2E_PORT", "18177")),
            access_log=False,
            log_level="warning",
        )


if __name__ == "__main__":
    main()
