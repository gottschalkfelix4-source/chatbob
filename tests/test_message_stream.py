import asyncio
import json

from server import chat
from server.protocols import Chunk

from .helpers import account, ok, provider, start
from .test_chat import question


def test_frames_resynchronize_on_rewrite_revocation_and_metadata_change():
    first = {"id": "m", "text": "a" * 10000, "seq": 7, "state": "running", "meta": {"events": []}}
    current = {**first, "text": first["text"] + " ÄÖ 😀", "seq": 9}
    for changed in (
        {**current, "state": "done"},
        {**current, "state": "stopped"},
        {**current, "meta": {"events": ["ready"]}},
        {**current, "id": "other"},
        {**current, "text": "rewritten"},
    ):
        assert "event: delta" not in chat.message_frame(changed, first)
    assert "event: delta" not in chat.message_frame(current)
    restricted = {**current, "state": "restricted", "text": "", "meta": {}}
    assert first["text"] not in chat.message_frame(restricted, first)
    frame = chat.message_frame(current, first)
    assert frame.startswith("id: 9\nevent: delta\n")
    assert len(frame) < 150
    assert json.loads(frame.split("data: ")[1]) == {"id": "m", "base": 7, "seq": 9, "append": " ÄÖ 😀"}


def test_stream_snapshots_and_deltas_rebuild_one_answer_even_on_reconnect(monkeypatch):
    calls = []
    terms = [str(x) + " ä\n" + "." * 200 for x in range(8)]

    async def stream(cfg, key, mid, messages, settings, guard, use_stream):
        guard()
        calls.append(mid)
        for word in terms:
            yield Chunk(word)
            await asyncio.sleep(0.13)
        yield Chunk("", {}, "stop")

    monkeypatch.setattr(chat, "stream_response", stream)
    with start() as admin:
        uid, client = account(admin)
        with client:
            _, mid = provider(admin, "http://127.0.0.1:18581", users=[uid])
            data = ok(client.post("/api/send", json=question(mid)))
            url = "/api/messages/" + data["answers"][0] + "/events"
            response = client.get(url + "?delta=1&after=0")
            assert "no-store" in response.headers["cache-control"]
            snapshot = None
            before = None
            parts = 0
            for event in response.text.strip().split("\n\n"):
                obj = json.loads(event.split("data: ")[1])
                assert obj["id"] == data["answers"][0]
                if "event: delta" in event:
                    assert snapshot is not None
                    assert obj["base"] == snapshot["seq"]
                    snapshot["text"] += obj["append"]
                    snapshot["seq"] = obj["seq"]
                    parts += 1
                else:
                    if snapshot is not None:
                        assert obj["text"].startswith(snapshot["text"])
                    snapshot = obj
                assert before is None or before < snapshot["seq"]
                before = snapshot["seq"]
            assert snapshot["state"] == "done"
            assert snapshot["text"] == "".join(terms)
            assert parts > 0
            for query in ("", "?delta=1&after=" + str(before)):
                replay = client.get(url + query).text
                assert "event: delta" not in replay
                assert json.loads(replay.split("data: ")[1]) == snapshot
            assert len(calls) == 1
            assert "event: revoked" in admin.get(url + "?delta=1").text
