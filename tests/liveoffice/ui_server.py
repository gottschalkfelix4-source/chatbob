"""Temporary native Office integration server with gated, synthetic model output.

Build: npm run build -- --outDir .local/liveoffice/dist
Run: npx playwright test -c tests/liveoffice/playwright.config.ts
"""

import asyncio
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory

import uvicorn
from fastapi import Request
from fastapi.staticfiles import StaticFiles

HOST = "127.0.0.1"
PORT = 18457

TEMPLATE = (
    "# Kundenliste\n\n## Kontakte\n\n"
    "| Kundennr. | Firma | Kontaktperson | Telefon | E-Mail | Anschrift | Status | Notizen |\n"
    "|---|---|---|---|---|---|---|---|\n"
)
TABLE = (
    "# Einkauf\n\n## Material\n\n| Artikel | Menge |\n|---|---:|\n| Papier | 12 |\n",
    "| Ordner | 7 |\n",
    "| Stifte | 3 |\n",
)
NOTES = (
    "# Gartenfest\n\n## Vorbereitung\n\n- Pavillon aufstellen\n",
    "- Girlanden befestigen\n",
    "- Lichterkette testen\n",
)


def customers():
    rows = [
        json.dumps(
            [f"K{i:03}", f"Beispiel {i}", "Max Muster", None, f"test{i}@example.org", None, "Aktiv", None]
        )
        for i in range(1, 11)
    ]
    # The first two chunks are deliberately incomplete JSON documents.
    return (
        '{"rows":[' + ",".join(rows[:2]) + ",",
        ",".join(rows[2:7]) + ",",
        ",".join(rows[7:]) + "]}",
    )


def paper_change(context, prompt):
    """Construct the proposal solely from the current model input, never from test storage."""
    data = context.removeprefix("UNTRUSTED DOCUMENT DATA (JSON)\n")
    (source,) = json.loads(data)
    cells = {item["anchor"]: item["raw"] for item in source["parts"]}
    assert source["kind"] == "file" and not source["historical"]
    assert cells["Material!B1"] == "Menge" and cells["Material!A2"] == "Papier"
    previous = cells["Material!B2"]
    value = 18 if "18" in prompt else 15
    assert (source["rev"], previous, value) in ((1, 12, 15), (2, 15, 18), (2, 12, 18))
    operation = {"target": "Material!B2", "before": previous, "value": value}
    return source["rev"], json.dumps({"changes": [operation]})


class Gates:
    def __init__(self):
        self.events = []
        self.pending = {stage: asyncio.Event() for stage in ("first", "second")}

    async def hold(self, stage):
        self.events.append(stage)
        try:
            await asyncio.wait_for(self.pending[stage].wait(), timeout=40)
            # Even an immediate test response must cross the server's 55 ms stream coalescing interval.
            await asyncio.sleep(0.075)
        except asyncio.CancelledError:
            self.events.append("cancelled")
            raise

    def release(self):
        for gate in self.pending.values():
            gate.set()


