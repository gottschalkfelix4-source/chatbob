import time
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from . import protocols
from .admin import checked_limits
from .auth import User
from .db import check, db, encode, now, seal, unseal, valid
from .model_catalog import (
    LEVELS,
    cache_catalog,
    cached_report,
    documented_caps,
    effort_profile,
    enabled_params,
    inherit_connection,
    manual_on_save,
    output_profile,
    preset,
    refresh,
)
from .network import headers_for, normalize, resolve, route
from .policy import current, grant, listing, make, require, resource

router = APIRouter(prefix="/api")
CAPS = [
    "text",
    "stream",
    "vision",
    "audio",
    "video",
    "file",
    "imageOut",
    "audioOut",
    "tools",
    "parallel",
    "structured",
    "reasoning",
    "cache",
    "realtime",
]
PARAMS = [
    "temperature",
    "top_p",
    "top_k",
    "seed",
    "frequency_penalty",
    "presence_penalty",
    "stop",
    "reasoning_effort",
    "response_format",
]
SERVICE_RIGHTS = {
    "embedding": "knowledge",
    "rerank": "knowledge",
    "stt": "voice",
    "tts": "voice",
    "image": "media",
    "video": "media",
    "audio": "media",
    "search": "web",
    "social": "web",
    "realtime": "voice",
    "title": "chat",
    "summary": "chat",
    "memory": "memory",
    "ocr": "knowledge",
}
HELPERS = {"title", "summary", "memory", "ocr"}
SERVICES = list(SERVICE_RIGHTS)


class Connection(BaseModel):
    model_config = ConfigDict(extra="ignore")
    name: str
    url: str
    protocol: Literal["chat", "responses", "ollama", "anthropic", "google"] = "chat"
    description: str = Field(default="", max_length=1500)
    icon: str = Field(default="", max_length=40)
    environment: str = Field(default="", max_length=120)
    header: str = "Authorization"
    headers: dict[str, str] = {}
    routes: dict[str, str] = {}
    internal: bool = False
    forwarding: bool = True
    personal: bool = False
    timeout: int = Field(default=180, ge=2, le=1800)
    idle: int = Field(default=90, ge=1, le=600)
    connect: int = Field(default=12, ge=1, le=90)
    queue: int = Field(default=300, ge=1, le=3600)
    ca: str = Field(default="", max_length=65536)
    active: bool = True
    priority: int = 0
    key: str | None = Field(default=None, max_length=8192)
    removeKey: bool = False
    approved: bool = False
    allowedModels: list[str] = []
    limits: dict = {}
    allowedUsers: list[str] = []
    allowedGroups: list[str] = []
    restricted: bool = False
    autoServices: bool = Field(False, strict=True)


class Model(BaseModel):
    name: str
    connection: str
    exact: str
    description: str = Field(default="", max_length=2000)
    tags: list[str] = []
    icon: str = ""
    license: str = ""
    context: int = Field(default=8192, ge=256, le=1000000000)
    input: int | None = Field(default=None, ge=1, le=1000000000, strict=True)
    output: int = Field(default=1024, ge=1, le=1000000000)
    reported: dict = {}
    manualLimits: list[Literal["input", "context", "output"]] | None = None
    runtime: int | None = Field(None, ge=256, le=1000000000)
    priceIn: float | None = Field(None, ge=0, allow_inf_nan=False)
    priceOut: float | None = Field(None, ge=0, allow_inf_nan=False)
    currency: str = "EUR"
    caps: dict = {}
    params: dict = {}
    active: bool = True
    limits: dict = {}
    allowedUsers: list[str] = []
    allowedGroups: list[str] = []


def sanitized(obj):
    m = obj["meta"]
    if obj["kind"] == "model":
        return {k: v for k, v in m.items() if k not in ("allowedUsers", "allowedGroups", "limits")}
    return {k: m[k] for k in ("url", "protocol", "internal", "forwarding", "active", "personal")}


def external(conn):
    return not conn["meta"]["internal"] or conn["meta"]["forwarding"]


