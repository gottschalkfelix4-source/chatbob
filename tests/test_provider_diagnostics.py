"""Provider catalogue/diagnostics. Every call is a local stub, including DNS."""

import pytest
from fastapi import HTTPException

from server import protocols, providers
from server.db import db, decode
from server.quotas import consumption

from .helpers import account, ok, provider, start

URL = "http://127.0.0.1:18449/mock"
EXACT = "team/chat-35b"
original_stream = protocols.stream_response
CHECK = {"action": "stream", "confirmed": True, "exact": EXACT}


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    async def resolve(url, internal=False):
        assert url == URL and internal
        return ["127.0.0.1"]

    def never(*args, **kwargs):
        pytest.fail("No network or unexpected inference")

    monkeypatch.setattr(providers, "resolve", resolve)
    monkeypatch.setattr(protocols, "request", never)
    monkeypatch.setattr(protocols, "models", never)
    monkeypatch.setattr(protocols, "stream_response", never)


def listed(a):
    return ok(a.get("/api/connections"))["items"][0]


def usage():
    with db() as c:
        return [decode(r["counters"]) for r in c.all("SELECT counters FROM usage")]


def test_probe_is_counted_once_and_applies_actual_limits(monkeypatch):
    a = start()
    co, m = provider(
        a, URL, manual={"priceIn": 10, "priceOut": 20, "output": 16, "limits": {"messages": 1}}
    )
    url = "/api/connections/" + co + "/probe"
    estimate = ok(a.post(url + "/preview", json={"exact": EXACT}))
    assert estimate["output"] == 16 and estimate["cost"] > 0 and not usage()
    calls = []

    async def reply(cfg, key, mid, messages, settings, guard, stream):
        guard()
        assert messages[0]["content"] == estimate["message"] and mid == EXACT
        calls.append(settings)
        with db() as c:
            for selector in ({"connection": co}, {"model": m}):
                counts = consumption(c, selector, {})
                assert counts["reserved"]["concurrent"] == 1 and counts["total"]["output"] == 16
        yield protocols.Chunk("5", {"prompt_tokens": 12, "completion_tokens": 1}, "stop")

    monkeypatch.setattr(protocols, "stream_response", reply)
    done = ok(a.post(url, json=CHECK))
    assert done["ok"] and done["usage"]["measured"] and done["answer"] == "5"
    assert done["usage"]["cost"] == pytest.approx(0.00014)
    (row,) = usage()
    assert row["input"] == 12 and row["output"] == 1 and row.get("diagnostic") and "_held" not in row
    assert a.post(url + "/preview", json=CHECK).status_code == 429
    assert not ok(a.post(url, json=CHECK))["ok"]
    assert calls == [{"max_tokens": 16}] and usage() == [row]
    for scope in ("models/" + m, "connections/" + co):
        summary = ok(a.get("/api/" + scope + "/capacity"))
        assert summary["measured"]["output"] == 1 and summary["measured"]["input"] == 12
        assert summary["reserved"] == summary["estimated"] == summary["queue"] == {}
        assert summary["until"] > summary["at"] >= summary["since"]


@pytest.mark.parametrize("stage", ["queue", "sent", "cancel", "empty"])
def test_failed_dispatch_accounting_and_cancellation(stage, monkeypatch):
    a = start()
    co, m = provider(a, URL)
    events = []

    async def reply(cfg, key, mid, messages, settings, guard, stream):
        try:
            if stage != "queue":
                guard()
                events.append("sent")
            if stage == "cancel":
                yield protocols.Chunk("5")
                pytest.fail("Stream did not close at first text")
            if stage == "empty":
                return
            raise HTTPException(504, "Synthetic timeout")
        finally:
            events.append("closed")

    monkeypatch.setattr(protocols, "stream_response", reply)
    probe = ok(
        a.post(
            "/api/connections/" + co + "/probe",
            json={**CHECK, "action": "cancel" if stage == "cancel" else "stream"},
        )
    )
    assert probe["ok"] == (stage == "cancel")
    if stage == "queue":
        assert events == ["closed"] and not usage()
    else:
        (row,) = usage()
        assert events == ["sent", "closed"] and row["output"] == 256 and "_held" not in row
        assert not probe["usage"]["measured"]
    assert listed(a)["models"][0]["id"] == m


