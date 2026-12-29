"""Apply trusted provider reports to existing model profiles without granting access to new models."""

from __future__ import annotations

from collections import defaultdict

from .db import check, decode, encode, now
from .model_evidence import (
    manual_cap,
    observed_caps,
    output_field,
    parameter_available,
    positive,
    reported_limits,
    retain,
    test_evidence,
)

LIMITS = ("input", "context", "output")
PRESET_URL = "https://api.airouter.ch/v1"
DEFAULTS = {"input": None, "context": 8192, "output": 1024}
AUX = ("embedding", "rerank", "stt", "tts")
LEVELS = ("none", "minimal", "low", "medium", "high", "xhigh", "max", "auto")

# https://airouter.ch/docs.html#reasoning_effort (2026-12-28). The list
# endpoint omits these. Show distinct budgets only, excluding aliases.
AI_ROUTER_EFFORT = {
    "Qwen3.8": (("none", "low", "medium", "xhigh"), "medium"),
    "Qwen4-35B-A3B": (("none", "low", "high", "xhigh"), "high"),
    "DeepSeek-V4.1-Flash": (("none", "low", "high", "max"), "high"),
    "Muse-Glimmer-1.5-30B": (("low", "medium", "high", "xhigh"), "medium"),
}
AI_ROUTER_ALIASES = {
    "Qwen3.8": {"high": "medium", "max": "xhigh"},
    "Qwen4-35B-A3B": {"medium": "high", "max": "xhigh"},
    "DeepSeek-V4.1-Flash": {"medium": "high", "xhigh": "high"},
    "Muse-Glimmer-1.5-30B": {"none": "low", "max": "xhigh"},
}
AI_ROUTER_CONTEXT = {
    "Qwen3.8": 262144,
    "Qwen4-35B-A3B": 262144,
    "DeepSeek-V4.1-Flash": 1048576,
    "Muse-Glimmer-1.5-30B": 1048576,
}
AI_ROUTER_OUTPUT = 65536
AI_ROUTER_CHECKED = 1798416000000  # 2026-12-28 UTC, https://airouter.ch/docs.html


def airouter_chat(connection):
    from .network import route

    return (
        connection["protocol"] == "chat"
        and not connection.get("internal")
        and route(connection, "chat") == PRESET_URL + "/chat/completions"
    )


def effort_profile(cfg, connection):
    """Derive controls at read time, including on installations with an older cached catalogue."""
    if not parameter_available(cfg, "reasoning_effort"):
        return {"effort": [], "effortSource": "unsupported"}
    levels = [v for v in LEVELS if v in (cfg.get("effort") or [])]
    if levels:
        return {"effort": levels, "effortSource": "catalog"}
    profile = AI_ROUTER_EFFORT.get(cfg["exact"])
    if profile and airouter_chat(connection):
        levels, default = profile
        return {
            "effort": list(levels),
            "effortDefault": default,
            "effortSource": "airouter-docs",
            "effortAliases": {"minimal": "low", **AI_ROUTER_ALIASES[cfg["exact"]]},
        }
    return {"effort": []}


def documented_caps(cfg, connection):
    """Endpoint-specific fallbacks, distinct from discovery and local test results."""
    if cfg["exact"] not in AI_ROUTER_CONTEXT or not airouter_chat(connection):
        return {}
    supported = ["text", "stream", "vision", "tools", "reasoning", "structured"]
    if cfg["exact"] == "Muse-Glimmer-1.5-30B":
        supported.append("video")
    raw = cfg.get("reported") or {}
    caps = raw.get("caps") or {}
    param_for = {"tools": "tools", "reasoning": "reasoning_effort", "structured": "response_format"}
    return {
        k: {"state": "documented", "at": AI_ROUTER_CHECKED, "source": "airouter-docs"}
        for k in supported
        if k not in cfg.get("caps", {})
        and k not in caps
        and not (k in param_for and not parameter_available(cfg, param_for[k]))
    }