def can_connect(c, p, conn):
    m = conn["meta"]
    return bool(
        (not m["internal"] or c.setting("allowInternal", False))
        and m["active"]
        and (
            (m["personal"] and p.id == conn["owner"] and "personal" in p.rights)
            or (
                not m["personal"]
                and (
                    (
                        not m.get("restricted")
                        and (p.admin or (not m["allowedUsers"] and not m["allowedGroups"]))
                    )
                    or p.id in m["allowedUsers"]
                    or set(m["allowedGroups"]) & p.gids
                )
            )
        )
    )


def manage(c, p, oid, kind="connection"):
    obj = resource(c, oid, kind)
    if obj["meta"].get("personal"):
        p.need("personal")
        check(obj["owner"] == p.id)
    else:
        p.require_admin()
        co = resource(c, obj["meta"]["connection"], "connection") if kind == "model" else obj
        check(
            not co["meta"].get("restricted") or co["owner"] == p.id,
            "Nur der Eigentümer verwaltet diese Verbindung",
        )
    return obj


def secret(c, conn):
    rec = c.one("SELECT secret FROM vault WHERE id=?", conn["id"])
    return unseal(rec["secret"]) if rec else ""


def get_model(c, p, mid, local=False):
    p.need("chat")
    m = require(c, p, mid, "model", "use")
    cfg = m["meta"]
    conn = resource(c, cfg["connection"], "connection")
    check(cfg["active"] and can_connect(c, p, conn), "Modell oder Verbindung nicht freigegeben")
    check(
        not conn["meta"]["allowedModels"] or cfg["exact"] in conn["meta"]["allowedModels"],
        "Modell nicht zugelassen",
    )
    check(not local or not external(conn), "Nur lokal · dieses Modell darf Daten weiterleiten")
    # Use the same non-persistent profile in the picker and in send/plan validation.
    profile = {**cfg, **effort_profile(cfg, conn["meta"]), **output_profile(cfg, conn["meta"])}
    profile["documentedCaps"] = documented_caps(cfg, conn["meta"])
    return {**m, "meta": profile}, conn


def guard_for(p, conn, feature=None, mid=None, service=None, extra=None):
    def verify():
        with db() as c:
            user = current(c, p.session)
            if feature:
                user.need(feature)
            if mid:
                _, fresh = get_model(c, user, mid)
            elif service:
                fresh, _, _ = service_for(c, user, service, False, True)
            else:
                fresh = manage(c, user, conn["id"])
                check(can_connect(c, user, fresh))
            check(fresh["id"] == conn["id"] and fresh["rev"] == conn["rev"], "Verbindung geändert", 409)
            if extra:
                extra(c, user)

    return verify


def service_for(c, p, kind, local, consent):
    check(kind in SERVICE_RIGHTS, "Unbekannter Dienst", 422)
    p.need(SERVICE_RIGHTS[kind])
    sv = c.setting("services", {}).get(kind)
    check(sv, f"Dienst nicht eingerichtet · {kind}", 409)
    conn = resource(c, sv["connection"], "connection")
    check(not conn["meta"]["personal"] and can_connect(c, p, conn), "Dienst nicht freigegeben")
    models = [sv["model"]]
    if kind == "realtime":
        models.append(sv.get("transcriptionModel"))
    check(
        all(models)
        and (not conn["meta"]["allowedModels"] or set(models) <= set(conn["meta"]["allowedModels"])),
        "Dienstmodell nicht freigegeben",
    )
    check(not (local and external(conn)), "Nur lokal · externer Dienst gesperrt")
    check(not external(conn) or consent is True, "Externer Versand nicht bestätigt", 428)
    if kind in HELPERS:
        helper_model(c, p, kind, conn, sv, local)
    return conn, sv, secret(c, conn)


def helper_model(c, p, kind, conn, sv, local):
    row = c.one(
        """SELECT id FROM resources WHERE kind='model' AND deleted IS NULL
        AND json_extract(meta,'$.connection')=? AND json_extract(meta,'$.exact')=?""",
        conn["id"],
        sv["model"],
    )
    check(row, "Zuerst das Dienstmodell als Chatmodell freigeben", 409)
    model, _ = get_model(c, p, row["id"], local)
    if kind == "ocr":
        check(
            conn["meta"]["protocol"] == "chat"
            and model["meta"]["caps"].get("vision", {}).get("state") in ("manual", "tested"),
            "Für OCR ist ein freigegebenes Bildmodell mit Chat Completions nötig",
            422,
        )
    return model


