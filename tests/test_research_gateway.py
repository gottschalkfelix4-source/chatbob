"""Loopback-only synthetic HTTP fixtures for search, research and user-approved tools."""

import json
import time
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from urllib.parse import parse_qs, urlsplit

from .helpers import ok, provider

__test__ = False


class SyntheticHandler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        return

    def reply(self, x, code=200, mime="application/json", headers=None):
        data = x.encode() if isinstance(x, str) else json.dumps(x).encode()
        self.send_response(code)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            return

    def record(self):
        target = urlsplit(self.path)
        body = (
            json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            if self.headers.get("Content-Length")
            else {}
        )
        args = parse_qs(target.query)
        self.server.calls.append(
            {
                "path": target.path,
                "method": self.command,
                "query": args,
                "data": body,
                "auth": self.headers.get("Authorization"),
                "session": self.headers.get("Mcp-Session-Id"),
                "protocol": self.headers.get("Mcp-Protocol-Version"),
            }
        )
        return target.path, body, args

    def results(self, term):
        if self.server.search_delay and "Warten" in term:
            time.sleep(self.server.search_delay)
        if "Leer" in term:
            return self.reply({"results": []})
        if "Fehler" in term:
            return self.reply({"trace": "SYNTHETIC_DIAGNOSTIC"}, 401)
        if "Echo" in term:
            return self.reply({"results": [{"text": self.headers.get("Authorization")}]})
        first = {
            "url": "https://stadt.example/bericht?utm_source=sim#top",
            "title": "Jahresbericht",
            "content": "Der Anteil liegt bei 41 Prozent.",
            "publishedDate": "2026-10-10",
        }
        second = {
            "url": "https://institut.example/vergleich",
            "title": "Studie",
            "content": "Der Anteil liegt bei 58 Prozent.",
        }
        third = {
            "url": "https://archiv.example/studie",
            "title": "Gespeicherter Auszug",
            "content": "Das Archiv nennt keine Werte.",
        }
        blocked = {"url": "https://127.0.0.1/local", "title": "Privat", "content": "Privater Inhalt"}
        rows = [first, {**first, "url": "https://stadt.example/bericht"}, blocked]
        if "Kritik" in term or "Zweit" in term:
            rows = [second, third, *rows]
        if "Dritt" in term:
            rows = [third, first]
        return self.reply({"results": rows})

    def do_GET(self):
        path, _body, args = self.record()
        if path == "/search":
            return self.results(args.get("q", [""])[0])
        if path == "/social":
            return self.reply(
                {
                    "data": [
                        {
                            "id": "23456",
                            "author_id": "66",
                            "created_at": "2026-11-02T18:45:59Z",
                            "text": "Meine Einschätzung bleibt offen.",
                        }
                    ],
                    "includes": {"users": [{"id": "66", "username": "TestAutor"}]},
                }
            )
        if path == "/oversize":
            return self.reply({"answer": "x" * 1500})
        if path == "/echo":
            return self.reply({"answer": self.headers.get("Authorization")})
        if path == "/redirect":
            return self.reply({}, 302, headers={"Location": "/write"})
        if path == "/invalid":
            return self.reply({"other": False})
        if path == "/slow":
            time.sleep(self.server.search_delay or 0.5)
        return self.reply({"answer": "Treffer aus dem Testarchiv · " + args.get("query", [""])[0]})

    def do_OPTIONS(self):
        self.record()
        return self.reply({}, 200, headers={"Allow": "GET, POST, OPTIONS"})

    def do_POST(self):
        if self.path == "/v1/audio/transcriptions":
            body = self.rfile.read(int(self.headers["Content-Length"]))
            self.server.calls.append({"path": self.path, "method": "POST", "data": body})
            if hook := getattr(self.server, "on_speech", None):
                hook()
            return self.reply(
                {"text": getattr(self.server, "speech", "Das ist der synthetische Tonabschnitt.")}
            )
        path, data, _args = self.record()
        if path == "/v1/embeddings":
            return self.reply(
                {
                    "data": [
                        {"index": i, "embedding": [float("bericht" in text.lower()), 1.0]}
                        for i, text in enumerate(data["input"])
                    ]
                }
            )
        if path == "/v1/rerank":
            return self.reply(
                {
                    "results": [
                        {"index": i, "relevance_score": 1 / (i + 1)}
                        for i, _ in enumerate(data["documents"])
                    ]
                }
            )
        if path == "/search":
            return self.results(data["query"])
        if path == "/mcp":
            method = data["method"]
            if method == "notifications/initialized":
                return self.reply("", 202)
            if method == "initialize":
                result = {
                    "protocolVersion": "2025-11-25",
                    "capabilities": {"tools": {}},
                    "serverInfo": {"name": "Fixture", "version": "0.1"},
                }
            elif method == "tools/list":
                result = {
                    "tools": [
                        {
                            "name": "lookup",
                            "description": "Example lookup",
                            "inputSchema": input_schema(),
                            "outputSchema": output_schema(),
                        }
                    ]
                }
            elif method == "tools/call":
                result = {"structuredContent": {"answer": "MCP " + data["params"]["arguments"]["query"]}}
            else:
                return self.reply({}, 400)
            response = {"jsonrpc": "2.0", "id": data["id"], "result": result}
            if method == "tools/call":
                return self.reply("data: " + json.dumps(response) + "\n\n", mime="text/event-stream")
            return self.reply(response, headers={"Mcp-Session-Id": "local-123"})
        if path == "/v1/chat/completions":
            text = self.server.answer
            if data.get("stream"):
                a = json.dumps({"choices": [{"delta": {"content": text}}]})
                b = json.dumps(
                    {
                        "choices": [{"delta": {}, "finish_reason": "stop"}],
                        "usage": {"prompt_tokens": 24, "completion_tokens": 12},
                    }
                )
                return self.reply(f"data: {a}\n\ndata: {b}\n\ndata: [DONE]\n\n", mime="text/event-stream")
            return self.reply({"choices": [{"message": {"content": text}, "finish_reason": "stop"}]})
        if path == "/uncertain":
            return self.reply({"trace": "SYNTHETIC_DIAGNOSTIC"}, 503)
        if path == "/slow":
            time.sleep(self.server.search_delay or 0.5)
        return self.reply({"answer": "Entwurf gespeichert"})


