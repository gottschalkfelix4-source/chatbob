"""T02/T09/T25. Synthetic catalogue reports and the normal JSON/SSE path, no DNS or HTTP."""

import json
from contextlib import asynccontextmanager
from types import SimpleNamespace

import pytest

from server import av, model_catalog, network, protocols, providers
from server.db import db, decode
from server.model_info import model_info
from server.policy import principal, resource

from .av_fixtures import FFMPEG, silent_film
from .helpers import account, ok, provider, start
from .test_accounts_admin import member
from .test_av import frames, upload, url
from .test_chat import finish, question
from .test_model_catalog import model, report
from .test_provider_compatibility import Content

ROOT = "http://127.0.0.1:18448/mock/"
BASE = ROOT + "one"
EXACT = "team/chat-35b"
CHECK = {"action": "stream", "confirmed": True, "exact": EXACT}


@pytest.fixture
def wire(monkeypatch):
    stage = SimpleNamespace(
        rows=[{"id": EXACT, "mode": "chat"}],
        sent=[],
        finish="stop",
        text="5",
        tokens=5,
        update=None,
    )

    async def resolve(url, internal=False):
        assert internal and url.startswith(ROOT)
        return ["127.0.0.1"]

    async def listing(cfg, key, url, method, guard):
        assert url.startswith(ROOT) and method == "GET"
        guard()
        if stage.update:
            stage.update()
        return {"data": stage.rows}

    @asynccontextmanager
    async def request(cfg, key, url, method="POST", guard=None, **options):
        assert url.startswith(ROOT) and method == "POST"
        guard()
        body = options["json"]
        stage.sent.append(body)
        stream = body["stream"]
        pieces = []
        remaining = stage.text
        while stream and len(remaining) > 8192:
            packet = {"choices": [{"delta": {"content": remaining[:8192]}}]}
            pieces.append(b"data: " + json.dumps(packet).encode() + b"\n")
            remaining = remaining[8192:]
        choice = {
            "delta" if stream else "message": {"content": remaining},
            "finish_reason": stage.finish,
        }
        data = {"choices": [choice], "usage": {"prompt_tokens": 12, "completion_tokens": stage.tokens}}
        packet = json.dumps(data).encode()
        pieces.extend([b"data: " + packet + b"\n", b"data: [DONE]\n"] if stream else [packet])
        yield SimpleNamespace(content=Content(pieces))

    monkeypatch.setattr(providers, "resolve", resolve)
    monkeypatch.setattr(network, "resolve", resolve)
    monkeypatch.setattr(network, "request", request)
    monkeypatch.setattr(protocols, "get_json", listing)
    monkeypatch.setattr(protocols, "request", request)
    return stage


def connection(a, oid):
    return next(row for row in ok(a.get("/api/connections"))["items"] if row["id"] == oid)


def save(a, mid, **update):
    saved = model(a, mid)
    ok(a.put("/api/models/" + mid, json={**saved, "expectedRev": saved["rev"], **update}))
    return model(a, mid)


def plan(a, mid, **options):
    return ok(a.post("/api/plan", json=question(mid, **options)))["targets"][0]


def usage():
    with db() as c:
        return [decode(r["counters"]) for r in c.all("SELECT counters FROM usage")]


