"""Measured operations and quota views on isolated data only."""

from uuid import uuid4

from server import monitor
from server.chat import message
from server.db import db, encode, ident, now
from server.policy import grant, make, principal, resource

from .helpers import account, client, ok, provider, start
from .test_accounts import apply, plan
from .test_documents import get, upload


def job(c, uid, model, chat, status, stamp, counters, **extra):
    metadata = {"origin": {"currency": extra.pop("currency", "EUR")}, **extra}
    jid = message(
        c, chat, None, "assistant", principal(c, uid), "Private Diagnoseprobe", model, metadata, status
    )
    c.run(
        "INSERT INTO jobs VALUES(?,?,?,?,?,?,?,?,?,?)",
        jid,
        uid,
        "session",
        ident(),
        model,
        status,
        stamp - 400,
        stamp,
        encode(counters),
        "[]",
    )
    if status not in monitor.ACTIVE:
        c.run(
            "INSERT INTO usage VALUES(?,?,?,?,?,?,?,?)",
            jid,
            uid,
            model,
            stamp,
            encode(counters),
            int(status == "done"),
            400,
            120,
        )
    return jid


def test_reporting_windows_real_job_counters_and_hidden_provider_names(monkeypatch, tmp_path):
    a = start()
    uid, b = account(a)
    for endpoint in ("admin/health", "admin/consumption/account/" + uid, "admin/consumption/group/all"):
        assert client().get("/api/" + endpoint).status_code == 401
        assert b.get("/api/" + endpoint).status_code == 403
    assert b.post("/api/admin/workers").status_code == 403
    monkeypatch.setattr(
        monitor, "worker_paths", lambda: {"office": tmp_path / "offline", "code": tmp_path / "absent"}
    )
    status = ok(a.post("/api/admin/workers"))
    assert all(x["state"] == "absent" for x in status["workers"].values())
    marker = "synthetic-" + uuid4().hex
    conn, model = provider(a, "http://127.0.0.1:18581", key=marker)
    assert a.get("/api/admin/health?hours=17").status_code == 422
    assert a.get("/api/admin/health?code=not-a-code").status_code == 422
    assert ok(a.get("/api/admin/health"))["activity"]["errorRate"] is None
    stamp = now()
    with db(True) as c:
        user = principal(c, uid)
        hidden = make(c, user, "connection", marker, {"personal": True, "active": True})
        cfg = {"personal": True, "active": True, "connection": hidden["id"]}
        private = make(c, user, "model", marker, cfg)
        chat = make(c, user, "chat", marker)["id"]
        c.set("services", {"tts": {"connection": conn, "model": marker}})
        tests = {
            "models": {"ok": True, "at": stamp - 10000, "ms": 2},
            "chat": {"ok": False, "at": stamp, "ms": 600, "error": marker},
        }
        c.run("UPDATE resources SET meta=json_set(meta,'$.tests',json(?)) WHERE id=?", encode(tests), conn)
        c.audit(uid, "job.error", ident(), "TimeoutError", "abcdef012345")
        c.audit(uid, "job.error", marker, marker, marker)
        counters = {"messages": 1, "input": 800, "output": 200, "cost": 2.5, "private": marker}
        job(c, uid, model, chat, "done", stamp - 2_000, counters, queueMs=30, providerFirstMs=90)
        job(c, uid, model, chat, "failed", stamp - 5_000, {"cost": None}, queueMs=50)
        job(
            c,
            uid,
            model,
            chat,
            "done",
            stamp - 7200000,
            counters,
            currency="USD",
            queueMs=20,
            providerFirstMs=100,
        )
        job(c, uid, private["id"], chat, "waiting", stamp - 7200000, counters)
        job(c, uid, private["id"], chat, "running", stamp - 7200000, counters)
        job(c, uid, private["id"], chat, "done", stamp - 7200000, counters)
    result = ok(a.get("/api/admin/health?hours=1"))
    assert result["at"] - result["since"] == 3600000
    assert result["activity"] == dict_from_activity()
    assert result["timing"]["queue"] == {"count": 2, "max": 50, "mean": 40}
    assert result["timing"]["providerFirst"] == {"count": 1, "max": 90, "mean": 90}
    assert result["connections"] == [
        {
            "id": conn,
            "status": "configured",
            "profiles": 1,
            "probe": {"action": "chat", "ok": False, "at": stamp, "ms": 600},
            "lastFirst": {"at": stamp - 2000, "ms": 90},
        }
    ]
    assert result["components"]["services"]["tts"] == {"connection": conn, "status": "configured"}
    assert result["components"]["services"]["embedding"] is None
    assert 0 < result["free"] <= result["disk"] and result["bytes"] > 0
    assert result["process"]["cpuSeconds"] >= 0
    assert result["totals"][0]["unpriced"] == 1 and result["totals"][0]["cost"] == 2.5
    assert result["totals"][0]["measured"] == 1
    assert len(result["jobs"]) == 4
    whole = a.get("/api/admin/health?hours=24")
    assert len(ok(whole)["totals"]) == 3
    assert all(
        s not in whole.text
        for s in ("Private Diagnoseprobe", marker, hidden["id"], private["id"], "http://", "example.test")
    )
    filtered = ok(a.get("/api/admin/health?code=ABCDEF012345"))["audit"]
    assert len(filtered) == 1 and filtered[0]["result"] == "TimeoutError"
    ok(a.patch("/api/admin/settings", json={"allowInternal": False}))
    assert ok(a.get("/api/admin/health"))["connections"][0]["status"] == "blocked"


