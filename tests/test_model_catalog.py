"""Disposable profiles and offline service discovery. No provider access."""

import subprocess
import sys

import pytest
from fastapi import HTTPException

from server import bootstrap, protocols, providers
from server.db import db, decode, encode, now
from server.policy import make, principal, resource

from .helpers import account, ok, provider, start
from .test_chat import question


def catalog(a):
    return ok(a.get("/api/catalog"))


def model(a, mid):
    return next(m for m in catalog(a)["models"] if m["id"] == mid)


def report(a, co):
    value = ok(a.post("/api/connections/" + co + "/probe", json={"action": "models"}))
    assert value["ok"], value
    return value


def fixture(mid="team/chat-35b"):
    return [
        {"id": mid, "mode": "chat", "max_input_tokens": 262144, "max_output_tokens": 100000},
        {"id": "another-chat", "mode": "chat", "max_input_tokens": 1048576, "max_output_tokens": 65536},
        {"id": "speech-in", "mode": "audio_transcription"},
        {"id": "speech-out", "mode": "audio_speech"},
        {"id": "vectors", "mode": "embedding", "max_input_tokens": 32768},
        {"id": "sort", "mode": "rerank"},
    ]


@pytest.fixture
def feed(monkeypatch):
    rows = fixture()
    calls = []

    async def offline(cfg, key, url, method, guard):
        assert method == "GET" and url.endswith("/models")
        calls.append(url)
        guard()
        return {"data": rows}

    async def no_inference(*args, **kwargs):
        raise AssertionError("Catalogue discovery cannot run inference")

    async def only_local(url, internal=False):
        assert internal and url.startswith("http://127.0.0.1:")
        return ["127.0.0.1"]

    monkeypatch.setattr(protocols, "get_json", offline)
    monkeypatch.setattr(protocols, "stream_response", no_inference)
    monkeypatch.setattr(providers, "resolve", only_local)
    return rows, calls