def test_T02_partial_discovery_and_missing_id_keep_only_proven_limits_on_the_same_endpoint(wire):
    with start() as a:
        co, mid = provider(a, BASE, manual={"params": {"seed": 3, "temperature": 0.1}})
        _, other = provider(a, ROOT + "two")
        wire.rows[0].update(
            context_length=4096,
            max_input_tokens=2048,
            max_output_tokens=32,
            supports_vision=False,
            supported_parameters=["temperature", "max_completion_tokens"],
        )
        report(a, co)
        original = model(a, mid)
        assert original["availableParams"] == ["temperature"]
        assert original["wireOutput"]["name"] == "max_completion_tokens"
        assert model(a, other)["wireOutput"]["name"] == "max_tokens"
        assert model(a, other)["effectiveLimits"]["output"] == 1024
        wire.rows = [{"id": EXACT, "mode": "chat"}]
        report(a, co)
        stale = model(a, mid)
        assert stale["catalogStatus"] == "partial"
        assert stale["effectiveLimits"] == original["effectiveLimits"]
        assert stale["wireOutput"]["source"] == "retained"
        assert stale["retained"]["output"] == {
            "value": 32,
            "at": original["reported"]["at"],
            "source": "provider",
            "connectionRev": 1,
        }
        assert stale["caps"]["vision"]["source"] == "retained"
        assert stale["caps"]["vision"]["state"] == "unsupported"
        assert stale["reported"]["output"] is None
        assert report(a, co)["updated"] == []
        assert save(a, mid, description="Revised")["retained"] == stale["retained"]
        assert plan(a, mid)["settings"] == {"max_tokens": 32, "temperature": 0.1}
        assert a.post("/api/plan", json=question(mid, params={"seed": 0})).status_code == 422
        wire.rows = []
        report(a, co)
        assert model(a, mid)["catalogStatus"] == "missing"
        assert plan(a, mid)["settings"]["max_tokens"] == 32
        assert a.post("/api/send", json=question(mid, output=33)).status_code == 422
        assert wire.sent == [] and not usage()
        wire.rows = [
            {
                "id": EXACT,
                "mode": "chat",
                "context_length": 1048576,
                "max_input_tokens": 999999,
                "max_output_tokens": 65536,
                "supports_vision": True,
                "supported_parameters": ["seed", "max_tokens"],
            }
        ]
        report(a, co)
        fresh = model(a, mid)
        assert fresh["catalogStatus"] == "listed" and not fresh.get("retained")
        assert fresh["caps"]["vision"]["state"] == "reported"
        assert plan(a, mid)["settings"] == {"max_tokens": 65536, "seed": 3}
        assert fresh["wireOutput"]["name"] == "max_tokens"


def test_T02_duplicate_rows_only_narrow_and_cannot_enable_ambiguous_defaults(wire):
    with start() as a:
        co, mid = provider(a, BASE, manual={"params": {"seed": 0, "temperature": 0.7}}, autoServices=True)
        wire.rows = [
            {
                "id": EXACT,
                "mode": "chat",
                "max_output_tokens": 65536,
                "supported_parameters": ["seed", "temperature", "max_completion_tokens"],
            },
            {
                "id": EXACT,
                "mode": "chat",
                "max_output_tokens": 13,
                "maxOutputTokens": 26,
                "supported_parameters": ["temperature", "max_completion_tokens"],
            },
            {"id": "aux", "mode": "embedding"},
            {"id": "aux", "mode": "chat"},
        ]
        result = report(a, co)
        assert result["assigned"] == {} and len(result["models"]) == 2
        assert result["models"][1]["kindConflict"]
        assert plan(a, mid)["settings"] == {"max_tokens": 13, "temperature": 0.7}
        wire.rows[1]["supported_parameters"] = ["seed", "max_tokens"]
        report(a, co)
        assert model(a, mid)["wireOutput"]["blocked"]
        for path in ("/api/plan", "/api/send"):
            assert a.post(path, json=question(mid)).status_code == 422
        assert a.post("/api/connections/" + co + "/probe/preview", json=CHECK).status_code == 422
        assert wire.sent == [] and not usage()


