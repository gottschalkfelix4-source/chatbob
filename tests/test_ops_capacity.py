"""T09 and §14.4. No model or external endpoint is used."""

import asyncio
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, HTTPServer
from threading import Thread

import pytest
from fastapi import HTTPException

from server import chat, monitor, network, ops_metrics, quotas
from server.db import db, decode, encode, now
from server.policy import make, principal

from .helpers import account, ok, provider, start
from .test_chat import question
from .test_ops_monitor import job

LOCAL = "http://127.0.0.1:18446/isolated"


async def pending(*args):
    """Leave a reservation for deterministic state transitions without opening a socket."""


@pytest.mark.parametrize("scope", ["account", "group", "connection"])
def test_t09_comparison_preview_checks_cumulative_slots_before_any_write(scope):
    with start() as a:
        cap = {"concurrent": 1, "periodHours": 1}
        group = ok(
            a.post(
                "/api/admin/groups", json={"name": "Ein Platz", "limits": cap if scope == "group" else {}}
            )
        )["id"]
        uid, b = account(a, groups=[group])
        with b:
            conn, model = provider(a, LOCAL, groups=[group], limits=cap if scope == "connection" else {})
            other = ok(
                a.put(
                    "/api/models/new",
                    json={
                        "name": "Zweites Modell",
                        "exact": "other",
                        "connection": conn,
                        "allowedGroups": [group],
                    },
                )
            )["id"]
            if scope == "account":
                ok(a.patch("/api/admin/accounts/" + uid, json={"limits": cap}))
            for mid in (model, other):
                target = ok(b.post("/api/plan", json=question(mid)))["targets"][0]
                assert target["warnings"][0]["key"] == "concurrent"
            both = question(model, models=[model, other])
            for endpoint in ("plan", "send"):
                response = b.post("/api/" + endpoint, json=both)
                assert response.status_code == 429
                assert response.headers["X-Chatbob-Limit"] == "concurrent"
                assert "X-Chatbob-Limit-Until" not in response.headers
            with db() as c:
                for table in ("messages", "jobs", "usage"):
                    assert not c.one("SELECT 1 FROM " + table)


def test_t09_comparison_cost_and_warnings_include_all_planned_targets():
    with start() as a:
        uid, b = account(a)
        with b:
            conn, model = provider(
                a, LOCAL, users=[uid], manual={"priceIn": 0, "priceOut": 1000, "output": 1024}
            )
            other = ok(
                a.put(
                    "/api/models/new",
                    json={
                        "name": "Nummer zwei",
                        "exact": "other",
                        "connection": conn,
                        "allowedUsers": [uid],
                        "priceIn": 0,
                        "priceOut": 1000,
                    },
                )
            )["id"]
            limits = {"messages": 2, "cost": 0.4, "periodHours": 3, "warn": 80}
            ok(a.patch("/api/admin/accounts/" + uid, json={"limits": limits}))
            both = question(model, models=[model, other])
            plan = ok(b.post("/api/plan", json={**both, "output": 200}))
            one, two = plan["targets"]
            assert not one["warnings"] and {w["key"] for w in two["warnings"]} == {"messages", "cost"}
            end = two["warnings"][0]["until"]
            assert now() < end and end % (3 * 3600000) == 0
            refused = b.post("/api/plan", json={**both, "output": 201})
            assert refused.status_code == 429 and refused.headers["X-Chatbob-Limit"] == "cost"
            assert int(refused.headers["X-Chatbob-Limit-Until"]) == end
            ok(a.patch("/api/admin/accounts/" + uid, json={"limits": {"output": 1}}))
            assert b.post("/api/plan", json=both).headers["X-Chatbob-Limit"] == "output"


