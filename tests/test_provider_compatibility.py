"""Provider wire contracts, failed discovery and immutable identities. No actual network traffic."""

import json
from contextlib import asynccontextmanager
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from server import network, protocols, providers
from server.db import db

from .helpers import account, ok, provider, start
from .test_chat import question

BASE = "https://inferenz.example.test/team"
EXACT = "team/chat-35b"
KEY = "test-only-private-marker"
PROFILES = [
    ("chat", "/v1", "models", "chat/completions", "Authorization"),
    ("responses", "/v1", "models", "responses", "Authorization"),
    ("anthropic", "/v1", "models", "messages", "x-api-key"),
    ("google", "/v1beta", "models", "models/team%2Fchat-35b:generateContent", "x-goog-api-key"),
    ("ollama", "/api", "tags", "chat", "Authorization"),
]


class Content:
    def __init__(self, chunks):
        self.parts = chunks

    async def __aiter__(self):
        for chunk in self.parts:
            yield chunk

    async def iter_chunked(self, size):
        assert size > 1
        for chunk in self.parts:
            yield chunk[:1]
            yield chunk[1:]


def data(protocol, stream, body):
    assert "Answer briefly: 2+3=?" in json.dumps(body)
    if protocol != "google":
        assert body["stream"] is stream and body["model"] == EXACT
    if protocol == "chat":
        return [
            {"choices": [{"delta" if stream else "message": {"content": "5"}, "finish_reason": "stop"}]}
        ]
    if protocol == "responses":
        assert body["store"] is False
        if stream:
            return [
                {"type": "response.output_text.delta", "delta": "5"},
                {"type": "response.completed", "response": {}},
            ]
        return [{"output": [{"type": "message", "content": [{"type": "output_text", "text": "5"}]}]}]
    if protocol == "google":
        assert "stream" not in body and "generationConfig" in body
        parts = [{"thought": True, "text": "hidden"}, {"text": "5"}]
        return [{"candidates": [{"content": {"parts": parts}, "finishReason": "STOP"}]}]
    if protocol == "anthropic":
        if stream:
            return [
                {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "5"}},
                {"type": "message_stop"},
            ]
        return [{"content": [{"type": "text", "text": "5"}], "stop_reason": "end_turn"}]
    assert protocol == "ollama" and "num_predict" in body["options"]
    return [{"message": {"content": "5"}, "done": True}]


@pytest.fixture
def offline(monkeypatch):
    visits = []

    async def resolve(url, internal=False):
        assert url.startswith(BASE + "/") and url.endswith(("/v1", "/api", "/v1beta"))
        return ["127.0.0.1"] if internal else []

    @asynccontextmanager
    async def request(cfg, key, url, method="POST", guard=None, **options):
        assert url.startswith(BASE + "/") and key == KEY
        assert KEY not in url and KEY not in str(options)
        guard()
        visits.append((method, url))
        if method == "GET":
            raise HTTPException(502, "Anbieter verweigert Zugriff")
        protocol = cfg["protocol"]
        body = options["json"]
        stream = body.get("stream", url.endswith("?alt=sse"))
        prefix = b"data: " if stream and protocol != "ollama" else b""
        pieces = [prefix + json.dumps(item).encode() + b"\n" for item in data(protocol, stream, body)]
        yield SimpleNamespace(content=Content(pieces))

    monkeypatch.setattr(providers, "resolve", resolve)
    monkeypatch.setattr(network, "resolve", resolve)
    monkeypatch.setattr(network, "request", request)
    monkeypatch.setattr(protocols, "request", request)
    return visits