@router.get("/catalog")
def catalog(p: User):
    with db() as c:
        result = []
        if "chat" in p.rights:
            for m in listing(c, p, "model", "use"):
                try:
                    m, co = get_model(c, p, m["id"])
                except HTTPException:
                    continue
                result.append(
                    {
                        "id": m["id"],
                        "rev": m["rev"],
                        "name": m["name"],
                        **sanitized(m),
                        "provider": co["name"],
                        "target": co["meta"]["url"],
                        "protocol": co["meta"]["protocol"],
                        "external": external(co),
                        "gateway": co["meta"]["forwarding"],
                        "connectionRev": co["rev"],
                        "priority": co["meta"]["priority"],
                    }
                )
        services = {}
        for kind, sv in c.setting("services", {}).items():
            try:
                co, _, _ = service_for(c, p, kind, False, True)
                services[kind] = {
                    **sv,
                    "provider": co["name"],
                    "external": external(co),
                    "target": co["meta"]["url"],
                    "rev": co["rev"],
                }
            except HTTPException:
                pass
        if "web" in p.rights and builtin_search_enabled(c):
            services["search"] = {
                "provider": "Chatbob",
                "builtin": True,
                "model": "builtin",
                "connection": "builtin",
                "external": True,
                "rev": 1,
                "target": "Chatbob · öffentliche Websuche und Seitenabruf",
            }
        return {"models": sorted(result, key=lambda r: -r["priority"]), "services": services}


def builtin_search_enabled(c):
    # Never silently route around an inaccessible or disabled configured service.
    return "search" not in c.setting("services", {}) and c.setting("builtinSearch", True)


@router.get("/connections")
def connections(p: User):
    check(p.admin or "personal" in p.rights)
    with db() as c:
        items = []
        for co in listing(c, p, "connection", "manage"):
            cfg = co["meta"]
            if cfg.get("restricted") and co["owner"] != p.id:
                continue
            items.append(
                {
                    **co,
                    "keySet": bool(c.one("SELECT 1 FROM vault WHERE id=?", co["id"])),
                    "external": external(co),
                    "effective": {k: route(cfg, k) for k in ("models", "chat")},
                    "models": [
                        {
                            **m,
                            "meta": {
                                **m["meta"],
                                **output_profile(m["meta"], cfg),
                                "documentedCaps": documented_caps(m["meta"], cfg),
                            },
                        }
                        for m in listing(c, p, "model", "manage")
                        if m["meta"]["connection"] == co["id"]
                    ],
                }
            )
        return {"items": items, "caps": CAPS, "params": PARAMS, "services": SERVICES}


@router.post("/connections/preview")
def preview(body: Connection, p: User):
    check(p.admin or "personal" in p.rights)
    cfg = body.model_dump()
    return {k: route(cfg, k) for k in ("models", "chat")}


