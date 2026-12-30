"""Assistance is tested exclusively with synthetic records, fake completions and loopback endpoints."""

from io import BytesIO
from zipfile import ZipFile

from server.db import db, encode, now
from server.policy import grant, resource

from .helpers import account, ok, provider, start
from .test_chat import finish, question
from .test_chat import stream as stream  # noqa: PLC0414
from .test_research_gateway import local_gateway, tool


def save(a, model=None, **changes):
    meta = {
        "instructions": "Antworte in kurzen Sätzen.",
        "style": "knapp",
        "starters": ["Wie geht es weiter?"],
        "memory": "none",
        "icon": "book",
        "draft": False,
        "verifiedRevision": 1,
        "privateTranscript": "never copied",
    }
    if model:
        meta["model"] = model
    return ok(
        a.post("/api/items", json={"kind": "assistant", "name": "Testhelfer", "meta": {**meta, **changes}})
    )


def endpoint(o, action="status"):
    return "/api/assistants/" + o["id"] + "/" + action


def share(a, obj, target, actions=None, audience="user"):
    path = "/api/items/" + obj["id"]
    request = {
        "audience": audience,
        "target": target,
        "actions": actions if actions is not None else ["view", "use"],
    }
    checked = a.post(path + "/share/review", json=request)
    return a.post(
        path + "/share",
        json={**request, "impact": checked.json().get("version")},
    )


def review(a, obj, action="publish", approved=True):
    return a.post(endpoint(obj, action), json={"rev": obj["rev"], "reviewed": approved})


def trial_question(a, obj, model, text="2+3"):
    trial = ok(a.post(endpoint(obj, "trial"), json={"rev": obj["rev"], "model": model}))
    conversation = ok(a.get("/api/chats/" + trial["id"]))
    return question(
        model,
        text,
        assistant=obj["id"],
        chat=trial["id"],
        temporary=True,
        noPersonal=True,
        continueFiles=False,
        parent=conversation["meta"].get("leaf"),
    )


def run_trial(a, obj, model, text="2+3"):
    body = trial_question(a, obj, model, text)
    plan = ok(a.post("/api/plan", json=body))
    response = ok(a.post("/api/send", json={**body, "approval": plan["approval"]}))
    assert finish(a, response)[0]["state"] == "done"
    return response


def test_private_test_history_scope_publishing_group_and_withdrawal(stream):
    with local_gateway() as gateway, start() as a:
        team = ok(a.post("/api/admin/groups", json={"name": "Testteam"}))["id"]
        uid, b = account(a, groups=[team])
        _, m = provider(a, gateway.base, groups=[team])
        obj = save(a, m)
        assert obj["meta"]["draft"] and not obj["meta"].get("verifiedRevision")
        assert "never copied" not in encode(obj)
        assert share(a, obj, uid).status_code == 409
        assert review(a, obj).status_code == 409
        assert review(a, obj, approved=False).status_code == 428
        with b:
            assert b.get(endpoint(obj)).status_code == 404
            private_word = "Privatwert4521"
            req = trial_question(a, obj, m, f"Private Testfrage {private_word}")
            trial = req["chat"]
            assert not stream
            for change in (
                {"noPersonal": False},
                {"assistant": None},
                {"temporary": False},
                {"web": "always"},
                {"mode": "research"},
                {"params": {"temperature": 0.5}},
                {"files": [{"id": "other"}]},
                {"continueFiles": True},
            ):
                assert a.post("/api/plan", json={**req, **change}).status_code == 403
            assert b.get("/api/chats/" + trial).status_code == 404
            assert ok(a.get("/api/items?kind=chat"))["count"] == 0
            ctx = ok(a.post("/api/plan", json=req))
            assert ctx["temporary"] and ctx["turns"] == 0
            answer = ok(a.post("/api/send", json=req))
            assert finish(a, answer)[0]["state"] == "done"
            assert ok(a.get(endpoint(obj)))["trial"]["ready"]
            assert a.post("/api/send", json=question(m, chat=trial)).status_code == 403
            next_turn = run_trial(a, obj, m, "Fortsetzung 682")
            assert next_turn["chat"] == trial and len(stream[-1]) == 4
            assert "kurzen Sätzen" in stream[-1][0]["content"]
            assert "Private Testfrage" in stream[-1][1]["content"]
            assert not ok(a.get("/api/search", params={"q": private_word}))
            impact = ok(a.get("/api/items/" + trial + "/impact"))
            assert (
                a.post("/api/chats/" + trial + "/keep", json={"impact": impact["version"]}).status_code
                == 403
            )
            assert a.get("/api/chats/" + trial + "/export?format=json").status_code == 403
            assert a.post("/api/chats/" + trial + "/copy", json={}).status_code == 403
            with ZipFile(BytesIO(a.get("/api/profile/export").content)) as z:
                assert not any(b"Private Testfrage" in z.read(f) for f in z.namelist())
            released = ok(review(a, obj))
            assert released["rev"] == 2 and not released["meta"]["draft"]
            assert trial not in encode(released) and private_word not in encode(released)
            assert b.get("/api/items/" + obj["id"]).status_code == 404
            assert share(a, released, uid, ["edit"]).status_code == 422
            ok(share(a, released, team, audience="group"))
            status = ok(b.get(endpoint(obj)))
            assert status["published"] and status["trial"] is None and not status.get("problem")
            assert b.get("/api/files/" + obj["id"] + "/versions").status_code == 404
            assert b.post(endpoint(obj, "trial"), json={"rev": 2, "model": m}).status_code == 404
            assert b.get("/api/chats/" + trial).status_code == 404
            for expr in ("/api/items/" + obj["id"], endpoint(obj)):
                assert trial not in b.get(expr).text
            regular = ok(b.post("/api/send", json=question(m, "Hallo", assistant=obj["id"])))
            assert finish(b, regular)[0]["state"] == "done"
            assert len(stream[-1]) == 2 and private_word not in encode(stream[-1])
            back = ok(review(a, released, "withdraw"))
            assert back["rev"] == 3 and back["meta"]["draft"] and "verifiedRevision" not in back["meta"]
            assert b.get(endpoint(obj)).status_code == 404
            assert b.post("/api/plan", json=question(m, assistant=obj["id"])).status_code == 404
            assert len(ok(a.get("/api/files/" + obj["id"] + "/versions"))) == 3