@contextmanager
def local_gateway():
    server = ThreadingHTTPServer(("127.0.0.1", 0), SyntheticHandler)
    server.base = f"http://127.0.0.1:{server.server_port}"
    server.calls = []
    server.answer = "## Kurzantwort\n\nDie Ergebnisse weichen ab [1] [2].\n\n## Offene Fragen\n\nWelche Bezugszeit gilt?"
    server.search_delay = 0
    thread = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.03}, daemon=True)
    thread.start()
    try:
        yield server
    finally:
        server.shutdown()
        thread.join(2)
        server.server_close()


def provision(a, g, groups=None, **kwargs):
    co, model = provider(
        a,
        g.base,
        manual={"context": 32768},
        key="SyntheticFixtureOnly",
        groups=groups,
        routes={"search": "search", "social": "social"},
        **kwargs,
    )
    ok(a.put("/api/services/search", json={"connection": co, "model": "searxng"}))
    return co, model


def input_schema():
    return {
        "type": "object",
        "properties": {"query": {"type": "string", "maxLength": 80}},
        "required": ["query"],
        "additionalProperties": False,
    }


def output_schema():
    return {"type": "object", "properties": {"answer": {"type": "string"}}, "required": ["answer"]}


def tool(co, **kwargs):
    return {
        "connection": co,
        "name": "Archivsuche",
        "description": "Eine Abfrage im Testarchiv",
        "path": "/lookup",
        "auth": "service",
        "price": 0,
        "consequence": "Überträgt nur den eingegebenen Suchbegriff.",
        "input": input_schema(),
        "output": output_schema(),
        **kwargs,
    }
