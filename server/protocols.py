"""Provider-specific wire formats. Only user-visible text reaches the UI."""

import json
from contextlib import aclosing
from dataclasses import dataclass

from fastapi import HTTPException

from .db import check
from .model_evidence import require_output_field
from .model_info import OUTPUT_FIELDS
from .network import bounded, contains_secret, get_json, request, route

LIMIT_REASONS = ("length", "max_tokens", "MAX_TOKENS", "max_output_tokens", "max_completion_tokens")


@dataclass
class Chunk:
    text: str = ""
    usage: dict | None = None
    finish: str | None = None


async def models(cfg, key, guard=None):
    from .model_info import merge_model_info, model_info

    data = await get_json(cfg, key, route(cfg, "models"), "GET", guard=guard)
    check(isinstance(data, dict), "Ungültige Modellliste", 502)
    choices = data.get("data", data.get("models"))
    check(isinstance(choices, list), "Ungültige Modellliste", 502)
    check(len(choices) <= 2000, "Modellliste enthält mehr als 2000 Einträge", 413)
    result = {}
    for row in choices:
        if item := model_info(row):
            prior = result.setdefault(item["id"], item)
            if prior is not item:
                merge_model_info(prior, item)
    check(not choices or result, "Modellliste enthält keine gültigen Anbieter-IDs", 502)
    return list(result.values())


def payload(protocol, mid, messages, settings, stream=True, *, output_field="max_tokens"):
    params = dict(settings)
    max_tokens = params.pop("max_tokens")
    data = {"model": mid, "stream": stream}
    if protocol == "chat":
        check(
            output_field in OUTPUT_FIELDS and not set(params).intersection(OUTPUT_FIELDS),
            "Ausgabefeld prüfen",
            422,
        )
        return {**data, "messages": messages, output_field: max_tokens, **params}
    if protocol == "responses":
        if "reasoning_effort" in params:
            params["reasoning"] = {"effort": params.pop("reasoning_effort")}
        return {**data, "input": messages, "store": False, "max_output_tokens": max_tokens, **params}
    if protocol == "ollama":
        return {**data, "messages": messages, "options": {"num_predict": max_tokens, **params}}
    system = "\n".join(x["content"] for x in messages if x["role"] == "system")
    rest = [x for x in messages if x["role"] != "system"]
    if protocol == "anthropic":
        return {**data, "system": system, "messages": rest, "max_tokens": max_tokens, **params}
    if protocol == "google":
        return {
            "system_instruction": {"parts": [{"text": system}]},
            "contents": [
                {"role": "model" if m["role"] == "assistant" else "user", "parts": [{"text": m["content"]}]}
                for m in rest
            ],
            "generationConfig": {"maxOutputTokens": max_tokens, **params},
        }
    raise HTTPException(422, "Protokoll prüfen")


def parse(protocol, d, stream=True):
    if d.get("error") or d.get("type") in ("response.failed", "error"):
        raise HTTPException(502, "Anbieter hat die Ausgabe abgebrochen")
    usage = d.get("usage")
    if protocol == "chat":
        choices = d.get("choices") or [{}]
        ch = choices[0]
        msg = ch.get("delta" if stream else "message") or {}
        return Chunk(msg.get("content") or "", usage, ch.get("finish_reason"))
    if protocol == "responses":
        t = d.get("type")
        if t == "response.output_text.delta":
            return Chunk(d.get("delta", ""))
        if t in ("response.completed", "response.incomplete"):
            response = d.get("response") or {}
            return Chunk("", response.get("usage"), response_finish(response, t.endswith("incomplete")))
        if not stream:
            return Chunk(
                "".join(
                    c.get("text", "")
                    for m in d.get("output", [])
                    if m["type"] == "message"
                    for c in m.get("content", [])
                    if c.get("type") == "output_text"
                ),
                usage,
                response_finish(d, d.get("status") == "incomplete"),
            )
    if protocol == "ollama":
        return Chunk(
            d.get("message", {}).get("content", ""),
            {"input_tokens": d.get("prompt_eval_count"), "output_tokens": d.get("eval_count")}
            if d.get("done")
            else None,
            d.get("done_reason", "stop") if d.get("done") else None,
        )
    if protocol == "anthropic":
        if not stream:
            return Chunk(
                "".join(c["text"] for c in d["content"] if c.get("type") == "text"),
                usage,
                d.get("stop_reason"),
            )
        if d["type"] == "content_block_delta" and d["delta"].get("type") == "text_delta":
            return Chunk(d["delta"]["text"])
        if d["type"] == "message_delta":
            return Chunk("", usage, (d.get("delta") or {}).get("stop_reason"))
        return Chunk(
            "", usage or d.get("message", {}).get("usage"), "stop" if d["type"] == "message_stop" else None
        )
    if protocol == "google":
        cand = (d.get("candidates") or [{}])[0]
        u = d.get("usageMetadata", {})
        return Chunk(
            "".join(
                t.get("text", "") for t in cand.get("content", {}).get("parts", []) if not t.get("thought")
            ),
            {"input_tokens": u.get("promptTokenCount"), "output_tokens": u.get("candidatesTokenCount")},
            cand.get("finishReason"),
        )
    return Chunk()


