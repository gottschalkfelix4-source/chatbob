"""Synthetic pages for the opt-in browser workspace. No remote endpoint is contacted."""

from contextlib import asynccontextmanager
from types import SimpleNamespace
from urllib.parse import urlsplit

from fastapi import HTTPException

from server import browser_space

HOST = "museum.example"
ROOT = "https://" + HOST + "/"
PAGE = """<html><head><title>Museum am See</title><base href="https://other.example/"></head>
<body><main><h1>Die Geschichte des Hafens</h1>
<p>Der alte Anleger wurde 1921 eröffnet.</p>
<a href="/archiv?utm_source=tracking">Im Archiv weiterlesen</a>
<a href="https://other.example/action">Fremdes Ziel</a>
<a href="https://museum.example/?token=privaterwert">Privater Link</a>
<a href="/weiterleitung">Weiterleitung</a>
<script>document.cookie="bad";</script><img src="/tracking"><iframe src="/frame">Verborgen</iframe>
<div hidden>Unsichtbarer Text</div>
<form action="/absenden" method="post"><label for="tag">Besuchstag</label><input id="tag" type="date">
<label for="frage">Meine Frage<textarea id="frage">Vorausgefülltes Geheimnis</textarea></label>
<input type="hidden" name="csrf" value="Internes Feld">
<label>Bereich <select><option>Hafen</option><option>Stadt</option></select></label>
<button>Verbindlich buchen</button></form>
<form action="/auth"><input name="name"><input type="password" value="Nie lesen"></form>
</main></body></html>"""
SECOND = """<title>Archiv 1921</title><main><h1>Einweihung</h1>
<p>Der Anleger nahm am 4. Juli den Betrieb auf.</p><a href="/">Zum Museum</a></main>"""


def reply(text):
    async def chunks(size):
        data = text.encode("utf-8")
        for i in range(0, len(data), size):
            yield data[i : i + size]

    return SimpleNamespace(
        content=SimpleNamespace(iter_chunked=chunks), content_type="text/html", charset="utf-8"
    )


async def resolve(url, internal=False):
    assert not internal and urlsplit(url).hostname == HOST
    return ["203.0.113.1"]


@asynccontextmanager
async def read(cfg, key, url, method, guard=None, **kwargs):
    assert cfg == browser_space.PUBLIC_CONFIG and key == "" and method == "GET" and not kwargs
    guard()
    if url == ROOT + "weiterleitung":
        raise HTTPException(502, "Weiterleitung blockiert")
    assert url in (ROOT, ROOT + "archiv")
    yield reply(PAGE if url == ROOT else SECOND)


if __name__ == "__main__":
    from .ui_server import main

    browser_space.request = read
    browser_space.resolve = resolve
    main()