def test_revalidation_of_target_and_budget_before_inference():
    a = start()
    co, m = provider(a, URL, limits={"cost": 0.1})
    url = "/api/connections/" + co + "/probe"
    assert a.post(url + "/preview", json=CHECK).status_code == 429
    assert not ok(a.post(url, json=CHECK))["ok"]
    assert a.post(url, json={**CHECK, "confirmed": False}).status_code == 428
    assert a.post(url, json={**CHECK, "modelRev": 999}).status_code == 409
    assert a.post(url, json={**CHECK, "connectionRev": 999}).status_code == 409
    ok(a.post("/api/models/" + m + "/disable", json={"revision": 1}))
    assert a.post(url, json=CHECK).status_code == 403
    assert not usage()


def test_probe_binds_preview_to_profile_identity_across_recreation(monkeypatch):
    a = start()
    co, original = provider(a, URL, manual={"output": 20, "priceIn": 0, "priceOut": 10})
    path = "/api/connections/" + co + "/probe"
    binding = {"connectionRev": 1, "modelRev": 1, "modelId": original}
    old = {**CHECK, **binding}
    preview = ok(a.post(path + "/preview", json=old))
    assert preview["output"] == 20 and preview["cost"] == pytest.approx(0.0002)
    assert {k: preview[k] for k in binding} == binding

    def reject(payload):
        assert a.post(path + "/preview", json=payload).status_code == 409
        assert a.post(path, json=payload).status_code == 409

    # A previous-tab confirmation can contain only the two revision numbers.
    # Never silently reinterpret a partial binding as an unversioned API call.
    for key in binding:
        reject({k: v for k, v in old.items() if k != key})
        reject({**old, key: None})
    reject({**old, "modelRev": True})
    reject({**old, "connectionRev": True})
    ok(a.delete("/api/models/" + original + "?revision=1"))
    reject(old)
    other = ok(
        a.put(
            "/api/models/new",
            json={
                "name": "Ersatz",
                "connection": co,
                "exact": EXACT,
                "output": 256,
                "priceIn": 0,
                "priceOut": 10,
            },
        )
    )["id"]
    assert other != original
    for action in ("chat", "stream", "cancel"):
        reject({**old, "action": action})
    assert not usage() and not listed(a)["meta"].get("tests")

    fresh = {**old, "modelId": other}
    preview = ok(a.post(path + "/preview", json=fresh))
    assert preview["output"] == 256 and preview["cost"] == pytest.approx(0.00256)
    calls = []

    async def reply(cfg, key, mid, messages, settings, guard, stream):
        guard()
        calls.append((mid, settings))
        yield protocols.Chunk("5")

    monkeypatch.setattr(protocols, "stream_response", reply)
    assert ok(a.post(path, json=fresh))["ok"]
    assert calls == [(EXACT, {"max_tokens": 256})] and len(usage()) == 1


def test_revoke_queued_call_without_dns_or_billing(monkeypatch):
    a = start()
    co, m = provider(a, URL)

    def unreachable(*args):
        pytest.fail("No DNS during local revocation")

    monkeypatch.setattr(providers, "resolve", unreachable)

    async def blocked(cfg, key, mid, messages, settings, guard, stream):
        with db(True) as c:
            c.run("UPDATE resources SET rev=rev+1 WHERE id=?", m)
        guard()
        pytest.fail("Stale target was sent")
        yield

    monkeypatch.setattr(protocols, "stream_response", blocked)
    assert a.post("/api/connections/" + co + "/probe", json=CHECK).status_code == 409
    assert not usage() and not listed(a)["meta"].get("tests")
    revision = listed(a)["rev"]
    ok(a.post("/api/connections/" + co + "/disable", json={"revision": revision}))
    assert a.post("/api/connections/" + co + "/disable", json={"revision": revision}).status_code == 409
    assert not ok(a.get("/api/catalog"))["models"]


def test_dependency_counts_and_transactional_delete():
    a = start()
    co, m = provider(a, URL)
    _, b = account(a)
    cpath = "/api/connections/" + co
    path = "/api/models/" + m
    assert b.get(cpath + "/dependencies").status_code == 403
    assert b.post(path + "/disable", json={"revision": 1}).status_code == 403
    assert ok(a.get(cpath + "/dependencies"))["models"] == 1
    before = ok(a.get(path + "/dependencies"))
    assert before["removable"]
    ok(a.put("/api/services/title", json={"model": EXACT, "connection": co}))
    assert ok(a.get(path + "/dependencies"))["services"] == ["title"]
    assert a.delete(path + "?revision=" + str(before["revision"])).status_code == 409
    ok(a.put("/api/services/title", json={}))
    with db(True) as c:
        c.run("UPDATE groups SET defaults=json_set(defaults,'$.model',?)", m)
    assert ok(a.get(path + "/dependencies"))["groups"] >= 1
    assert a.delete(path).status_code == 409
    with db(True) as c:
        c.run("UPDATE groups SET defaults='{}'")
    assert a.delete(path + "?revision=999").status_code == 409
    ok(a.delete(path))
    ok(a.delete(cpath))