def automatic_caps(cfg, connection):
    observed = observed_caps(cfg)
    return {**documented_caps({**cfg, "caps": observed}, connection), **observed}


def smallest(*values):
    return min((v for v in values if positive(v)), default=None)


def effective_limits(cfg, connection=None):
    raw = reported_limits(cfg)
    context = cfg.get("context")
    output = cfg.get("output")
    # This endpoint reports separate ceilings. Its documented combined window
    # is also binding for long input. A newer explicit report takes precedence.
    projected = cfg.get("documentedLimits", {})
    if cfg.get("exact") in AI_ROUTER_CONTEXT and (
        (connection and airouter_chat(connection)) or (connection is None and projected)
    ):
        manual = cfg.get("manualLimits")
        # A partial model list must not reactivate synthetic startup values.
        # Legacy profiles lacking ownership information remain conservative.
        if not positive(raw.get("context")):
            window = AI_ROUTER_CONTEXT[cfg["exact"]]
            if manual is not None and "context" not in manual:
                context = window
            else:
                context = smallest(context, window)
        if not positive(raw.get("output")) and manual is not None and "output" not in manual:
            output = AI_ROUTER_OUTPUT
    return {
        "context": smallest(context, cfg.get("runtime"), raw.get("context")),
        "input": smallest(cfg.get("input"), cfg.get("runtimeInput"), raw.get("input")),
        "output": smallest(output, cfg.get("runtimeOutput"), raw.get("output")),
    }


def output_profile(cfg, connection):
    # Before 0.1.2 defaultOutput could retain the 1024/2048 bootstrap value
    # indefinitely. It was never an editable preference. Derive it on read so
    # existing installations don't need a provider refresh or database rewrite.
    limits = effective_limits(cfg, connection)
    documented = {}
    if cfg.get("exact") in AI_ROUTER_CONTEXT and airouter_chat(connection):
        raw = reported_limits(cfg)
        if not positive(raw.get("context")):
            documented["context"] = AI_ROUTER_CONTEXT[cfg["exact"]]
        if not positive(raw.get("output")):
            documented["output"] = AI_ROUTER_OUTPUT
    return {
        "effectiveLimits": limits,
        "defaultOutput": limits["output"],
        "documentedLimits": documented,
        "wireOutput": output_field(cfg, connection),
    }


def enabled_params(cfg):
    return {k: v for k, v in cfg["params"].items() if parameter_available(cfg, k)}


def preset(c, co):
    # The flag is assigned by the installer, never read from Connection request JSON.
    cfg = co["meta"]
    if cfg["personal"] or cfg["internal"] or cfg["protocol"] != "chat" or cfg["url"] != PRESET_URL:
        return False
    return bool(
        co["meta"].get("preset") == "airouter"
        or c.one(
            "SELECT 1 FROM audit WHERE actor=? AND action='connection.bootstrap' AND target=?",
            co["owner"],
            co["id"],
        )
    )


def legacy_manual(cfg, starter=False):
    if cfg.get("manualLimits") is not None:
        return set(cfg["manualLimits"]) & set(LIMITS)
    previous = cfg.get("reported") or {}
    manual = {k for k in LIMITS if positive(cfg.get(k)) and cfg[k] not in (DEFAULTS[k], previous.get(k))}
    if (
        starter
        and cfg.get("context") == 32768
        and cfg.get("output") == 2048
        and (
            cfg.get("description") == "Chat und Dokumente. Manuell gesetzte Kontext- und Ausgabegrenzen."
            or any(v.get("reason") == "Startprofil" for v in cfg.get("caps", {}).values())
        )
    ):
        manual.difference_update(("context", "output"))
    return manual