@pytest.mark.parametrize("stream", [True, False])
def test_T09_full_65536_reaches_the_wire_once_and_is_scoped_to_one_exact_model(wire, stream):
    with start() as a:
        co, mid = provider(a, BASE)
        second = ok(a.put("/api/models/new", json={"name": "Other", "exact": "other", "connection": co}))[
            "id"
        ]
        wire.rows[0].update(
            context_length=1048576,
            max_output_tokens=65536,
            supported_parameters=["max_completion_tokens"],
            supports_streaming=stream,
        )
        report(a, co)
        profile = model(a, mid)
        preview = ok(a.post("/api/models/parameters", json={"models": [mid], "output": 65536}))["items"][0]
        assert preview["wireOutput"] == profile["wireOutput"]
        assert preview["settings"] == {"max_tokens": 65536}
        q = question(mid, output=65536)
        sent = ok(a.post("/api/send", json=q))
        answer = finish(a, sent)[0]
        assert answer["text"] == "5" and answer["meta"]["usage"]["output"] == 5
        assert ok(a.post("/api/send", json=q)) == sent
        (body,) = wire.sent
        assert body["stream"] is stream and body["max_completion_tokens"] == 65536
        assert "max_tokens" not in body
        assert finish(a, ok(a.post("/api/send", json=question(second, output=12))))[0]["text"] == "5"
        assert wire.sent[-1]["max_tokens"] == 12 and "max_completion_tokens" not in wire.sent[-1]
        assert len(wire.sent) == 2 and len(usage()) == 2
        assert "_outputField" not in connection(a, co)["meta"]


def test_T09_independent_runtime_limits_apply_before_chat_and_probe_and_can_be_reset(wire):
    with start() as a:
        co, mid = provider(a, BASE)
        wire.rows[0].update(max_input_tokens=1048576, max_output_tokens=65536)
        report(a, co)
        saved = save(a, mid, runtime=8192, runtimeInput=2048, runtimeOutput=11)
        assert saved["effectiveLimits"] == {"context": 8192, "input": 2048, "output": 11}
        assert plan(a, mid)["settings"] == {"max_tokens": 11}
        assert a.post("/api/send", json=question(mid, output=12)).status_code == 422
        assert a.post("/api/send", json=question(mid, "x" * 2049)).status_code == 413
        for invalid in [True, 1.5, "12", 0]:
            assert a.post("/api/plan", json=question(mid, output=invalid)).status_code == 422
            assert a.post("/api/models/preview", json={**saved, "runtimeInput": invalid}).status_code == 422
        probe = "/api/connections/" + co + "/probe/preview"
        assert ok(a.post(probe, json=CHECK))["output"] == 11
        save(a, mid, runtimeInput=1)
        assert a.post(probe, json=CHECK).status_code == 422
        assert not wire.sent and not usage()
        ok(a.put("/api/models/" + mid, json={"connection": co, "name": "New", "exact": EXACT}))
        assert model(a, mid)["runtimeInput"] == 1
        save(a, mid, runtime=None, runtimeInput=None, runtimeOutput=None)
        assert plan(a, mid)["budget"]["output"] == 65536


def test_T09_explicit_empty_parameter_list_and_negatives_disable_saved_defaults_without_deleting_them(wire):
    with start() as a:
        co, mid = provider(a, BASE, manual={"params": {"temperature": 0.8, "seed": 5}})
        wire.rows[0].update(supports_seed=False)
        report(a, co)
        assert plan(a, mid)["settings"] == {"max_tokens": 1024, "temperature": 0.8}
        wire.rows = [{"id": EXACT, "supported_parameters": []}]
        report(a, co)
        assert plan(a, mid)["settings"] == {"max_tokens": 1024}
        assert model(a, mid)["params"] == {"temperature": 0.8, "seed": 5}
        assert (
            a.post(
                "/api/models/parameters", json={"models": [mid], "params": {"temperature": 0}}
            ).status_code
            == 422
        )
        wire.rows = [{"id": EXACT}]
        report(a, co)
        assert model(a, mid)["retained"]["parameters"]["params"] == []
        assert plan(a, mid)["settings"] == {"max_tokens": 1024}
        wire.rows[0].update(supported_parameters=["temperature", "seed"])
        report(a, co)
        assert plan(a, mid, params={"temperature": 0})["settings"] == {
            "max_tokens": 1024,
            "temperature": 0,
            "seed": 5,
        }


