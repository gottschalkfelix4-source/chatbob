"""Strict data-only adapters for reviewed OpenAPI operations and HTTP MCP tools."""

from __future__ import annotations

import json
import re

from fastapi import HTTPException
from jsonschema import Draft202012Validator, SchemaError

from .db import check, encode, ident
from .network import bounded, parts, request, route

SAFE_PATH = re.compile(r"/?[A-Za-z0-9_./~:{}-]*")
VARIABLE = re.compile(r"\{([a-zA-Z_][\w-]{0,80})\}")
OPERATION = re.compile(r"[a-zA-Z0-9_.-]{1,128}")
SCHEMA_KEYS = {
    "type",
    "properties",
    "required",
    "additionalProperties",
    "items",
    "enum",
    "const",
    "minimum",
    "maximum",
    "maxLength",
    "minLength",
    "maxItems",
    "minItems",
    "minProperties",
    "maxProperties",
    "title",
    "description",
    "default",
    "examples",
    "format",
}
PROTOCOL = "2025-11-25"


def bounded_data(data, size=32768, depth=16):
    try:
        check(len(encode(data).encode()) <= size, "Datenlimit überschritten", 413)
        stack = [(data, 0)]
        while stack:
            value, n = stack.pop()
            check(n < depth, "Daten zu tief verschachtelt", 422)
            if isinstance(value, dict):
                stack.extend((v, n + 1) for v in value.values())
            elif isinstance(value, list):
                stack.extend((v, n + 1) for v in value)
    except (ValueError, TypeError, UnicodeError, RecursionError):
        raise HTTPException(422, "Ungültige JSON-Daten") from None


def schema(spec, entry=False):
    """No references, regexes, evaluation plugins or arbitrary validation vocabularies."""
    bounded_data(spec)

    def visit(s):
        check(
            isinstance(s, dict) and set(s) <= SCHEMA_KEYS, "Schema enthält nicht unterstützte Regeln", 422
        )
        if "properties" in s:
            check(isinstance(s["properties"], dict), "Schemaeigenschaften prüfen", 422)
            for prop in s["properties"].values():
                visit(prop)
        for k in ("items", "additionalProperties"):
            if k in s and type(s[k]) is not bool:
                visit(s[k])
        if "enum" in s:
            check(isinstance(s["enum"], list) and len(s["enum"]) <= 100, "Zu viele Auswahlwerte", 422)

    visit(spec)
    try:
        Draft202012Validator.check_schema(spec)
    except SchemaError:
        raise HTTPException(422, "Ungültiges JSON-Schema") from None
    if entry:
        check(spec.get("type") == "object", "Eingabeschema erwartet ein Objekt", 422)
        spec = {**spec, "additionalProperties": False}
    return spec


def validate(spec, data, output=False):
    check(
        Draft202012Validator(spec).is_valid(data),
        "Antwort passt nicht zum Ausgabeschema" if output else "Parameter passen nicht zum Eingabeschema",
        502 if output else 422,
    )


def valid_path(path):
    check(
        isinstance(path, str)
        and len(path) <= 600
        and SAFE_PATH.fullmatch(path)
        and not any(x in (".", "..") for x in path.split("/"))
        and "//" not in path
        and not re.search(r"[{}]", VARIABLE.sub("", path)),
        "Relativen Pfad ohne Umleitungen angeben",
        422,
    )
    return path


def destination(cfg, spec, args=None):
    base = route(cfg, "tool")
    if spec["protocol"] == "mcp":
        return base, dict(args or {})
    path = valid_path(spec["path"])
    rest = dict(args or {})
    if args is not None:
        for key in set(VARIABLE.findall(path)):
            v = rest.pop(key, None)
            check(
                type(v) in (str, int) and re.fullmatch(r"[a-zA-Z0-9_-]{1,160}", str(v)),
                "Pfadparameter prüfen",
                422,
            )
            path = path.replace("{" + key + "}", str(v))
    result = base + ("/" + path.lstrip("/") if path else "")
    check(parts(base)[1:] == parts(result)[1:], "Ungültiges Ziel", 422)
    return result, rest


