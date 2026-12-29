"""Synthetic diagnostics, quota evidence and retention. No external endpoint is used."""

import asyncio
import json
import re
import weakref
from datetime import UTC, datetime

import pytest
from fastapi import HTTPException
from fastapi.responses import JSONResponse

from server import chat, main, monitor, network, ops, ops_metrics
from server.db import cleanup, db, encode, ident, now
from server.policy import make, principal
from server.quotas import consumption

from .helpers import account, ok, provider, start
from .test_chat import finish, question
from .test_ops_monitor import job


def test_support_code_for_503_and_retention_scoped_pseudonymous_export(monkeypatch):
    a = start()
    uid, member = account(a)
    current = main.rejected

    def intercepted(request):
        if request.url.path == "/api/support-synthetic":
            return JSONResponse({"detail": "Invented marker, never in the report"}, 503)
        return current(request)

    monkeypatch.setattr(main, "rejected", intercepted)
    failure = member.get("/api/support-synthetic?item=not-a-real-item")
    assert failure.status_code == 503
    code = failure.headers["X-Support-Code"]
    assert re.fullmatch(r"[a-f0-9]{12}", code)
    assert failure.headers["cache-control"] == "no-store"
    with db(True) as c:
        earlier = now() - 172800000
        c.run("UPDATE audit SET at=? WHERE code=?", earlier, code)
        c.set("retention", {"audit": 1})
    path = "/api/admin/health?hours=1&code=" + code.upper()
    assert member.get(path).status_code == 403
    assert code not in a.get("/api/admin/health?hours=1").text
    data = ok(a.get(path))
    assert data["incident"] == {
        "state": "found",
        "source": "request",
        "category": "unavailable",
        "at": earlier,
    }
    assert len(data["audit"]) == 1
    export = "/api/admin/diagnostics"
    assert member.post(export, json={}).status_code == 403
    for invalid in ({"hours": 12}, {"hours": True}, {"code": "bad"}, {"other": uid}):
        assert a.post(export, json=invalid).status_code == 422
    report = ok(a.post(export, json={"hours": 1, "code": code.upper()}))
    assert report["incident"] == data["incident"]
    assert not set(report) & {"usage", "audit", "jobs", "model", "labels"}
    for marker in (uid, code, "support-synthetic", "not-a-real-item", "Invented marker", "@example.test"):
        assert marker not in json.dumps(report)
    with db(True) as c:
        c.audit(uid, "job.error", ident(), "TimeoutError", code)
    assert ok(a.get(path))["incident"] == {"state": "ambiguous"}
    with db(True) as c:
        c.run("UPDATE audit SET at=? WHERE code=?", earlier, code)
        cleanup(c)
        assert c.setting("ops.cleanup")["last"]["counts"]["audit"] >= 2
        assert c.one("SELECT 1 FROM audit WHERE action='ops.diagnostics'")
        c.run("UPDATE sessions SET confirmed=0")
    assert ok(a.get(path))["incident"] == {"state": "missing"}
    assert a.post(export, json={}).status_code == 428


def test_failed_chat_receives_correlated_code_without_retry(monkeypatch):
    attempts = []

    async def simulate(*args, **kwargs):
        attempts.append(1)
        if attempts:
            raise HTTPException(504, "Wartefrist abgelaufen")
        yield

    monkeypatch.setattr(chat, "stream_response", simulate)
    with start() as a:
        _, model = provider(a, "http://127.0.0.1:18449/synthetic")
        data = ok(a.post("/api/send", json=question(model)))
        answer = finish(a, data)[0]
        assert answer["state"] == "failed" and len(attempts) == 1
        code = answer["meta"]["error"].split(" · ")[-1]
        assert re.fullmatch(r"[0-9a-f]{12}", code)
        status = ok(a.get("/api/admin/health?code=" + code))
        assert status["incident"]["category"] == "timeout"
        assert status["incident"]["source"] == "job"
        assert status["audit"][0]["target"] == answer["id"]
        assert status["activity"]["errors"] == 1