def test_T02_corrections_never_create_evidence_and_reset_restores_only_genuine_sources(wire):
    with start() as a:
        uid, b = account(a)
        with b:
            co, mid = provider(a, BASE, users=[uid])
            wire.rows[0].update(supports_streaming=True, supports_vision=False)
            report(a, co)
            expected = model(a, mid)
            assert (
                a.put(
                    "/api/models/" + mid,
                    json={**expected, "caps": {"vision": {"state": "tested", "at": 1}}},
                ).status_code
                == 422
            )
            marker = "Only in management"
            save(
                a,
                mid,
                caps={
                    "stream": {"state": "unsupported", "reason": marker},
                    "vision": {"state": "manual", "reason": marker, "source": "reported", "at": 1},
                },
            )
            assert marker not in b.get("/api/catalog").text
            path = "/api/connections/" + co + "/probe"
            assert ok(a.post(path, json=CHECK))["ok"]
            profile = connection(a, co)["models"][0]["meta"]
            assert profile["caps"]["stream"]["reason"] == marker
            assert profile["automaticCaps"]["stream"]["state"] == "tested"
            assert profile["automaticCaps"]["vision"]["state"] == "unsupported"
            assert profile["caps"]["vision"]["at"] > 1 and "source" not in profile["caps"]["vision"]
            restored = save(a, mid, resetCaps=["vision", "stream"])
            assert restored["caps"]["stream"]["state"] == "tested"
            assert restored["caps"]["vision"]["state"] == "unsupported"
            wire.rows[0]["supports_streaming"] = False
            report(a, co)
            assert model(a, mid)["caps"]["stream"]["state"] == "unsupported"
            assert connection(a, co)["models"][0]["meta"]["automaticCaps"]["stream"]["source"] == "reported"
            assert "testedCaps" not in model(b, mid)


@pytest.mark.parametrize("text", ["", "Incomplete answer"])
def test_T25_partial_probe_is_one_measured_failure_not_a_capability_proof(wire, text):
    with start() as a:
        co, mid = provider(a, BASE, manual={"outputField": "max_completion_tokens", "runtimeOutput": 5})
        wire.finish, wire.text = "max_completion_tokens", text
        path = "/api/connections/" + co + "/probe"
        result = ok(a.post(path, json=CHECK))
        assert not result["ok"] and result["outputLimited"] and result["supportCode"]
        assert result["usage"]["measured"] and "answer" not in result
        assert not model(a, mid)["caps"]
        (body,) = wire.sent
        assert body["max_completion_tokens"] == 5 and "max_tokens" not in body
        (row,) = usage()
        assert row["output"] == 5 and row["diagnostic"] and not row.get("_held")
        serialized = json.dumps(connection(a, co))
        assert result["supportCode"] in serialized and "Incomplete answer" not in serialized


def test_T25_change_of_output_field_requires_positive_evidence_or_explicit_correction(wire):
    with start() as a:
        co, mid = provider(a, BASE, manual={"outputField": "max_completion_tokens"})
        wire.rows[0].update(max_completion_tokens=6400)
        report(a, co)
        assert model(a, mid)["wireOutput"] == {"name": "max_completion_tokens", "source": "manual"}
        wire.rows[0]["supported_parameters"] = ["max_tokens"]
        report(a, co)
        stale = model(a, mid)
        assert stale["wireOutput"]["blocked"]
        assert a.post("/api/send", json=question(mid)).status_code == 422
        assert not usage()
        save(a, mid, outputField="auto")
        current = model(a, mid)
        assert current["wireOutput"]["name"] == "max_tokens"
        assert (
            a.put(
                "/api/models/" + mid, json={**current, "outputField": "max_completion_tokens"}
            ).status_code
            == 422
        )
        wire.rows = [{"id": EXACT, "supports_max_tokens": False}]
        report(a, co)
        assert a.post("/api/plan", json=question(mid)).status_code == 422
        save(a, mid, outputField="max_completion_tokens")
        assert plan(a, mid)["budget"]["output"] == 6400
        assert not wire.sent


