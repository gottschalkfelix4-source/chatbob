"""Chat output bounds, including upgrades with stale defaults and shared reservations."""

import pytest
from fastapi import HTTPException

from server import bootstrap, chat
from server.db import db
from server.protocols import Chunk, parse

from .helpers import account, ok, provider, start
from .test_chat import finish, question


def planned(client, mid, **options):
    return ok(client.post("/api/plan", json=question(mid, **options)))["targets"][0]


@pytest.mark.parametrize("old", [1024, 2048])
def test_existing_profile_uses_reported_output_in_all_modes_without_mutating_storage(old):
    bootstrap.stage("synthetic-offline-bootstrap-test")
    with start() as a:
        bootstrap.import_airouter(
            [
                {
                    "id": "Muse-Glimmer-1.5-30B",
                    "mode": "chat",
                    "max_input_tokens": 1048576,
                    "max_output_tokens": 65536,
                }
            ]
        )
        mid = next(x["id"] for x in ok(a.get("/api/catalog"))["models"] if x["exact"].startswith("Muse-"))
        with db(True) as c:
            c.run("UPDATE resources SET meta=json_set(meta,'$.defaultOutput',?) WHERE id=?", old, mid)
            before = c.one("SELECT rev,meta FROM resources WHERE id=?", mid)
        entry = next(m for m in ok(a.get("/api/catalog"))["models"] if m["id"] == mid)
        assert entry["defaultOutput"] == 65536 and entry["effectiveLimits"]["context"] == 1048576
        for mode in ("auto", "fast", "deep", "write"):
            target = planned(a, mid, mode=mode)
            assert target["settings"]["max_tokens"] == target["budget"]["output"] == 65536
            assert target["origin"]["max_tokens"] == "model"
        assert planned(a, mid, output=123)["settings"]["max_tokens"] == 123
        with db() as c:
            assert c.one("SELECT rev,meta FROM resources WHERE id=?", mid) == before


def test_runtime_window_reserves_input_and_never_rewrites_an_explicit_output():
    with start() as a:
        _, mid = provider(
            a, "http://127.0.0.1:18581", manual={"context": 8192, "output": 4096, "runtime": 2100}
        )
        t = planned(a, mid, text="x" * 500)
        assert t["budget"]["input"] + t["settings"]["max_tokens"] == 2100
        assert t["origin"]["max_tokens"] == "context"
        for text, output, status in [("x" * 2000, None, 413), ("x" * 500, 2050, 413), ("x", 4097, 422)]:
            assert a.post("/api/plan", json=question(mid, text, output=output)).status_code == status
        assert planned(a, mid, text="x" * 500, output=7)["origin"]["max_tokens"] == "request"


def test_output_quota_fits_multiple_targets_and_charges_real_tokens(monkeypatch):
    received = []

    async def stream(cfg, key, mid, messages, settings, guard, stream):
        guard()
        received.append(settings["max_tokens"])
        yield Chunk("Fertig", {"prompt_tokens": 14, "completion_tokens": 9}, "stop")

    monkeypatch.setattr(chat, "stream_response", stream)
    with start() as a:
        uid, b = account(a)
        with b:
            _, first = provider(a, "http://127.0.0.1:18581", users=[uid], manual={"output": 40})
            _, second = provider(a, "http://127.0.0.1:18582", users=[uid], manual={"output": 4000})
            ok(a.patch("/api/admin/accounts/" + uid, json={"limits": {"output": 300}}))
            q = question(first, models=[first, second])
            targets = ok(b.post("/api/plan", json=q))["targets"]
            assert [x["settings"]["max_tokens"] for x in targets] == [40, 260]
            assert targets[1]["origin"]["max_tokens"] == "quota"
            replies = finish(b, ok(b.post("/api/send", json=q)))
            assert all(x["meta"]["measured"] and x["meta"]["usage"]["output"] == 9 for x in replies)
            assert sorted(received) == [40, 260]
            assert planned(b, second)["settings"]["max_tokens"] == 282
            assert b.post("/api/plan", json=question(second, output=283)).status_code == 429


def test_hard_cost_cap_does_not_inflate_after_automatic_output_increase():
    with start() as a:
        _, mid = provider(
            a,
            "http://127.0.0.1:18581",
            manual={"output": 7000, "priceIn": 0.0, "priceOut": 1000, "limits": {"cost": 0.5}},
        )
        t = planned(a, mid)
        assert t["settings"]["max_tokens"] == 500
        assert t["budget"]["cost"] == 0.5
        assert a.post("/api/plan", json=question(mid, output=501)).status_code == 429


@pytest.mark.parametrize("text", ["", "Erster Teil"])
def test_finish_length_including_no_visible_text_is_identifiable_and_never_replayed(monkeypatch, text):
    sent = []

    async def stream(cfg, key, mid, messages, settings, guard, stream):
        guard()
        sent.append(settings["max_tokens"])
        yield Chunk(text, {"prompt_tokens": 12, "completion_tokens": 20}, "length")
        yield Chunk(finish="stop")

    monkeypatch.setattr(chat, "stream_response", stream)
    with start() as a:
        _, mid = provider(a, "http://127.0.0.1:18581")
        q = question(mid, output=20)
        result = ok(a.post("/api/send", json=q))
        reply = finish(a, result)[0]
        assert reply["state"] == ("interrupted" if text else "failed")
        assert reply["text"] == text and reply["meta"]["outputLimited"]
        assert "Ausgabelimit" in reply["meta"]["error"]
        assert ok(a.post("/api/send", json=q)) == result and sent == [20]


def test_distinguishes_actual_provider_browser_and_content_limits():
    assert (
        parse(
            "responses",
            {
                "type": "response.incomplete",
                "response": {"incomplete_details": {"reason": "max_output_tokens"}},
            },
        ).finish
        == "length"
    )
    with pytest.raises(HTTPException, match="gefiltert"):
        parse(
            "responses",
            {
                "type": "response.incomplete",
                "response": {"incomplete_details": {"reason": "content_filter"}},
            },
        )
    assert (
        parse("anthropic", {"type": "message_delta", "delta": {"stop_reason": "max_tokens"}}).finish
        == "max_tokens"
    )
