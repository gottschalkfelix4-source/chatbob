"""Local impact checks and one-shot accounting for administrator-selected model probes."""

from contextlib import contextmanager

from .db import check, db, encode, ident, now
from .model_catalog import effective_limits
from .model_evidence import output_field, require_output_field
from .ops_metrics import http_category
from .policy import current
from .quotas import cost, estimate, record, reserve

PROBE_MESSAGES = [{"role": "user", "content": "Answer briefly: 2+3=?"}]


def probe_incident(error):
    """Only store a bounded category and random correlation code in the audit trail."""
    if error.status_code < 500:
        return {}
    # network.request maps upstream failures to 502 and emits only the status
    # number and a local phrase. Neither provider headers nor bodies are used.
    category = http_category(error.status_code)
    if error.status_code == 502 and isinstance(error.detail, str):
        prefix = error.detail.partition(" · ")[0]
        category = {
            "HTTP 401": "ProviderAuth",
            "HTTP 403": "ProviderDenied",
            "HTTP 408": "TimeoutError",
            "HTTP 429": "ProviderBusy",
            "HTTP 503": "ServiceUnavailable",
            "HTTP 504": "TimeoutError",
        }.get(prefix, category)
    return {"supportCode": ident()[:12], "failure": category}


def removal_impact(c, obj):
    """Report counts, never titles, account identifiers, model credentials or user text."""
    oid = obj["id"]
    model = obj["kind"] == "model"
    cfg = obj["meta"]
    conn = cfg["connection"] if model else oid
    resources = c.all(
        """SELECT kind,COUNT(*) n FROM resources
           WHERE json_extract(meta,'$.connection')=? OR json_extract(meta,'$.model')=? GROUP BY kind""",
        oid,
        oid,
    )
    services = [
        kind
        for kind, item in c.setting("services", {}).items()
        if item.get("connection") == conn
        and (not model or cfg["exact"] in (item.get("model"), item.get("transcriptionModel")))
    ]
    groups = 0
    if model:
        groups = c.one("SELECT count(*) n FROM groups WHERE json_extract(defaults,'$.model')=?", oid)["n"]
    waiting = c.one(
        """SELECT count(*) n FROM jobs WHERE state IN ('waiting','running')
           AND (model=? OR json_extract(reservation,'$.connection')=?)""",
        oid,
        oid,
    )["n"]
    held = c.one(
        """SELECT count(*) n FROM usage WHERE json_extract(counters,'$._held')=1
           AND (model=? OR json_extract(counters,'$.connection')=?)""",
        oid,
        oid,
    )["n"]
    values = {
        "models": sum(r["n"] for r in resources if r["kind"] == "model"),
        "resources": sum(r["n"] for r in resources if r["kind"] != "model"),
        "groups": groups,
        "services": sorted(services),
        "active": waiting + held,
    }
    return {"revision": obj["rev"], "removable": not any(values.values()), **values}


def probe_limits(model, co, report):
    """Use exactly the same hard ceilings as chat, including a lower runtime window."""
    meta = model["meta"] if model else {"reported": report or {}, "exact": (report or {}).get("id")}
    require_output_field(output_field(meta, co["meta"]))
    limits = effective_limits(meta, co["meta"])
    input_count = estimate(encode(PROBE_MESSAGES))
    check(
        not limits["input"] or limits["input"] >= input_count, "Eingabegrenze für Modelltest zu klein", 422
    )
    output = min(256, limits["output"] or 256)
    if limits["context"]:
        output = min(output, limits["context"] - input_count)
    check(output > 0, "Kontextfenster für Modelltest zu klein", 422)
    counts = {"messages": 1, "input": input_count, "output": output}
    counts["cost"] = cost(meta, counts)
    return counts


@contextmanager
def probe_reservation(p, co, model, report, verify):
    """A provider call which might have been sent without a receipt keeps its upper estimate."""
    started = now()
    jid = ident()
    usage = {}
    sent = False
    counts = probe_limits(model, co, report)

    def book(c):
        user = current(c, p.session)
        verify(c, user)
        reserved, warnings = reserve(c, user, counts, model, co)
        record(
            c,
            jid,
            {
                "owner": p.id,
                "model": model["id"] if model else co["id"],
                "reservation": {**reserved, "_held": True, "diagnostic": True},
            },
            False,
            0,
            None,
        )
        return reserved, warnings

    with db(True) as c:
        reserved, warnings = book(c)

    def before_send():
        nonlocal sent, reserved
        check(not sent, "Wiederholte Anbietertests sind gesperrt", 409)
        # A queued call may have crossed a period or group change. Re-price
        # under the write lock without ever counting our own hold twice.
        with db(True) as c:
            check(
                c.run("DELETE FROM usage WHERE id=? AND json_extract(counters,'$._held')=1", jid) == 1,
                "Testreservierung abgelaufen",
                409,
            )
            reserved, result["warnings"] = book(c)
        sent = True

    result = {
        "input": counts["input"],
        "output": counts["output"],
        "cost": counts["cost"],
        "warnings": warnings,
        "measured": False,
    }
    try:
        yield before_send, usage, result
    finally:
        result["sent"] = sent
        with db(True) as c:
            if not sent:
                c.run("DELETE FROM usage WHERE id=?", jid)
            else:
                tokens_in = usage.get("prompt_tokens", usage.get("input_tokens"))
                tokens_out = usage.get("completion_tokens", usage.get("output_tokens"))
                measured = all(type(n) is int and 0 <= n <= 10**10 for n in (tokens_in, tokens_out))
                if measured:
                    reserved.update(input=tokens_in, output=tokens_out)
                    reserved["cost"] = cost(model["meta"] if model else {}, reserved)
                    result.update(input=tokens_in, output=tokens_out, cost=reserved["cost"], measured=True)
                c.run(
                    "UPDATE usage SET counters=?,duration=?,measured=? WHERE id=?",
                    encode({**reserved, "diagnostic": True}),
                    now() - started,
                    int(measured),
                    jid,
                )