@pytest.mark.parametrize("reverse", [False, True])
def test_T09_partial_output_flags_only_replace_their_own_denial(wire, reverse):
    with start() as a:
        co, mid = provider(a, BASE)

        def update(**fields):
            wire.rows = [{"id": EXACT, **fields}]
            report(a, co)
            return model(a, mid)["wireOutput"]

        first, second = "supports_max_tokens", "supports_max_completion_tokens"
        if reverse:
            first, second = second, first
        update(**{first: False})
        if reverse:
            update()
        blocked = update(**{second: False})
        assert blocked["blocked"] and blocked["supported"] == []
        assert report(a, co)["updated"] == []
        assert update()["blocked"]
        assert a.post("/api/send", json=question(mid)).status_code == 422
        assert a.post("/api/connections/" + co + "/probe/preview", json=CHECK).status_code == 422
        assert not wire.sent and not usage()

        recovered = update(supports_max_completion_tokens=True)
        assert recovered["name"] == "max_completion_tokens" and not recovered.get("blocked")
        previous = update(supports_max_tokens=False)
        assert previous["name"] == "max_completion_tokens" and previous["source"] == "retained"
        assert plan(a, mid)["settings"]["max_tokens"] == 1024
        complete = update(supported_parameters=["max_tokens", "max_completion_tokens"])
        assert complete["name"] == "max_tokens" and not complete.get("blocked")
        assert not model(a, mid).get("retained")


def test_T25_rotation_invalidates_evidence_and_stale_dialog_but_not_manual_limits(wire):
    with start() as a:
        co, mid = provider(a, BASE, key="synthetic-old", manual={"runtimeOutput": 20})
        assert ok(a.post("/api/connections/" + co + "/probe", json=CHECK))["ok"]
        wire.rows[0].update(max_output_tokens=10, supports_vision=False)
        report(a, co)
        wire.rows = [{"id": EXACT}]
        report(a, co)
        stale = model(a, mid)
        assert stale["retained"] and stale["caps"]["stream"]["state"] == "tested"
        original = connection(a, co)
        ok(
            a.put(
                "/api/connections/" + co,
                json={**original["meta"], "name": "Rotated", "approved": True, "key": "synthetic-new"},
            )
        )
        assert a.post("/api/models/preview", json=stale).status_code == 409
        assert a.put("/api/models/" + mid, json=stale).status_code == 409
        rotated = model(a, mid)
        assert not rotated.get("retained") and not rotated["reported"] and not rotated["caps"]
        assert rotated["effectiveLimits"]["output"] == 20
        assert "synthetic-" not in a.get("/api/connections").text


def test_T02_delayed_catalogue_cannot_replace_a_newer_snapshot(wire):
    with start() as a:
        co, mid = provider(a, BASE)
        wire.rows[0].update(max_output_tokens=65536)

        def update():
            with db(True) as c:
                item = resource(c, co)
                model_catalog.cache_catalog(
                    c,
                    principal(c, item["owner"]),
                    item,
                    [model_info({"id": EXACT, "max_output_tokens": 11})],
                    source="offline",
                )

        wire.update = update
        result = a.post("/api/connections/" + co + "/probe", json={})
        assert result.status_code == 409
        assert model(a, mid)["effectiveLimits"]["output"] == 11


def test_T02_same_evidence_reobserved_while_editing_cannot_create_a_manual_denial(wire):
    with start() as a:
        co, mid = provider(a, BASE)
        wire.rows[0].update(supports_streaming=True, supports_vision=False)
        report(a, co)
        old = model(a, mid)
        assert report(a, co)["updated"] == []
        ok(a.put("/api/models/" + mid, json={**old, "description": "Unrelated", "expectedRev": old["rev"]}))
        fresh = model(a, mid)
        assert fresh["caps"]["vision"]["source"] == "reported"
        assert fresh["caps"]["stream"]["state"] == "reported"


def test_T09_individual_flags_are_not_complete_lists_or_an_implicit_reset(wire):
    with start() as a:
        co, mid = provider(a, BASE, manual={"params": {"temperature": 0.5, "seed": 9}})
        wire.rows[0].update(supports_seed=True)
        report(a, co)
        assert plan(a, mid)["settings"] == {"max_tokens": 1024, "temperature": 0.5, "seed": 9}
        wire.rows.append({"id": EXACT, "supported_parameters": ["temperature"]})
        report(a, co)
        assert plan(a, mid)["settings"] == {"max_tokens": 1024, "temperature": 0.5}
        wire.rows = [{"id": EXACT, "supports_temperature": True}]
        report(a, co)
        assert model(a, mid)["retained"]["parameters"]["params"] == ["temperature"]
        assert plan(a, mid)["settings"] == {"max_tokens": 1024, "temperature": 0.5}


