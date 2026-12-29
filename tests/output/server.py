"""Ephemeral T07/T08 server. Synthetic generators and web content stay in this process."""

import asyncio
import os
from contextlib import asynccontextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace

import uvicorn
from fastapi import HTTPException, Request

URL = "https://garten.example.org/stadtpark"
TEXT = "Am Fluss stehen sieben Parkbänke, im Rosengarten fünf und auf der Wiese drei."


class Session:
    def __init__(self):
        self.closed = False
        self.events = []
        self.gates = {}
        self.calls = []
        self.blocked = 0
        self.busy = False
        self.peak = 0

    async def hold(self, stage):
        if self.closed:
            return
        self.events.append(stage)
        await asyncio.wait_for(self.gates.setdefault(stage, asyncio.Event()).wait(), 50)

    def close(self):
        # Release an unfinished mock stream if the preceding browser closed
        # before its last assertion. One failed test must not block the rest.
        self.closed = True
        for gate in self.gates.values():
            gate.set()


def run(home):
    for name in list(os.environ):
        if name.startswith("CHATBOB_"):
            del os.environ[name]
    os.environ["CHATBOB_DATA"] = home
    os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
    # Bind this server's index and static mount to its own production bundle.
    # Other test suites and the local installation use different directories.
    from server import db as database

    root = database.ROOT
    database.ROOT = Path(".local/output-checks").resolve()
    from server import main

    assert (main.ROOT / "dist" / "index.html").is_file()
    database.ROOT = root
    from server import builtin_search, chat, network, web_crawler
    from server.db import check
    from server.policy import actor
    from server.protocols import Chunk
    from tests.ui_server import app, db, migrate, seed

    migrate()
    seed("http://127.0.0.1:18462")
    with db(True) as c:
        uid = c.one("SELECT id FROM accounts WHERE email='admin@example.test'")["id"]
        co = c.one(
            "SELECT json_extract(meta,'$.connection') AS cid FROM resources WHERE kind='model' AND name='Redaktion'"
        )["cid"]
        c.run("UPDATE resources SET meta=json_set(meta,'$.forwarding',1) WHERE id=?", co)
        c.run("UPDATE accounts SET name='Ada',prefs=json_set(prefs,'$.theme','system') WHERE id=?", uid)

    state = Session()
    lock = asyncio.Lock()

    @app.post("/api/test-output/{action}")
    async def control(action: str, request: Request):
        nonlocal state
        check(actor(request).id == uid)
        if action == "reset":
            state.close()
            state = Session()
        elif action != "state":
            state.gates.setdefault(action, asyncio.Event()).set()
        return {"events": state.events, "calls": state.calls, "blocked": state.blocked, "peak": state.peak}

    app.router.routes.insert(0, app.router.routes.pop())

    async def no_external(*_, **__):
        state.blocked += 1
        raise AssertionError("This fixture never makes outbound requests")

    def page(text, typ="text/html"):
        async def chunks(size):
            data = text.encode()
            for offset in range(0, len(data), size):
                yield data[offset : offset + size]

        return SimpleNamespace(
            content_type=typ,
            charset="utf-8",
            headers={},
            status=200,
            content=SimpleNamespace(iter_chunked=chunks),
        )

    @asynccontextmanager
    async def search(config, key, url, method, *, guard, params):
        guard()
        assert not key and config["internal"] is False and method == "GET"
        if url == builtin_search.DDG:
            await state.hold("search")
            yield page(
                f'<div class="result"><a class="result__a" href="{URL}">Stadtpark Neustadt</a><a class="result__snippet">Park und Sitzgelegenheiten</a></div>'
            )
            return
        data = {builtin_search.WIBY: "[]", builtin_search.NEWS: '{"searchResults":[]}'}
        data.update({site: '{"pages":[]}' for site in builtin_search.WIKI.values()})
        yield page(data[url], "application/json")

    @asynccontextmanager
    async def crawler(config, key, url, guard):
        guard()
        assert not key and config["internal"] is False and url == URL

        @asynccontextmanager
        async def visit(method, address, allow_redirects):
            assert method == "GET" and not allow_redirects
            if address == URL.rsplit("/", 1)[0] + "/robots.txt":
                yield page("User-agent: *\nDisallow: /privat\n", "text/plain")
            else:
                assert address == URL
                await state.hold("fetch")
                guard()
                yield page(
                    "<html><title>Sitzplätze im Stadtpark</title><article>Wegweiser durch den Stadtpark. "
                    + TEXT
                    + " Die Übersicht umfasst alle drei Bereiche des Stadtparks in Neustadt.</article></html>"
                )

        yield SimpleNamespace(request=visit)

    async def synthetic(cfg, key, mid, messages, settings, guard, stream):
        s = state
        s.peak = max(s.peak, 1 + int(lock.locked()))
        async with lock:
            guard()
            text = messages[-1]["content"]
            history = [m["content"] for m in messages if m["role"] == "assistant"]
            s.calls.append({"model": mid, "history": history})
            if "Rechenbeispiel" in text:
                yield Chunk(
                    "## Auslastung der Ladepunkte\n\n18 von 24 Ladepunkten sind belegt. So berechnest du den Anteil.\n\n~~~python\nbelegt = 18\ngesamt = 24\nanteil = belegt / gesamt\n"
                )
                await s.hold("code")
                yield Chunk('print(f"Auslastung: {anteil:.0%}")\n~~~\n\n')
                await asyncio.sleep(0.2)
                yield Chunk(
                    "Die gleiche Rechnung als Formel\n\n~~~latex\n\\[\\eta = \\frac{18}{24} \\cdot 100\\,\\% = 75\\,\\%\\]\n~~~\n\n**Sechs Ladepunkte** sind noch frei."
                )
            elif "Formelprobe" in text:
                yield Chunk(
                    "Einheiten $x^2$ und $y^2$.\n\n$$\nz = x+y\n$$\n\n~~~math\n\\frac{3}{4}\n~~~\n\n~~~tex\n\\notARealCommand{f}\n~~~\n\n~~~\n$$a_1 + a_2$$\n~~~\n\n~~~excel\n=SUMME(B2:B6)\n~~~\n\n~~~python\n# Sehr lange Zeile\nbemerkung = '"
                    + "Abendlicht" * 24
                    + "'\n~~~\n\n[Artikel](https://beispiel.test/info) [Falsch](javascript:alert) [Konto](https://name@beispiel.test) ![Markup](https://beispiel.test/private.png)\n\n~~~latex\n\\href{https://beispiel.test/}{versteckt}\n~~~"
                )
            elif "Wochenplan" in text:
                await s.hold("think")
                yield Chunk("## Wochenplan\n\nMontag sammeln wir die Vorschläge.\n\n")
                await s.hold("part1")
                yield Chunk("Dienstag vergleichen wir die Entwürfe.\n\n")
                await s.hold("part2")
                yield Chunk("Am Mittwoch fällt die Entscheidung.")
            elif "Paketgrenzen" in text:
                yield Chunk("Hier sind **drei Sp")
                await s.hold("bold")
                yield Chunk("alten*")
                await s.hold("closing")
                yield Chunk("* für den Einkauf.\n\n| Posten | Meng")
                await s.hold("columns")
                yield Chunk("e | Preis |\n|---|-")
                await s.hold("separator")
                yield Chunk("--|---|\n| Papier | 4 | 12 € |\n\nFertig.")
            elif "Kurzbeispiele" in text:
                yield Chunk("Die kurzen Beispiele zeigen die Zahlen bis fünf.\n\n")
                await asyncio.sleep(0.36)
                for i in range(5):
                    yield Chunk(f"~~~python\nprint({i + 1})\n")
                    # Longer than two 55 ms persistence intervals, shorter
                    # than the 220 ms live writing-label threshold.
                    await asyncio.sleep(0.115)
                    yield Chunk(f"~~~\n\nAusgabe {i + 1}.\n\n")
                    await asyncio.sleep(0.115)
                await asyncio.sleep(0.32)
                yield Chunk("~~~python\nfor i in range(1,6):\n    print(i)\n")
                await s.hold("longCode")
                yield Chunk("~~~\n\nEine Schleife erledigt das Gleiche.")
                await s.hold("explain")
            elif "Abbruchprobe" in text:
                yield Chunk("Der erste Teil bleibt erhalten.")
                await s.hold("error")
                raise HTTPException(502, "Abbruch")
            elif "Leerprobe" in text:
                await s.hold("empty")
            elif "Ausführliches Logbuch" in text:
                yield Chunk("# Logbuch\n\n")
                for i in range(45):
                    yield Chunk(
                        f"## Abschnitt {i + 1}\n\n"
                        + (
                            "Die Tage am Hafen waren gleichmäßig sonnig. Die Messwerte wurden stündlich protokolliert. "
                            * 7
                        )
                        + "\n\n"
                    )
                    # The last two sections arrive in one burst. Section 45
                    # must reach the reader even if no further token arrives.
                    if i < 43:
                        await asyncio.sleep(0.075)
                await s.hold("tail")
                yield Chunk("## Schluss\n\nAlle Abschnitte vollständig.")
            elif "Stadtpark" in text:
                assert any(TEXT in x["content"] for x in messages)
                await s.hold("analysis")
                if "Excel" not in text:
                    yield Chunk("Im Stadtpark stehen **15 Bänke** [1].")
                    await s.hold("evidence")
                    yield Chunk("", {"prompt_tokens": 50, "completion_tokens": 12}, "stop")
                    s.events.append("done")
                    return
                yield Chunk(
                    "# Stadtpark Neustadt\n\n## Parkbänke\n\n| Bereich | Bänke | Beleg |\n|---|---:|---|\n| Fluss | 7 | [1] |\n| Rosengarten | 5 | [1] |\n| Wiese | 3 | [1] |\n"
                )
                await s.hold("office")
                yield Chunk("\n## Ergebnis\n\n- 15 Bänke im Park [1].")
            elif "erstes Ziel" in text:
                yield Chunk("Ausgangspunkt Erfurt.")
            elif "zweites Ziel" in text:
                yield Chunk("Ausgangspunkt Dresden." if mid == "lab/compact" else "Ausgangspunkt Leipzig.")
            elif "Welcher Ort" in text:
                assert history == ["Ausgangspunkt Dresden."]
                yield Chunk("Dresden gehört zum aktuellen Zweig.")
            else:
                raise AssertionError("Unrecognised local fixture")
            yield Chunk("", {"prompt_tokens": 50, "completion_tokens": 12}, "stop")
            s.events.append("done")

    network.resolve = no_external
    network.request = search
    web_crawler.outbound_client = crawler
    chat.stream_response = synthetic
    os.environ["CHATBOB_ORIGIN"] = "http://127.0.0.1:18461"
    uvicorn.run(app, host="127.0.0.1", port=18461, access_log=False, log_level="warning")


if __name__ == "__main__":
    with TemporaryDirectory(prefix="chatbob-output-") as home:
        run(home)