def manual_on_save(body, old, starter):
    supplied = body.model_fields_set
    if "manualLimits" in supplied and body.manualLimits is not None:
        limits = set(body.manualLimits)
        if "input" in supplied and body.input is None:
            limits.discard("input")
        return limits
    if old:
        manual = legacy_manual(old, starter)
        for k in LIMITS:
            if k in supplied and getattr(body, k) != old.get(k):
                if getattr(body, k) is None:
                    manual.discard(k)
                else:
                    manual.add(k)
        return manual
    return {k for k in LIMITS if k in supplied and getattr(body, k) is not None}


def refresh(cfg, report, manual):
    """Keep author-set values and separately enforce all lower provider/runtime ceilings."""
    previous = cfg.get("reported") or {}
    prior_limits = reported_limits(cfg)
    retained = retain(previous, cfg.get("retained", {}), report)
    if retained:
        cfg["retained"] = retained
    else:
        cfg.pop("retained", None)
    cfg["manualLimits"] = [k for k in LIMITS if k in manual]
    cfg.setdefault("input", None)
    cfg["reported"] = report or {}
    if not report:
        report = {}
    limits = reported_limits(cfg)
    for k in ("input", "output"):
        if k not in manual:
            if limits[k]:
                cfg[k] = limits[k]
            elif prior_limits[k]:
                cfg[k] = DEFAULTS[k]
    cfg["separateLimits"] = False
    if "context" not in manual:
        if limits["context"]:
            cfg["context"] = limits["context"]
        elif limits["input"]:
            # There is no combined provider ceiling. This upper bound only combines
            # two separately enforced limits for clients requiring a numeric budget.
            cfg["context"] = min(10**9, limits["input"] + cfg["output"])
            cfg["separateLimits"] = True
        elif prior_limits["context"] or prior_limits["input"]:
            cfg["context"] = DEFAULTS["context"]
    cfg["effectiveLimits"] = effective_limits(cfg)
    cfg["defaultOutput"] = cfg["effectiveLimits"]["output"]
    cfg["effort"] = [v for v in report.get("effort", []) if v in LEVELS]
    # Keep neutral probes separately so removing an override can recover their
    # genuine source. A new denial invalidates a previous positive probe.
    tests = test_evidence(cfg)
    for k, value in report.get("caps", {}).items():
        if not value and previous.get("caps", {}).get(k) is not False:
            tests.pop(k, None)
    if tests:
        cfg["testedCaps"] = tests
    else:
        cfg.pop("testedCaps", None)
    caps = cfg.get("caps", {})
    observed = observed_caps({**cfg, "caps": {}})
    cfg["caps"] = {
        **observed,
        **{
            k: value
            for k, value in caps.items()
            if manual_cap(value) or (value.get("state") == "unknown" and k not in observed)
        },
    }


def cached_report(co, exact):
    cache = co["meta"].get("modelCatalog") or {}
    for row in cache.get("models", []):
        if row["id"] == exact:
            return {
                **row,
                "source": cache["source"],
                "at": cache["at"],
                "connectionRev": cache["connectionRev"],
            }
    return None


def versioned_values(profile):
    """Observing the same catalogue later must not invalidate an in-flight chat or its consent."""
    data = dict(profile)
    if data.get("reported"):
        data["reported"] = {k: v for k, v in data["reported"].items() if k != "at"}
    data["caps"] = {
        k: {name: value for name, value in cap.items() if name != "at"}
        if cap.get("source") == "reported" or cap.get("state") == "tested"
        else cap
        for k, cap in data.get("caps", {}).items()
    }
    if "testedCaps" in data:
        data["testedCaps"] = {
            k: {name: value for name, value in cap.items() if name != "at"}
            for k, cap in data["testedCaps"].items()
        }
    return data