def test_preview_matches_saved_profile_and_catalogue_import(monkeypatch):
    a = start()
    co, m = provider(a, URL)

    async def models(cfg, key, guard):
        guard()
        return [
            {"id": EXACT, "kind": "chat", "input": 1048576, "output": 65536},
            {"id": "extra", "kind": "chat"},
        ]

    monkeypatch.setattr(protocols, "models", models)
    report = ok(a.post("/api/connections/" + co + "/probe", json={}))
    current = listed(a)["models"][0]
    form = {
        "name": "Test",
        "exact": EXACT,
        "connection": co,
        "output": 99999,
        "runtime": 8192,
        "expectedRev": current["rev"],
        "manualLimits": ["output"],
        "reported": {"input": 99999999},
    }
    calculated = ok(a.post("/api/models/preview", json=form))
    assert calculated["effectiveLimits"] == {"input": 1048576, "context": 8192, "output": 65536}
    assert listed(a)["models"][0]["rev"] == current["rev"]
    ok(a.put("/api/models/" + m, json=form))
    saved = listed(a)["models"][0]["meta"]
    assert saved["effectiveLimits"] == calculated["effectiveLimits"] and saved["output"] == 99999
    assert a.put("/api/models/" + m, json=form).status_code == 409
    assert a.post("/api/models/preview", json=form).status_code == 409
    add = {"name": "extra", "connection": co, "exact": "extra"}
    assert a.put("/api/models/new", json={**add, "catalogAt": report["at"] - 1}).status_code == 409
    ok(a.put("/api/models/new", json={**add, "catalogAt": report["at"]}))


def test_reset_unknown_evidence_does_not_retain_an_old_manual_override():
    a = start()
    co, m = provider(a, URL, manual={"context": 131072, "output": 8192})
    body = {
        "name": "Test",
        "connection": co,
        "exact": EXACT,
        "manualLimits": [],
        "context": 131072,
        "output": 8192,
    }
    expected = ok(a.post("/api/models/preview", json=body))
    assert expected["context"] == 8192 and expected["output"] == 1024
    ok(a.put("/api/models/" + m, json=body))
    assert listed(a)["models"][0]["meta"]["effectiveLimits"] == expected["effectiveLimits"]


def test_parameter_preview_preserves_zero_sources_and_matches_the_chat_plan():
    a = start()
    group = ok(
        a.post(
            "/api/admin/groups",
            json={"name": "Testgruppe", "defaults": {"params": {"temperature": 0.6, "top_p": 0.8}}},
        )
    )["id"]
    uid, b = account(a, groups=[group])
    _, m = provider(
        a,
        URL,
        groups=[group],
        manual={"params": {"temperature": 0.7, "top_p": 0.4, "seed": 1, "stop": ["halt"]}},
    )
    _, other = provider(a, URL, name="Andere")
    ok(b.patch("/api/profile", json={"params": {"temperature": 0.5, "seed": 123}}))
    path = "/api/models/parameters"
    form = {"models": [m], "params": {"temperature": 0}, "output": 16}
    preview = ok(b.post(path, json=form))["items"][0]
    assert preview["settings"] == {
        "max_tokens": 16,
        "temperature": 0,
        "seed": 123,
        "stop": ["halt"],
        "top_p": 0.8,
    }
    assert preview["origin"] == {
        "max_tokens": "request",
        "temperature": "request",
        "seed": "user",
        "stop": "model",
        "top_p": "group",
    }
    plan = ok(b.post("/api/plan", json={**form, "text": "Test", "request": "b" * 32}))["targets"][0]
    assert preview["settings"] == plan["settings"] and preview["origin"] == plan["origin"]
    assert b.post(path, json={**form, "params": {"temperature": None}}).status_code == 422
    assert b.post(path, json={**form, "models": [m, other]}).status_code in (403, 404)
    assert b.get("/api/models/" + m + "/capacity").status_code == 403
    assert not usage()
    ok(a.patch("/api/admin/accounts/" + uid, json={"groups": []}))
    assert b.post(path, json=form).status_code in (403, 404)


