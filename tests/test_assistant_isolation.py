"""Model and tool credentials, test isolation and publication races. In-process doubles only."""

import time

import pytest

from server import network
from server.db import db, encode

from .helpers import account, ok, provider, start
from .test_assistants import endpoint, review, run_trial, save, share, trial_question
from .test_chat import finish, question
from .test_chat import stream as stream  # noqa: PLC0414
from .test_extension_directory import action, release
from .test_research_gateway import tool

LOCAL = "http://127.0.0.1:18435"


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    async def blocked(*_a, **_k):
        raise AssertionError("This test never needs network access.")

    monkeypatch.setattr(network, "resolve", blocked)


def wait_until_started(stream):
    start_time = time.monotonic()
    while not stream or not stream[-1][-1]["content"].endswith("langsam"):
        assert time.monotonic() - start_time < 3
        time.sleep(0.01)


def test_trials_ignore_user_profile_and_file_generation_and_close_on_change(stream):
    with start() as a:
        _, m = provider(a, LOCAL, manual={"params": {"temperature": 0.35}})
        ok(
            a.patch(
                "/api/profile",
                json={
                    "params": {"temperature": 1.7},
                    "instructions": "Privater Profiltext 440",
                    "answerLanguage": "English",
                },
            )
        )
        item = save(a, m, memory="personal")
        ordinary = question(
            m, "Erstelle eine PowerPoint-Präsentation", assistant=item["id"], assistantRevision=1
        )
        plan = ok(a.post("/api/plan", json=ordinary))
        assert plan["formats"] == ["pptx"] and plan["targets"][0]["settings"]["temperature"] == 1.7
        original = trial_question(a, item, m, ordinary["text"])
        test = ok(a.post("/api/plan", json=original))
        assert test["formats"] == [] and not test["generate"]
        assert test["targets"][0]["settings"]["temperature"] == 0.35
        assert [x["kind"] for x in test["context"]] == ["assistant"]
        for override in (
            {"output": 99},
            {"search": {"domains": ["example.test"]}},
            {"questions": ["xyz"]},
            {"exclude": ["x"]},
        ):
            assert a.post("/api/plan", json={**original, **override}).status_code == 403
        assert finish(a, ok(a.post("/api/send", json=original)))[0]["state"] == "done"
        assert "Profiltext" not in encode(stream)
        assert "kurzen Sätzen" in encode(stream)
        with db() as c:
            assert not c.one("SELECT 1 FROM resources WHERE kind='file'")
        ok(a.patch("/api/items/" + item["id"], json={"rev": 1, "meta": {"instructions": "Drei Sätze"}}))
        assert a.get("/api/chats/" + original["chat"]).status_code == 404
        assert a.post("/api/plan", json=ordinary).status_code == 409


def test_reviewer_sees_current_reply_only_and_no_hidden_history(stream):
    with start() as a:
        _, m = provider(a, LOCAL)
        item = save(a, m)
        first = run_trial(a, item, m)
        stamp = ok(a.get(endpoint(item)))["trial"]["stamp"]
        run_trial(a, item, m, "Nächste Runde")
        assert a.delete(endpoint(item, "trial") + "?rev=1&ifMatch=" + stamp).status_code == 409
        proposal = {"rev": 1, "reviewed": True, "trialStamp": stamp}
        assert a.post(endpoint(item, "publish"), json=proposal).status_code == 409
        proposal["trialStamp"] = ok(a.get(endpoint(item)))["trial"]["stamp"]
        ok(a.post(endpoint(item, "publish"), json=proposal))
        assert a.get("/api/chats/" + first["chat"]).status_code == 404
        with db() as c:
            assert not c.one("SELECT 1 FROM messages WHERE chat=?", first["chat"])
            assert c.one("SELECT count(*) n FROM usage")["n"] >= 2


def test_all_missing_references_report_positions_without_names(stream):
    with start() as a:
        uid, b = account(a)
        co, m = provider(a, LOCAL)
        tool_id = ok(a.put("/api/tools/new", json=tool(co)))["id"]
        files = [
            ok(a.post("/api/files", files={"file": (name + ".txt", name)}))
            for name in ("NurPrivat", "ZweiteQuelle")
        ]
        obj = save(a, m, files=[{"id": f["id"]} for f in files], tools=[tool_id])
        run_trial(a, obj, m)
        live = ok(review(a, obj))
        ok(share(a, live, uid))
        with b:
            status = ok(b.get(endpoint(live)))
            assert [(i["kind"], i["number"]) for i in status["issues"]] == [
                ("file", 1),
                ("file", 2),
                ("tool", 1),
                ("model", 1),
            ]
            for private in [
                m,
                tool_id,
                "Werkstatt",
                *(f["id"] for f in files),
                *(f["name"] for f in files),
            ]:
                assert private not in encode(status)
            assert not status["files"] and not status["tools"]


