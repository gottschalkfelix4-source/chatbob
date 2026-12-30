import time
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from . import protocols
from .accounts import is_removed
from .admin import checked_limits
from .auth import User
from .db import check, db, encode, now, seal, unseal, valid
from .model_catalog import (
    DEFAULTS,
    LEVELS,
    automatic_caps,
    cache_catalog,
    cached_report,
    documented_caps,
    effort_profile,
    enabled_params,
    inherit_connection,
    legacy_manual,
    manual_on_save,
    output_profile,
    preset,
    refresh,
    versioned_values,
)
from .model_evidence import (
    manual_cap,
    output_field,
    parameter_available,
    reported_limits,
    require_output_field,
    require_text_profile,
    test_evidence,
    transport_profile,
)
from .network import headers_for, normalize, resolve, route
from .policy import current, grant, listing, make, require, resource
from .provider_diagnostics import (
    PROBE_MESSAGES,
    probe_incident,
    probe_limits,
    probe_reservation,
    removal_impact,
)
from .quotas import consumption, reserve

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
    expectedRev: int | None = Field(default=None, ge=1, strict=True)


class Model(BaseModel):
    expectedRev: int | None = Field(default=None, ge=1, strict=True)
    connectionRev: int | None = Field(default=None, ge=1, strict=True)
    catalogAt: int | None = Field(default=None, ge=1, strict=True)
    name: str
    connection: str
    exact: str
    description: str = Field(default="", max_length=2000)
    tags: list[str] = []
    icon: str = ""
    license: str = ""
    context: int = Field(default=8192, ge=1, le=1000000000, strict=True)
    input: int | None = Field(default=None, ge=1, le=1000000000, strict=True)
    output: int = Field(default=1024, ge=1, le=1000000000, strict=True)
    reported: dict = {}
    manualLimits: list[Literal["input", "context", "output"]] | None = None
    runtime: int | None = Field(None, ge=1, le=1000000000, strict=True)
    runtimeInput: int | None = Field(None, ge=1, le=1000000000, strict=True)
    runtimeOutput: int | None = Field(None, ge=1, le=1000000000, strict=True)
    outputField: Literal["auto", "max_tokens", "max_completion_tokens"] = "auto"
    resetCaps: list[str] = Field(default_factory=list, max_length=len(CAPS))
    priceIn: float | None = Field(None, ge=0, allow_inf_nan=False)
    priceOut: float | None = Field(None, ge=0, allow_inf_nan=False)
    currency: str = "EUR"
    caps: dict = {}
    params: dict = {}
    active: bool = True
    limits: dict = {}
    allowedUsers: list[str] = []
    allowedGroups: list[str] = []


def sanitized(obj, *, owner=False):
    m = obj["meta"]
    if obj["kind"] == "model":
        public = {
            k: v for k, v in m.items() if k not in ("allowedUsers", "allowedGroups", "limits", "testedCaps")
        }
        if not owner:
            public["caps"] = {
                name: {k: v for k, v in info.items() if k != "reason"}
                for name, info in m.get("caps", {}).items()
            }
        return public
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
    profile["availableParams"] = sorted(enabled_params(profile))
    profile["catalogStatus"] = catalog_status(conn, cfg)
    return {**m, "meta": profile}, {**conn, "meta": transport_profile(conn["meta"], profile)}


def catalog_status(co, cfg):
    """Absence from a list does not revoke a manually registered exact ID."""
    cache = co["meta"].get("modelCatalog")
    if not cache:
        return "manual"
    if not any(row["id"] == cfg["exact"] for row in cache["models"]):
        return "missing"
    return "partial" if cfg.get("retained") else "listed"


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
        helper = helper_model(c, p, kind, conn, sv, local)
        conn = {**conn, "meta": transport_profile(conn["meta"], helper["meta"])}
    else:
        # A service can use an ID absent from the chat catalogue. If an
        # administrator explicitly disabled that exact ID here, respect it.
        check(
            not c.one(
                """SELECT 1 FROM resources WHERE kind='model' AND deleted IS NULL
            AND json_extract(meta,'$.connection')=? AND json_extract(meta,'$.active')=0
            AND json_extract(meta,'$.exact') IN (SELECT value FROM json_each(?))""",
                conn["id"],
                encode(models),
            ),
            "Dienstmodell deaktiviert",
        )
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
    require_text_profile(model["meta"])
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
                        **sanitized(m, owner=m["owner"] == p.id),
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