@pytest.mark.parametrize("first,second", [(10, 1000), (10, None), (None, 10)])
def test_t09_price_changed_during_generation_does_not_reprice_or_double_book(monkeypatch, first, second):
    monkeypatch.setattr(chat, "generate", pending)
    with start() as a:
        user = ok(a.get("/api/boot"))["user"]["id"]
        co, mid = provider(a, LOCAL, manual={"priceIn": first, "priceOut": first, "currency": "EUR"})
        work = ok(a.post("/api/send", json=question(mid)))
        jid = work["answers"][0]
        chat.write_part(jid, "Zwischenstand")
        limits = {"concurrent": 1}
        with db() as c:
            assert quotas.consumption(c, {"owner": user}, limits)["reserved"]["concurrent"] == 1
        ok(
            a.put(
                "/api/models/" + mid,
                json={
                    "connection": co,
                    "name": "Neuer Preis",
                    "exact": "team/chat-35b",
                    "priceIn": second,
                    "priceOut": second,
                    "currency": "USD",
                    "expectedRev": 1,
                },
            )
        )
        chat.finalize(
            jid, "done", "Nach Preisänderung", usage={"prompt_tokens": 50, "completion_tokens": 8}
        )
        chat.finalize(jid, "failed", "Wiederholung", usage={"prompt_tokens": 5000, "completion_tokens": 9})
        with db() as c:
            rows = c.all("SELECT * FROM usage WHERE id=?", jid)
            assert len(rows) == 1 and rows[0]["measured"]
            data = decode(rows[0]["counters"])
            assert "_tariff" not in data and data["_currency"] == "EUR"
            assert data["cost"] == (None if first is None else 58 * first / 1e6)
            assert data["messages"] == 1
            reply = c.one("SELECT * FROM messages WHERE id=?", jid)
            assert reply["state"] == "interrupted" and reply["text"] == "Zwischenstand"
            assert "_tariff" not in reply["meta"] and "_currency" not in reply["meta"]
            stats = quotas.consumption(c, {"owner": user}, limits)
            assert stats["reserved"] == {} and stats["used"]["output"] == 8
        data = ok(a.get("/api/admin/health?by=model"))
        assert data["usage"][0]["currency"] == "EUR" and "priceIn" not in encode(data["usage"])
        # A later removal of the chat must not lose the charged currency.
        with db(True) as c:
            c.run("DELETE FROM resources WHERE id=?", work["chat"])
        assert ok(a.get("/api/admin/health?by=model"))["usage"][0]["currency"] == "EUR"


def test_fixed_windows_retain_all_active_holds_and_release_when_finished(monkeypatch):
    stamp = 1893456000000
    limits = {"periodHours": 1, "messages": 3, "concurrent": 3}
    with start() as a:
        uid = ok(a.get("/api/boot"))["user"]["id"]
        conn, mid = provider(a, LOCAL)
        with db(True) as c:
            p = principal(c, uid)
            cid = make(c, p, "chat", "Zeitfenster")["id"]
            group = {"groups": ["all"], "connection": conn}
            for offset in (-1, 0, 3599999, 3600000):
                job(c, uid, mid, cid, "done", stamp + offset, {"messages": 1, "cost": 0.1, **group})
            ongoing = job(c, uid, mid, cid, "running", stamp - 4000, {"messages": 1, "cost": 0.2, **group})
            held = {"minutes": 0.5, "cost": 0, "_held": True, **group}
            c.run(
                "INSERT INTO usage VALUES(?,?,?,?,?,?,?,?)",
                "hold",
                uid,
                mid,
                stamp - 8000,
                encode(held),
                0,
                0,
                None,
            )
            monkeypatch.setattr(quotas, "now", lambda: stamp + 3599999)
            for selector in ({"owner": uid}, {"gid": "all"}, {"model": mid}, {"connection": conn}):
                data = quotas.consumption(c, selector, limits)
                assert data["since"] == stamp and data["until"] == stamp + 3600000
                assert data["used"]["messages"] == 2
                assert data["reserved"]["concurrent"] == 2 and data["reserved"]["messages"] == 1
                assert data["reserved"]["minutes"] == 0.5
                assert data["total"]["cost"] == pytest.approx(0.4)
            monkeypatch.setattr(quotas, "now", lambda: stamp + 3600000)
            after = quotas.consumption(c, {"owner": uid}, limits)
            assert after["used"]["messages"] == 1 and after["reserved"]["concurrent"] == 2
            c.run("UPDATE jobs SET state='interrupted' WHERE id=?", ongoing)
            c.run("UPDATE usage SET counters=json_remove(counters,'$._held') WHERE id='hold'")
            done = quotas.consumption(c, {"owner": uid}, limits)
            assert done["reserved"] == {} and done["total"]["messages"] == 1