def test_T25_test_result_points_to_the_checked_revision_and_never_renews_on_a_profile_edit(wire):
    with start() as a:
        co, mid = provider(a, BASE)
        path = "/api/connections/" + co + "/probe"
        result = ok(a.post(path, json=CHECK))
        assert result["modelRev"] == model(a, mid)["rev"] and result["outputField"] == "max_tokens"
        other = ok(a.post(path, json=CHECK))
        assert other["modelRev"] == result["modelRev"]
        save(a, mid, outputField="max_completion_tokens")
        previous = connection(a, co)["meta"]["tests"]["stream"]
        assert previous["modelRev"] < model(a, mid)["rev"] and previous["outputField"] == "max_tokens"
        preview = ok(a.post(path + "/preview", json=CHECK))
        assert preview["wireOutput"]["name"] == "max_completion_tokens"
        assert len(wire.sent) == 2
        current = ok(a.post(path, json=CHECK))
        assert len(wire.sent) == 3 and current["outputField"] == "max_completion_tokens"
        assert current["modelRev"] == model(a, mid)["rev"]


def test_T25_partial_rotation_and_limit_edits_never_reopen_access_or_erase_budgets(wire):
    with start() as a:
        uid, b = account(a)
        with b:
            co, mid = provider(
                a,
                BASE,
                users=[uid],
                allowedUsers=[uid],
                allowedModels=[EXACT],
                limits={"output": 500},
                key="synthetic-key-one",
                manual={"limits": {"messages": 1}, "priceIn": 5, "priceOut": 12, "currency": "CHF"},
            )
            path = "/api/models/" + mid
            body = {"name": "Edit", "connection": co, "exact": EXACT}
            change = {"name": "Edit", "url": BASE, "internal": True, "approved": True}
            ok(a.put(path, json={**body, "runtimeOutput": 24}))
            assert model(b, mid)["effectiveLimits"]["output"] == 24
            cfg = connection(a, co)["models"][0]["meta"]
            assert cfg["limits"] == {"messages": 1}
            assert (cfg["priceIn"], cfg["priceOut"], cfg["currency"]) == (5, 12, "CHF")
            with db(True) as c:
                c.run("UPDATE grants SET expires=1 WHERE object=?", mid)
            ok(a.put(path, json={**cfg, **body, "runtimeOutput": 13}))
            assert not ok(b.get("/api/catalog"))["models"]
            with db() as c:
                assert c.one("SELECT expires FROM grants WHERE object=?", mid)["expires"] == 1
            ok(a.put(path, json={**body, "allowedUsers": []}))
            ok(a.put(path, json={**body, "allowedUsers": [uid]}))
            assert model(b, mid)["effectiveLimits"]["output"] == 13
            ok(a.put(path, json={**body, "active": False}))
            ok(a.put(path, json={**body, "runtimeOutput": 20}))
            assert not ok(b.get("/api/catalog"))["models"]
            ok(a.put("/api/connections/" + co, json={**change, "active": False}))
            ok(a.put("/api/connections/" + co, json={**change, "key": "synthetic-key-two"}))
            saved = connection(a, co)
            assert not saved["meta"]["active"] and not saved["models"][0]["meta"]["active"]
            assert saved["meta"]["allowedModels"] == [EXACT] and saved["meta"]["allowedUsers"] == [uid]
            assert saved["meta"]["limits"] == {"output": 500}
            assert "synthetic-key-" not in str(saved)
            assert not wire.sent and not usage()