@router.put("/connections/{oid}")
async def save_connection(oid: str, body: Connection, p: User):
    check(
        not body.autoServices or (p.admin and not body.personal),
        "Automatische Dienstzuordnung nur für zentrale Verbindungen",
        403,
    )
    if not p.admin or body.personal:
        p.need("personal")
        check(
            body.personal and not body.internal and not body.ca,
            "Persönliche Verbindung erfordert öffentliches HTTPS",
        )
    if body.internal or body.ca or body.removeKey:
        p.recent()
    cfg = body.model_dump(exclude={"key", "removeKey", "approved", "name"})
    cfg["url"] = normalize(cfg["url"])
    checked_limits(cfg["limits"])
    if body.internal:
        with db() as c:
            check(c.setting("allowInternal", False), "Interne Ziele in der Verwaltung freigeben")
        check(body.approved, "Internes Ziel ausdrücklich bestätigen", 422)
    cfg["ips"] = await resolve(cfg["url"], body.internal)
    if not body.internal:
        cfg["ips"] = []
        cfg["forwarding"] = True
    for act in ["chat", "models", *cfg["routes"]]:
        route(cfg, act)
    headers_for(cfg, body.key or "test")
    with db(True) as c:
        p = current(c, p.session)
        p.recent()
        if body.personal:
            p.need("personal")
        else:
            p.require_admin()
        if body.internal:
            check(c.setting("allowInternal", False), "Interne Ziele in der Verwaltung freigeben")
        key = body.key
        if key is not None:
            check(
                not key or (key.strip() and key.isascii() and all(31 < ord(ch) < 127 for ch in key)),
                "Schlüssel prüfen",
                422,
            )
        if oid == "new":
            obj = make(c, p, "connection", body.name, cfg)
            oid = obj["id"]
        else:
            old = manage(c, p, oid)
            check(old["meta"]["personal"] == body.personal, "Besitzbereich ist fest", 422)
            if not key and not body.removeKey and secret(c, old):
                check(
                    all(
                        old["meta"][k] == cfg[k]
                        for k in ("url", "ips", "ca", "header", "internal", "protocol", "routes")
                    ),
                    "Bei Zielwechsel Schlüssel neu eingeben oder entfernen",
                    422,
                )
            if "autoServices" not in body.model_fields_set:
                cfg["autoServices"] = cfg["url"] == old["meta"]["url"] and old["meta"].get(
                    "autoServices", preset(c, old)
                )
            inherit_connection(c, old, cfg, bool(key or body.removeKey))
            c.run(
                "UPDATE resources SET meta=?,name=?,rev=rev+1,updated=? WHERE id=?",
                encode(cfg),
                valid(body.name),
                now(),
                oid,
            )
        if body.removeKey:
            c.run("DELETE FROM vault WHERE id=?", oid)
        elif key:
            c.run("INSERT OR REPLACE INTO vault VALUES(?,?)", oid, seal(key.strip()))
        check(
            cfg["internal"] or bool(c.one("SELECT id FROM vault WHERE id=?", oid)),
            "Für externe Ziele Schlüssel hinterlegen",
            422,
        )
        c.audit(p.id, "connection.save", oid)
        return {"id": oid}


def validate_params(cfg):
    check(set(cfg) <= set(PARAMS), "Parameter wird nicht unterstützt", 422)
    for k, v in cfg.items():
        if k == "stop":
            check(
                isinstance(v, list)
                and len(v) <= 8
                and all(isinstance(s, str) and len(s) <= 200 for s in v),
                "Stop-Sequenz prüfen",
                422,
            )
        elif k == "reasoning_effort":
            check(v in LEVELS, "Denkaufwand prüfen", 422)
        elif k == "response_format":
            check(v in ({"type": "text"}, {"type": "json_object"}), "Antwortformat prüfen", 422)
        else:
            check(type(v) in (int, float) and -1e10 < v < 1e10, "Modellparameter prüfen", 422)