def test_t09_partial_or_negative_usage_cannot_create_credit_and_queue_failure_releases_slot(monkeypatch):
    monkeypatch.setattr(chat, "generate", pending)
    with start() as a:
        uid = ok(a.get("/api/boot"))["user"]["id"]
        _, mid = provider(a, LOCAL, manual={"priceIn": 10, "priceOut": 20, "limits": {"concurrent": 1}})
        route = "/api/send"
        queued = ok(a.post(route, json=question(mid)))["answers"][0]
        assert a.post(route, json=question(mid)).status_code == 429
        chat.finalize(queued, "failed", failure="Warteschlange")
        with db() as c:
            data = quotas.consumption(c, {"owner": uid}, {})
            assert not data["reserved"] and not any(data["used"].values())
        for reported in (
            {"prompt_tokens": -1, "completion_tokens": 9},
            {"prompt_tokens": 50},
            {"prompt_tokens": 1, "completion_tokens": True},
        ):
            jid = ok(a.post(route, json=question(mid)))["answers"][0]
            chat.write_part(jid, "Ein Teil")
            chat.finalize(jid, "interrupted", usage=reported)
            with db() as c:
                row = c.one("SELECT * FROM usage WHERE id=?", jid)
                values = decode(row["counters"])
                assert (
                    not row["measured"]
                    and values["input"] > 0
                    and values["output"] > 0
                    and values["cost"] > 0
                )
                assert not quotas.consumption(c, {"owner": uid}, {})["reserved"]


@contextmanager
def local_fifo():
    hits = []

    class Endpoint(BaseHTTPRequestHandler):
        def do_GET(self):
            hits.append(self.path)
            self.send_response(200)
            self.send_header("Content-Length", "2")
            self.end_headers()
            self.wfile.write(b"ok")

        def log_message(self, *args):
            pass

    class TestServer(HTTPServer):
        allow_reuse_address = True

    with TestServer(("127.0.0.1", 18446), Endpoint) as httpd:
        worker = Thread(target=httpd.serve_forever, daemon=True)
        worker.start()
        try:
            yield hits
        finally:
            httpd.shutdown()
            worker.join(5)


def test_t09_fifo_before_network_timeout_cancellation_and_order_across_profiles(monkeypatch):
    sample = ops_metrics.OutboundTiming()
    monkeypatch.setattr(network, "outbound", sample)
    monkeypatch.setattr(monitor, "outbound", sample)
    cfg = {"url": LOCAL, "internal": True, "ips": ["127.0.0.1"], "queue": 4}

    async def sequence(hits):
        order = []

        async def submit(label, wait=4):
            async with network.request({**cfg, "queue": wait}, "", LOCAL + "/" + label, "GET") as response:
                order.append(label)
                assert await response.read() == b"ok"

        async with network.request(cfg, "", LOCAL + "/start", "GET") as first:
            assert await first.read() == b"ok"
            before = asyncio.create_task(submit("next"))
            removed = asyncio.create_task(submit("abort"))
            after = asyncio.create_task(submit("last"))
            await asyncio.sleep(0)
            assert sample.report(0)["waiting"] == 3
            removed.cancel()
            with pytest.raises(asyncio.CancelledError):
                await removed
            with pytest.raises(HTTPException) as timeout:
                await submit("deadline", 0.02)
            assert timeout.value.status_code == 504
            assert hits == ["/isolated/start"]
            assert sample.report(0)["waiting"] == 2 and sample.report(0)["active"] == 1
        await asyncio.gather(before, after)
        assert hits == ["/isolated/start", "/isolated/next", "/isolated/last"] and order == ["next", "last"]

    with local_fifo() as hits:
        asyncio.run(sequence(hits))
    with start() as a:
        data = ok(a.get("/api/admin/health"))["outbound"]
        assert data["active"] == data["waiting"] == 0 and data["wait"]["count"] == 3
        assert data["cancelled"] == data["timeouts"] == 1 and data["wait"]["p95"] >= 10
        assert "127.0.0.1" not in encode(data) and "isolated" not in encode(data)