def test_T02_blocked_profile_is_diagnosable_but_never_an_effective_model_or_helper(wire):
    with start() as a:
        uid, b = account(a)
        with b:
            co, mid = provider(a, BASE, users=[uid])
            assert {x["id"] for x in member(a, uid)["effective"]["models"]} == {mid}
            current = model(a, mid)
            path = "/api/models/" + mid
            for decision in ("manual", "unsupported"):
                assert (
                    a.put(path, json={**current, "caps": {"text": {"state": decision}}}).status_code == 422
                )
            save(a, mid, caps={"text": {"state": "unsupported", "reason": "Synthetic example"}})
            assert model(b, mid)["caps"]["text"]["state"] == "unsupported"
            assert member(a, uid)["effective"]["models"] == []
            assert b.post("/api/plan", json=question(mid)).status_code == 422
            assert a.put("/api/services/title", json={"connection": co, "model": EXACT}).status_code == 422
            assert (
                a.post("/api/admin/groups", json={"name": "Test", "defaults": {"model": mid}}).status_code
                == 422
            )
            assert not wire.sent and not usage()
            save(a, mid, resetCaps=["text"])
            assert plan(b, mid)["budget"]["output"] == 1024
            assert {x["id"] for x in member(a, uid)["effective"]["models"]} == {mid}


def test_T09_short_reported_window_survives_partial_metadata_and_administrative_edits(wire):
    with start() as a:
        co, mid = provider(a, BASE)
        wire.rows[0].update(context_length=128, max_output_tokens=48)
        report(a, co)
        values = save(a, mid, manualLimits=["output"], output=65536)
        assert values["effectiveLimits"]["output"] == 48
        wire.rows = [{"id": EXACT}]
        report(a, co)
        reviewed = save(a, mid, runtime=64)
        assert reviewed["effectiveLimits"] == {"context": 64, "input": None, "output": 48}
        assert a.post("/api/send", json=question(mid, text="x" * 256)).status_code == 413
        assert not usage() and not wire.sent


@pytest.mark.parametrize("reason", ["stop", "max_completion_tokens"])
def test_T09_long_sse_reply_keeps_exact_content_and_65536_token_receipt(wire, reason):
    with start() as a:
        co, mid = provider(a, BASE, manual={"limits": {"output": 65536}})
        wire.rows[0].update(
            context_length=1048576, max_output_tokens=65536, supported_parameters=["max_completion_tokens"]
        )
        report(a, co)
        wire.text = "Bob " * 65535 + "Ende"
        wire.finish, wire.tokens = reason, 65536
        request = question(mid)
        outcome = ok(a.post("/api/send", json=request))
        answer = finish(a, outcome, timeout=10)[0]
        assert answer["text"] == wire.text and len(answer["text"]) == 262144
        assert bool(answer["meta"].get("outputLimited")) == (reason != "stop")
        assert answer["state"] == ("done" if reason == "stop" else "interrupted")
        assert answer["meta"]["usage"]["output"] == 65536 and answer["meta"]["measured"]
        assert ok(a.post("/api/send", json=request)) == outcome
        assert a.post("/api/send", json=question(mid, output=1)).status_code == 429
        (row,) = usage()
        assert row["output"] == 65536 and len(wire.sent) == 1
        assert wire.sent[0]["max_completion_tokens"] == 65536


@pytest.mark.skipif(not FFMPEG, reason="Synthetic video requires local FFmpeg")
def test_T25_frame_preview_checks_model_before_extracting_and_approving(wire, tmp_path, monkeypatch):
    def reject(*args):
        raise AssertionError("Blocked model must not trigger frame extraction")

    monkeypatch.setattr(av, "bridge", reject)
    with start() as a:
        co, mid = provider(
            a,
            BASE,
            manual={
                "caps": {"vision": {"state": "manual", "reason": "Synthetic review"}},
                "outputField": "max_completion_tokens",
            },
        )
        f = upload(a, silent_film(tmp_path), "Test.mp4")
        wire.rows[0].update(supported_parameters=["max_tokens"])
        report(a, co)
        result = a.post(url(f) + "/preview", json=frames(mid))
        assert result.status_code == 422 and "Ausgabefeld" in result.text
        save(a, mid, outputField="auto", caps={"text": {"state": "unsupported", "reason": "No text"}})
        result = a.post(url(f) + "/preview", json=frames(mid))
        assert result.status_code == 422 and "Textausgabe" in result.text
        assert not usage() and not wire.sent
