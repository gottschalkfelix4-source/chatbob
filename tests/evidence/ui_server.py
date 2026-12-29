"""Loopback-only T22 browser fixture. Neither an Internet route nor model credentials are needed."""

import os
import tempfile
from contextlib import asynccontextmanager
from pathlib import Path
from types import SimpleNamespace

import uvicorn
from fastapi import HTTPException
from fastapi.staticfiles import StaticFiles

from server import network, research, web_crawler
from server.db import migrate

PAGES = {
    "https://stadt.example/bericht": """
      <title>Parkbericht</title>
      <script type="application/ld+json">
      {"@type":"Article","datePublished":"2025-11-23","author":{"name":"Gartenamt"}}
      </script>
      <main>
        <p>🌳 Im Stadtpark liegt der Anteil bei 41 Prozent.</p>
        <p>Am Südeingang beträgt der Eintritt 12,50 Euro.</p>
      </main>""",
    "https://institut.example/vergleich": (
        "<title>Flächenvergleich</title><main>"
        + "Zwischen den Wegen liegen Wiesen, mehrere Wasserflächen und alte Bäume. " * 13
        + "Der Bericht nennt einen Anteil von <strong>58</strong> Prozent.</main>"
    ),
}
ANSWER = """## Ergebnisse

Im Stadtpark liegt der Anteil bei 41 Prozent [1]. Der Eintritt beträgt 12,5 Euro [1].
Ein anderer Bericht nennt 77 % [2]. Die Grünfläche soll wachsen.

## Widersprüche

Die Angaben zum Anteil unterscheiden sich [1, 2].

## Offene Fragen

Für welchen Zeitraum gelten die Zahlen?"""


@asynccontextmanager
async def pages(cfg, key, url, method, guard=None, **kwargs):
    if cfg.get("internal"):
        async with network.request(cfg, key, url, method, guard=guard, **kwargs) as result:
            yield result
        return
    assert cfg == research.PUBLIC_CONFIG and not key and method == "GET" and not kwargs
    guard()
    if url == "https://archiv.example/studie":
        raise HTTPException(502, "HTTP 503 · Testarchiv")
    assert url in PAGES

    async def chunks(size):
        yield PAGES[url].encode()

    yield SimpleNamespace(
        content=SimpleNamespace(iter_chunked=chunks),
        content_type="text/html",
        charset="utf-8",
        headers={},
        status=200,
    )


@asynccontextmanager
async def public_site(cfg, key, url, guard):
    """Only allow the selected site's robots file and its exact article. No added query strings."""
    assert not cfg["internal"] and not key
    guard()
    checked = []

    @asynccontextmanager
    async def get(method, target, *, allow_redirects):
        assert method == "GET" and not allow_redirects
        if not checked:
            assert target == url.rsplit("/", 1)[0] + "/robots.txt"
            checked.append(target)
            yield SimpleNamespace(status=404)
        else:
            assert target == url and len(checked) == 1
            checked.append(target)
            async with pages(research.PUBLIC_CONFIG, "", target, "GET", guard=guard) as page:
                yield page

    yield SimpleNamespace(request=get)


def run():
    # This fixture starts as a separate worker. Never inherit live service configuration.
    for key in tuple(os.environ):
        if key.startswith("CHATBOB_"):
            del os.environ[key]
    from server import main
    from tests.helpers import ok, start
    from tests.test_research_gateway import SyntheticHandler, local_gateway, provision

    class EvidenceHandler(SyntheticHandler):
        def record(self):
            route, data, args = super().record()
            if route == "/v1/chat/completions":
                prompt = data["messages"][-1]["content"]
                if "UNTRUSTED CLAIM (JSON)" in prompt:
                    assert "Im Stadtpark liegt der Anteil bei 41 Prozent." in prompt
                    self.server.answer = "Die Originalseite nennt für den Stadtpark 41 Prozent [1]."
                elif "UNTRUSTED DOCUMENT DATA (JSON)" in prompt:
                    assert "Prüfpunkt Süd 417." in prompt
                    self.server.answer = "Im Pflegeplan ist Prüfpunkt Süd 417 vermerkt (v1, L3)."
                else:
                    self.server.answer = ANSWER
            return route, data, args

    with tempfile.TemporaryDirectory(prefix="chatbob-evidence-") as home, local_gateway() as gateway:
        os.environ["CHATBOB_DATA"] = home
        os.environ["CHATBOB_SETUP_CODE"] = "OnlyForTests.2026"
        migrate()
        original = network.resolve

        async def local_only(url, internal=False):
            if not (internal and url.startswith(gateway.base + "/")):
                raise RuntimeError("Only the controlled local double is allowed")
            return await original(url, internal)

        network.resolve = local_only
        research.request = pages
        web_crawler.outbound_client = public_site
        gateway.RequestHandlerClass = EvidenceHandler
        main.ROOT = Path(__file__).resolve().parents[2] / ".local" / "evidence-ui"
        main.app.router.routes[:] = [r for r in main.app.router.routes if getattr(r, "name", "") != "web"]
        main.app.mount("/", StaticFiles(directory=main.ROOT / "dist"), name="web")
        with start() as a:
            _, m = provision(a, gateway)
            ok(a.patch("/api/profile", json={"model": m, "theme": "light", "web": "auto"}))
        uvicorn.run(main.app, host="127.0.0.1", port=18520, access_log=False, log_level="warning")


if __name__ == "__main__":
    run()