def test_process_sample_peak_and_missing_measurements(monkeypatch):
    sample = monitor.ProcessSample(1, 2)
    assert sample.update(1.02, 2.01) == (None, None)
    assert sample.update(3, 5) == (150, 2)
    assert sample.update(2.4, 4.9) == (150, 2)
    assert sample.update(7, 5.6) == (15, 4)
    monkeypatch.setattr(monitor, "PROCESS", sample)
    with start() as a:
        data = ok(a.get("/api/admin/health"))
        process = data["process"]
        assert data["disk"] >= data["free"] > 0 and data["bytes"] > 0
        assert process["cpuSeconds"] >= 0 and process["aliveSeconds"] >= 0
        if process["rss"] is not None:
            assert process["rss"] > 0
        if process["rssPeak"] is not None:
            assert process["rssPeak"] >= process["rss"]


def test_t09_decimal_cap_last_exact_token_and_zero_cost_after_tightening(monkeypatch):
    monkeypatch.setattr(chat, "generate", pending)
    with start() as a:
        uid, b = account(a)
        with b:
            conn, model = provider(
                a,
                LOCAL,
                users=[uid],
                manual={"priceIn": 0, "priceOut": 1000, "output": 500, "currency": "EUR"},
            )
            free = ok(
                a.put(
                    "/api/models/new",
                    json={
                        "name": "Kostenlos",
                        "exact": "free",
                        "connection": conn,
                        "allowedUsers": [uid],
                        "priceIn": 0,
                        "priceOut": 0,
                        "currency": "CHF",
                    },
                )
            )["id"]
            settings = "/api/admin/accounts/" + uid
            ok(a.patch(settings, json={"limits": {"cost": 0.3}}))
            first = ok(b.post("/api/send", json=question(model, output=100)))["answers"][0]
            auto = ok(b.post("/api/plan", json=question(model)))["targets"][0]
            assert auto["settings"]["max_tokens"] == 200 and auto["budget"]["cost"] == 0.2
            q = question(model, output=200)
            assert b.post("/api/plan", json=q).status_code == 200
            assert b.post("/api/plan", json=question(model, output=201)).status_code == 429
            next_id = ok(b.post("/api/send", json=q))["answers"][0]
            for jid, n in ((first, 100), (next_id, 200)):
                chat.finalize(jid, "done", "Gemessen", usage={"prompt_tokens": 70, "completion_tokens": n})
            assert b.post("/api/plan", json=question(model)).status_code == 429
            usage = ok(a.get("/api/admin/consumption/account/" + uid))["scopes"][0]
            assert usage["total"]["cost"] == 0.3
            assert usage["currencies"] == [{"currency": "EUR", "used": 0.3, "measured": 0.3}]
            ok(a.patch(settings, json={"limits": {"cost": 0}}))
            assert ok(b.post("/api/plan", json=question(free)))["targets"][0]["budget"]["cost"] == 0