@router.put("/models/{mid}")
def save_model(mid: str, body: Model, p: User):
    cfg = body.model_dump(exclude={"name"})
    cfg["exact"] = valid(body.exact, 300)
    checked_limits(body.limits)
    check(set(body.caps) <= set(CAPS), "Fähigkeiten prüfen", 422)
    validate_params(body.params)
    with db(True) as c:
        p = current(c, p.session)
        p.recent()
        co = manage(c, p, body.connection)
        cfg["personal"] = co["meta"]["personal"]
        check(
            not (cfg["personal"] and (body.allowedUsers or body.allowedGroups)),
            "Persönliche Modelle bleiben privat",
        )
        check(
            not c.one(
                """SELECT 1 FROM resources WHERE kind='model' AND id!=? AND json_extract(meta,'$.connection')=?
         AND json_extract(meta,'$.exact')=? AND deleted IS NULL""",
                mid,
                body.connection,
                cfg["exact"],
            ),
            "Dieses Modell gibt es hier bereits",
            409,
        )
        previous = {}
        if mid != "new":
            old = manage(c, p, mid, "model")
            check(
                old["meta"]["connection"] == body.connection and old["meta"]["exact"] == cfg["exact"],
                "Modell-ID ist fest",
                422,
            )
            previous = old["meta"]
            for name in ("input", "context", "output", "runtime", "params"):
                if name not in body.model_fields_set and name in previous:
                    cfg[name] = previous[name]
        prev = previous.get("caps", {})
        cfg["caps"] = {**prev}
        for k, v in body.caps.items():
            if prev.get(k) == v:
                continue
            check(
                isinstance(v, dict) and v.get("state") in ("manual", "unknown", "unsupported"),
                "Fähigkeitsstatus prüfen",
                422,
            )
            cfg["caps"][k] = {"state": v["state"], "reason": valid(v.get("reason", "Manuell")), "at": now()}
        # Only the server's discovery evidence can create reported/tested capability states.
        previous_report = previous.get("reported", {})
        cfg["reported"] = (
            previous_report
            if previous_report.get("source") in ("provider", "offline")
            and previous_report.get("id") == cfg["exact"]
            else {}
        )
        trusted = cached_report(co, cfg["exact"]) or cfg["reported"] or None
        manual = manual_on_save(body, previous, preset(c, co))
        check("input" not in manual or cfg["input"] is not None, "Manuelle Eingabegrenze fehlt", 422)
        refresh(cfg, trusted, manual)
        check(
            cfg["context"] > cfg["output"] or (trusted and "output" not in manual),
            "Kontext muss größer als Ausgabe sein",
            422,
        )
        for param, value in cfg["params"].items():
            if param in previous.get("params", {}) and value == previous["params"][param]:
                continue
            check(param in enabled_params(cfg), "Parameter nicht vom Modell unterstützt · " + param, 422)
            if param == "reasoning_effort":
                profile = effort_profile(cfg, co["meta"])
                check(
                    profile.get("effortSource") != "unsupported"
                    and (not profile["effort"] or value in profile["effort"]),
                    "Denkaufwand nicht unterstützt",
                    422,
                )
        if mid == "new":
            m = make(c, p, "model", body.name, cfg)
            mid = m["id"]
        else:
            c.run(
                "UPDATE resources SET meta=?,name=?,updated=?,rev=rev+1 WHERE id=?",
                encode(cfg),
                valid(body.name),
                now(),
                mid,
            )
            m = resource(c, mid)
        c.run("DELETE FROM grants WHERE object=?", mid)
        for group in body.allowedGroups:
            grant(c, m, "group", group, ["use"])
        for uid in body.allowedUsers:
            grant(c, m, "user", uid, ["use"])
        c.audit(p.id, "model.save", mid)
        return {"id": mid}


@router.delete("/connections/{oid}")
@router.delete("/models/{oid}")
def remove(oid: str, p: User):
    with db(True) as c:
        p = current(c, p.session)
        p.recent()
        obj = resource(c, oid)
        check(obj["kind"] in ("model", "connection"))
        manage(c, p, oid, obj["kind"])
        check(
            not c.one(
                """SELECT id FROM resources WHERE json_extract(meta,'$.connection')=?
            OR json_extract(meta,'$.model')=?""",
                oid,
                oid,
            )
            and not any(s["connection"] == oid for s in c.setting("services", {}).values()),
            "Abhängige Dienste oder Modelle zuerst entfernen",
            409,
        )
        c.run("DELETE FROM resources WHERE id=?", oid)
        c.audit(p.id, "provider.delete", oid)
    return {"ok": True}


