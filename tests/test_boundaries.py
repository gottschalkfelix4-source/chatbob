"""End-to-end permission, fallback and error checks. All network traffic is loopback."""

import asyncio
import time
from io import BytesIO
from zipfile import ZipFile

from fastapi import HTTPException

from server.db import cleanup, db, folder, migrate, now
from server.network import request
from server.policy import grant, resource

from .gateway import gateway
from .helpers import PASS, account, ok, provider, start
from .test_chat import finish, question
from .test_chat import stream as stream  # noqa: PLC0414 - re-export the shared pytest fixture


def url(gw):
    return f"http://127.0.0.1:{gw.server_port}"


def chat(a, mid, text="2+3", **params):
    data = ok(a.post("/api/send", json=question(mid, text, **params)))
    return data, finish(a, data)[0]


def test_T02_identical_model_ids_two_protocols_no_listing_and_restart():
    with gateway(0.002) as first, gateway(0.002) as second, start() as a:
        co, m = provider(a, url(first) + "/v1", name="A")
        co2, m2 = provider(a, url(second) + "/private/v1", protocol="responses", name="B")
        probe = ok(a.post("/api/connections/" + co + "/probe", json={}))
        assert probe["models"][0]["id"] == "team/chat-35b"
        probe = ok(a.post("/api/connections/" + co2 + "/probe", json={}))
        assert not probe["ok"] and "403" in probe["error"]
        assert m != m2 and co != co2
        for model in (m, m2):
            assert chat(a, model)[1]["text"] == "5"
        assert first.calls == 1 and second.calls == 1
        migrate()
        assert {k["id"] for k in ok(a.get("/api/catalog"))["models"]} == {m, m2}
        ok(a.delete("/api/models/" + m))
        ok(a.delete("/api/connections/" + co))
        assert [x["id"] for x in ok(a.get("/api/catalog"))["models"]] == [m2]
        assert chat(a, m2)[1]["text"] == "5"
        assert first.calls == 1 and second.calls == 2


def test_T04_group_composition_and_removed_admin_does_not_keep_model_management():
    with gateway(0.001) as gw, start() as a:
        g1 = ok(a.post("/api/admin/groups", json={"name": "Sprachen", "rights": ["web"]}))["id"]
        g2 = ok(a.post("/api/admin/groups", json={"name": "Entwicklung", "rights": ["code", "personal"]}))[
            "id"
        ]
        uid, b = account(a, groups=[g1, g2])
        co, m = provider(a, url(gw), groups=[g1])
        _, m2 = provider(a, url(gw), name="B", users=[uid])
        assert set(ok(b.get("/api/boot"))["user"]["rights"]) >= {"code", "web"}
        assert {r["id"] for r in ok(b.get("/api/catalog"))["models"]} == {m, m2}
        ok(a.patch("/api/admin/accounts/" + uid, json={"groups": [g2]}))
        assert [r["id"] for r in ok(b.get("/api/catalog"))["models"]] == [m2]
        ok(a.patch("/api/admin/accounts/" + uid, json={"role": "admin"}))
        ok(b.post("/api/login", json={"email": "lena@example.test", "password": PASS}))
        managed, private = provider(b, url(gw), name="Restricted")
        ok(a.patch("/api/admin/accounts/" + uid, json={"role": "user"}))
        ok(b.post("/api/login", json={"email": "lena@example.test", "password": PASS}))
        assert not ok(b.get("/api/connections"))["items"]
        assert b.post("/api/send", json=question(private)).status_code == 404
        assert b.delete("/api/connections/" + managed).status_code == 403
        assert b.delete("/api/connections/" + co).status_code == 403
        assert gw.calls == 0