def test_t09_currency_bound_only_by_current_paid_shared_scope(monkeypatch):
    monkeypatch.setattr(chat, "generate", pending)
    with start() as a:
        gid = ok(a.post("/api/admin/groups", json={"name": "Gemeinsam", "limits": {"cost": 2}}))["id"]
        uid, b = account(a, "B", groups=[gid])
        _, other = account(a, "C", groups=[gid])
        with b, other:
            conn, eur = provider(
                a, LOCAL, groups=[gid], manual={"priceIn": 0, "priceOut": 10, "currency": "EUR"}
            )

            def model(unit, price=10):
                return ok(
                    a.put(
                        "/api/models/new",
                        json={
                            "connection": conn,
                            "name": unit,
                            "exact": unit.lower(),
                            "allowedGroups": [gid],
                            "priceIn": 0,
                            "priceOut": price,
                            "currency": unit,
                            "limits": {"cost": 2},
                        },
                    )
                )["id"]

            usd = model("USD")
            free = model("CHF", 0)
            for explicit in (None, 64):
                mixed = question(eur, models=[eur, usd], output=explicit)
                result = b.post("/api/plan", json=mixed)
                assert result.status_code == 429 and result.headers["X-Chatbob-Limit"] == "mixedCurrency"
                assert b.post("/api/send", json=mixed).status_code == 429
            assert ok(b.post("/api/plan", json=question(usd, models=[usd, free])))["targets"]
            # The first hold belongs to every current group member until settled.
            waiting = ok(b.post("/api/send", json=question(eur)))["answers"][0]
            blocked = other.post("/api/plan", json=question(usd))
            assert blocked.status_code == 429
            assert blocked.headers["X-Chatbob-Limit"] == "mixedCurrency"
            assert blocked.headers["X-Chatbob-Limit-Currency"] == "EUR"
            assert other.post("/api/plan", json=question(free)).status_code == 200
            chat.finalize(waiting, "failed", failure="Vor Versand abgebrochen")
            assert other.post("/api/plan", json=question(usd)).status_code == 200

            active = ok(other.post("/api/send", json=question(usd)))["answers"][0]
            chat.finalize(active, "done", "Gemessen", usage={"prompt_tokens": 1, "completion_tokens": 20})
            assert b.post("/api/plan", json=question(eur)).status_code == 429
            assert b.post("/api/plan", json=question(usd)).status_code == 200
            ok(a.post("/api/admin/groups", json={"id": gid, "name": "Gemeinsam", "limits": {}}))
            assert b.post("/api/plan", json=question(eur, models=[eur, usd])).status_code == 200
            booked = ok(b.post("/api/send", json=question(eur)))["answers"][0]
            with db() as c:
                group = quotas.consumption(c, {"gid": gid}, {})
                assert "cost" not in group["total"]
                assert [v["currency"] for v in group["currencies"]] == ["EUR", "USD"]
                assert group["currencies"][0]["reserved"] > 0
                assert group["currencies"][1]["measured"] == 0.0002
                assert quotas.consumption(c, {"owner": uid}, {})["currencies"][0]["currency"] == "EUR"
            chat.finalize(booked, "done", "Geschätzt", usage={"prompt_tokens": 1, "completion_tokens": 5})
            health = ok(a.get("/api/connections/" + conn + "/capacity"))
            assert "cost" not in health["total"]
            assert [v["currency"] for v in health["currencies"]] == ["EUR", "USD"]


def test_t09_legacy_source_currency_and_old_unclassified_charge(monkeypatch):
    with start() as a:
        uid, b = account(a)
        with b:
            conn, eur = provider(a, LOCAL, users=[uid], manual={"priceIn": 1, "priceOut": 1})
            ok(a.patch("/api/admin/accounts/" + uid, json={"limits": {"cost": 1}}))
            with db(True) as c:
                who = principal(c, uid)
                cid = make(c, who, "chat", "Historisch")["id"]
                old = job(
                    c,
                    uid,
                    eur,
                    cid,
                    "done",
                    now(),
                    {"messages": 1, "cost": 0.3, "connection": conn},
                    currency="USD",
                )
                with pytest.raises(HTTPException) as prevented:
                    quotas.reserve(c, who, {"cost": 0.1}, currency="EUR")
                assert prevented.value.headers["X-Chatbob-Limit"] == "mixedCurrency"
                assert quotas.reserve(c, who, {"cost": 0.1}, currency="USD")[0]["_currency"] == "USD"
                c.run("UPDATE messages SET meta='{}' WHERE id=?", old)
            blocked = b.post("/api/plan", json=question(eur))
            assert blocked.status_code == 429 and blocked.headers["X-Chatbob-Limit"] == "unknownCurrency"
            monkeypatch.setattr(quotas, "now", lambda: now() + 86400000)
            assert b.post("/api/plan", json=question(eur)).status_code == 200