def cache_catalog(c, p, co, rows, *, source, stamp=None):
    """Caller owns BEGIN IMMEDIATE and rechecks the connection and acting administrator."""
    stamp = stamp or now()
    cfg = co["meta"]
    check(source in ("provider", "offline"), "Quelle prüfen", 422)
    limited = set(cfg.get("allowedModels") or [])
    identified = {x["id"]: x for x in rows if not limited or x["id"] in limited}
    starter = preset(c, co)
    if starter:
        cfg["preset"] = "airouter"
        cfg.setdefault("autoServices", True)
    cache = {"at": stamp, "connectionRev": co["rev"], "source": source, "models": list(identified.values())}
    cfg["modelCatalog"] = cache
    updated = []
    for row in c.all(
        """SELECT id,meta FROM resources WHERE kind='model'
                         AND deleted IS NULL AND json_extract(meta,'$.connection')=?""",
        co["id"],
    ):
        model = decode(row["meta"])
        evidence = identified.get(model["exact"])
        if not evidence:
            continue
        previous = versioned_values(model)
        reported = {**evidence, "source": source, "at": stamp, "connectionRev": co["rev"]}
        refresh(model, reported, legacy_manual(model, starter))
        if previous == versioned_values(model):
            c.run("UPDATE resources SET meta=? WHERE id=?", encode(model), row["id"])
        else:
            c.run(
                "UPDATE resources SET rev=rev+1,meta=?,updated=? WHERE id=?",
                encode(model),
                stamp,
                row["id"],
            )
            updated.append(row["id"])
    assigned = {}
    if cfg.get("autoServices") is True and not cfg["personal"] and cfg["active"] and p.admin:
        disabled = {
            r["exact"]
            for r in c.all(
                """SELECT json_extract(meta,'$.exact') AS exact
            FROM resources WHERE kind='model' AND json_extract(meta,'$.connection')=?
            AND (deleted IS NOT NULL OR json_extract(meta,'$.active')=0)""",
                co["id"],
            )
        }
        grouped = defaultdict(list)
        for row in rows:
            if row["kind"] in AUX and not row.get("kindConflict"):
                grouped[row["kind"]].append(row["id"])
        services = c.setting("services", {})
        for name, ids in grouped.items():
            if (
                name in services
                or len(ids) != 1
                or len(ids[0]) > 250
                or ids[0] not in identified
                or ids[0] in disabled
            ):
                continue
            services[name] = {
                "connection": co["id"],
                "model": ids[0],
                "voice": "af_heart" if starter else "alloy",
                "unitPrice": None,
            }
            assigned[name] = ids[0]
            c.audit(p.id, "service.auto." + name, co["id"])
        if assigned:
            c.set("services", services)
    c.run("UPDATE resources SET meta=? WHERE id=?", encode(cfg), co["id"])
    c.audit(p.id, "catalog." + source, co["id"])
    return {"updated": updated, "assigned": assigned, "models": cache["models"]}


def inherit_connection(c, co, new_config, key_changed):
    """A changed provider target or key invalidates non-manual evidence and catalogue records."""
    old = co["meta"]
    same = not key_changed and all(
        old.get(k) == new_config.get(k)
        for k in (
            "url",
            "protocol",
            "headers",
            "header",
            "routes",
            "ca",
            "internal",
            "ips",
            "allowedModels",
        )
    )
    starter = preset(c, co)
    if starter and old.get("url") == new_config.get("url"):
        new_config["preset"] = "airouter"
    if same:
        for k in ("modelCatalog", "tests"):
            if k in old:
                new_config[k] = old[k]
        return
    for row in c.all(
        """SELECT id,meta FROM resources WHERE kind='model' AND deleted IS NULL
                         AND json_extract(meta,'$.connection')=?""",
        co["id"],
    ):
        profile = decode(row["meta"])
        profile.pop("testedCaps", None)
        profile["caps"] = {k: v for k, v in profile["caps"].items() if v.get("state") != "tested"}
        refresh(profile, None, legacy_manual(profile, starter))
        c.run(
            "UPDATE resources SET meta=?,rev=rev+1,updated=? WHERE id=?", encode(profile), now(), row["id"]
        )