@router.put("/services/{kind}")
def service(kind: str, body: dict, p: User):
    p.require_admin()
    check(kind in SERVICES, "Unbekannter Dienst", 422)
    with db(True) as c:
        p = current(c, p.session)
        p.require_admin()
        p.recent()
        services = c.setting("services", {})
        if kind in services:
            manage(c, p, services[kind]["connection"])
        if kind == "search":
            builtin = body.get("connection") == "builtin"
            c.set("builtinSearch", builtin)
            if builtin:
                body = {}
        if not body.get("connection"):
            services.pop(kind, None)
        else:
            co = manage(c, p, body["connection"])
            check(not co["meta"]["personal"])
            services[kind] = {
                "connection": co["id"],
                "model": valid(body.get("model", "default"), 250),
                "voice": valid(body.get("voice") or "alloy", 80),
            }
            if kind == "realtime":
                services[kind].update(
                    transcriptionModel=valid(body.get("transcriptionModel"), 250),
                    voice=valid(body.get("voice"), 80),
                    model=valid(body.get("model"), 250),
                )
                allowed = co["meta"]["allowedModels"]
                check(
                    not allowed
                    or {services[kind]["model"], services[kind]["transcriptionModel"]} <= set(allowed),
                    "Dienstmodell nicht freigegeben",
                    422,
                )
            if kind in HELPERS:
                helper_model(c, p, kind, co, services[kind], False)
            if kind in ("image", "video", "audio", "embedding", "rerank", "stt", "tts", "realtime"):
                price = body.get("unitPrice")
                check(
                    price is None or type(price) in (float, int) and 0 <= price <= 10**6,
                    "Dienstpreis in EUR prüfen",
                    422,
                )
                services[kind]["unitPrice"] = price
        c.set("services", services)
        c.audit(p.id, "service." + kind)
        return services


@router.post("/connections/{oid}/probe")
async def probe(oid: str, body: dict, p: User):
    action = body.get("action", "models")
    check(action in ("models", "chat", "stream", "cancel"), "Probe prüfen", 422)
    with db() as c:
        co = manage(c, p, oid)
        cfg = co["meta"]
        key = secret(c, co)
    guard = guard_for(p, co)
    t = time.monotonic()
    report = {}
    exact = body.get("exact", "")
    try:
        if action == "models":
            report["models"] = await protocols.models(cfg, key, guard)
        else:
            check(body.get("confirmed") is True, "Test mit bis zu 256 Ausgabetokens bestätigen", 428)
            exact = valid(exact, 300)
            check(not cfg["allowedModels"] or exact in cfg["allowedModels"])
            output = ""
            generator = protocols.stream_response(
                cfg,
                key,
                exact,
                [{"role": "user", "content": "Answer briefly: 2+3=?"}],
                {"max_tokens": 256},
                guard,
                action != "chat",
            )
            try:
                async for ch in generator:
                    output += ch.text
                    if action == "cancel" and output:
                        break
            finally:
                await generator.aclose()
            check(output.strip(), "Anbieter lieferte keinen Text", 502)
            report["answer"] = output[:200].replace(key, "***") if key else output[:200]
    except HTTPException as e:
        report["error"] = e.detail
    report.update({"at": now(), "ok": "error" not in report, "ms": round((time.monotonic() - t) * 1000)})
    guard()
    with db(True) as c:
        user = current(c, p.session)
        fresh = manage(c, user, oid)
        check(fresh["rev"] == co["rev"] and can_connect(c, user, fresh), "Verbindung geändert", 409)
        cfg = fresh["meta"]
        cfg.setdefault("tests", {})[action] = {
            k: report[k] for k in ("at", "ok", "ms", "error") if k in report
        }
        if action == "models" and report["ok"]:
            report.update(
                cache_catalog(c, user, fresh, report["models"], source="provider", stamp=report["at"])
            )
        else:
            c.run("UPDATE resources SET meta=? WHERE id=?", encode(cfg), oid)
        c.audit(p.id, "probe." + action, oid, "ok" if report["ok"] else "failed")
        if action in ("chat", "stream") and report["ok"]:
            m = c.one(
                """SELECT id FROM resources WHERE kind='model' AND json_extract(meta,'$.connection')=?
                  AND json_extract(meta,'$.exact')=?""",
                oid,
                exact,
            )
            if m:
                obj = resource(c, m["id"])
                for k in ["text", "stream"] if action == "stream" else ["text"]:
                    previous = obj["meta"]["caps"].get(k, {})
                    if (
                        previous.get("state") in ("manual", "unsupported")
                        and previous.get("source") != "reported"
                    ):
                        continue
                    obj["meta"]["caps"][k] = {"state": "tested", "at": now(), "connectionRev": co["rev"]}
                c.run(
                    "UPDATE resources SET meta=?,rev=rev+1,updated=? WHERE id=?",
                    encode(obj["meta"]),
                    now(),
                    m["id"],
                )
    return report
