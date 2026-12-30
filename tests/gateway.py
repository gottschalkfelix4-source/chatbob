"""Synthetic loopback-only protocol double shared by browser and load tests."""

import json
import time
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Lock, Thread


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        return

    def send(self, data, code=200):
        raw = json.dumps(data).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        if self.path.startswith("/echo-auth/"):
            return self.send({"data": [{"id": self.headers.get("Authorization")}]})
        if self.path.startswith("/private/"):
            return self.send({"error": "disabled"}, 403)
        if self.path.endswith("/api/tags"):
            return self.send({"models": [{"model": "team/chat-35b"}]})
        self.send({"data": [{"id": "team/chat-35b"}, {"id": "lab/compact"}]})

    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        messages = data.get("messages", data.get("input", []))
        prompt = str(messages[-1]["content"] if messages and isinstance(messages[-1], dict) else "")
        if self.path.endswith("/rerank"):
            return self.send(
                {
                    "results": [
                        {"index": i, "relevance_score": 1 / (i + 1)}
                        for i, _ in enumerate(data["documents"])
                    ]
                }
            )
        if self.path.endswith("/embeddings"):
            return self.send(
                {"data": [{"index": i, "embedding": [1, 0]} for i, _ in enumerate(data["input"])]}
            )
        if data.get("model", "").startswith("error-"):
            return self.send({"error": "synthetic-private-diagnostic"}, int(data["model"].split("-")[1]))
        if data.get("model") == "timeout":
            time.sleep(2.5)
        is_chat = self.path.endswith("/chat/completions")
        is_response = self.path.endswith("/responses")
        is_native = self.path.endswith("/api/chat")
        if not (is_chat or is_response or is_native):
            return self.send({"message": "unknown"}, 404)
        with self.server.lock:
            self.server.active += 1
            self.server.peak = max(self.server.peak, self.server.active)
            self.server.calls += 1
        try:
            if data.get("model") == "echo-auth":
                answer = "echo -> " + self.headers["Authorization"]
            elif prompt == "Aufwand prüfen":
                answer = "Stufe " + data.get("reasoning_effort", "Standard")
            elif prompt == "Abbruch am Limit prüfen":
                answer = "Hier ist Teil eins."
            elif prompt.startswith("Schreibe ab der letzten Stelle weiter"):
                assert messages[-2] == {"role": "assistant", "content": "Hier ist Teil eins."}
                answer = "Hier ist Teil zwei."
            elif "Warum sind es genau 60 Euro mehr?" in prompt:
                self.server.price_question = prompt
                self.server.price_instruction = messages[0]["content"]
                answer = "Vier Stück zu 165 statt 150 Euro kosten zusammen 60 Euro mehr."
            elif "Create one numeric conditional formatting rule." in str(messages):
                answer = '{"comparison":">","threshold":"625.5","tone":"green"}'
            elif "Return only JSON" in str(messages) and "Die Server kosten 2.400 Euro." in prompt:
                answer = json.dumps(
                    {
                        "changes": [
                            {
                                "target": "P2",
                                "before": "Die Server kosten 2.400 Euro.",
                                "value": "Für die Server sind 2.400 Euro vorgesehen.",
                            }
                        ]
                    }
                )
            elif "Return only JSON" in str(messages) and "S258.2" in prompt:
                answer = json.dumps(
                    {
                        "changes": [
                            {"target": "S258.2", "before": "Budget · 3", "value": "Netzwerk und Sicherheit"}
                        ]
                    }
                )
            elif "Return only JSON" in str(messages):
                answer = '{"changes":[{"target":"Planung!C3","before":150,"value":165}]}'
            elif "3.300" in prompt or "Planung!C3" in prompt:
                answer = (
                    "Auf dem Blatt **Planung** ergeben die drei Posten zusammen **3.300 €**.\n\n| Posten | Menge | Einzelpreis | Gesamt |\n|---|---:|---:|---:|\n| Server | 2 | 1.200 € | 2.400 € |\n| Speicher | 4 | 150 € | 600 € |\n| Netzwerk | 1 | 300 € | 300 € |\n\nDer Server macht rund **73 %** der Gesamtkosten aus. Die Formeln stehen in "
                    + chr(96)
                    + "D2:D5"
                    + chr(96)
                    + "."
                )
            elif "2+3" in prompt or "2 + 3" in prompt:
                answer = "5"
            elif prompt == "Abschnitte mit Verbindungstest":
                answer = (
                    "\n\n".join(
                        "## Kapitel "
                        + str(i)
                        + "\n\n"
                        + ("Ein Absatz mit **Beträgen** und Umlauten in der Kostenplanung. " * 7 + "🌍\n\n")
                        * 3
                        for i in range(1, 13)
                    )
                    + "\n\n```text\n## Kein Kapitel\n```\n\nLetzte Zeile."
                )
            elif "lange" in prompt:
                answer = " ".join("Abschnitt " + str(i) + "." for i in range(120))
            else:
                answer = "Für die Kostenplanung brauchen wir die **Mengen und Einzelpreise** der drei Posten.\n\n1. Server\n2. Speicher\n3. Netzwerk\n\nLade die Arbeitsmappe hoch oder öffne sie in der Bibliothek."
            if not data.get("stream"):
                return self.send({"choices": [{"message": {"content": answer}, "finish_reason": "stop"}]})
            self.send_response(200)
            self.send_header("Content-Type", "application/x-ndjson" if is_native else "text/event-stream")
            self.end_headers()

            def emit(d):
                s = json.dumps(d, ensure_ascii=False)
                self.wfile.write(((s + "\n") if is_native else "data: " + s + "\n\n").encode())
                self.wfile.flush()

            step = 100 if prompt == "Abschnitte mit Verbindungstest" else 9
            for i in range(0, len(answer), step):
                time.sleep(self.server.delay)
                text = answer[i : i + step]
                if is_native:
                    emit({"message": {"content": text}, "done": False})
                elif is_response:
                    emit({"type": "response.output_text.delta", "delta": text})
                else:
                    emit({"choices": [{"delta": {"content": text}}]})
            if is_native:
                emit({"done": True, "prompt_eval_count": 50, "eval_count": 15})
            elif is_response:
                emit(
                    {
                        "type": "response.completed",
                        "response": {"usage": {"input_tokens": 50, "output_tokens": 15}},
                    }
                )
            else:
                emit(
                    {
                        "choices": [
                            {
                                "delta": {},
                                "finish_reason": "length"
                                if prompt == "Abbruch am Limit prüfen"
                                else "stop",
                            }
                        ],
                        "usage": {"prompt_tokens": 50, "completion_tokens": 15},
                    }
                )
                self.wfile.write(b"data: [DONE]\n\n")
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            return
        finally:
            with self.server.lock:
                self.server.active -= 1


@contextmanager
def gateway(delay=0.015, port=0):
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.lock = Lock()
    server.active = server.peak = server.calls = 0
    server.delay = delay
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield server
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)