def test_T05_privacy_after_file_grant_withdrawal():
    with gateway(0.001) as gw, start() as a:
        uid, b = account(a)
        _, mid = provider(a, url(gw), users=[uid], manual={"context": 32768})
        f = ok(a.post("/api/files", files={"file": ("Vertraulich742.txt", "Konditionen Morgenstern274")}))
        fid = f["id"]
        with db(True) as cur:
            grant(cur, resource(cur, fid), "user", uid, ["use", "edit", "download"])
        with b:
            slot = "/api/drafts/home:new:base"
            ok(b.put(slot, json={"text": "Entwurf", "files": [{"id": fid}]}))
            verify = f"/api/files/{fid}/access?rev=1&actor={uid}"
            assert ok(b.get(verify))["id"] == fid
            assert b.get(f"/api/files/{fid}/access?rev=1&actor=stale").status_code == 409
            assert b.get(f"/api/files/{fid}/access?rev=2&actor={uid}").status_code == 404
            search = {"query": "Morgenstern274", "files": [{"id": fid}]}
            assert ok(b.post("/api/knowledge/query", json=search))
            data, response = chat(b, mid, "Wie lautet der Betrag?", files=[{"id": fid}])
            assert response["state"] == "done"
            with db(True) as cur:
                grant(cur, resource(cur, fid), "user", uid, [])
            assert ok(b.get(slot)) == {"text": "Entwurf", "files": []}
            assert b.get(verify).status_code == 404
            assert not ok(b.get("/api/search?q=Morgenstern274"))
            assert not ok(b.get("/api/search?q=Vertraulich742"))
            assert ok(b.get("/api/items?kind=file")) == {"count": 0, "items": []}
            for suffix in ("download", "view", "preview", "versions"):
                r = b.get("/api/files/" + fid + "/" + suffix)
                assert r.status_code == 404 and "Vertraulich742" not in r.text
            assert b.post("/api/knowledge/query", json=search).status_code == 404
            assert (
                b.post(
                    "/api/send", json=question(mid, chat=data["chat"], parent=response["id"])
                ).status_code
                == 404
            )
            transcript = ok(b.get("/api/chats/" + data["chat"]))
            assert all(x["state"] == "restricted" for x in transcript["messages"])
            assert "Vertraulich742" not in str(transcript)
            output = b.get("/api/profile/export")
            assert output.status_code == 200
            with ZipFile(BytesIO(output.content)) as archive:
                payload = b"".join(archive.read(k) for k in archive.namelist())
                assert b"Vertraulich742" not in payload and b"Morgenstern274" not in payload
        assert gw.calls == 1