def effective_routes(cfg):
    def template(stream):
        return protocols.chat_endpoint(cfg, "{model}", stream).replace("%7Bmodel%7D", "{model}")

    urls = {"models": route(cfg, "models"), "chat": template(True)}
    if cfg["protocol"] == "chat" and cfg["url"].rstrip("/") in {
        "http://voice:8189/v1",
        "http://whisper:8189/v1",
    }:
        urls.update(stt=route(cfg, "stt"), tts=route(cfg, "tts"))
    if (plain := template(False)) != urls["chat"]:
        urls["chatOnce"] = plain
    return urls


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
                    "effective": effective_routes(cfg),
                    "canProbe": can_connect(c, p, co),
                    "models": [
                        {
                            **m,
                            "meta": {
                                **m["meta"],
                                "manualLimits": sorted(legacy_manual(m["meta"], preset(c, co))),
                                **output_profile(m["meta"], cfg),
                                "documentedCaps": documented_caps(m["meta"], cfg),
                                "automaticCaps": automatic_caps(m["meta"], cfg),
                                "availableParams": sorted(enabled_params(m["meta"])),
                                "catalogStatus": catalog_status(co, m["meta"]),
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
    return effective_routes(cfg)


def check_audience(c, body, previous=None):
    """Keep retired IDs inert until deliberately replaced, never accept new unknown IDs."""
    previous = previous or {}
    for gid in set(body.allowedGroups) - set(previous.get("allowedGroups", [])):
        check(c.one("SELECT 1 FROM groups WHERE id=?", gid), "Gruppe nicht mehr vorhanden", 409)
    for uid in set(body.allowedUsers) - set(previous.get("allowedUsers", [])):
        row = c.one("SELECT id,email FROM accounts WHERE id=?", uid)
        check(row and not is_removed(row), "Konto nicht mehr vorhanden", 409)


@router.put("/connections/{oid}")
async def save_connection(oid: str, body: Connection, p: User):
    check(
        not body.autoServices or (p.admin and not body.personal),
        "Automatische Dienstzuordnung nur für zentrale Verbindungen",
        403,
    )
    if not p.admin or body.personal:
        p.need("personal")
        check(not body.allowedGroups and not body.allowedUsers, "Persönliche Verbindungen bleiben privat")
        check(
            body.personal and not body.internal and not body.ca,
            "Persönliche Verbindung erfordert öffentliches HTTPS",
        )
    if body.internal or body.ca or body.removeKey:
        p.recent()
    cfg = body.model_dump(exclude={"key", "removeKey", "approved", "name", "expectedRev"})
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
            check_audience(c, body)
            obj = make(c, p, "connection", body.name, cfg)
            oid = obj["id"]
        else:
            old = manage(c, p, oid)
            check(
                body.expectedRev in (None, old["rev"]),
                "Verbindung inzwischen geändert. Erneut öffnen.",
                409,
            )
            check(old["meta"]["personal"] == body.personal, "Besitzbereich ist fest", 422)
            check_audience(c, body, old["meta"])
            # Rotating a key or adjusting a route must not implicitly remove
            # an allowlist, clear a budget, or reactivate a paused destination.
            for name in (
                "active",
                "restricted",
                "allowedModels",
                "allowedUsers",
                "allowedGroups",
                "limits",
            ):
                if name not in body.model_fields_set and name in old["meta"]:
                    cfg[name] = old["meta"][name]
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
        saved = resource(c, oid, "connection")
        return {"id": oid, "rev": saved["rev"], "canProbe": can_connect(c, p, saved)}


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


def apply_limits(c, co, body, cfg, previous):
    # Only the server's discovery evidence can create reported/tested capability states.
    previous_report = previous.get("reported", {})
    cfg["reported"] = (
        previous_report
        if previous_report.get("source") in ("provider", "offline")
        and previous_report.get("id") == cfg["exact"]
        else {}
    )
    trusted = cached_report(co, cfg["exact"]) or cfg["reported"] or None
    cfg["retained"] = previous.get("retained", {})
    manual = manual_on_save(body, previous, preset(c, co))
    check("input" not in manual or cfg["input"] is not None, "Manuelle Eingabegrenze fehlt", 422)
    if body.manualLimits is not None:
        for name, value in DEFAULTS.items():
            if name not in manual:
                cfg[name] = value
    refresh(cfg, trusted, manual)
    check(
        cfg["context"] > cfg["output"]
        or (trusted and "output" not in manual)
        or ("context" not in manual and reported_limits(cfg)["context"]),
        "Kontext muss größer als Ausgabe sein",
        422,
    )


MODEL_BOUNDS = ("input", "context", "output", "runtime", "runtimeInput", "runtimeOutput", "outputField")


@router.post("/models/preview")
def preview_limits(body: Model, p: User):
    """Render the same computed profile as save without trusting browser-supplied evidence."""
    with db() as c:
        p = current(c, p.session)
        co = manage(c, p, body.connection)
        check(body.connectionRev in (None, co["rev"]), "Verbindung inzwischen geändert", 409)
        cfg = body.model_dump()
        cfg["exact"] = valid(body.exact, 300)
        row = c.one(
            """SELECT id FROM resources WHERE kind='model' AND deleted IS NULL
            AND json_extract(meta,'$.connection')=? AND json_extract(meta,'$.exact')=?""",
            co["id"],
            cfg["exact"],
        )
        old = manage(c, p, row["id"], "model") if row else None
        check(
            body.expectedRev is None or old and old["rev"] == body.expectedRev,
            "Modell inzwischen geändert. Erneut öffnen.",
            409,
        )
        previous = old["meta"] if old else {}
        for field in MODEL_BOUNDS:
            if field not in body.model_fields_set and field in previous:
                cfg[field] = previous[field]
        cfg["caps"] = previous.get("caps", {})
        cfg["testedCaps"] = test_evidence(previous)
        apply_limits(c, co, body, cfg, previous)
        automatic = automatic_caps(cfg, co["meta"])
        observed = {**cfg, "caps": automatic}
        return (
            {
                k: cfg.get(k)
                for k in (*MODEL_BOUNDS, "manualLimits", "reported", "retained", "separateLimits")
            }
            | output_profile(cfg, co["meta"])
            | {
                "automaticCaps": automatic,
                "offeredParams": [k for k in PARAMS if parameter_available(observed, k)],
                "catalogStatus": catalog_status(co, cfg),
            }
        )


@router.put("/models/{mid}")
def save_model(mid: str, body: Model, p: User):
    cfg = body.model_dump(exclude={"name", "expectedRev", "catalogAt", "connectionRev", "resetCaps"})
    cfg["exact"] = valid(body.exact, 300)
    checked_limits(body.limits)
    check(set(body.caps) | set(body.resetCaps) <= set(CAPS), "Fähigkeiten prüfen", 422)
    validate_params(body.params)
    with db(True) as c:
        p = current(c, p.session)
        p.recent()
        co = manage(c, p, body.connection)
        check(body.connectionRev in (None, co["rev"]), "Verbindung inzwischen geändert", 409)
        if body.catalogAt is not None:
            snapshot = cached_report(co, cfg["exact"])
            check(snapshot and snapshot["at"] == body.catalogAt, "Katalog geändert. Liste neu öffnen.", 409)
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
            check(body.expectedRev in (None, old["rev"]), "Modell inzwischen geändert. Erneut öffnen.", 409)
            check(
                old["meta"]["connection"] == body.connection and old["meta"]["exact"] == cfg["exact"],
                "Modell-ID ist fest",
                422,
            )
            previous = old["meta"]
            # The normal catalogue deliberately excludes grants and quotas.
            # Editors must submit an explicit clear, never infer it from that
            # projection. Keep every omitted field of a partial profile update.
            for name in cfg.keys() - body.model_fields_set - {"reported", "caps", "personal"}:
                if name in previous:
                    cfg[name] = previous[name]
        check_audience(c, body, previous)
        prev = previous.get("caps", {})
        cfg["caps"] = {**prev}
        cfg["testedCaps"] = test_evidence(previous)
        for key in body.resetCaps:
            cfg["caps"].pop(key, None)
        for k, v in body.caps.items():
            if prev.get(k) == v or k in body.resetCaps:
                continue
            prior = prev.get(k) or {}
            if (
                isinstance(v, dict)
                and prior.get("state") == v.get("state")
                and prior.get("source") == v.get("source")
                and (
                    prior.get("state") in ("tested", "reported")
                    or prior.get("source") in ("reported", "retained")
                    or manual_cap(prior)
                    and "reason" not in v
                )
            ):
                # The same report can acquire a new timestamp without a
                # semantic revision. Never turn its denial into an override.
                continue
            check(
                isinstance(v, dict) and v.get("state") in ("manual", "unknown", "unsupported"),
                "Fähigkeitsstatus prüfen",
                422,
            )
            if v["state"] == "unknown":
                cfg["caps"].pop(k, None)
                continue
            check(
                isinstance(v.get("reason"), str) and v["reason"].strip(),
                "Manuelle Fähigkeit begründen",
                422,
            )
            cfg["caps"][k] = {"state": v["state"], "reason": valid(v["reason"]), "at": now()}
        apply_limits(c, co, body, cfg, previous)
        if cfg["outputField"] != previous.get("outputField", "auto") and cfg["outputField"] != "auto":
            check(co["meta"]["protocol"] == "chat", "Ausgabefeld nur für Chat Completions", 422)
            require_output_field(output_field(cfg, co["meta"]))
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
        for field, audience in (("allowedUsers", "user"), ("allowedGroups", "group")):
            if field not in body.model_fields_set:
                continue
            # Do not silently renew an expired or revoked grant on a routine
            # profile save. Only a deliberate change of recipients can do so.
            before, after = set(previous.get(field, [])), set(cfg[field])
            for target in before - after:
                c.run(
                    "DELETE FROM grants WHERE object=? AND audience=? AND target=?", mid, audience, target
                )
            for target in after - before:
                grant(c, m, audience, target, ["use"])
        c.audit(p.id, "model.save", mid)
        return {"id": mid}


class ParameterPreview(BaseModel):
    model_config = ConfigDict(extra="forbid")
    models: list[str] = Field(min_length=1, max_length=4)
    mode: Literal["auto", "fast", "deep", "research", "learn", "write"] = "auto"
    local: bool = False
    params: dict = {}
    output: int | None = Field(default=None, ge=1, le=10**9, strict=True)


@router.post("/models/parameters")
def parameter_preview(body: ParameterPreview, p: User):
    """Local overrides only. A complete chat plan also accounts for the actual input and available budget."""
    from .context import parameters

    check(len(set(body.models)) == len(body.models), "Modell doppelt gewählt", 422)
    # Keep the draft intact. The chat composer omits explicit reasoning
    # effort in comparisons so every selected model may apply its own mode.
    if len(body.models) > 1:
        body.params = {k: v for k, v in body.params.items() if k != "reasoning_effort"}
    result = []
    with db() as c:
        p = current(c, p.session)
        for mid in body.models:
            m, co = get_model(c, p, mid, body.local)
            settings, origin, _ = parameters(p, m, body, [], connection=co["meta"])
            if body.output is None:
                # Never report a fabricated context reservation for an empty draft.
                settings.pop("max_tokens")
                origin.pop("max_tokens")
            result.append(
                {
                    "id": mid,
                    "name": m["name"],
                    "provider": co["name"],
                    "settings": settings,
                    "origin": origin,
                    "effectiveLimits": m["meta"]["effectiveLimits"],
                    "wireOutput": m["meta"]["wireOutput"],
                    "available": sorted(enabled_params(m["meta"])),
                    "catalogStatus": m["meta"]["catalogStatus"],
                }
            )
    return {"items": result}


@router.get("/connections/{oid}/capacity")
@router.get("/models/{oid}/capacity")
def capacity(oid: str, p: User):
    """Aggregated capacity, restricted to the same manager as each provider record."""
    with db() as c:
        p = current(c, p.session)
        obj = resource(c, oid)
        check(obj["kind"] in ("model", "connection"))
        manage(c, p, oid, obj["kind"])
        limits = obj["meta"].get("limits", {})
        usage = consumption(c, {obj["kind"]: oid}, limits, breakdown=True)
        jobs = c.all(
            """SELECT state, COUNT(*) n, min(created) oldest FROM jobs WHERE state IN ('waiting','running')
            AND (model=? OR json_extract(reservation,'$.connection')=?) GROUP BY state""",
            oid,
            oid,
        )
        return {
            **usage,
            "limits": limits,
            "at": now(),
            "queue": {r["state"]: {"count": r["n"], "oldest": r["oldest"]} for r in jobs},
        }


@router.get("/connections/{oid}/dependencies")
@router.get("/models/{oid}/dependencies")
def dependencies(oid: str, p: User):
    with db() as c:
        p = current(c, p.session)
        obj = resource(c, oid)
        check(obj["kind"] in ("model", "connection"))
        manage(c, p, oid, obj["kind"])
        return removal_impact(c, obj)


@router.post("/connections/{oid}/disable")
@router.post("/models/{oid}/disable")
def disable(oid: str, body: dict, p: User):
    """Emergency revocation is entirely local, including when DNS or the service is down."""
    with db(True) as c:
        p = current(c, p.session)
        p.recent()
        obj = resource(c, oid)
        check(obj["kind"] in ("model", "connection"))
        manage(c, p, oid, obj["kind"])
        check(
            type(body.get("revision")) is int and obj["rev"] == body["revision"],
            "Eintrag inzwischen geändert",
            409,
        )
        if obj["meta"].get("active"):
            c.run(
                "UPDATE resources SET meta=json_set(meta,'$.active',json('false')),rev=rev+1,updated=? WHERE id=?",
                now(),
                oid,
            )
            c.audit(p.id, obj["kind"] + ".disable", oid)
    return {"ok": True}


@router.delete("/connections/{oid}")
@router.delete("/models/{oid}")
def remove(oid: str, p: User, revision: int | None = None):
    with db(True) as c:
        p = current(c, p.session)
        p.recent()
        obj = resource(c, oid)
        check(obj["kind"] in ("model", "connection"))
        manage(c, p, oid, obj["kind"])
        check(revision in (None, obj["rev"]), "Eintrag inzwischen geändert", 409)
        check(
            removal_impact(c, obj)["removable"],
            "Abhängigkeiten zuerst lösen oder laufende Aufträge beenden",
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


def probe_target(c, user, oid, body, exact):
    co = manage(c, user, oid)
    check(can_connect(c, user, co), "Verbindung nicht freigegeben")
    check(body.get("connectionRev") in (None, co["rev"]), "Verbindung inzwischen geändert", 409)
    if not exact:
        return co, None
    user.need("chat")
    check(
        not co["meta"]["allowedModels"] or exact in co["meta"]["allowedModels"], "Modell nicht zugelassen"
    )
    row = c.one(
        """SELECT id,rev FROM resources WHERE kind='model' AND deleted IS NULL
        AND json_extract(meta,'$.connection')=? AND json_extract(meta,'$.exact')=?""",
        oid,
        exact,
    )
    # Direct API calls without a preview may target the current exact ID.
    # Once any binding is present, reject incomplete legacy dialogs too. A
    # deleted profile can be recreated with the same exact ID and revision.
    if {"modelId", "modelRev", "connectionRev"}.intersection(body):
        check(
            row
            and body.get("modelId") == row["id"]
            and type(body.get("modelRev")) is int
            and body["modelRev"] == row["rev"]
            and type(body.get("connectionRev")) is int,
            "Modell inzwischen geändert. Testvorschau erneut öffnen.",
            409,
        )
    model = get_model(c, user, row["id"])[0] if row else None
    return co, model


@router.post("/connections/{oid}/probe/preview")
def probe_preview(oid: str, body: dict, p: User):
    exact = valid(body.get("exact", ""), 300)
    with db() as c:
        user = current(c, p.session)
        co, model = probe_target(c, user, oid, body, exact)
        counts = probe_limits(model, co, cached_report(co, exact))
        meta = model["meta"] if model else {"reported": cached_report(co, exact) or {}}
        _, warnings = reserve(c, user, counts, model, co)
        return {
            **counts,
            "warnings": warnings,
            "currency": model["meta"].get("currency", "EUR") if model else None,
            "message": PROBE_MESSAGES[0]["content"],
            "route": protocols.chat_endpoint(co["meta"], exact, False),
            "wireOutput": output_field(meta, co["meta"]),
            "streamRoute": protocols.chat_endpoint(co["meta"], exact),
            "connectionRev": co["rev"],
            "modelId": model["id"] if model else None,
            "modelRev": model["rev"] if model else None,
        }


@router.post("/connections/{oid}/probe")
async def probe(oid: str, body: dict, p: User):
    action = body.get("action", "models")
    check(action in ("models", "chat", "stream", "cancel"), "Probe prüfen", 422)
    exact = valid(body.get("exact", ""), 300) if action != "models" else None
    if exact:
        check(body.get("confirmed") is True, "Test mit bis zu 256 Ausgabetokens bestätigen", 428)
    with db() as c:
        p = current(c, p.session)
        co, model = probe_target(c, p, oid, body, exact)
        cfg = co["meta"]
        evidence = cached_report(co, exact) if exact else None
        key = secret(c, co)

    def verify(c, user):
        fresh, target = probe_target(c, user, oid, body, exact)
        check(fresh["rev"] == co["rev"], "Verbindung geändert", 409)
        if action == "models":
            # Discovery updates cached metadata, not the connection revision.
            # Do not let a delayed response overwrite a newer catalogue.
            check(
                fresh["meta"].get("modelCatalog") == co["meta"].get("modelCatalog"),
                "Katalog geändert. Liste neu öffnen.",
                409,
            )
        if exact:
            check(
                (target and (target["id"], target["rev"])) == (model and (model["id"], model["rev"])),
                "Modell geändert",
                409,
            )
            if not model:
                check(cached_report(fresh, exact) == evidence, "Katalog geändert", 409)
        return fresh

    guard = guard_for(p, co)
    t = time.monotonic()
    report = {}
    try:
        if action == "models":
            report["models"] = await protocols.models(cfg, key, guard)
        else:
            report["exact"] = exact
            with probe_reservation(p, co, model, evidence, verify) as (send_guard, usage, spend):
                report["usage"] = spend
                spend["currency"] = model["meta"].get("currency", "EUR") if model else None
                output = ""
                limited = False
                wire = transport_profile(cfg, model["meta"] if model else {"reported": evidence or {}})
                generator = protocols.stream_response(
                    wire,
                    key,
                    exact,
                    PROBE_MESSAGES,
                    {"max_tokens": spend["output"]},
                    send_guard,
                    action != "chat",
                )
                try:
                    async for ch in generator:
                        if ch.usage:
                            usage.update(ch.usage)
                        if ch.finish in protocols.LIMIT_REASONS:
                            limited = True
                        output = (output + ch.text)[:4096]
                        if action == "cancel" and output.strip():
                            break
                finally:
                    await generator.aclose()
                if limited:
                    report["outputLimited"] = True
                    raise HTTPException(502, "Ausgabelimit bei Modelltest erreicht · Antwort unvollständig")
                check(output.strip(), "Anbieter lieferte keinen Text", 502)
                report["answer"] = (output.replace(key, "***") if key else output)[:200]
    except HTTPException as e:
        report["error"] = e.detail
        report.update(probe_incident(e))
    report.update({"at": now(), "ok": "error" not in report, "ms": round((time.monotonic() - t) * 1000)})
    guard()
    with db(True) as c:
        user = current(c, p.session)
        fresh = verify(c, user)
        cfg = fresh["meta"]
        if model:
            report["modelRev"] = model["rev"]
            report["outputField"] = model["meta"]["wireOutput"]["name"]
        if action in ("chat", "stream") and report["ok"] and model:
            obj = resource(c, model["id"])
            before = versioned_values(obj["meta"])
            tests = test_evidence(obj["meta"])
            for k in ["text", "stream"] if action == "stream" else ["text"]:
                previous = obj["meta"]["caps"].get(k, {})
                tests[k] = {"state": "tested", "at": report["at"], "connectionRev": co["rev"]}
                if manual_cap(previous):
                    continue
                obj["meta"]["caps"][k] = tests[k]
            obj["meta"]["testedCaps"] = tests
            if before == versioned_values(obj["meta"]):
                c.run("UPDATE resources SET meta=? WHERE id=?", encode(obj["meta"]), model["id"])
            else:
                c.run(
                    "UPDATE resources SET meta=?,rev=rev+1,updated=? WHERE id=?",
                    encode(obj["meta"]),
                    now(),
                    model["id"],
                )
                report["modelRev"] += 1
        cfg.setdefault("tests", {})[action] = {
            k: report[k]
            for k in (
                "at",
                "ok",
                "ms",
                "error",
                "exact",
                "supportCode",
                "failure",
                "outputLimited",
                "modelRev",
                "outputField",
            )
            if k in report
        }
        if action == "models" and report["ok"]:
            report.update(
                cache_catalog(c, user, fresh, report["models"], source="provider", stamp=report["at"])
            )
        else:
            c.run("UPDATE resources SET meta=? WHERE id=?", encode(cfg), oid)
        result = "ok" if report["ok"] else report.get("failure", "failed")
        c.audit(p.id, "probe." + action, oid, result, report.get("supportCode"))
    return report