def json_body(component, default):
    check(isinstance(component, dict), "OpenAPI-Angaben prüfen", 422)
    content = component.get("content", {})
    check(isinstance(content, dict), "Ungültige OpenAPI-Antwort", 422)
    if not content:
        return default
    part = content.get("application/json")
    check(isinstance(part, dict), "Nur JSON wird unterstützt", 422)
    return part.get("schema", default)


def openapi(doc):
    bounded_data(doc, 1024 * 1024, 30)
    check(
        isinstance(doc, dict)
        and str(doc.get("openapi", "")).startswith("3.")
        and isinstance(doc.get("paths"), dict),
        "OpenAPI 3.x JSON mit paths erwartet",
        422,
    )
    result = []
    for path, entry in doc["paths"].items():
        if not isinstance(entry, dict):
            continue
        for verb, op in entry.items():
            method = verb.upper()
            if method not in ("GET", "POST", "PUT", "PATCH", "DELETE") or not isinstance(op, dict):
                continue
            try:
                valid_path(path)
                check(method != "GET" or "requestBody" not in op)
                fields = json_body(op.get("requestBody", {}), {"type": "object", "properties": {}})
                check(
                    isinstance(fields, dict)
                    and fields.get("type") == "object"
                    and isinstance(fields.get("properties", {}), dict)
                    and isinstance(fields.get("required", []), list)
                )
                props = fields.get("properties", {}).copy()
                required = fields.get("required", []).copy()
                for obj in (entry, op):
                    check(isinstance(obj.get("parameters", []), list))
                    for param in obj.get("parameters", []):
                        check(
                            isinstance(param, dict)
                            and isinstance(param.get("name"), str)
                            and (
                                param.get("in") == "path"
                                or (method == "GET" and param.get("in") == "query")
                            )
                        )
                        name = param["name"]
                        props[name] = param.get("schema", {"type": "string"})
                        if param.get("required") or param.get("in") == "path":
                            required.append(name)
                inputs = schema(
                    {**fields, "properties": props, "required": list(dict.fromkeys(required))}, True
                )
                responses = op.get("responses", {})
                check(isinstance(responses, dict))
                first = next((v for k, v in responses.items() if k.startswith("2")), {})
                output = schema(json_body(first, {"type": "object"}))
            except (HTTPException, TypeError, KeyError):
                continue
            operation = str(op.get("operationId") or method + " " + path)[:160]
            result.append(
                {
                    "operation": operation,
                    "name": str(op.get("summary") or operation)[:160],
                    "description": str(op.get("description") or operation)[:2000],
                    "path": path,
                    "method": method,
                    "input": inputs,
                    "output": output,
                    "risk": "read" if method == "GET" else "write",
                }
            )
            check(len(result) <= 100, "Zu viele Funktionen · Dokument aufteilen", 413)
    check(result, "Keine unterstützte JSON-Operation. Lokale Schemas ohne Verweise verwenden.", 422)
    return result


def decode_reply(data, key):
    try:
        obj = json.loads(data)
        clean = encode(obj)
        check(not key or key not in clean, "Vertrauliche Antwort verworfen", 502)
        check(
            not re.search(r"(?i)\b(?:bearer[ ]+|sk-|ghp_)[A-Za-z0-9_-]{10,}", clean),
            "Antwort enthält Zugangsdaten",
            502,
        )
        return obj
    except (ValueError, RecursionError, TypeError):
        raise HTTPException(502, "Keine gültige JSON-Antwort") from None


async def response_data(res, key, size, expected):
    if res.content_type != "text/event-stream":
        return decode_reply(await bounded(res, size), key)
    payload = []
    total = 0
    async for line in res.content:
        total += len(line)
        check(total <= size, "MCP-Datenlimit überschritten", 502)
        if line.startswith(b"data:"):
            payload.append(line[5:].strip())
        elif not line.strip() and payload:
            frame = decode_reply(b"\n".join(payload), key)
            payload = []
            if isinstance(frame, dict) and frame.get("id") == expected:
                return frame
    raise HTTPException(502, "Unvollständige MCP-Antwort")


