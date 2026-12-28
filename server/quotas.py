from collections import Counter

from .db import check, decode, encode, now


def estimate(text):
    # Provider tokenizers are not interchangeable. The UTF-8 byte budget errs on the safe side.
    return len(text.encode("utf-8")) + 6


def cost(meta, counts):
    if meta.get("priceIn") is None or meta.get("priceOut") is None:
        return None
    return (counts["input"] * meta["priceIn"] + counts["output"] * meta["priceOut"]) / 1000000


def ceilings(p, model=None, conn=None):
    yield "Konto", decode(p.account["limits"]), {"owner": p.id}
    for group in p.groups:
        yield group["name"], group["limits"], {"gid": group["id"]}
    if model:
        yield model["name"], model["meta"]["limits"], {"model": model["id"]}
    if conn:
        yield conn["name"], conn["meta"]["limits"], {"connection": conn["id"]}


METERS = {"messages", "input", "output", "minutes", "images", "toolSeconds", "cost"}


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


def consumption(c, selector, limits):
    """Fixed UTC windows. Active reservations count even across a window boundary."""
    period = max(3600000, round(limits.get("periodHours", 24) * 3600000))
    since = now() // period * period
    used = Counter()
    reserved = Counter()

    def add(row, counts, active):
        if not (
            selector.get("owner") == row["owner"]
            or selector.get("gid") in counts.get("groups", [])
            or selector.get("model") == row["model"]
            or ("connection" in selector and selector["connection"] == counts.get("connection"))
        ):
            return
        target = reserved if active else used
        target.update({k: v for k, v in counts.items() if k in METERS and type(v) in (float, int)})
        if active:
            target["concurrent"] += 1
        if "cost" in counts and counts["cost"] is None:
            target["unknownCost"] += 1

    for row in c.execute(
        """SELECT u.owner,u.model,u.counters,u.at,
        (m.state IN ('queued','running') OR a.state='running' OR json_extract(u.counters,'$._held')=1) AS active
        FROM usage u LEFT JOIN media_jobs m ON m.id=u.id LEFT JOIN approvals a ON a.id=u.id
        WHERE u.at>=? OR m.state IN ('queued','running') OR a.state='running' OR json_extract(u.counters,'$._held')=1""",
        (since,),
    ):
        add(row, decode(row["counters"]), bool(row["active"]))
    for row in c.execute("SELECT owner,model,reservation FROM jobs WHERE state IN ('waiting','running')"):
        add(row, decode(row["reservation"]), True)
    if "storageMB" in limits:
        used["storageMB"] = storage_bytes(c, selector) / 1048576
    total = used.copy()
    total.update(reserved)
    return {
        "since": since,
        "until": since + period,
        "used": dict(used),
        "reserved": dict(reserved),
        "total": dict(total),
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
                total = consumption(c, selector, limits)["total"]
                pools[key] = (name, limits, total, [])
            pools[key][3].append((model["meta"], counts))
    for name, limits, total, items in pools.values():
        if "output" in limits:
            left = int(limits["output"] - total.get("output", 0))
            check(left >= len(items), f"{name} · Kontingent für Ausgabetokens ausgeschöpft", 429)
            # Satisfy smaller ceilings first. Split the remainder across the
            # other answers so one large model cannot starve the comparison.
            for index, (_, counts) in enumerate(sorted(items, key=lambda x: x[1]["output"])):
                counts["output"] = min(counts["output"], left // (len(items) - index))
                left -= counts["output"]
        if "cost" not in limits or any(cost(meta, counts) is None for meta, counts in items):
            continue
        left = limits["cost"] - total.get("cost", 0)
        if sum(cost(meta, counts) for meta, counts in items) <= left:
            continue
        # Scale the payable part of each answer. Use the same unit prices
        # and arithmetic as reserve(), including the cost of the entire input.
        fixed = sum(cost(meta, {**counts, "output": 1}) for meta, counts in items)
        check(fixed <= left, f"{name} · Kostenlimit für Eingabe und Antwort ausgeschöpft", 429)
        extra = sum((counts["output"] - 1) * meta["priceOut"] / 1e6 for meta, counts in items)
        if extra > 0:
            ratio = min(1.0, (left - fixed) / extra)
            for meta, counts in items:
                if meta["priceOut"]:
                    counts["output"] = 1 + int((counts["output"] - 1) * ratio)


def reserve(c, p, values, model=None, conn=None):
    """Call inside BEGIN IMMEDIATE. Add the reservation before committing."""
    candidate = {
        "owner": p.id,
        "groups": sorted(p.gids),
        "connection": conn["id"] if conn else None,
        **values,
    }
    warnings = []
    for name, limits, selector in ceilings(p, model, conn):
        if not limits:
            continue
        result = consumption(c, selector, limits)
        total = result["total"]
        for key, bound in limits.items():
            if key in ("periodHours", "warn", "fileMB", "storageMB") or (
                key != "concurrent" and key not in values
            ):
                continue
            add = 1 if key == "concurrent" else values[key]
            check(add is not None, f"{name} · Kosten unbekannt, hartes Limit aktiv", 429)
            current = total.get(key, 0)
            check(current + add <= bound, f"{name} · Kontingent {key} ({current} + {add} > {bound})", 429)
            if bound and (current + add) / bound >= limits.get("warn", 80) / 100:
                warnings.append({"limit": name, "key": key, "until": result["until"]})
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
