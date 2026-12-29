import math
import re
from collections import Counter
from decimal import Decimal

from fastapi import HTTPException

from .db import check, decode, encode, now


def estimate(text):
    # Provider tokenizers are not interchangeable. The UTF-8 byte budget errs on the safe side.
    return len(text.encode("utf-8")) + 6


def cost(meta, counts):
    if meta.get("priceIn") is None or meta.get("priceOut") is None:
        return None
    result = float(
        (counts["input"] * money(meta["priceIn"]) + counts["output"] * money(meta["priceOut"])) / 1000000
    )
    return result if math.isfinite(result) else None


def money(value):
    """Decimal input avoids rejecting an exact cap such as 0.1 + 0.2 == 0.3."""
    return Decimal(str(value))


def unit(value):
    return value.upper() if isinstance(value, str) and re.fullmatch("[a-zA-Z]{3}", value) else None


def shared_currency(name, scope, requested):
    """An occupied paid budget is denominated. Never invent an exchange rate."""
    current = {row["currency"] for row in scope["currencies"]}
    if None in requested or None in current:
        exceeded("unknownCurrency", f"{name} · Währung unbekannt, hartes Limit aktiv")
    if len(requested | current) > 1:
        exceeded(
            "mixedCurrency",
            f"{name} · Unterschiedliche Währungen im gemeinsamen Kostenlimit",
            scope["until"] if current else None,
            next(iter(current)) if len(current) == 1 else None,
        )


def ceilings(p, model=None, conn=None):
    yield "Konto", decode(p.account["limits"]), {"owner": p.id}
    for group in p.groups:
        yield group["name"], group["limits"], {"gid": group["id"]}
    if model:
        yield model["name"], model["meta"]["limits"], {"model": model["id"]}
    if conn:
        yield conn["name"], conn["meta"]["limits"], {"connection": conn["id"]}


METERS = {"messages", "input", "output", "minutes", "images", "toolSeconds", "cost"}


def exceeded(metric, detail, until=None, currency=None):
    """Keep the original API detail, plus machine-readable, non-identifying hints."""
    headers = {"X-Chatbob-Limit": metric}
    if until is not None and (metric in METERS or metric == "mixedCurrency"):
        headers["X-Chatbob-Limit-Until"] = str(until)
    if currency is not None:
        headers["X-Chatbob-Limit-Currency"] = currency
    raise HTTPException(429, detail, headers=headers)


def storage_bytes(c, selector):
    # All stored versions (including trash until purged) count for their resource owner.
    # An inherited group sees the union of current members, never duplicate users.
    if "owner" in selector:
        return c.one(
            """SELECT COALESCE(SUM(length(v.data)),0) AS size FROM versions v
                     JOIN resources r ON r.id=v.object WHERE r.owner=?""",
            selector["owner"],
        )["size"]
    if "gid" not in selector:
        return 0
    return c.one(
        """WITH RECURSIVE descendants(id) AS (
          SELECT ? UNION SELECT g.id FROM groups g,json_each(g.parents) parent JOIN descendants d ON parent.value=d.id
        ) SELECT COALESCE(SUM(length(v.data)),0) AS size FROM versions v
          JOIN resources r ON r.id=v.object WHERE ?='all' OR r.owner IN (
            SELECT m.owner FROM members m JOIN descendants d ON m.gid=d.id
          )""",
        selector["gid"],
        selector["gid"],
    )["size"]