def response_finish(response, incomplete):
    if not incomplete:
        return "stop"
    reason = (response.get("incomplete_details") or {}).get("reason")
    if reason in LIMIT_REASONS:
        return "length"
    if reason == "content_filter":
        raise HTTPException(502, "Der Anbieter hat die Ausgabe gefiltert.")
    raise HTTPException(502, "Der Anbieter meldet eine unvollständige Antwort.")


async def stream_response(cfg, key, mid, messages, settings, guard=None, stream=True):
    """Keep a possible credential prefix out of all partial messages, even across SSE frames."""
    hold = ""
    async with aclosing(_wire(cfg, key, mid, messages, settings, guard, stream)) as response:
        async for part in response:
            check(
                isinstance(part.text, str)
                and (part.usage is None or isinstance(part.usage, dict))
                and (part.finish is None or isinstance(part.finish, str) and len(part.finish) < 120),
                "Unerwartetes Antwortformat",
                502,
            )
            if key:
                check(not contains_secret(part.finish, key), "Ungültige Anbieterantwort", 502)
            if part.usage:
                part.usage = {
                    k: v
                    for k, v in part.usage.items()
                    if k in ("prompt_tokens", "completion_tokens", "input_tokens", "output_tokens")
                    and type(v) is int
                    and 0 <= v <= 10**10
                }
            if part.text and key:
                value = hold + part.text
                check(key not in value, "Anbieterantwort enthielt Zugangsdaten und wurde blockiert", 502)
                hold = ""
                begin = value.find(key[0], max(0, len(value) - len(key) + 1))
                while begin != -1:
                    if key.startswith(value[begin:]):
                        hold = value[begin:]
                        value = value[:begin]
                        break
                    begin = value.find(key[0], begin + 1)
                part.text = value
            if part.text or part.finish or part.usage:
                yield part
    if hold:
        yield Chunk(hold)


def chat_endpoint(cfg, mid, stream=True):
    """Resolve the same destination for the probe preview and the actual transport."""
    routes = cfg.get("routes", {})
    if not stream and routes.get("chatOnce"):
        return route(cfg, "chatOnce", mid)
    target = route(cfg, "chat", mid)
    if cfg["protocol"] == "google":
        if stream:
            return target + "?alt=sse"
        # A custom gateway path always wins. Only adapt the built-in Google method.
        if not routes.get("chat"):
            return target.removesuffix(":streamGenerateContent") + ":generateContent"
    return target


async def _wire(cfg, key, mid, messages, settings, guard=None, stream=True):
    protocol = cfg["protocol"]
    url = chat_endpoint(cfg, mid, stream)
    field = require_output_field(cfg["_outputField"]) if cfg.get("_outputField") else "max_tokens"
    body = payload(protocol, mid, messages, settings, stream, output_field=field)
    complete = False
    size = 0
    # SSE transports a JSON envelope per token, often much larger than the text.
    byte_limit = max(16 * 1024**2, min(128 * 1024**2, settings["max_tokens"] * 1024))
    try:
        async with request(cfg, key, url, guard=guard, json=body) as r:
            if not stream:
                chunk = parse(protocol, json.loads(await bounded(r)), False)
                check(chunk.text or chunk.finish in LIMIT_REASONS, "Leere Anbieterantwort", 502)
                yield chunk
                return
            async for line in r.content:
                size += len(line)
                check(size <= byte_limit, "Übertragung zu groß", 502)
                entry = line.strip()
                if not entry or entry.startswith((b":", b"event:", b"id:", b"retry:")):
                    continue
                if protocol != "ollama":
                    check(entry.startswith(b"data:"), "Kein gültiger Ereignisstrom", 502)
                    entry = entry[5:].strip()
                if entry == b"[DONE]":
                    complete = True
                    break
                chunk = parse(protocol, json.loads(entry))
                check(isinstance(chunk.text, str), "Unerwartetes Antwortformat", 502)
                if chunk.finish:
                    complete = True
                if chunk.text or chunk.usage or chunk.finish:
                    yield chunk
        check(complete, "Übertragung unvollständig", 502)
    except (ValueError, TypeError, KeyError, AttributeError, IndexError):
        raise HTTPException(502, "Beschädigte Streaming-Antwort") from None