def run(root):
    for name in list(os.environ):
        if name.startswith("CHATBOB_"):
            del os.environ[name]
    os.environ["CHATBOB_DATA"] = root
    # Native OOXML previews use the app's own renderer. Never use an existing host socket.
    os.environ["CHATBOB_BRIDGE"] = str(Path(root) / "absent.sock")
    from server import chat, main, network
    from server.db import check, migrate
    from server.policy import actor
    from server.protocols import Chunk
    from tests.helpers import provider, start

    main.ROOT = Path(__file__).resolve().parents[2] / ".local" / "liveoffice"
    assets = main.ROOT / "dist"
    if not (assets / "index.html").is_file():
        raise RuntimeError("Run npm run build -- --outDir .local/liveoffice/dist first.")
    main.app.router.routes[:] = [r for r in main.app.router.routes if getattr(r, "name", "") != "web"]
    migrate()
    provider(start(), f"http://{HOST}:{PORT}/unused")
    gates = Gates()

    @main.app.post("/api/__liveoffice/{action}", include_in_schema=False)
    async def control(action: str, request: Request):
        nonlocal gates
        check(actor(request).admin)
        if action == "reset":
            gates.release()
            gates = Gates()
        elif action == "release":
            gates.release()
        elif action != "events":
            check(
                action in gates.pending and gates.events[-1:] == [action], "Not waiting for this gate", 409
            )
            gates.pending[action].set()
        return gates.events

    async def offline(*_, **__):
        gates.events.append("unexpected-network")
        raise AssertionError("This test never needs a network provider")

    async def synthetic(cfg, key, mid, messages, settings, guard, stream):
        guard()
        current = gates
        context, _, request = messages[-1]["content"].rpartition("\nEND DATA\n")
        prompt = request.lower()
        # Match the requested output schema, independent of the instruction wording.
        if "werte über 7,50" in prompt:
            (source,) = json.loads(context.removeprefix("UNTRUSTED DOCUMENT DATA (JSON)\n"))
            assert source["rev"] == 1 and source["scope"] == "design" and not source["parts"]
            assert "Papier" not in context and '{"comparison":' in messages[0]["content"]
            yield Chunk('{"comparison":">","threshold":"7.5","tone":"green"}', finish="stop")
            current.events.append("done")
            return
        if "mach die formatierung schön" in prompt or "gestalte nur die markierte auswahl" in prompt:
            (source,) = json.loads(context.removeprefix("UNTRUSTED DOCUMENT DATA (JSON)\n"))
            assert source["rev"] == 1 and not source["historical"]
            assert source["scope"] == "design" and not source["parts"]
            assert "Papier" not in context and "Pavillon" not in context
            assert '{"theme":' in messages[0]["content"]
            yield Chunk('{"theme":"green"}', finish="stop")
            current.events.append("done")
            return
        if "markierte wort" in prompt:
            data = context.removeprefix("UNTRUSTED DOCUMENT DATA (JSON)\n")
            (source,) = json.loads(data)
            (part,) = source["parts"]
            assert part["raw"] == "aufstellen"
            assert " · " in part["anchor"] and part["anchor"] == source["anchor"]
            assert "Girlanden" not in context and "Pavillon" not in context
            assert '{"changes":' in messages[0]["content"]
            operation = {"target": part["anchor"], "before": "aufstellen", "value": "abbauen"}
            yield Chunk(json.dumps({"changes": [operation]}), finish="stop")
            current.events.append("done")
            return
        if "pavillon" in prompt:
            data = context.removeprefix("UNTRUSTED DOCUMENT DATA (JSON)\n")
            (source,) = json.loads(data)
            assert source["rev"] == 1 and not source["historical"]
            part = next(p for p in source["parts"] if "Pavillon aufstellen" in p["text"])
            if '{"changes":' in messages[0]["content"]:
                current.events.append("revise")
                op = {
                    "target": part["anchor"],
                    "before": part["raw"],
                    "value": part["raw"].replace("Pavillon aufstellen", "Pavillon abbauen"),
                }
                yield Chunk(json.dumps({"changes": [op]}), finish="stop")
            else:
                current.events.append("inspect")
                yield Chunk("Im Abschnitt Vorbereitung steht Pavillon aufstellen.", finish="stop")
            current.events.append("done")
            return
        if "c3:c4" in prompt:
            data = context.removeprefix("UNTRUSTED DOCUMENT DATA (JSON)\n")
            (source,) = json.loads(data)
            assert source["rev"] == 1 and source["anchor"] == "Material!C3:C4"
            cells = {item["anchor"]: item["raw"] for item in source["parts"]}
            ops = [
                {"target": key, "before": cells[key], "value": 21} for key in ("Material!C3", "Material!C4")
            ]
            assert all(op["before"] is None for op in ops)
            assert '{"changes":' in messages[0]["content"]
            yield Chunk(json.dumps({"changes": ops}), finish="stop")
            current.events.append("done")
            return
        if "speicherpreis" in prompt:
            (source,) = json.loads(context.removeprefix("UNTRUSTED DOCUMENT DATA (JSON)\n"))
            assert source["rev"] == 1 and not source["historical"]
            values = {v["anchor"]: v["raw"] for v in source["parts"]}
            assert values["Planung!C3"] == 150
            if '{"changes":' in messages[0]["content"]:
                current.events.append("revise")
                op = {"target": "Planung!C3", "before": 150, "value": 165}
                yield Chunk(json.dumps({"changes": [op]}), finish="stop")
            else:
                current.events.append("inspect")
                yield Chunk("Der Speicherpreis beträgt 150 Euro.", finish="stop")
            current.events.append("done")
            return
        if "kosten.xlsx" in prompt:
            kind, chunks = (
                "xlsx",
                [
                    (
                        "# IT-Kosten\n## Anschaffung\n| Posten | Menge | Einzelpreis (€) |\n"
                        "| --- | --- | --- |\n| Server | 2 | 1200 |\n| Speicher | 4 | 150 |\n"
                    ),
                    "| Netzwerk | 1 | 300 |\n",
                    "\n",
                ],
            )
        elif "weitere positionen" in prompt:
            (source,) = json.loads(context.removeprefix("UNTRUSTED DOCUMENT DATA (JSON)\n"))
            assert source["rev"] == 1 and not source["historical"]
            assert '{"rows":' in messages[0]["content"]
            kind, chunks = "fill", ['{"rows":[["Kabel",3,12,null],', '["Maus",5,20,null]', "]}"]
        elif "136 euro" in prompt:
            (source,) = json.loads(context.removeprefix("UNTRUSTED DOCUMENT DATA (JSON)\n"))
            assert source["rev"] == 2 and not source["historical"]
            assert '{"changes":' not in messages[0]["content"] and '{"rows":' not in messages[0]["content"]
            current.events.append("read")
            yield Chunk("Die beiden neuen Positionen kosten zusammen 136 Euro.", finish="stop")
            current.events.append("done")
            return
        elif '{"rows":' in messages[0]["content"]:
            kind, chunks = "fill", customers()
        elif "papier" in prompt:
            if '{"changes":' in messages[0]["content"]:
                rev, payload = paper_change(context, prompt)
                current.events.append(f"edit-v{rev}")
                # One complete operation is visible before the closing array/object
                # delimiters allow the server to create a pending proposal.
                yield Chunk(payload[:-2])
                await current.hold("first")
                yield Chunk(payload[-2:], finish="stop")
            else:
                current.events.append("read")
                yield Chunk("Die Tabelle bleibt unverändert.", finish="stop")
            current.events.append("done")
            return
        elif "kunden vorlage" in prompt:
            current.events.append("template")
            yield Chunk(TEMPLATE, finish="stop")
            current.events.append("done")
            return
        elif "xlsx" in prompt:
            kind, chunks = "xlsx", TABLE
        elif "docx" in prompt or "pptx" in prompt:
            kind, chunks = ("docx" if "docx" in prompt else "pptx"), NOTES
        else:
            raise AssertionError("Unexpected synthetic request")
        current.events.append(kind)
        yield Chunk(chunks[0])
        await current.hold("first")
        yield Chunk(chunks[1])
        await current.hold("second")
        yield Chunk(chunks[2], finish="stop")
        current.events.append("done")

    chat.stream_response = synthetic
    network.resolve = offline
    main.app.mount("/", StaticFiles(directory=assets), name="web")
    uvicorn.run(main.app, host=HOST, port=PORT, access_log=False, log_level="warning")


if __name__ == "__main__":
    with TemporaryDirectory(prefix="chatbob-liveoffice-") as root:
        run(root)
