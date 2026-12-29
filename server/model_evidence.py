"""Safe, per-model evidence carried across partial catalogue responses."""

from __future__ import annotations

from .db import check
from .model_info import OUTPUT_FIELDS


def positive(value):
    return value if type(value) is int and 0 < value <= 10**9 else None


def _stamp(report):
    return {k: report[k] for k in ("at", "source", "connectionRev") if k in report}


def _restricted(row):
    # Older saved profiles did not distinguish an absent list from an empty list.
    return bool(row.get("paramsRestricted", row.get("params")))


def retain(previous, saved, report):
    """Keep hard ceilings and explicit denials for an unchanged destination.

    A missing field is not an increase. Removing a target or rotating secrets
    passes no report at all and clears the old evidence.
    """
    if not report or not previous or previous.get("id") != report.get("id"):
        return {}
    result = {}
    stamp = _stamp(previous)
    for name in ("input", "context", "output"):
        if positive(report.get(name)):
            continue
        if prior := positive(previous.get(name)):
            result[name] = {**stamp, "value": prior}
        elif name in saved:
            result[name] = saved[name]
    if not _restricted(report):
        if _restricted(previous):
            result["parameters"] = {**stamp, "params": previous.get("params", [])}
        elif "parameters" in saved:
            result["parameters"] = saved["parameters"]
    # A negative flag only describes its own field. In particular, receiving
    # the two denials in separate responses cannot make either field usable.
    # A new positive list supersedes older choices, including stale denials.
    latest = report.get("outputFields", {})
    if not (_restricted(report) and any(latest.values())):
        prior = saved.get("outputFields", {})
        old = {**prior.get("fields", {}), **previous.get("outputFields", {})}
        missing = {k: v for k, v in old.items() if k not in latest and (not v or not any(latest.values()))}
        if missing:
            source = stamp if missing.keys() & previous.get("outputFields", {}).keys() else _stamp(prior)
            result["outputFields"] = {**source, "fields": missing}
    for field in ("caps", "deniedParams"):
        if field == "caps":
            denied = {k for k, v in previous.get(field, {}).items() if v is False}
            claimed = set(report.get(field, {}))
        else:
            denied = set(previous.get(field, ()))
            claimed = set(report.get("params", ())) | set(report.get(field, ()))
            if _restricted(report):
                continue
        existing = saved.get(field, {})
        for key in sorted((denied | existing.keys()) - claimed):
            result.setdefault(field, {})[key] = stamp if key in denied else existing[key]
    return result


def reported_limits(cfg):
    raw = cfg.get("reported") or {}
    kept = cfg.get("retained") or {}
    return {
        name: positive(raw.get(name)) or positive(kept.get(name, {}).get("value"))
        for name in ("input", "context", "output")
    }


def parameter_available(cfg, name):
    report = cfg.get("reported") or {}
    saved = cfg.get("retained") or {}
    if name in report.get("deniedParams", ()) or name in saved.get("deniedParams", {}):
        return False
    if _restricted(report) and name not in report.get("params", ()):
        return False
    if "parameters" in saved and name not in saved["parameters"]["params"]:
        return False
    feature = {"reasoning_effort": "reasoning", "response_format": "structured"}.get(name)
    if feature:
        decision = cfg.get("caps", {}).get(feature, {})
        if decision.get("state") == "unsupported":
            return False
        if report.get("caps", {}).get(feature) is False:
            return False
    return True


def output_field(cfg, connection):
    """Identify a single supported wire field. Never retry by changing parameters."""
    protocol = connection.get("protocol", "chat")
    if protocol != "chat":
        name = {
            "responses": "max_output_tokens",
            "ollama": "options.num_predict",
            "anthropic": "max_tokens",
            "google": "generationConfig.maxOutputTokens",
        }[protocol]
        return {"name": name, "source": "protocol"}
    report = cfg.get("reported") or {}
    retained = cfg.get("retained") or {}
    current = report.get("outputFields", {})
    claims = {**retained.get("outputFields", {}).get("fields", {}), **current}
    allowed = [k for k in OUTPUT_FIELDS if claims.get(k) is True]
    choice = cfg.get("outputField", "auto")
    if choice in OUTPUT_FIELDS:
        source = "manual"
    elif allowed:
        choice = allowed[0]
        source = "reported" if choice in current else "retained"
    else:
        choice = "max_tokens"
        source = "protocol"
    result = {"name": choice, "source": source}
    if claims:
        result["supported"] = [k for k in OUTPUT_FIELDS if k in allowed or not allowed and k not in claims]
        if choice not in result["supported"]:
            result["blocked"] = True
    return result


def require_output_field(info):
    check(
        not info.get("blocked"),
        "Ausgabefeld vom Anbieter nicht unterstützt · Modellprofil prüfen",
        422,
    )
    return info["name"]


def require_text_profile(cfg):
    """Keep disabled profiles inspectable so their manager can diagnose and correct them."""
    if "wireOutput" in cfg:
        require_output_field(cfg["wireOutput"])
    check(
        cfg.get("caps", {}).get("text", {}).get("state") != "unsupported",
        "Textausgabe nicht unterstützt · Modellprofil prüfen",
        422,
    )


def transport_profile(connection, profile):
    """A fresh copy for this exact model, never written to the connection or shared with its siblings."""
    if connection["protocol"] != "chat":
        return connection
    return {**connection, "_outputField": output_field(profile, connection)}


def test_evidence(profile):
    tested = dict(profile.get("testedCaps", {}))
    for name, info in profile.get("caps", {}).items():
        if info.get("state") == "tested":
            tested[name] = info
    return tested


def observed_caps(profile):
    """Reconstruct evidence without applying the operator's manual corrections."""
    report = profile.get("reported") or {}
    results = {
        key: {"state": "unsupported", **stamp, "source": "retained"}
        for key, stamp in profile.get("retained", {}).get("caps", {}).items()
    }
    for key, enabled in report.get("caps", {}).items():
        results[key] = {
            **_stamp(report),
            "state": "reported" if enabled else "unsupported",
            "source": "reported",
        }
    return {**results, **test_evidence(profile)}


def manual_cap(info):
    return info.get("state") in ("manual", "unsupported") and info.get("source") not in (
        "reported",
        "retained",
    )