def consumption(c, selector, limits, *, breakdown=False):
    """Fixed UTC windows. Active reservations count even across a window boundary."""
    period = max(3600000, round(limits.get("periodHours", 24) * 3600000))
    since = now() // period * period
    used = Counter()
    reserved = Counter()
    measured = Counter()
    estimated = Counter()
    currencies = {}

    def add(row, counts, active):
        if not (
            selector.get("owner") == row["owner"]
            or selector.get("gid") in counts.get("groups", [])
            or selector.get("model") == row["model"]
            or ("connection" in selector and selector["connection"] == counts.get("connection"))
        ):
            return
        target = reserved if active else used
        values = {k: v for k, v in counts.items() if k in METERS and type(v) in (float, int)}
        if "cost" in values:
            values["cost"] = money(values["cost"])
            if values["cost"] > 0:
                curr = unit(row["currency"])
                amounts = currencies.setdefault(curr, Counter())
                amounts["reserved" if active else "used"] += values["cost"]
                if not active:
                    amounts["measured" if row["measured"] else "estimated"] += values["cost"]
        target.update(values)
        if breakdown and not active:
            (measured if row["measured"] else estimated).update(values)
        if active:
            target["concurrent"] += 1
        if "cost" in counts and counts["cost"] is None:
            target["unknownCost"] += 1

    for row in c.execute(
        """SELECT u.owner,u.model,u.counters,u.at,u.measured,
        coalesce(json_extract(u.counters,'$._currency'),json_extract(legacy.meta,'$.origin.currency'),
                 json_extract(m.params,'$.currency'),CASE WHEN u.model IN ('task-email','task-push') THEN 'EUR' END) AS currency,
        (m.state IN ('queued','running') OR a.state='running' OR json_extract(u.counters,'$._held')=1) AS active
        FROM usage u LEFT JOIN media_jobs m ON m.id=u.id LEFT JOIN approvals a ON a.id=u.id
        LEFT JOIN messages legacy ON legacy.id=u.id
        WHERE (u.at>=? AND u.at<?) OR m.state IN ('queued','running') OR a.state='running' OR json_extract(u.counters,'$._held')=1""",
        (since, since + period),
    ):
        add(row, decode(row["counters"]), bool(row["active"]))
    for row in c.execute("""SELECT j.owner,j.model,j.reservation,coalesce(json_extract(j.reservation,'$._currency'),
                json_extract(legacy.meta,'$.origin.currency')) AS currency FROM jobs j
                LEFT JOIN messages legacy ON legacy.id=j.id WHERE j.state IN ('waiting','running')"""):
        add(row, decode(row["reservation"]), True)
    if "storageMB" in limits:
        used["storageMB"] = storage_bytes(c, selector) / 1048576
    total = used.copy()
    total.update(reserved)
    for group in (used, reserved, total, measured, estimated):
        if len(currencies) > 1:
            group.pop("cost", None)
        elif "cost" in group:
            group["cost"] = float(group["cost"])
    return {
        "since": since,
        "until": since + period,
        "used": dict(used),
        "reserved": dict(reserved),
        "total": dict(total),
        "currencies": [
            {"currency": key, **{k: float(v) for k, v in amounts.items()}}
            for key, amounts in sorted(currencies.items(), key=lambda x: x[0] or "")
        ],
        **({"measured": dict(measured), "estimated": dict(estimated)} if breakdown else {}),
    }