def test_T17_consent_correction_undo_cleanup_and_exclusions(stream):
    with start() as a:
        _, mid = provider(a, "http://127.0.0.1:18581")
        ok(
            a.patch(
                "/api/profile",
                json={"memoryMode": "auto", "historySearch": True, "instructions": "Eigenes Profil"},
            )
        )
        src, msg = chat(a, mid, "Bitte antworte immer auf Deutsch.")
        pref = ok(a.get("/api/memory"))[0]
        assert pref["status"] == "automatic"
        first = ok(a.get("/api/chats/" + src["chat"]))["messages"][0]["meta"]
        assert first["memorySavedBase"] == pref["updated"] and first["memorySaved"] == pref["id"]
        _, later = chat(a, mid, "Studium")
        assert "Deutsch" in stream[-1][0]["content"] and later["state"] == "done"
        _, later = chat(a, mid, "Studium", noPersonal=True)
        assert "Deutsch" not in str(stream[-1]) and "Eigenes Profil" not in str(stream[-1])
        change, _ = chat(a, mid, "Bitte antworte immer auf Englisch.")
        offer = ok(a.get("/api/chats/" + change["chat"]))["messages"][0]
        assert offer["meta"]["memoryOffer"] == pref["id"]
        path = "/api/memory/" + pref["id"]
        changed = ok(
            a.put(
                path,
                json={
                    "base": pref["updated"],
                    "text": offer["text"],
                    "source": change["chat"],
                    "message": offer["id"],
                },
            )
        )
        assert a.delete(path + "?base=" + str(pref["updated"])).status_code == 409
        _, after = chat(a, mid, "Und weiter?", chat=src["chat"], parent=msg["id"])
        assert "Englisch" in str(stream[-1]) and "Deutsch" not in str(stream[-1])
        assert after["state"] == "done"
        ok(a.delete(path + "?base=" + str(changed["updated"])))
        assert not ok(a.get("/api/memory"))
        migrate()
        _, later = chat(a, mid, "Bitte antworte")
        assert "Deutsch" not in str(stream[-1]) and "Englisch" not in str(stream[-1])
        _, later = chat(a, mid, "Erkläre die Aufgabe", chat=change["chat"], parent=change["answers"][0])
        assert "Deutsch" not in str(stream[-1]) and "Englisch" not in str(stream[-1])
        chat(a, mid, "Bitte antworte kurz.", temporary=True)
        chat(a, mid, "Bitte antworte kurz.", noPersonal=True)
        chat(a, mid, 'Zitat: "Bitte antworte kurz."')
        chat(a, mid, "Bitte antworte kurz. Passwort: privat")
        assert not ok(a.get("/api/memory"))
        ok(a.patch("/api/profile", json={"memoryMode": "ask"}))
        ask, _ = chat(a, mid, "Bitte antworte kurz.")
        assert not ok(a.get("/api/memory"))
        qs = ok(a.get("/api/chats/" + ask["chat"]))["messages"][0]
        assert qs["meta"]["memoryOffer"] == "new"
        ok(a.post("/api/memory-offers/" + qs["id"] + "/dismiss"))
        assert (
            a.put(
                "/api/memory/new", json={"text": qs["text"], "message": qs["id"], "source": ask["chat"]}
            ).status_code
            == 409
        )
        ok(a.patch("/api/profile", json={"memoryMode": "auto"}))
        ask, _ = chat(a, mid, "Ich bevorzuge kurze Antworten.")
        with db(True) as cur:
            cur.run("UPDATE memories SET expires=?", now() - 1)
            cleanup(cur)
        assert not ok(a.get("/api/memory"))
        assert "memorySaved" not in str(ok(a.get("/api/chats/" + ask["chat"])))
        chat(a, mid, "Weiter", chat=ask["chat"], parent=ask["answers"][0])
        assert "kurze Antworten" not in str(stream[-1])


def test_invalid_preferences_leave_profile_valid():
    with start() as a:
        for bad in [
            {"params": "garbage"},
            {"zone": {}},
            {"name": None},
            {"favorites": [{}]},
            {"greet": 1},
            {"model": []},
            {"lang": "n/a"},
            {"threshold": 5000},
            {"historySearch": "yes"},
            {"role": "admin"},
        ]:
            assert a.patch("/api/profile", json=bad).status_code == 422
        assert not ok(a.get("/api/boot"))["user"]["prefs"]


def test_T18_temporary_expires_even_after_restart_and_excludes_all_durable_work():
    with gateway(0.001) as gw, start() as a:
        _, mid = provider(a, url(gw))
        f = ok(
            a.post(
                "/api/files", data={"temporary": "true"}, files={"file": ("Privat321.txt", b"JustForNow")}
            )
        )
        r, msg = chat(a, mid, "Verschwinde321", temporary=True, files=[{"id": f["id"]}])
        assert msg["state"] == "done"
        assert not ok(a.get("/api/search?q=321"))
        assert a.put("/api/drafts/home:" + r["chat"] + ":base", json={"text": "Entwurf"}).status_code == 404
        assert a.post("/api/items/" + r["chat"] + "/share", json={}).status_code == 403
        with db(True) as cur:
            cur.run("UPDATE resources SET expires=? WHERE id IN (?,?)", now() - 1, f["id"], r["chat"])
        migrate()
        assert a.get("/api/chats/" + r["chat"]).status_code == 404
        assert a.get("/api/files/" + f["id"] + "/view").status_code == 404
        with db() as cur:
            assert not cur.one("SELECT 1 FROM versions WHERE object=?", f["id"])
            assert not cur.one("SELECT 1 FROM messages WHERE chat=?", r["chat"])