def test_each_dependency_rechecks_each_visitor_independently(stream):
    with local_gateway() as gateway, start() as a:
        uid, b = account(a)
        _, mid = provider(a, gateway.base)
        f = ok(a.post("/api/files", files={"file": ("Test intern.txt", "Ausschließlich synthetisch.")}))
        obj = save(a, mid, files=[{"id": f["id"]}])
        assert obj["meta"]["files"][0]["rev"] == 1
        run_trial(a, obj, mid)
        live = ok(review(a, obj))
        ok(share(a, live, uid))
        with b:
            req = question(mid, assistant=obj["id"])
            status = ok(b.get(endpoint(obj)))
            assert "Referenzdatei" in status["problem"] and not status["files"]
            assert "Test intern.txt" not in b.get("/api/items/" + obj["id"]).text
            assert b.post("/api/plan", json=req).status_code == 404
            with db(True) as c:
                grant(c, resource(c, f["id"]), "user", uid, ["use"])
            assert "Modell" in ok(b.get(endpoint(obj)))["problem"]
            with db(True) as c:
                grant(c, resource(c, mid), "user", uid, ["use"])
            assert ok(b.get(endpoint(obj)))["files"][0]["name"] == f["name"]
            assert ok(b.post("/api/plan", json=req))["context"]
            with db(True) as c:
                grant(c, resource(c, f["id"]), "user", uid, [])
            assert b.post("/api/send", json=req).status_code == 404
            assert len(stream) == 1


def test_edited_or_restored_assistant_becomes_private_and_requires_fresh_test(stream):
    with local_gateway() as gateway, start() as a:
        uid, b = account(a)
        _, m = provider(a, gateway.base, users=[uid])
        item = save(a, m)
        run_trial(a, item, m)
        published = ok(review(a, item))
        ok(share(a, published, uid))
        path = "/api/items/" + item["id"]
        assert a.patch(path, json={"rev": 1, "meta": {"instructions": "anders"}}).status_code == 409
        changed = ok(
            a.patch(path, json={"rev": 2, "meta": {"instructions": "Neue Fassung", "draft": False}})
        )
        assert changed["meta"]["draft"] and review(a, changed).status_code == 409
        assert b.get(path).status_code == 404
        changed_again = ok(a.post("/api/files/" + item["id"] + "/restore", json={"base": 3, "rev": 2}))
        assert changed_again["rev"] == 4 and changed_again["meta"]["draft"]
        assert changed_again["meta"]["instructions"] == item["meta"]["instructions"]
        assert review(a, changed_again).status_code == 409
        assert a.post(endpoint(item, "trial"), json={"rev": 1, "model": m}).status_code == 409
        run_trial(a, changed_again, m)
        renewed = ok(review(a, changed_again))
        assert renewed["rev"] == 5
        with db() as c:
            assert not c.one("SELECT 1 FROM grants WHERE object=?", item["id"])
        b.close()


def test_trial_destination_consent_model_revision_and_reset(stream):
    with local_gateway() as gateway, start() as a:
        co, m = provider(a, gateway.base, forwarding=True)
        other = provider(a, gateway.base, name="Zweitprofil")[1]
        item = save(a, m)
        assert a.post(endpoint(item, "trial"), json={"rev": 1, "model": other}).status_code == 409
        body = trial_question(a, item, m)
        assert a.post("/api/send", json=body).status_code == 428 and not stream
        plan = ok(a.post("/api/plan", json=body))
        assert plan["consent"] and plan["targets"][0]["external"]
        req = {**body, "approval": plan["approval"]}
        assert a.post("/api/send", json={**req, "text": "Anderer Inhalt"}).status_code == 428
        assert finish(a, ok(a.post("/api/send", json=req)))[0]["state"] == "done"
        ok(a.delete(endpoint(item, "trial") + "?rev=1"))
        assert a.get("/api/chats/" + body["chat"]).status_code == 404
        assert review(a, item).status_code == 409
        run_trial(a, item, m)
        with db(True) as c:
            c.run("UPDATE resources SET rev=rev+1 WHERE id=?", co)
        assert "geändert" in ok(a.get(endpoint(item)))["problem"]
        assert review(a, item).status_code == 409