def test_totals_by_historical_groups_account_currency_day_and_without_endpoint_names():
    a = start()
    gid = ok(a.post("/api/admin/groups", json={"name": "Testgruppe"}))["id"]
    uid, _ = account(a, groups=[gid])
    marker = "synthetic-" + ident()
    conn, model = provider(
        a, "http://127.0.0.1:18449/unused", key=marker, groups=[gid], limits={"concurrent": 4}
    )
    stamp = now() - 1000
    with db(True) as c:
        thread = make(c, principal(c, uid), "chat", marker)["id"]
        counters = {
            "messages": 1,
            "connection": conn,
            "groups": ["all", gid, gid],
            "input": 80,
            "output": 20,
            "cost": 2.5,
            "minutes": 0.2,
            "toolSeconds": 2,
            "images": 1,
            "private": marker,
        }
        job(c, uid, model, thread, "done", stamp, counters, queueMs=30, providerFirstMs=90)
        job(c, uid, model, thread, "failed", stamp, {**counters, "cost": None}, queueMs=110)
        job(c, uid, model, thread, "done", stamp, counters, currency="USD")
        job(c, uid, model, thread, "done", stamp, counters, currency=marker)
        job(c, uid, model, thread, "waiting", stamp - 7200000, counters)
        job(c, uid, model, thread, "running", stamp, counters)
        c.run(
            "INSERT INTO usage VALUES(?,?,?,?,?,?,?,?)",
            ident(),
            uid,
            model,
            stamp,
            encode({**counters, "_held": 1}),
            0,
            0,
            None,
        )
        assert consumption(c, {"connection": conn}, {"concurrent": 4})["reserved"]["concurrent"] == 3
    # Reports retain group membership at execution time, not current assignments.
    ok(a.patch("/api/admin/accounts/" + uid, json={"groups": []}))
    assert a.get("/api/admin/health?by=currency").status_code == 422
    for by, keys in (
        ("account", {uid}),
        ("group", {gid, "all"}),
        ("connection", {conn}),
        ("model", {model}),
        ("day", {datetime.fromtimestamp(stamp / 1000, UTC).date().isoformat()}),
    ):
        data = ok(a.get("/api/admin/health?hours=1&by=" + by))
        assert data["groupedBy"] == by
        assert marker not in json.dumps(data)
        assert {entry["key"] for entry in data["totals"]} == keys
        for key in keys:
            rows = {r["currency"]: r for r in data["totals"] if r["key"] == key}
            assert rows["USD"]["cost"] == 2.5
            assert rows[None]["cost"] is None and rows[None]["unpriced"] == 1
            r = rows["EUR"]
            assert (r["cost"], r["count"], r["unpriced"], r["measured"]) == (2.5, 2, 1, 1)
            assert r["input"] == 160 and r["measuredInput"] == r["estimatedInput"] == 80
            assert r["output"] == 40 and r["measuredOutput"] == r["estimatedOutput"] == 20
            assert r["images"] == 2 and r["minutes"] == 0.4 and r["toolSeconds"] == 4
        assert data["percentiles"]["queue"] == {
            "count": 2,
            "p50": 30,
            "p95": 110,
            "mean": 70,
            "max": 110,
            "limited": False,
        }
        slots = data["capacity"][0]
        assert (slots["id"], slots["limit"], slots["reserved"], slots["waiting"], slots["free"]) == (
            conn,
            4,
            3,
            1,
            1,
        )
        assert slots["oldestMs"] >= 7200000
    report = ok(a.post("/api/admin/diagnostics", json={"hours": 1}))
    assert report["capacity"] == {"limited": 1, "reserved": 3}
    assert sum(r["count"] for r in report["totals"]) == 4
    for value in (
        uid,
        gid,
        marker,
        thread,
        model,
        conn,
        "Werkstatt",
        "127.0.0.1",
        "Testgruppe",
        "Private Diagnoseprobe",
    ):
        assert value not in json.dumps(report)
    with db(True) as c:
        c.set("allowInternal", False)
    assert ok(a.get("/api/admin/health"))["capacity"][0]["free"] == 0