def test_T21_local_files_project_helpers_and_reconfirmed_destinations(monkeypatch):
    from server import network

    attempts = []
    real = network.resolve

    async def resolve(path, internal=False):
        attempts.append(path)
        assert internal and path.startswith("http://127.0.0.1:")
        return await real(path, internal)

    monkeypatch.setattr(network, "resolve", resolve)
    with gateway(0.001) as gw, start() as a:
        co, m = provider(a, url(gw))
        with db(True) as c:
            c.run("UPDATE resources SET meta=json_set(meta,'$.forwarding',1) WHERE id=?", co)
        for k in ("embedding", "rerank", "tts", "stt"):
            ok(a.put("/api/services/" + k, json={"connection": co, "model": "service-" + k}))
        targets = ok(a.get("/api/catalog"))["services"]
        attempts.clear()
        pr = ok(a.post("/api/items", json={"kind": "project", "name": "Rentabilität", "local": True}))
        file = ok(
            a.post(
                "/api/files", data={"project": pr["id"]}, files={"file": ("Plan.txt", b"Computer im Buero")}
            )
        )
        assert ok(a.get("/api/files/" + file["id"] + "/view"))
        assert a.post("/api/plan", json=question(m, project=pr["id"])).status_code == 403
        assistant = ok(a.post("/api/items", json={"kind": "assistant", "name": "Test", "local": True}))
        assert a.post("/api/plan", json=question(m, assistant=assistant["id"])).status_code == 403
        lookup = {
            "files": [{"id": file["id"]}],
            "query": "Computer",
            "semantic": True,
            "rerank": True,
            "consent": True,
            "targets": targets,
        }
        assert a.post("/api/knowledge/query", json=lookup).status_code == 403
        assert (
            a.post(
                "/api/voice/tts",
                json={
                    "refs": [{"id": pr["id"], "kind": "project"}],
                    "text": "Hallo",
                    "model": "service-tts",
                    "connection": co,
                    "connectionRev": targets["tts"]["rev"],
                    "consent": True,
                },
            ).status_code
            == 403
        )
        other = ok(a.post("/api/files", files={"file": ("Andere.txt", b"Computer")}))
        lookup["files"] = [{"id": other["id"]}]
        assert a.post("/api/knowledge/query", json={**lookup, "targets": {}}).status_code == 409
        ok(a.put("/api/services/rerank", json={"connection": co, "model": "new-rerank"}))
        assert a.post("/api/knowledge/query", json=lookup).status_code == 409
        assert attempts == [], "Attempted network traffic before consent"
        lookup["targets"] = ok(a.get("/api/catalog"))["services"]
        result = ok(a.post("/api/knowledge/query", json=lookup))
        assert result[0]["text"] == "Computer"
        assert [u.rsplit("/", 1)[1] for u in attempts] == ["embeddings", "rerank"]


def test_T25_unauthorized_busy_timeout_and_malicious_echo(caplog):
    test_key = "synthetic-provider-" + str(now())
    with gateway(0.001) as gw, start() as a:
        for exact, warning in [
            ("error-401", "Zugangsdaten"),
            ("error-429", "Kapazitätsgrenze"),
            ("timeout", "Zeitüberschreitung"),
            ("echo-auth", "blockiert"),
        ]:
            co, mid = provider(
                a, url(gw) + "/" + exact, name=exact, exact=exact, key=test_key, idle=1, timeout=2
            )
            _result, msg = chat(a, mid)
            assert msg["state"] in ("failed", "interrupted") and warning in msg["meta"]["error"]
            assert "synthetic-private-diagnostic" not in str(msg) and test_key not in str(msg)
            events = a.get("/api/messages/" + msg["id"] + "/events").text
            assert test_key not in events and test_key[:14] not in events
            if exact == "echo-auth":
                probe = ok(a.post("/api/connections/" + co + "/probe", json={}))
                assert not probe["ok"] and test_key not in str(probe)
        assert test_key not in caplog.text
        assert test_key.encode() not in (folder() / "chatbob.sqlite").read_bytes()
        assert test_key not in a.get("/api/admin/state").text
        assert test_key not in a.get("/api/connections").text
        with ZipFile(BytesIO(a.get("/api/profile/export").content)) as z:
            assert not any(test_key.encode() in z.read(n) for n in z.namelist())