def dict_from_activity():
    return {
        "counts": {"running": 1, "waiting": 1, "failed": 1, "done": 1},
        "waiting": 1,
        "running": 1,
        "finished": 2,
        "errors": 1,
        "errorRate": 0.5,
        "actions": 0,
        "deliveries": 0,
    }


def test_quota_view_inherits_fixed_windows_counts_reservations_and_group_storage():
    a = start()
    parent = ok(
        a.post(
            "/api/admin/groups",
            json={
                "name": "Technik",
                "limits": {"storageMB": 1, "messages": 15, "periodHours": 6, "warn": 65, "concurrent": 3},
            },
        )
    )
    child = ok(a.post("/api/admin/groups", json={"name": "Prüfung", "parents": [parent["id"]]}))
    uid, b = account(a, groups=[child["id"]])
    other, second = account(a, name="Ida", groups=[parent["id"]])
    ok(a.patch("/api/admin/accounts/" + uid, json={"limits": {"messages": 10, "periodHours": 2}}))
    first = upload(b, "Kosten.xlsx")
    more = upload(second, "Bericht.docx")
    size = len(get(b, first))
    total = size + len(get(second, more))
    model = ident()
    with db(True) as c:
        chat = make(c, principal(c, uid), "chat", "Privat")
        job(
            c,
            uid,
            model,
            chat["id"],
            "done",
            now(),
            {"messages": 4, "groups": [parent["id"]], "cost": None},
        )
        job(c, uid, model, chat["id"], "running", now(), {"messages": 1, "groups": [parent["id"]]})
        job(c, other, model, chat["id"], "done", now(), {"messages": 3, "groups": [parent["id"]]})
    response = ok(a.get("/api/admin/consumption/account/" + uid))
    direct, group = response["scopes"]
    assert direct["used"]["messages"] == 4 and direct["used"]["unknownCost"] == 1
    assert direct["reserved"]["messages"] == 1 and direct["total"]["concurrent"] == 1
    assert direct["until"] - direct["since"] == 7200000
    assert direct["used"]["storageMB"] * 1048576 == size
    assert group["inherited"] and group["id"] == parent["id"] and group["warning"] == 65
    assert group["total"]["messages"] == 8 and group["used"]["storageMB"] * 1048576 == total
    assert group["until"] - group["since"] == 21600000
    active = ok(a.get("/api/admin/consumption/group/" + parent["id"]))["scopes"][0]
    assert not active["inherited"] and active["total"] == group["total"]
    assert a.get("/api/admin/consumption/group/unknown").status_code == 404


def test_group_storage_limit_applies_to_owner_transfer_only_for_net_changes():
    a = start()
    parent = ok(a.post("/api/admin/groups", json={"name": "Technik"}))
    source, original = account(a)
    receiver, recipient = account(a, name="Ben", groups=[parent["id"]])
    _uid, member = account(a, name="Ida", groups=[parent["id"]])
    first = upload(original, "Kosten.xlsx")
    second = upload(member, "Bericht.docx")
    with db(True) as c:
        grant(c, resource(c, first["id"]), "group", parent["id"], ["edit", "download"])
    combined = (len(get(original, first)) + len(get(member, second))) / 1048576
    ok(a.post("/api/admin/groups", json={**parent, "limits": {"storageMB": combined - 1 / 1048576}}))
    assert "quota" in plan(a, source, "transfer", receiver)["blocked"]
    ok(a.patch("/api/admin/accounts/" + source, json={"groups": [parent["id"]]}))
    ready = plan(a, source, "transfer", receiver)
    assert not ready["blocked"]
    ok(apply(a, source, ready))
    assert get(recipient, first)
