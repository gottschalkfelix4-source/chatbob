"""Long deterministic SSE adapter. Run only on the private test network."""

import json
import runpy
import time
from base64 import b64decode, b64encode
from http.server import HTTPServer
from threading import Thread

from websockets.sync.server import serve as serve_websocket


def voice_turn(socket):
    """Prove byte-for-byte transport. No credentials, hardware or voice synthesis."""
    assert socket.request.path == "/v1/realtime?model=voice-test"
    assert not socket.request.headers.get("Authorization")

    def emit(kind, **values):
        socket.send(json.dumps({"type": kind, **values}))

    def receive(kind):
        message = json.loads(socket.recv(timeout=5))
        assert message["type"] == kind
        return message

    emit("session.created", session={"type": "realtime"})
    session = receive("session.update")["session"]
    assert not session["tools"] and session["audio"]["output"]["format"]["rate"] == 24000
    emit("session.updated", session=session)
    sample = receive("input_audio_buffer.append")
    assert b64decode(sample["audio"], validate=True) == bytes(4800)
    receive("input_audio_buffer.commit")
    receive("response.create")
    emit("input_audio_buffer.committed", item_id="q")
    emit("conversation.item.input_audio_transcription.completed", item_id="q", transcript="Testfrage")
    emit("response.created", response={"id": "answer"})
    emit(
        "response.output_audio.delta",
        response_id="answer",
        item_id="a",
        delta=b64encode(bytes(96000)).decode(),
    )
    emit(
        "response.output_audio_transcript.done", response_id="answer", item_id="a", transcript="Testantwort"
    )
    emit("response.done", response={"id": "answer", "status": "completed"})


def serve():
    base = runpy.run_path("/probe.py")["Probe"]

    class Extended(base):
        def do_POST(self):
            if self.path != "/v1/chat/completions":
                return super().do_POST()
            assert not self.headers.get("Authorization")
            size = int(self.headers["Content-Length"])
            assert 0 < size < 32768
            prompt = json.loads(self.rfile.read(size))["messages"][-1]["content"]
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            if "timeout-test" in prompt:
                time.sleep(2.5)
                return
            assert prompt == "synthetic-long"
            for index in range(96):
                token = f"{index:02} Test " * 512
                part = {"choices": [{"delta": {"content": token}}]}
                self.wfile.write(("data: " + json.dumps(part) + "\n\n").encode())
                self.wfile.flush()
                time.sleep(0.15)
            self.wfile.write(b"data: [DONE]\n\n")

    with serve_websocket(voice_turn, "0.0.0.0", 18590, compression=None, close_timeout=2) as ws:
        Thread(target=ws.serve_forever, daemon=True).start()
        HTTPServer(("0.0.0.0", 18589), Extended).serve_forever()


if __name__ == "__main__":
    serve()