def test_invalid_assistant_settings_and_expired_test_do_not_publish(stream):
    with local_gateway() as gateway, start() as a:
        _, m = provider(a, gateway.base)
        for meta in (
            {"instructions": "password=synthetic-secret"},
            {"style": "Bearer SyntheticSecretABC"},
            {"starters": [{}, "ok", {"nested": "field"}]},
            {"starters": ["x"] * 13},
            {"memory": "owner"},
            {"files": "wrong"},
            {"tools": [{"id": []}]},
            {"model": ["bad"]},
        ):
            assert (
                a.post(
                    "/api/items", json={"kind": "assistant", "name": "Invalid", "meta": meta}
                ).status_code
                == 422
            )
        obj = save(a, m)
        result = run_trial(a, obj, m)
        with db(True) as c:
            c.run("UPDATE resources SET expires=? WHERE id=?", now() - 1000, result["chat"])
        assert review(a, obj).status_code == 409
        assert ok(a.get(endpoint(obj)))["trial"] is None


def test_tool_permissions_and_credentials_are_not_inherited_and_never_automatically_executed(stream):
    with local_gateway() as gateway, start() as a:
        group = ok(a.post("/api/admin/groups", json={"name": "Arbeitsgruppe", "rights": ["tools"]}))["id"]
        uid, b = account(a, groups=[group])
        co, m = provider(a, gateway.base, users=[uid])
        spec = ok(a.put("/api/tools/new", json=tool(co, auth="personal", groups=[group])))
        obj = save(a, m, tools=[spec["id"]])
        assert "Zugang" in ok(a.get(endpoint(obj)))["problem"]

        def bind(client, secret):
            return ok(
                client.put(
                    "/api/tools/" + spec["id"] + "/credential",
                    json={"key": secret, "rev": spec["rev"], "connectionRev": spec["connectionRev"]},
                )
            )

        bind(a, "synthetic-owner-only")
        run_trial(a, obj, m)
        live = ok(review(a, obj))
        ok(share(a, live, uid))
        with b:
            assert "Zugang" in ok(b.get(endpoint(obj)))["problem"]
            assert "synthetic-owner-only" not in b.get("/api/items/" + obj["id"]).text
            assert b.post("/api/plan", json=question(m, assistant=obj["id"])).status_code == 409
            bind(b, "synthetic-visitor-only")
            status = ok(b.get(endpoint(obj)))
            assert status["tools"][0]["id"] == spec["id"] and not status.get("problem")
            ok(b.post("/api/plan", json=question(m, assistant=obj["id"])))
            with db(True) as c:
                c.run("UPDATE resources SET rev=rev+1 WHERE id=?", spec["id"])
            assert b.post("/api/plan", json=question(m, assistant=obj["id"])).status_code == 409
            assert not gateway.calls


def test_template_version_checks_file_rights_local_scope_and_safe_read_only_sharing():
    with start() as a:
        uid, b = account(a)
        f = ok(
            a.post("/api/files", files={"file": ("Quelle.txt", "Synthetische Datei")}, data={"local": True})
        )
        tpl = ok(
            a.post(
                "/api/items",
                json={
                    "kind": "template",
                    "name": "Plan",
                    "meta": {
                        "text": "{{Daten:file}} und {{Datum:period}}",
                        "fields": {"mode": "learn", "hidden": "ignored"},
                        "files": [{"id": f["id"]}],
                    },
                },
            )
        )
        assert tpl["meta"]["fields"]["mode"] == "learn" and "hidden" not in tpl["meta"]["fields"]
        assert ok(a.post(endpoint(tpl, "resolve"), json={"rev": 1}))["local"]
        assert (
            a.post(
                endpoint(tpl, "resolve"), json={"rev": 1, "files": [{"id": f["id"], "rev": 1}]}
            ).status_code
            == 422
        )
        ok(share(a, tpl, uid, ["view"]))
        with b:
            assert b.post(endpoint(tpl, "resolve"), json={"rev": 1}).status_code == 404
            ok(share(a, tpl, uid))
            assert b.post(endpoint(tpl, "resolve"), json={"rev": 1}).status_code == 404
            with db(True) as c:
                grant(c, resource(c, f["id"]), "user", uid, ["use"])
            assert ok(b.post(endpoint(tpl, "resolve"), json={"rev": 1}))["local"]
            edited = ok(
                a.patch("/api/items/" + tpl["id"], json={"rev": 1, "meta": {"text": "Andere Vorlage"}})
            )
            assert edited["rev"] == 2
            assert b.post(endpoint(tpl, "resolve"), json={"rev": 1}).status_code == 409
            assert (
                b.patch("/api/items/" + tpl["id"], json={"meta": {"text": "Manipuliert"}}).status_code
                == 404
            )