def test_changed_tool_identity_blocks_reuse_and_publish(stream):
    with start() as a:
        co, m = provider(a, LOCAL)
        data = ok(a.put("/api/tools/new", json=tool(co, auth="personal")))
        url = "/api/tools/" + data["id"] + "/credential"
        payload = {"rev": data["rev"], "connectionRev": data["connectionRev"], "key": "SyntheticOne"}
        ok(a.put(url, json=payload))
        obj = save(a, m, tools=[data["id"]])
        run_trial(a, obj, m)
        ok(a.put(url, json={**payload, "key": "SyntheticTwo"}))
        assert review(a, obj).status_code == 409
        state = ok(a.get(endpoint(obj)))
        assert "Testaufbau" in state["problem"] and not state["trial"]["ready"]
        ok(a.delete(endpoint(obj, "trial") + "?rev=1"))
        run_trial(a, obj, m)
        assert ok(review(a, obj))["rev"] == 2


def test_unpinned_model_is_rechecked_before_trial_can_be_reviewed(stream):
    with start() as a:
        _, m = provider(a, LOCAL)
        obj = save(a)
        run_trial(a, obj, m)
        assert ok(a.get(endpoint(obj)))["trial"]["ready"]
        with db(True) as c:
            c.run("UPDATE resources SET rev=rev+1 WHERE id=?", m)
        state = ok(a.get(endpoint(obj)))
        assert "Testaufbau" in state["problem"] and not state["trial"]["ready"]
        assert review(a, obj).status_code == 409


def test_direct_audio_uses_same_assistant_revision_and_directory_binding(stream):
    from .test_realtime import PATH

    with start() as a:
        co, m = provider(a, LOCAL, groups=["all"])
        ok(
            a.put(
                "/api/services/realtime",
                json={
                    "connection": co,
                    "model": "voice-test",
                    "transcriptionModel": "transcribe-test",
                    "voice": "lang",
                    "unitPrice": 0.07,
                },
            )
        )
        svc = ok(a.get("/api/catalog"))["services"]["realtime"]
        obj = save(a)
        run_trial(a, obj, m)
        live = ok(review(a, obj))
        ok(share(a, live, "all", audience="group"))
        row = release(a, live)
        body = {
            "connection": co,
            "connectionRev": svc["rev"],
            "model": "voice-test",
            "transcriptionModel": "transcribe-test",
            "voice": "lang",
            "assistant": live["id"],
            "assistantRevision": live["rev"],
            "assistantRelease": row["id"],
        }
        route = PATH + "/plan"
        assert ok(a.post(route, json=body))["context"][0]["kind"] == "assistant"
        assert a.post(route, json={**body, "assistantRevision": live["rev"] - 1}).status_code == 409
        ok(action(a, row, "withdraw"))
        assert a.post(route, json=body).status_code == 404
        assert ok(a.post(route, json={**body, "assistantRelease": None}))["ticket"]


@pytest.mark.parametrize("change", ["tool", "gallery"])
def test_runtime_dependency_withdrawal(change, stream):
    with start() as a:
        co, m = provider(a, LOCAL, groups=["all"])
        spec = ok(a.put("/api/tools/new", json=tool(co, groups=["all"])))
        obj = save(a, m, tools=[spec["id"]])
        run_trial(a, obj, m)
        live = ok(review(a, obj))
        ok(share(a, live, "all", audience="group"))
        release_id = release(a, live)
        body = question(
            m,
            "langsam",
            assistant=live["id"],
            assistantRevision=live["rev"],
            assistantRelease=release_id["id"] if change == "gallery" else None,
        )
        response = ok(a.post("/api/send", json=body))
        wait_until_started(stream)
        if change == "tool":
            with db(True) as c:
                c.run("UPDATE resources SET rev=rev+1 WHERE id=?", spec["id"])
        else:
            ok(action(a, release_id, "withdraw"))
        assert finish(a, response)[0]["state"] == "interrupted"
        started = time.monotonic()
        while True:
            with db() as c:
                state = c.one("SELECT state FROM jobs WHERE id=?", response["answers"][0])["state"]
            if state not in ("waiting", "running"):
                break
            assert time.monotonic() - started < 3
            time.sleep(0.025)
        assert state == "interrupted"