def test_offline_cli_exact_central_target_and_fresh_preset_with_no_inference():
    bootstrap.stage("synthetic-offline-bootstrap-test")
    a = start()
    before = catalog(a)
    m = before["models"][0]
    co = m["connection"]
    assert m["effectiveLimits"]["context"] == 262144 and m["defaultOutput"] == 65536
    raw = {
        "data": [
            *fixture(bootstrap.CHAT),
            {"id": "chat-3", "mode": "chat"},
            {"id": "chat-4", "mode": "chat"},
        ]
    }
    result = subprocess.run(
        [sys.executable, "-m", "server.bootstrap", "--import-airouter", co],
        input=encode(raw).encode(),
        capture_output=True,
        timeout=25,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    assert b"synthetic-offline" not in result.stdout
    summary = decode(result.stdout)
    assert summary["connection"] == co and summary["count"] == 8 and summary["updated"] == [m["id"]]
    assert not summary["assigned"] and len(summary["created"]) == 3
    after = catalog(a)
    assert before["services"] == after["services"] and len(after["models"]) == 4
    assert {x["exact"] for x in after["models"]} == {bootstrap.CHAT, "another-chat", "chat-3", "chat-4"}
    m = model(a, m["id"])
    assert m["reported"]["context"] is None and m["reported"]["source"] == "offline"
    assert m["context"] == 362144 and m["separateLimits"] and m["manualLimits"] == []
    assert m["output"] == 100000 and m["input"] == 262144 and m["defaultOutput"] == 100000
    assert m["effectiveLimits"]["context"] == 262144
    assert m["caps"]["text"]["state"] == "reported" and "stream" not in m["caps"]
    assert ok(a.post("/api/plan", json=question(m["id"])))["targets"][0]["settings"]["max_tokens"] == 100000
    with db() as c:
        assert not c.one("SELECT 1 FROM usage") and not c.one("SELECT 1 FROM jobs")
        assert c.one("SELECT count(*) n FROM audit WHERE action='catalog.offline'")["n"] == 1
        owner = resource(c, co)["owner"]
        for key in summary["created"]:
            obj = resource(c, key)
            assert obj["owner"] == owner and obj["meta"]["allowedUsers"] == [owner]
            grants = c.all("SELECT target,audience,actions FROM grants WHERE object=?", key)
            assert len(grants) == 1 and grants[0]["target"] == owner and grants[0]["audience"] == "user"
            assert set(decode(grants[0]["actions"])) == {"view", "use"}
    assert not catalog(account(a)[1])["models"]
    repeated = bootstrap.import_airouter(raw)
    assert not repeated["created"] and not repeated["updated"]


def test_offline_import_preserves_inactive_models_grants_and_user_limits():
    bootstrap.stage("synthetic-offline-bootstrap-test")
    a = start()
    initial = catalog(a)["models"][0]
    co = initial["connection"]
    uid, _ = account(a)
    ok(
        a.put(
            "/api/models/" + initial["id"],
            json={
                **initial,
                "name": "My alias",
                "active": False,
                "allowedUsers": [uid],
                "context": 4096,
                "output": 256,
                "manualLimits": ["context", "output"],
            },
        )
    )
    with db() as c:
        before = c.all("SELECT * FROM grants WHERE object=?", initial["id"])
    result = bootstrap.import_airouter(fixture(bootstrap.CHAT), co)
    assert len(result["created"]) == 1
    with db() as c:
        obj = resource(c, initial["id"])
        assert c.all("SELECT * FROM grants WHERE object=?", initial["id"]) == before
        assert not obj["meta"]["active"] and obj["name"] == "My alias"
        assert obj["meta"]["context"] == 4096 and obj["meta"]["output"] == 256
    assert initial["id"] not in {x["id"] for x in catalog(a)["models"]}


def test_offline_import_requires_unique_host_and_rejects_bad_catalogues_without_writes():
    bootstrap.stage("synthetic-offline-bootstrap-test")
    a = start()
    m = catalog(a)["models"][0]
    co = m["connection"]
    rows = fixture(bootstrap.CHAT)
    with db(True) as c:
        conn = resource(c, co)
        p = principal(c, conn["owner"])
        twin = make(c, p, "connection", "Twin", conn["meta"])
        lookalike = make(
            c, p, "connection", "Other", {**conn["meta"], "url": "https://api.airouter.ch.example/v1"}
        )
        personal = make(c, p, "connection", "Private", {**conn["meta"], "personal": True})
    for target, data in (
        (None, rows),
        (lookalike["id"], rows),
        (personal["id"], rows),
        (co, {"target": "https://other.invalid", "data": rows}),
        (co, [*rows, rows[0]]),
        (co, [{"id": "synthetic-offline-bootstrap-test"}]),
        (co, []),
    ):
        with pytest.raises(HTTPException):
            bootstrap.import_airouter(data, target)
    assert model(a, m["id"])["reported"] == {}
    with db(True) as c:
        c.run("DELETE FROM resources WHERE id=?", twin["id"])
    assert bootstrap.import_airouter(rows)["updated"] == [m["id"]]


def test_upgrade_prior_preset_keeps_existing_services_and_recognizes_starter_bounds():
    bootstrap.stage("synthetic-offline-bootstrap-test")
    a = start()
    m = catalog(a)["models"][0]
    with db(True) as c:
        co = resource(c, m["connection"])
        cfg = co["meta"]
        cfg.pop("autoServices")
        cfg.pop("preset")
        c.run("UPDATE resources SET meta=? WHERE id=?", encode(cfg), co["id"])
        old = resource(c, m["id"])["meta"]
        for key in ("manualLimits", "input", "defaultOutput", "effectiveLimits"):
            old.pop(key, None)
        old.update(context=32768, output=2048)
        old["caps"] = {"text": {"state": "manual", "reason": "Startprofil", "at": now()}}
        c.run("UPDATE resources SET meta=? WHERE id=?", encode(old), m["id"])
        sv = c.setting("services")
        sv.pop("stt")
        c.set("services", sv)
    result = bootstrap.import_airouter(fixture(bootstrap.CHAT))
    assert result["assigned"] == {"stt": "speech-in"}
    assert model(a, m["id"])["output"] == 100000
    assert catalog(a)["services"]["tts"]["model"] == sv["tts"]["model"]


def test_refresh_does_not_add_models_and_auto_services_is_opt_in(feed):
    rows, calls = feed
    a = start()
    co, m = provider(a, "http://127.0.0.1:18581")
    assert report(a, co)["assigned"] == {}
    assert set(catalog(a)["services"]) == {"search"}
    assert catalog(a)["services"]["search"]["builtin"] is True
    other, n = provider(a, "http://127.0.0.1:18582", autoServices=True)
    data = report(a, other)
    assert data["updated"] == [n]
    assert data["assigned"] == {
        "embedding": "vectors",
        "rerank": "sort",
        "stt": "speech-in",
        "tts": "speech-out",
    }
    assert {v["connection"] for v in catalog(a)["services"].values() if not v.get("builtin")} == {other}
    assert {v["id"] for v in catalog(a)["models"]} == {m, n}
    assert len(calls) == 2
    rows[0]["max_input_tokens"] = 65536
    rows[2]["id"] = "new-speech"
    assert report(a, other)["assigned"] == {}
    assert model(a, n)["input"] == 65536 and model(a, m)["input"] == 262144
    assert catalog(a)["services"]["stt"]["model"] == "speech-in"


def test_identical_discovery_does_not_change_revision_or_accepted_plan(feed):
    rows, _ = feed
    a = start()
    co, mid = provider(a, "http://127.0.0.1:18581")
    report(a, co)
    before = model(a, mid)
    repeated = report(a, co)
    assert not repeated["updated"] and before["rev"] == model(a, mid)["rev"]
    rows[0]["max_output_tokens"] = 2048
    assert report(a, co)["updated"] == [mid] and before["rev"] + 1 == model(a, mid)["rev"]
    old = model(a, mid)
    ok(a.put("/api/models/" + mid, json={**old, "input": 4000, "manualLimits": ["input"]}))
    assert model(a, mid)["input"] == 4000
    ok(a.put("/api/models/" + mid, json={**old, "input": None, "manualLimits": ["input"]}))
    assert model(a, mid)["input"] == 262144 and not model(a, mid)["manualLimits"]


def test_restricted_and_ambiguous_services_and_personal_connections_never_assign(feed):
    rows, _ = feed
    rows.append({"id": "speech-two", "mode": "audio_transcription"})
    a = start()
    allowed = ["team/chat-35b", "speech-in", "sort"]
    co, _ = provider(a, "http://127.0.0.1:18581", autoServices=True, allowedModels=allowed)
    data = report(a, co)
    assert data["assigned"] == {"rerank": "sort"}
    assert {x["id"] for x in data["models"]} == set(allowed)
    for client in (a, account(a)[1]):
        result = client.put(
            "/api/connections/new",
            json={
                "name": "My private connection",
                "url": "https://private.invalid/v1",
                "personal": True,
                "autoServices": True,
            },
        )
        assert result.status_code == 403


def test_ambiguous_disabled_and_partial_catalogues_never_assign_services(feed):
    rows, _ = feed
    a = start()
    co, mid = provider(a, "http://127.0.0.1:18581", autoServices=True)
    disabled = ok(
        a.put(
            "/api/models/new",
            json={
                "name": "Off",
                "connection": co,
                "exact": "speech-out",
                "active": False,
            },
        )
    )["id"]
    rows.append({"id": "speech-in", "mode": "image"})
    assert report(a, co)["assigned"] == {"embedding": "vectors", "rerank": "sort"}
    assert disabled not in {m["id"] for m in catalog(a)["models"]}
    before = model(a, mid)["rev"]
    for invalid in ([{"id": ""}], [{"id": "only", "mode": "audio_transcription"}] * 2001):
        rows[:] = invalid
        outcome = ok(a.post("/api/connections/" + co + "/probe", json={}))
        assert not outcome["ok"] and not outcome.get("assigned")
        assert "stt" not in catalog(a)["services"] and before == model(a, mid)["rev"]


def test_manual_caps_and_limits_survive_refresh_and_runtime_stays_binding(feed):
    rows, _ = feed
    a = start()
    manual = {
        "input": 2000,
        "context": 4000,
        "output": 800,
        "runtime": 1500,
        "caps": {
            "vision": {"state": "manual", "reason": "Reviewed"},
            "stream": {"state": "unsupported", "reason": "Manual"},
        },
    }
    co, m = provider(a, "http://127.0.0.1:18581", manual=manual)
    rows[0].update(
        {
            "max_input_tokens": 800,
            "max_output_tokens": 600,
            "context_length": 4096,
            "supports_vision": False,
            "supports_streaming": True,
            "supports_tool_calling": False,
        }
    )
    report(a, co)
    current = model(a, m)
    assert current["input"] == 2000 and current["context"] == 4000 and current["output"] == 800
    assert set(current["manualLimits"]) == {"input", "context", "output"}
    assert current["effectiveLimits"] == {"input": 800, "context": 1500, "output": 600}
    assert (
        current["caps"]["vision"]["state"] == "manual" and current["caps"]["vision"]["reason"] == "Reviewed"
    )
    assert current["caps"]["stream"]["state"] == "unsupported" and current["reported"]["caps"]["stream"]
    assert (
        current["caps"]["tools"]["state"] == "unsupported"
        and current["caps"]["tools"]["source"] == "reported"
    )
    assert a.post("/api/plan", json=question(m, "x" * 850, output=5)).status_code == 413
    assert a.post("/api/plan", json=question(m, "small", output=700)).status_code == 422
    assert ok(a.post("/api/plan", json=question(m, "small")))["targets"][0]["settings"]["max_tokens"] == 600
    ok(a.put("/api/models/" + m, json={**current, "manualLimits": []}))
    assert model(a, m)["input"] == 800 and model(a, m)["output"] == 600


def test_airouter_effort_works_without_rediscovery_and_keeps_server_defaults():
    bootstrap.stage("synthetic-offline-bootstrap-test")
    a = start()
    initial = catalog(a)["models"][0]
    assert initial["effortDefault"] == "high"
    expected = {
        "Qwen4-35B-A3B": (["none", "low", "high", "xhigh"], "high"),
        "Qwen3.8": (["none", "low", "medium", "xhigh"], "medium"),
        "DeepSeek-V4.1-Flash": (["none", "low", "high", "max"], "high"),
        "Muse-Glimmer-1.5-30B": (["low", "medium", "high", "xhigh"], "medium"),
    }
    bootstrap.import_airouter({"data": [{"id": name, "mode": "chat"} for name in expected]})
    models = catalog(a)["models"]
    assert {m["exact"] for m in models} == set(expected)
    for m in models:
        levels, default = expected[m["exact"]]
        assert m["effort"] == levels and m["effortDefault"] == default
        assert m["effortSource"] == "airouter-docs" and not m["reported"]["effort"]
        mid = m["id"]
        automatic = ok(a.post("/api/plan", json=question(mid)))["targets"][0]
        assert "reasoning_effort" not in automatic["settings"]
        assert automatic["settings"]["max_tokens"] == 65536
        assert m["documentedCaps"]["vision"]["state"] == "documented"
        assert m["documentedCaps"]["stream"]["source"] == "airouter-docs"
        for mode, value in (("fast", "low"), ("deep", levels[-1])):
            mode_plan = ok(a.post("/api/plan", json=question(mid, mode=mode)))["targets"][0]
            assert mode_plan["settings"]["reasoning_effort"] == value
            assert mode_plan["origin"]["reasoning_effort"] == "mode"
        for value in levels:
            data = question(mid, params={"reasoning_effort": value})
            selected = ok(a.post("/api/plan", json=data))["targets"][0]
            assert selected["origin"]["reasoning_effort"] == "request"
            assert (
                protocols.payload("chat", m["exact"], [], selected["settings"])["reasoning_effort"] == value
            )
        invalid = question(mid, params={"reasoning_effort": "minimal"})
        assert a.post("/api/plan", json=invalid).status_code == 422
    with db(True) as c:
        c.run(
            """UPDATE resources SET meta=json_set(meta,'$.params.reasoning_effort','medium')
               WHERE id=?""",
            initial["id"],
        )
    target = ok(a.post("/api/plan", json=question(initial["id"])))["targets"][0]
    assert (
        target["settings"]["reasoning_effort"] == "high" and target["origin"]["reasoning_effort"] == "model"
    )


def test_documentation_never_overrides_an_explicit_limit_or_capability():
    from server.model_catalog import PRESET_URL, documented_caps, effective_limits

    cfg = {
        "exact": "DeepSeek-V4.1-Flash",
        "manualLimits": [],
        "context": 8192,
        "output": 1024,
        "caps": {"vision": {"state": "unsupported"}, "tools": {"state": "unknown"}},
        "reported": {"caps": {"stream": False}},
    }
    co = {"protocol": "chat", "url": PRESET_URL}
    for override in ({"internal": True}, {"routes": {"chat": "other"}}, {"url": "https://example.test/v1"}):
        elsewhere = {**co, **override}
        assert not documented_caps(cfg, elsewhere)
        assert effective_limits(cfg, elsewhere)["output"] == 1024
    assert not documented_caps({**cfg, "exact": "other"}, co)
    assert not {"vision", "tools", "stream"} & documented_caps(cfg, co).keys()
    assert effective_limits(cfg, co) == {"input": None, "context": 1048576, "output": 65536}
    assert effective_limits({**cfg, "runtime": 128000}, co)["context"] == 128000
    cfg["manualLimits"] = ["context", "output"]
    assert effective_limits(cfg, co) == {"input": None, "context": 8192, "output": 1024}


def test_effort_documentation_is_endpoint_specific_and_yields_to_catalogue_and_denials():
    from server.model_catalog import PRESET_URL, effort_profile

    cfg = {"exact": "DeepSeek-V4.1-Flash"}
    co = {"protocol": "chat", "url": PRESET_URL}
    for changes in (
        {"url": "https://example.test/v1"},
        {"routes": {"chat": "other"}},
        {"protocol": "responses"},
    ):
        assert not effort_profile(cfg, {**co, **changes})["effort"]
    assert not effort_profile({"exact": "unknown"}, co)["effort"]
    assert effort_profile({**cfg, "effort": ["max", "medium"]}, co)["effort"] == ["medium", "max"]
    for changes in (
        {"caps": {"reasoning": {"state": "unsupported"}}},
        {"reported": {"params": ["temperature"]}},
        {"reported": {"caps": {"reasoning": False}}},
    ):
        assert effort_profile({**cfg, **changes}, co)["effortSource"] == "unsupported"


def test_reported_effort_without_an_admin_default_is_explicit_only(feed):
    rows, _ = feed
    a = start()
    co, mid = provider(a, "http://127.0.0.1:18581")
    rows[0].update(
        supported_parameters=["temperature", "reasoning_effort"],
        reasoning_efforts=["low", "medium", "xhigh"],
    )
    report(a, co)
    assert model(a, mid)["params"] == {}
    with db(True) as c:
        c.run("UPDATE accounts SET prefs=?", encode({"params": {"reasoning_effort": "medium"}}))
        c.run("UPDATE groups SET defaults=?", encode({"params": {"reasoning_effort": "low"}}))
    for mode in ("fast", "deep", "auto"):
        automatic = ok(a.post("/api/plan", json=question(mid, mode=mode)))["targets"][0]
        assert (
            "reasoning_effort" not in automatic["settings"]
            and "reasoning_effort" not in automatic["origin"]
        )
        explicit = ok(
            a.post("/api/plan", json=question(mid, mode=mode, params={"reasoning_effort": "xhigh"}))
        )["targets"][0]
        assert explicit["settings"]["reasoning_effort"] == "xhigh"
        assert explicit["origin"]["reasoning_effort"] == "request"
    assert a.post("/api/plan", json=question(mid, params={"reasoning_effort": "high"})).status_code == 422
    assert a.post("/api/plan", json=question(mid, params={"temperature": 0.5})).status_code == 422
    current = model(a, mid)
    ok(
        a.put(
            "/api/models/" + mid,
            json={**current, "caps": {"reasoning": {"state": "unsupported", "reason": "Disabled"}}},
        )
    )
    assert a.post("/api/plan", json=question(mid, params={"reasoning_effort": "low"})).status_code == 422


def test_reported_effort_and_parameter_support_are_enforced_without_inventing_levels(feed):
    rows, _ = feed
    a = start()
    manual = {"params": {"temperature": 0.5, "reasoning_effort": "medium", "seed": 13}}
    co, m = provider(a, "http://127.0.0.1:18581", manual=manual)
    rows[0].update(
        supported_parameters=["temperature", "reasoning_effort"],
        reasoning_efforts=["minimal", "medium", "xhigh"],
    )
    report(a, co)
    current = model(a, m)
    assert current["effort"] == ["minimal", "medium", "xhigh"]
    assert current["params"] == manual["params"]
    assert a.post("/api/plan", json=question(m, params={"seed": 999})).status_code == 422
    assert a.post("/api/plan", json=question(m, params={"reasoning_effort": "low"})).status_code == 422
    for mode, effort in (("fast", "minimal"), ("auto", "medium"), ("deep", "xhigh")):
        result = ok(a.post("/api/plan", json=question(m, mode=mode)))["targets"][0]
        assert result["settings"]["reasoning_effort"] == effort and "seed" not in result["settings"]
    override = ok(a.post("/api/plan", json=question(m, mode="deep", params={"reasoning_effort": "medium"})))
    assert override["targets"][0]["origin"]["reasoning_effort"] == "request"
    rows[0].pop("reasoning_efforts")
    report(a, co)
    fallback = ok(a.post("/api/plan", json=question(m, mode="deep")))["targets"][0]
    assert fallback["settings"]["reasoning_effort"] == "medium"


def test_report_is_server_trusted_and_model_save_uses_current_catalogue(feed):
    a = start()
    co, m = provider(a, "http://127.0.0.1:18581")
    report(a, co)
    body = {
        "name": "Imported",
        "connection": co,
        "exact": "another-chat",
        "manualLimits": [],
        "reported": {"output": 12, "caps": {"vision": True}},
    }
    mid = ok(a.put("/api/models/new", json=body))["id"]
    saved = model(a, mid)
    assert saved["input"] == 1048576 and saved["output"] == 65536
    assert saved["reported"]["output"] == 65536 and saved["reported"]["source"] == "provider"
    assert "vision" not in saved["caps"] and saved["defaultOutput"] == 65536
    for state in ("tested", "reported"):
        result = a.put("/api/models/" + mid, json={**body, "caps": {"vision": {"state": state}}})
        assert result.status_code == 422
    data = ok(a.get("/api/connections"))["items"][0]
    ok(
        a.put(
            "/api/connections/" + co,
            json={**data["meta"], "name": data["name"], "approved": True, "url": "http://127.0.0.1:18588"},
        )
    )
    assert model(a, m)["reported"] == {} and not model(a, m)["caps"]


def test_report_rechecks_connection_after_request_race_and_no_write_on_failure(feed, monkeypatch):
    a = start()
    co, m = provider(a, "http://127.0.0.1:18581", autoServices=True)

    async def changed(*args):
        with db(True) as c:
            c.run("UPDATE resources SET rev=rev+1 WHERE id=?", co)
        return [{"id": "team/chat-35b", "kind": "chat"}]

    monkeypatch.setattr(protocols, "models", changed)
    assert a.post("/api/connections/" + co + "/probe", json={}).status_code == 409
    assert set(catalog(a)["services"]) == {"search"} and model(a, m)["reported"] == {}