def test_fifo_wait_is_a_separate_budget_and_cancellation_releases_the_next():
    with gateway(0.001) as gw:
        base = url(gw)
        cfg = {"url": base, "internal": True, "ips": ["127.0.0.1"], "queue": 0.05}

        async def submit():
            async with request(cfg, "", base + "/v1/models", "GET") as r:
                return await r.json()

        async def exercise():
            async with request(cfg, "", base + "/v1/models", "GET"):
                started = time.monotonic()
                try:
                    await submit()
                    raise AssertionError("queue not enforced")
                except HTTPException as e:
                    assert "Warteschlange" in e.detail
                assert time.monotonic() - started < 1
                task = asyncio.create_task(submit())
                await asyncio.sleep(0.005)
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
            assert (await submit())["data"]

        asyncio.run(exercise())


def test_T28_two_answers_with_independent_charges_one_reviewed_write():
    from .test_research_gateway import local_gateway, provision
    from .test_tools import create, prepare

    with local_gateway() as g, start() as a:
        co, m = provision(a, g)
        m2 = ok(
            a.put(
                "/api/models/new",
                json={
                    "connection": co,
                    "name": "Zweites Modell",
                    "exact": "second",
                    "priceIn": 10,
                    "priceOut": 20,
                },
            )
        )["id"]
        tool = create(
            a, co, method="POST", path="/draft", risk="write", consequence="Erstellt einen Testeintrag."
        )
        path, payload, _ = prepare(a, tool)
        q = question(m, "Vergleiche, ohne etwas zu speichern", models=[m, m2])
        r = ok(a.post("/api/send", json=q))
        responses = finish(a, r)
        assert len(responses) == 2 and all(msg["state"] == "done" for msg in responses)
        assert all(msg["meta"]["usage"]["input"] == 24 for msg in responses)
        assert responses[1]["meta"]["usage"]["cost"] > 0
        assert [x["path"] for x in g.calls] == ["/v1/chat/completions"] * 2
        assert ok(a.post(path + "/execute", json=payload))["state"] == "done"
        assert a.post(path + "/execute", json=payload).status_code == 409
        assert ok(a.post("/api/send", json=q)) == r
        chat(
            a,
            m2,
            "Bitte nur mit dem zweiten Ergebnis weitermachen",
            chat=r["chat"],
            parent=responses[1]["id"],
        )
        assert [x["path"] for x in g.calls].count("/draft") == 1
        assert [msg["role"] for msg in g.calls[-1]["data"]["messages"]] == [
            "system",
            "user",
            "assistant",
            "user",
        ]


def test_chat_draft_newer_tab_wins_until_explicit_resolution():
    with start() as api:
        slot = "/api/drafts/home:new:base"
        a = {"text": "Erster Entwurf", "_ifMatch": None}
        b = {"text": "Zweiter Entwurf", "_ifMatch": None}
        saved = ok(api.put(slot, json=a))["_etag"]
        assert ok(api.put(slot, json=a))["_etag"] == saved
        assert api.put(slot, json=b).status_code == 409
        assert api.put(slot, json={"_ifMatch": None}).status_code == 409
        assert ok(api.get(slot)) == {"text": a["text"]}
        newer = ok(api.put(slot, json={**b, "_ifMatch": saved}))["_etag"]
        assert newer != saved
        assert api.put(slot, json={"_ifMatch": saved}).status_code == 409
        assert ok(api.get(slot)) == {"text": b["text"]}
        assert not ok(api.put(slot, json={"_ifMatch": newer}))["_etag"]
        assert not ok(api.get(slot))
