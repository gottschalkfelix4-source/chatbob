import time

from server.db import db, migrate, now
from server.policy import principal
from server.quotas import consumption, record, reserve, storage_bytes

from .helpers import account, ok, provider, start
from .test_chat import finish, question
from .test_chat import stream as stream  # noqa: PLC0414 - re-export the shared pytest fixture


def test_nested_storage_is_aggregated_and_members_count_once():
    with start() as a:
        team = ok(a.post("/api/admin/groups", json={"name": "Gesamt", "limits": {"storageMB": 0.001}}))[
            "id"
        ]
        sub = ok(a.post("/api/admin/groups", json={"name": "Teil", "parents": [team]}))["id"]
        lena, b = account(a, "Lena", [sub, team])
        maxid, d = account(a, "Max", [sub])
        file = {"file": ("Budget.txt", b"x" * 800)}
        ok(b.post("/api/files", files=file))
        with db() as c:
            assert storage_bytes(c, {"owner": lena}) == 800
            assert storage_bytes(c, {"owner": maxid}) == 0
            assert storage_bytes(c, {"gid": team}) == 800
            assert storage_bytes(c, {"gid": sub}) == 800
            assert storage_bytes(c, {"gid": "all"}) == 800
        assert d.post("/api/files", files=file).status_code == 413
        ok(a.patch("/api/admin/accounts/" + maxid, json={"groups": []}))
        ok(d.post("/api/files", files=file))
        with db() as c:
            assert consumption(c, {"gid": team}, {"storageMB": 1})["total"]["storageMB"] == 800 / 1048576
            assert storage_bytes(c, {"gid": "all"}) == 1600


def test_T09_concurrency_across_members_and_unknown_prices(stream):
    with start() as a:
        limits = {"concurrent": 1, "cost": 2, "messages": 3, "periodHours": 1, "warn": 25}
        gid = ok(a.post("/api/admin/groups", json={"name": "Budget", "limits": limits}))["id"]
        uid, b = account(a, "Lena", [gid])
        _, d = account(a, "Max", [gid])
        co, m = provider(a, "http://127.0.0.1:18581", groups=[gid], manual={"priceIn": 10, "priceOut": 20})
        _, unknown = provider(a, "http://127.0.0.1:18582", groups=[gid])
        assert d.post("/api/plan", json=question(unknown)).status_code == 429
        with b:
            job = ok(b.post("/api/send", json=question(m, "langsam")))
            time.sleep(0.07)
            with db() as c:
                for s in [{"owner": uid}, {"gid": gid}, {"model": m}, {"connection": co}]:
                    data = consumption(c, s, limits)
                    assert data["since"] <= now() < data["until"]
                    assert data["reserved"]["concurrent"] == 1 and data["total"]["cost"] > 0
                    assert data["until"] - data["since"] == 3600000
            assert d.post("/api/send", json=question(m)).status_code == 429
            finished = finish(b, job)[0]
            assert finished["meta"]["usage"]["input"] == 60
            assert finished["meta"]["usage"]["output"] == 2
            with db() as c:
                data = consumption(c, {"gid": gid}, limits)
                assert data["reserved"] == {}
                assert data["used"]["output"] == 2 and data["used"]["messages"] == 1
            plan = ok(d.post("/api/plan", json=question(m)))
            assert any(row["key"] == "messages" for row in plan["targets"][0]["warnings"])


def test_temporary_reservation_claims_one_slot_and_restart_releases_it():
    with start() as a:
        uid, b = account(a, "Max")
        _, m = provider(a, "http://127.0.0.1:18582", users=[uid])
        ok(a.patch("/api/admin/accounts/" + uid, json={"limits": {"concurrent": 1}}))
        with db(True) as c:
            counters, _ = reserve(c, principal(c, uid), {"minutes": 0.25, "cost": 0})
            record(
                c,
                "sample",
                {"owner": uid, "model": "audio", "reservation": {**counters, "_held": True}},
                False,
                0,
                None,
            )
            assert consumption(c, {"owner": uid}, {})["reserved"]["concurrent"] == 1
        assert b.post("/api/plan", json=question(m)).status_code == 429
        migrate()
        with db() as c:
            data = consumption(c, {"owner": uid}, {})
            assert not data["reserved"] and data["used"]["minutes"] == 0.25
        assert ok(b.post("/api/plan", json=question(m)))["targets"]