def fit_chat_outputs(c, p, requests):
    """Share remaining tokens/cost across automatic answers before atomic reservation.

    Requests are (model, connection, counts) triples. Explicit user limits never
    pass here. reserve() is still authoritative, including for unknown prices.
    """
    pools = {}
    for model, conn, counts in requests:
        for name, limits, selector in ceilings(p, model, conn):
            if "output" not in limits and "cost" not in limits:
                continue
            key = tuple(selector.items())
            if key not in pools:
                scope = consumption(c, selector, limits)
                pools[key] = (name, limits, scope, [])
            pools[key][3].append((model["meta"], counts))
    for name, limits, scope, items in pools.values():
        total = scope["total"]
        if "output" in limits:
            left = int(limits["output"] - total.get("output", 0))
            if left < len(items):
                exceeded("output", f"{name} · Kontingent für Ausgabetokens ausgeschöpft", scope["until"])
            # Satisfy smaller ceilings first. Split the remainder across the
            # other answers so one large model cannot starve the comparison.
            for index, (_, counts) in enumerate(sorted(items, key=lambda x: x[1]["output"])):
                counts["output"] = min(counts["output"], left // (len(items) - index))
                left -= counts["output"]
        if "cost" not in limits or any(cost(meta, counts) is None for meta, counts in items):
            continue
        units = {unit(meta.get("currency", "EUR")) for meta, counts in items if cost(meta, counts)}
        if not units:
            continue
        shared_currency(name, scope, units)
        left = money(limits["cost"]) - money(total.get("cost", 0))
        if sum(money(cost(meta, counts)) for meta, counts in items) <= left:
            continue
        # Scale the payable part of each answer. Use the same unit prices
        # and arithmetic as reserve(), including the cost of the entire input.
        fixed = sum(money(cost(meta, {**counts, "output": 1})) for meta, counts in items)
        if fixed > left:
            exceeded(
                "cost",
                f"{name} · Kostenlimit für Eingabe und Antwort ausgeschöpft",
                scope["until"],
                next(iter(units)),
            )
        extra = sum((counts["output"] - 1) * money(meta["priceOut"]) / 1000000 for meta, counts in items)
        if extra > 0:
            for meta, counts in items:
                if meta["priceOut"]:
                    counts["output"] = 1 + min(
                        counts["output"] - 1, int((counts["output"] - 1) * (left - fixed) / extra)
                    )


def reserve(c, p, values, model=None, conn=None, *, projection=None, currency=None):
    """Persist only under BEGIN IMMEDIATE. A comparison preview shares one scratch projection."""
    candidate = {
        "owner": p.id,
        "groups": sorted(p.gids),
        "connection": conn["id"] if conn else None,
        **values,
    }
    if "cost" in values:
        candidate["_currency"] = unit(
            currency if currency is not None else (model["meta"].get("currency", "EUR") if model else "EUR")
        )
    warnings = []
    for name, limits, selector in ceilings(p, model, conn):
        if not limits:
            continue
        result = consumption(c, selector, limits)
        total = result["total"]
        pending = (
            projection.setdefault(tuple(selector.items()), Counter())
            if projection is not None
            else Counter()
        )
        for key, bound in limits.items():
            if key in ("periodHours", "warn", "fileMB", "storageMB") or (
                key != "concurrent" and key not in values
            ):
                continue
            add = 1 if key == "concurrent" else values[key]
            if add is None:
                exceeded("unknownCost", f"{name} · Kosten unbekannt, hartes Limit aktiv")
            if key == "cost":
                if add == 0:
                    continue
                requested = {candidate["_currency"]}
                if "_currency" in pending:
                    requested.add(pending["_currency"])
                shared_currency(name, result, requested)
                pending["_currency"] = candidate["_currency"]
                current = money(total.get(key, 0)) + pending[key]
                bound, add = money(bound), money(add)
            else:
                current = total.get(key, 0) + pending[key]
            if current + add > bound:
                exceeded(
                    key,
                    f"{name} · Kontingent {key} ({current} + {add} > {bound})",
                    result["until"],
                    candidate.get("_currency") if key == "cost" else None,
                )
            if bound and float((current + add) / bound) >= limits.get("warn", 80) / 100:
                warnings.append({"limit": name, "key": key, "until": result["until"]})
            pending[key] += add
    return candidate, warnings


def file_budget(c, p, size, owner=None):
    for name, limits, selector in ceilings(p):
        if "fileMB" in limits:
            check(size <= limits["fileMB"] * 1048576, name + " · Datei zu groß", 413)
    if owner and owner != p.id:
        from .policy import principal

        p = principal(c, owner, allow_inactive=True)
    for name, limits, selector in ceilings(p):
        if "storageMB" in limits:
            check(
                storage_bytes(c, selector) + size <= limits["storageMB"] * 1048576,
                name + " · Speicherlimit erreicht",
                413,
            )


def record(c, jid, job, measured, elapsed, first):
    c.run(
        "INSERT OR IGNORE INTO usage VALUES(?,?,?,?,?,?,?,?)",
        jid,
        job["owner"],
        job["model"],
        now(),
        encode(job["reservation"]),
        int(measured),
        elapsed,
        first,
    )