@pytest.mark.parametrize("protocol,version,models,plain,header", PROFILES)
def test_exact_profile_and_prefix_for_json_stream_and_cancel(
    offline, protocol, version, models, plain, header
):
    a = start()
    root = BASE + version + "/"
    cfg = {"url": root, "protocol": protocol, "header": header}
    public = ok(a.post("/api/connections/preview", json={**cfg, "name": "Preview"}))
    assert public["models"] == root + models
    expected = KEY if header != "Authorization" else "Bearer " + KEY
    assert network.headers_for(cfg, KEY)[header] == expected
    co, mid = provider(a, root, protocol=protocol, key=KEY, internal=False, header=header)
    path = "/api/connections/" + co + "/probe"
    form = {"exact": EXACT, "confirmed": True}
    preview = ok(a.post(path + "/preview", json=form))
    stream = plain.replace(":generateContent", ":streamGenerateContent?alt=sse")
    assert preview["route"] == root + plain and preview["streamRoute"] == root + stream
    assert offline == []
    listing = ok(a.post(path, json={}))
    assert not listing["ok"] and listing["error"] == "Anbieter verweigert Zugriff"
    for action in ("chat", "stream", "cancel"):
        reply = ok(a.post(path, json={**form, "action": action}))
        assert reply["ok"] and reply["answer"] == "5"
    assert offline == [
        ("GET", root + models),
        ("POST", root + plain),
        ("POST", root + stream),
        ("POST", root + stream),
    ]
    result = a.get("/api/connections")
    assert KEY not in result.text
    connection = ok(result)["items"][0]
    evidence = connection["meta"]["tests"]
    assert connection["canProbe"] and not evidence["models"]["ok"] and evidence["chat"]["ok"]
    assert connection["models"][0]["id"] == mid
    with db() as c:
        assert c.one("SELECT count(*) n FROM usage")["n"] == 3


def test_t02_manual_internal_and_external_same_id_group_and_revocation(offline):
    a = start()
    groups = "/api/admin/groups"
    gid = ok(a.post(groups, json={"name": "Lokal", "rights": ["chat"]}))["id"]
    _, member = account(a, groups=[gid])
    local, mid = provider(a, BASE + "/v1", key=KEY, groups=[gid], allowedGroups=[gid])
    remote, other = provider(
        a, BASE + "/remote/v1", key=KEY, name="Zweitgateway", internal=False, groups=[gid]
    )
    assert local != remote and mid != other
    path = "/api/connections/" + local + "/probe"
    assert not ok(a.post(path, json={}))["ok"]
    assert ok(a.post(path, json={"action": "chat", "exact": EXACT, "confirmed": True}))["answer"] == "5"
    ok(a.post(groups, json={"id": gid, "name": "Lokal", "rights": ["chat"], "defaults": {"model": mid}}))
    assert ok(member.get("/api/boot"))["user"]["defaults"]["model"] == mid
    assert {m["id"] for m in ok(member.get("/api/catalog"))["models"]} == {mid, other}
    assert member.post("/api/plan", json=question(other, local=True)).status_code == 403
    target = next(x for x in ok(a.get("/api/connections"))["items"] if x["id"] == local)
    ok(a.post("/api/connections/" + local + "/disable", json={"revision": target["rev"]}))
    target = next(x for x in ok(a.get("/api/connections"))["items"] if x["id"] == local)
    assert not target["canProbe"]
    assert [m["id"] for m in ok(member.get("/api/catalog"))["models"]] == [other]
    assert member.post("/api/plan", json=question(mid)).status_code == 403
    assert a.post(path + "/preview", json={"exact": EXACT}).status_code == 403
    assert a.post(path, json={}).status_code == 403
    assert a.post(path, json={"action": "chat", "confirmed": True, "exact": EXACT}).status_code == 403
    assert offline == [("GET", BASE + "/v1/models"), ("POST", BASE + "/v1/chat/completions")]


def test_custom_gateway_paths_are_preserved_without_implicit_fallback(offline):
    cfg = {
        "protocol": "google",
        "url": BASE + "/v1",
        "routes": {"chat": "gen/{model}", "chatOnce": "once/{model}"},
    }
    a = start()
    co, _ = provider(a, cfg["url"], key=KEY, protocol=cfg["protocol"], routes=cfg["routes"])
    path = "/api/connections/" + co + "/probe"
    form = {"exact": EXACT, "confirmed": True}
    preview = ok(a.post(path + "/preview", json=form))
    assert preview["route"] == BASE + "/v1/once/team%2Fchat-35b"
    assert preview["streamRoute"] == BASE + "/v1/gen/team%2Fchat-35b?alt=sse"
    assert offline == []
    for action in ("chat", "stream"):
        assert ok(a.post(path, json={**form, "action": action}))["answer"] == "5"
    assert offline == [("POST", preview["route"]), ("POST", preview["streamRoute"])]