def test_manual_worker_transitions_and_unavailable_metrics(monkeypatch):
    a = start()
    responses = iter(("offline", "offline", "ok"))

    def probe():
        status = next(responses)
        return {
            "at": now(),
            "workers": {
                "office": {"state": status, "ms": 10 if status == "ok" else None},
                "code": {"state": "absent", "ms": None},
            },
        }

    def denied(*args):
        raise OSError("Unpublished path")

    monkeypatch.setattr(monitor, "probes", probe)
    monkeypatch.setattr(ops.shutil, "disk_usage", denied)
    partial = ok(a.get("/api/admin/backups"))
    assert partial["free"] is None and partial["size"] > 0
    monkeypatch.setattr(ops, "database_size", denied)
    backups = ok(a.get("/api/admin/backups"))
    assert backups["free"] is None and backups["size"] is None and "verify" in backups["last"]
    assert "Unpublished path" not in json.dumps(backups)
    first = ok(a.post("/api/admin/workers"))["workers"]
    second = ok(a.post("/api/admin/workers"))["workers"]
    assert second["office"]["since"] == first["office"]["at"]
    third = ok(a.post("/api/admin/workers"))["workers"]
    assert third["office"]["since"] == third["office"]["at"]
    state = ok(a.get("/api/admin/health"))
    assert state["free"] is None and state["disk"] is None and state["bytes"] is None
    assert state["workers"] == third
    assert [row["result"] for row in state["audit"] if row["action"] == "worker.office"] == [
        "ok",
        "offline",
    ]
    assert [row["result"] for row in state["audit"] if row["action"] == "worker.code"] == ["absent"]


def test_wait_samples_bound_rare_peaks_and_restart(monkeypatch):
    clock = [100]
    monkeypatch.setattr(ops_metrics, "monotonic_ns", lambda: clock[0] * 1000000)
    monkeypatch.setattr(ops_metrics, "time_ns", lambda: clock[0] * 1000000)
    samples = ops_metrics.OutboundTiming(2)
    for delay in (70, 20, 90):
        token = samples.begin()
        clock[0] += delay
        assert samples.report(0)["oldestMs"] == delay
        samples.finish_wait(token, "acquired")
        assert samples.report(0)["active"] == 1
        samples.release(token)
    snapshot = samples.report(0)
    assert snapshot["limited"] and snapshot["limit"] == 2
    assert snapshot["wait"] == {"count": 2, "p50": 20, "p95": 90, "mean": 55, "max": 90}
    assert samples.report(191)["wait"]["count"] == 1 and not samples.report(191)["limited"]
    assert not ops_metrics.OutboundTiming().report(0)["wait"]["count"]


def test_no_outbound_attempt_on_cancel_timeout_and_no_host_information(monkeypatch):
    sample = ops_metrics.OutboundTiming()
    monkeypatch.setattr(network, "outbound", sample)
    attempts = []

    async def refuse(*args):
        attempts.append(1)
        assert sample.report(0)["active"] == 1
        raise HTTPException(503, "synthetic")

    monkeypatch.setattr(network, "resolve", refuse)

    async def scenario():
        loop = asyncio.get_running_loop()
        lock = asyncio.Lock()
        network._queues[loop] = weakref.WeakValueDictionary({"synthetic.invalid": lock})

        async def run(wait):
            async with network.outbound_client({"queue": wait}, "", "https://synthetic.invalid/v1"):
                pytest.fail("No network client should be created")

        async with lock:
            with pytest.raises(HTTPException) as timeout:
                await run(0.002)
            assert timeout.value.status_code == 504
            pending = asyncio.create_task(run(10))
            await asyncio.sleep(0)
            assert sample.report(0)["waiting"] == 1
            pending.cancel()
            with pytest.raises(asyncio.CancelledError):
                await pending
            assert not attempts
        with pytest.raises(HTTPException) as offline:
            await run(10)
        assert offline.value.status_code == 503 and len(attempts) == 1
        assert not lock.locked()
        result = sample.report(0)
        assert result["active"] == result["waiting"] == 0
        assert result["timeouts"] == result["cancelled"] == result["wait"]["count"] == 1
        assert "synthetic" not in json.dumps(result)

    asyncio.run(scenario())
