"""Disposable synthetic workspace. No upstream or provider should ever be contacted."""

import os
from tempfile import TemporaryDirectory

import uvicorn


def run(home):
    for key in list(os.environ):
        if key.startswith("CHATBOB_"):
            del os.environ[key]
    os.environ["CHATBOB_DATA"] = home
    os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
    from server import network
    from tests.ui_server import app, db, make, message, migrate, principal, seed

    migrate()
    seed("http://127.0.0.1:18462")
    calls = []

    async def blocked(*_a, **_k):
        calls.append(True)
        raise AssertionError("Search cannot contact a provider")

    network.resolve = blocked

    @app.get("/api/test-search-checks")
    def checks():
        return {"outbound": len(calls)}

    # The normal app may already end with a catch-all static mount.
    app.router.routes.insert(0, app.router.routes.pop())

    with db(True) as c:
        p = principal(c, c.one("SELECT id FROM accounts WHERE email='admin@example.test'")["id"])
        model = c.one("SELECT id FROM resources WHERE kind='model' AND name='Werkstatt'")["id"]
        room = make(c, p, "chat", "Konferenz Malta")
        root = message(c, room["id"], None, "user", p, "Welcher Raum eignet sich?")
        a1 = message(c, room["id"], root, "assistant", p, "Im Westflügel liegt der Saal Seestern.", model)
        a2 = message(c, room["id"], a1, "user", p, "Welche Ausstattung ist dort?")
        message(
            c,
            room["id"],
            a2,
            "assistant",
            p,
            "Dort gibt es Tageslicht, vier Tische und eine Leinwand.",
            model,
        )
        b1 = message(c, room["id"], root, "assistant", p, "Im Nordflügel liegt der Saal Koralle.", model)
        c.run("UPDATE resources SET meta=json_set(meta,'$.leaf',?) WHERE id=?", b1, room["id"])
        archived = make(c, p, "chat", "Archiv Malta", {"archive": True})
        message(c, archived["id"], None, "user", p, "Im Archiv liegt das Programm der Konferenz Malta.")
        temp = make(c, p, "chat", "Saphirhimmel", temp=True)
        message(c, temp["id"], None, "user", p, "Saphirhimmel")
        log = make(c, p, "chat", "Messprotokoll")
        root = message(c, log["id"], None, "user", p, "Messstelle auswählen")
        tip = message(c, log["id"], root, "assistant", p, "Start der langen Messreihe", model)
        for i in range(255):
            step = "Markierung Sudeten" if i == 119 else f"Station {i + 1}"
            question = message(c, log["id"], tip, "user", p, step)
            tip = message(c, log["id"], question, "assistant", p, f"Signal {i + 1}", model)
        short = message(c, log["id"], root, "assistant", p, "Alternative Messreihe", model)
        c.run("UPDATE resources SET meta=json_set(meta,'$.leaf',?) WHERE id=?", short, log["id"])
        project = make(c, p, "project", "Tagung 000")
        make(c, p, "project", "Tagung 001", {"isolated": True, "knowledge": True})
        for i in range(2, 330):
            make(c, p, "project", f"Tagung {i:03d}")
        for i in range(73):
            make(c, p, "chat", f"Baumstreifen {i:03d}", project=project["id"])
    os.environ["CHATBOB_ORIGIN"] = "http://127.0.0.1:18461"
    uvicorn.run(app, host="127.0.0.1", port=18460, access_log=False, log_level="warning")


if __name__ == "__main__":
    with TemporaryDirectory(prefix="chatbob-find-") as home:
        run(home)
