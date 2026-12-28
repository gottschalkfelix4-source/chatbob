"""Synchronous loopback Realtime double. Only generated silence and fixed captions."""

import json
from base64 import b64decode, b64encode
from contextlib import contextmanager, suppress
from http import HTTPStatus
from threading import Event, Lock, Thread
from time import sleep
from types import SimpleNamespace

from websockets.exceptions import ConnectionClosed
from websockets.sync.server import serve

KEY = "synthetic-ws-test-only"
PCM = bytes(96_000)


@contextmanager
def realtime_server():
    server = SimpleNamespace(
        calls=[],
        commands=[],
        active=0,
        peak=0,
        mode="",
        lock=Lock(),
        auth=False,
        redirected=Event(),
        probed=Event(),
        started=Event(),
        cancelled=Event(),
        truncated=Event(),
    )

    def handshake(connection, request):
        if request.path.startswith("/v1/models"):
            server.probed.set()
            return connection.respond(HTTPStatus.OK, '{"data":[{"id":"test-model"}]}')
        if request.path.startswith("/redirected"):
            server.redirected.set()
            return connection.respond(HTTPStatus.BAD_REQUEST, "")
        if server.mode == "redirect":
            response = connection.respond(HTTPStatus.FOUND, "")
            response.headers["Location"] = "/redirected"
            return response
        return None

    def serve_turn(ws):
        def event(kind, **values):
            ws.send(json.dumps({"type": kind, **values}))

        with server.lock:
            server.active += 1
            server.peak = max(server.peak, server.active)
            server.calls.append(ws.request.path)
            server.auth = ws.request.headers.get("Authorization") == "Bearer " + KEY
        try:
            event("session.created", session={"type": "realtime"})
            for message in ws:
                data = json.loads(message)
                kind = data["type"]
                if kind == "input_audio_buffer.append":
                    n = len(b64decode(data["audio"], validate=True))
                    server.commands.append({"type": kind, "bytes": n})
                    continue
                server.commands.append(data)
                if kind == "session.update":
                    event("session.updated", session=data["session"])
                    server.started.set()
                if kind == "input_audio_buffer.commit":
                    event("input_audio_buffer.committed", item_id="question")
                if kind == "response.cancel":
                    server.cancelled.set()
                if kind == "conversation.item.truncate":
                    server.truncated.set()
                if kind != "response.create":
                    continue
                if server.mode == "secret":
                    event("error", error={"message": KEY})
                    continue
                prefix = "conversation.item.input_audio_transcription."
                event(prefix + "delta", item_id="question", delta="Zwei plus viel")
                sleep(0.04)
                event(prefix + "completed", item_id="question", transcript="Zwei plus drei?")
                event("response.created", response={"id": "answer"})
                event(
                    "response.output_item.added",
                    response_id="answer",
                    item={"id": "output", "type": "message"},
                )
                if server.mode == "tool":
                    event("response.function_call_arguments.delta", response_id="answer", delta="blocked")
                    continue
                event(
                    "response.output_audio_transcript.delta",
                    response_id="stale",
                    item_id="wrong",
                    delta="old",
                )
                event(
                    "response.output_audio_transcript.delta",
                    response_id="answer",
                    item_id="output",
                    delta="Das sind",
                )
                if server.mode != "text":
                    audio = b64encode(PCM).decode() if server.mode != "invalid" else "!!!"
                    event(
                        "response.output_audio.delta", response_id="answer", item_id="output", delta=audio
                    )
                if server.mode == "wait":
                    continue
                sleep(0.08)
                event(
                    "response.output_audio_transcript.done",
                    response_id="answer",
                    item_id="output",
                    transcript="Das sind fünf.",
                )
                event(
                    "response.done",
                    response={
                        "id": "answer",
                        "status": "completed",
                        "usage": {"input_tokens": 38, "output_tokens": 22},
                    },
                )
        except ConnectionClosed:
            pass
        finally:
            with server.lock:
                server.active -= 1

    with serve(
        serve_turn, "127.0.0.1", 0, process_request=handshake, compression=None, close_timeout=1
    ) as listener:
        port = listener.socket.getsockname()[1]
        server.base = f"http://127.0.0.1:{port}/v1"
        thread = Thread(target=listener.serve_forever, daemon=True)
        thread.start()
        try:
            yield server
        finally:
            with suppress(OSError):
                listener.shutdown()
            thread.join(2)