def test_comparison_ignores_single_effort_but_preserves_mode_and_other_params(monkeypatch):
    a = start()
    co, m = provider(a, URL, manual={"params": {"temperature": 0.4, "reasoning_effort": "low"}})
    _, m2 = provider(a, URL, name="Andere", manual={"params": {"temperature": 0.8}})

    async def report(cfg, key, guard):
        guard()
        return [{"id": EXACT, "kind": "chat", "effort": ["low", "medium", "high"]}]

    monkeypatch.setattr(protocols, "models", report)
    ok(a.post("/api/connections/" + co + "/probe", json={}))
    path = "/api/models/parameters"
    form = {"models": [m], "mode": "deep", "params": {"reasoning_effort": "medium", "temperature": 0}}
    for ids, effort, origin in [
        ([m], "medium", "request"),
        ([m, m2], "high", "mode"),
        ([m], "medium", "request"),
    ]:
        items = ok(a.post(path, json={**form, "models": ids}))["items"]
        assert items[0]["settings"]["reasoning_effort"] == effort
        assert items[0]["origin"]["reasoning_effort"] == origin
        assert all(x["settings"]["temperature"] == 0 for x in items)
        if len(items) > 1:
            assert "reasoning_effort" not in items[1]["settings"]
    assert not usage()


def test_explicit_revocation_covers_services_with_same_exact_id_only():
    a = start()
    co, m = provider(a, URL)
    co2, _ = provider(a, URL, name="Andere")
    ok(a.put("/api/services/stt", json={"model": EXACT, "connection": co}))
    ok(a.put("/api/services/tts", json={"model": EXACT, "connection": co2}))
    assert {"stt", "tts"} <= set(ok(a.get("/api/catalog"))["services"])
    ok(a.post("/api/models/" + m + "/disable", json={"revision": 1}))
    services = ok(a.get("/api/catalog"))["services"]
    assert "stt" not in services and services["tts"]["connection"] == co2
    assert ok(a.get("/api/models/" + m + "/dependencies"))["services"] == ["stt"]


def test_cancellation_closes_transport_before_return(monkeypatch):
    import asyncio

    events = []

    async def transport(*args):
        try:
            yield protocols.Chunk("5")
        finally:
            events.append("closed")

    monkeypatch.setattr(protocols, "_wire", transport)

    async def verify():
        response = original_stream({}, "", EXACT, [], {})
        assert (await anext(response)).text == "5"
        await response.aclose()
        assert events == ["closed"]

    asyncio.run(verify())


def test_budget_shrinks_while_diagnostic_waits_without_duplicate_charge(monkeypatch):
    a = start()
    co, m = provider(a, URL, manual={"limits": {"concurrent": 1}})

    async def blocked(cfg, key, mid, messages, settings, guard, stream):
        with db(True) as c:
            assert consumption(c, {"model": m}, {})["reserved"]["concurrent"] == 1
            c.run("UPDATE accounts SET limits=json_object('messages',0)")
        guard()
        pytest.fail("Queued budget change was ignored")
        yield

    monkeypatch.setattr(protocols, "stream_response", blocked)
    outcome = ok(a.post("/api/connections/" + co + "/probe", json=CHECK))
    assert not outcome["ok"] and not outcome["usage"]["sent"]
    assert "Kontingent messages" in outcome["error"] and not usage()


@pytest.mark.asyncio
async def test_fifo_host_queue_skips_cancelled_request_without_any_network(monkeypatch):
    import asyncio

    from server import network

    events = []

    async def resolve(url, internal=False):
        assert url == URL and internal
        return ["127.0.0.1"]

    monkeypatch.setattr(network, "resolve", resolve)
    cfg = {"url": URL, "internal": True, "ips": ["127.0.0.1"]}

    async def queued(n):
        async with network.outbound_client(cfg, "", URL, lambda: events.append(n)):
            await asyncio.sleep(0)

    async with network.outbound_client(cfg, "", URL, lambda: events.append(0)):
        jobs = []
        for n in (1, 2, 3):
            jobs.append(asyncio.create_task(queued(n)))
            await asyncio.sleep(0)
        jobs[1].cancel()
        with pytest.raises(asyncio.CancelledError):
            await jobs[1]
        assert events == [0]
    await asyncio.gather(jobs[0], jobs[2])
    assert events == [0, 1, 3]