async def mcp(cfg, key, target, guard, limit, spec=None, args=None, submit=None):
    """One initialization, one notification, one explicit operation. No automatic retries."""
    headers = {"Accept": "application/json, text/event-stream"}

    async def call(method, params=None, notify=False):
        frame = {"jsonrpc": "2.0", "method": method}
        if not notify:
            frame["id"] = ident()
        if params is not None:
            frame["params"] = params
        is_action = method == "tools/call"
        async with request(
            cfg, key, target, headers=headers, json=frame, guard=submit if is_action else guard
        ) as res:
            if notify:
                check(res.status in (202, 204), "MCP-Initialisierung abgelehnt", 502)
                return
            if method == "initialize" and res.headers.get("Mcp-Session-Id"):
                session = res.headers["Mcp-Session-Id"]
                check(re.fullmatch(r"[!-~]{1,512}", session), "MCP-Sitzungskennung ungültig", 502)
                headers["Mcp-Session-Id"] = session
            reply = await response_data(res, key, limit if is_action else 256 * 1024, frame["id"])
        guard()
        check(
            isinstance(reply, dict)
            and reply.get("jsonrpc") == "2.0"
            and reply.get("id") == frame["id"]
            and not reply.get("error")
            and isinstance(reply.get("result"), dict),
            "MCP-Anfrage abgelehnt",
            502,
        )
        return reply["result"]

    first = await call(
        "initialize",
        {
            "protocolVersion": PROTOCOL,
            "capabilities": {},
            "clientInfo": {"name": "Chatbob", "version": "0.1"},
        },
    )
    version = first.get("protocolVersion")
    check(
        version in (PROTOCOL, "2025-06-18", "2025-03-26")
        and isinstance(first.get("capabilities"), dict)
        and "tools" in first["capabilities"],
        "Keine unterstützte MCP-Werkzeugsitzung",
        502,
    )
    headers["MCP-Protocol-Version"] = version
    await call("notifications/initialized", notify=True)
    guard()
    if spec is not None:
        reply = await call("tools/call", {"name": spec["operation"], "arguments": args})
        check(not reply.get("isError"), "MCP-Werkzeug meldet einen Fehler", 502)
        return reply.get("structuredContent", {"content": reply.get("content", [])})
    found = await call("tools/list", {})
    check(isinstance(found.get("tools"), list), "Ungültige MCP-Werkzeugliste", 502)
    result = []
    for op in found["tools"][:100]:
        if not isinstance(op, dict) or not OPERATION.fullmatch(str(op.get("name", ""))):
            continue
        try:
            input_spec = schema(op.get("inputSchema"), True)
            output_spec = schema(op.get("outputSchema", {"type": "object"}))
        except HTTPException:
            continue
        result.append(
            {
                "operation": op["name"],
                "name": str(op.get("title") or op["name"])[:160],
                "description": str(op.get("description") or op["name"])[:2000],
                "method": "POST",
                "path": "",
                "input": input_spec,
                "output": output_spec,
                "risk": "write",
            }
        )
    check(result, "Keine unterstützten MCP-Werkzeuge gefunden", 502)
    return result


async def invoke(cfg, key, target, spec, args, guard, submit):
    size = spec["maxKB"] * 1024
    if spec["protocol"] == "mcp":
        result = await mcp(cfg, key, target, guard, size, spec, args, submit)
    else:
        _, values = destination(cfg, spec, args)
        if spec["method"] == "GET":
            check(
                all(type(v) in (str, int, float, bool) for v in values.values()),
                "GET erwartet einfache Parameter",
                422,
            )
            kwargs = {
                "params": {k: str(v).lower() if type(v) is bool else str(v) for k, v in values.items()}
            }
        else:
            kwargs = {"json": values}
        async with request(cfg, key, target, spec["method"], guard=submit, **kwargs) as res:
            result = {} if res.status == 204 else decode_reply(await bounded(res, size), key)
    guard()
    bounded_data(result, size, 36)
    validate(spec["output"], result, True)
    return result
