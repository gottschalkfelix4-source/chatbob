"""Instance observability. No implicit network probes, request data, credentials or provider URLs."""

from __future__ import annotations

import math
import os
import re
import socket
import sqlite3
import sys
import threading
import time
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path

from .db import decode, now
from .ops import storage_metrics
from .ops_metrics import distribution, outbound

START = time.monotonic()
START_CPU = time.process_time()
ACTIVE = {"waiting", "queued", "running"}
METERED = {"messages", "input", "output", "minutes", "images", "toolSeconds", "cost"}
CATEGORIES = {"wasi-py", "wasi-js", "task-email", "task-push"}
PROBE_ACTIONS = {"models", "stream", "chat", "cancel"}
SERVICES = ("stt", "tts", "embedding", "rerank", "search", "social", "image", "audio", "video")
WORK_STATES = ACTIVE | {"failed", "done", "stopped", "interrupted", "cancelled", "unknown"}
CGROUP = Path("/sys/fs/cgroup")


def number(value):
    return value if type(value) in (float, int) and math.isfinite(value) and value >= 0 else None


def properties(raw):
    try:
        value = decode(raw)
    except (ValueError, TypeError):
        return {}
    return value if isinstance(value, dict) else {}


def numeric_counters(raw):
    return {
        k: v for k, v in properties(raw).items() if k in METERED and (v is None or number(v) is not None)
    }


def numeric_file(name):
    try:
        return int((CGROUP / name).read_text(encoding="ascii").strip())
    except (OSError, ValueError):
        return None


class ProcessSample:
    """CPU time divided by wall time. One fully busy logical CPU equals 100%."""

    def __init__(self, wall, cpu):
        self.lock = threading.Lock()
        self.last = wall, cpu
        self.sample = (None, None)

    def update(self, wall, cpu):
        with self.lock:
            elapsed = wall - self.last[0]
            consumed = cpu - self.last[1]
            if elapsed >= 0.5 and consumed >= 0:
                self.last = wall, cpu
                self.sample = round(100 * consumed / elapsed, 2), round(elapsed, 2)
            return self.sample


PROCESS = ProcessSample(START, START_CPU)


def system():
    used = limit = peak = cores = rss = rss_peak = None
    if sys.platform == "linux":
        used = numeric_file("memory.current")
        limit = numeric_file("memory.max")
        peak = numeric_file("memory.peak")
        try:
            quota, period = (CGROUP / "cpu.max").read_text(encoding="ascii").split()
            cores = round(int(quota) / int(period), 3)
        except (OSError, ValueError, ZeroDivisionError):
            pass
        try:
            for field in Path("/proc/self/status").read_text(encoding="utf-8").splitlines():
                if field.startswith("VmRSS:"):
                    rss = int(field.split()[1]) * 1024
                if field.startswith("VmHWM:"):
                    rss_peak = int(field.split()[1]) * 1024
        except (OSError, ValueError, IndexError):
            pass
    elif sys.platform == "win32":
        try:
            import psutil
        except ImportError:
            pass
        else:
            try:
                process = psutil.Process().memory_info()
                rss = process.rss
                rss_peak = getattr(process, "peak_wset", None)
            except (OSError, psutil.Error):
                pass
    wall, cpu = time.monotonic(), time.process_time()
    load, seconds = PROCESS.update(wall, cpu)
    return {
        "cpuSeconds": round(cpu, 2),
        "cpuPercent": load,
        "sampleSeconds": seconds,
        "aliveSeconds": int(wall - START),
        "rss": rss,
        "rssPeak": rss_peak,
        "memoryUsed": used,
        "memoryLimit": limit,
        "memoryPeak": peak,
        "memoryFree": max(0, limit - used) if limit and used is not None else None,
        "cpuLimit": cores,
    }


def worker_paths():
    from .code import SOCKET

    return {"office": Path(os.getenv("CHATBOB_BRIDGE", "/bridge/office.sock")), "code": SOCKET}


def present(path):
    try:
        return bool(hasattr(socket, "AF_UNIX") and path.is_socket() and not path.is_symlink())
    except OSError:
        return False


def ping(path):
    """Fixed local one-line protocol. A busy single-worker queue can also cause a timeout."""
    if not present(path):
        return {"state": "absent", "ms": None}
    start = time.perf_counter()
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as stream:
            stream.settimeout(0.65)
            stream.connect(str(path))
            stream.sendall(b"PING\n")
            with stream.makefile("rb") as reader:
                if reader.readline(16) != b"PONG\n":
                    return {"state": "unknown", "ms": None}
        return {"state": "ok", "ms": round((time.perf_counter() - start) * 1000, 2)}
    except TimeoutError:
        return {"state": "busy", "ms": None}
    except OSError:
        return {"state": "offline", "ms": None}


def probes():
    return {"at": now(), "workers": {name: ping(path) for name, path in worker_paths().items()}}


def providers(c, viewer, labels=False):
    """Do not reveal private provider names, addresses, headers, login data or probe errors."""
    connections = {}
    names = {}
    models = {}
    internal = c.setting("allowInternal", False)
    for row in c.execute(
        """SELECT id,name,owner,json_extract(meta,'$.active') active,
             json_extract(meta,'$.internal') internal,json_extract(meta,'$.tests') tests
             FROM resources WHERE kind='connection' AND deleted IS NULL AND expires IS NULL
             AND NOT coalesce(json_extract(meta,'$.personal'),0)
             AND (NOT coalesce(json_extract(meta,'$.restricted'),0) OR owner=?) ORDER BY name""",
        (viewer.id,),
    ):
        key = row["id"]
        names[key] = row["name"]
        state = (
            "disabled"
            if not row["active"]
            else "blocked"
            if row["internal"] and not internal
            else "configured"
        )
        tests = []
        if not labels:
            for action, entry in properties(row["tests"]).items():
                if (
                    action in PROBE_ACTIONS
                    and isinstance(entry, dict)
                    and type(entry.get("ok")) is bool
                    and type(entry.get("at")) is int
                ):
                    tests.append(
                        {
                            "action": action,
                            "at": entry["at"],
                            "ms": number(entry.get("ms")),
                            "ok": entry["ok"],
                        }
                    )
        connections[key] = {
            "id": key,
            "status": state,
            "probe": max(tests, key=lambda x: x["at"], default=None),
            "profiles": 0,
        }
    for model in c.execute("""SELECT id,name,json_extract(meta,'$.connection') connection
        FROM resources WHERE kind='model' AND deleted IS NULL AND expires IS NULL
        AND NOT coalesce(json_extract(meta,'$.personal'),0)"""):
        if model["connection"] in connections:
            models[model["id"]] = model["connection"]
            names[model["id"]] = model["name"]
            connections[model["connection"]]["profiles"] += 1
    if labels:
        return names
    return connections, models


def components(c, connections):
    assigned = c.setting("services", {})
    channels = c.setting("task_delivery", {})
    options = {}
    for kind in SERVICES:
        service = assigned.get(kind, {})
        connection = connections.get(service.get("connection"))
        options[kind] = (
            None if not connection else {"connection": connection["id"], "status": connection["status"]}
        )
    workers = {key: present(path) for key, path in worker_paths().items()}
    indexes = {"count": 0, "bytes": 0}
    if c.one("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='knowledge_index'"):
        indexes = c.one("SELECT count(*) count,coalesce(sum(length(data)),0) bytes FROM knowledge_index")
    return {
        "workers": workers,
        "services": options,
        "builtinSearch": bool(c.setting("builtinSearch", True) and "search" not in assigned),
        "codeEnabled": bool(c.setting("allowCode", False)),
        "oidc": bool(c.setting("oidc")),
        "push": bool(channels.get("push")),
        "email": bool(channels.get("email")),
        "links": c.one("SELECT count(*) n FROM public_links WHERE expires>?", now())["n"],
        "anchors": c.one("SELECT count(*) n FROM versions WHERE anchors NOT IN ('[]','{}','')")["n"],
        "indexes": indexes,
        "tasks": c.one("SELECT count(*) n FROM tasks WHERE state='active'")["n"],
        "toolCount": c.one("""SELECT count(*) n FROM resources WHERE kind='tool' AND deleted IS NULL
                  AND json_extract(meta,'$.active')=1 AND NOT coalesce(json_extract(meta,'$.personal'),0)""")[
            "n"
        ],
    }


def safe_model(value, known):
    return value if value in known or value in CATEGORIES else None


def jobs(c, stamp, since, known):
    counts = Counter()
    recent = []
    # Include every live job even if it started outside the selected reporting period.
    for row in c.execute(
        """SELECT id,owner,model,state,created,updated,'chat' kind FROM jobs
          WHERE updated>=? OR state IN ('waiting','running')
          UNION ALL SELECT m.id,m.owner,u.model,m.state,m.created,m.updated,'media' kind
          FROM media_jobs m LEFT JOIN usage u ON u.id=m.id
          WHERE m.updated>=? OR m.state IN ('queued','running')
          ORDER BY updated DESC""",
        (since, since),
    ):
        state = row["state"] if row["state"] in WORK_STATES else "unknown"
        counts[state] += 1
        if state in ACTIVE or len(recent) < 100:
            recent.append(
                {
                    **row,
                    "state": state,
                    "model": safe_model(row["model"], known),
                    "elapsed": max(0, (stamp if state in ACTIVE else row["updated"]) - row["created"]),
                }
            )
    recent.sort(key=lambda row: row["state"] not in ACTIVE)
    finished = sum(v for state, v in counts.items() if state not in ACTIVE)
    summary = {
        "counts": dict(counts),
        "waiting": counts["waiting"] + counts["queued"],
        "running": counts["running"],
        "finished": finished,
        "errors": counts["failed"],
        "errorRate": counts["failed"] / finished if finished else None,
        "actions": c.one("SELECT count(*) n FROM approvals WHERE state='running'")["n"],
        "deliveries": c.one("SELECT count(*) n FROM task_outbox WHERE state IN ('queued','sending')")["n"],
    }
    return summary, recent[:100]


def usage(c, since, connections, models, *, by="model", until=None, owner=None):
    known = connections.keys() | models.keys()
    accounts = (
        {r["id"] for r in c.all("SELECT id FROM accounts WHERE email NOT LIKE '%@removed.invalid'")}
        if by == "account"
        else set()
    )
    groups = {r["id"] for r in c.all("SELECT id FROM groups")} if by == "group" else set()
    details = []
    grouped = {}
    timers = {"queue": Counter(), "first": Counter(), "providerFirst": Counter(), "duration": Counter()}
    samples = {k: [] for k in timers}
    # Read individual numeric metadata fields only. Never fetch message text, prompts, event
    # bodies, voice, file contents, provider errors or job request/reservation payloads.
    for row in c.execute(
        """SELECT u.id,u.owner,u.model,u.at,u.counters,u.measured,u.duration,u.first,
        json_extract(m.meta,'$.queueMs') queue,json_extract(m.meta,'$.providerFirstMs') providerFirst,
        coalesce(json_extract(u.counters,'$._currency'),json_extract(m.meta,'$.origin.currency'),
                 json_extract(j.params,'$.currency')) currency,
        (j.state IN ('queued','running') OR a.state='running' OR json_extract(u.counters,'$._held')=1) active,
        m.id IS NOT NULL chat FROM usage u LEFT JOIN messages m ON m.id=u.id
        LEFT JOIN media_jobs j ON j.id=u.id LEFT JOIN approvals a ON a.id=u.id
        WHERE u.at>=? AND u.at<=?"""
        + (" AND u.owner=?" if owner is not None else "")
        + " ORDER BY u.at DESC",
        (since, until if until is not None else now()) + ((owner,) if owner is not None else ()),
    ):
        model = safe_model(row["model"], known)
        counters = numeric_counters(row["counters"])
        raw = row["currency"]
        currency = raw if isinstance(raw, str) and re.fullmatch("[A-Z]{3}", raw) else None
        if model in ("task-push", "task-email"):
            currency = "EUR"
        if len(details) < 300:
            details.append(
                {
                    "id": row["id"],
                    "owner": row["owner"],
                    "model": model,
                    "at": row["at"],
                    "counters": counters,
                    "measured": bool(row["measured"]),
                    "duration": number(row["duration"]),
                    "first": number(row["first"]),
                    "queue": number(row["queue"]),
                    "providerFirst": number(row["providerFirst"]),
                    "currency": currency,
                    "reserved": bool(row["active"]),
                }
            )
        if row["active"]:
            continue
        if by == "account":
            keys = [row["owner"] if row["owner"] in accounts else None]
        elif by == "group":
            recorded = properties(row["counters"]).get("groups")
            keys = (
                sorted({k for k in recorded if isinstance(k, str) and k in groups})
                if isinstance(recorded, list)
                else []
            )
            keys = keys or [None]
        elif by == "day":
            keys = [datetime.fromtimestamp(row["at"] / 1000, UTC).date().isoformat()]
        elif by == "connection":
            key = properties(row["counters"]).get("connection")
            keys = [key if isinstance(key, str) and key in connections else None]
        elif by == "currency":
            keys = [None]
        else:
            keys = [model]
        for key in keys:
            counter = grouped.setdefault((key, currency), Counter())
            counter["count"] += 1
            if row["measured"]:
                counter["measured"] += 1
            origin = "measured" if row["measured"] else "estimated"
            for metric, value in counters.items():
                if value is not None and (metric != "cost" or currency):
                    counter[metric] += value
                    if metric in ("input", "output", "cost"):
                        counter[origin + metric.capitalize()] += value
            if counters.get("cost") is None or not currency:
                counter["unpriced"] += 1
        if not row["chat"]:
            continue
        for key, t in timers.items():
            value = number(row[key])
            if value is not None:
                t["count"] += 1
                t["sum"] += value
                t["max"] = max(t["max"], value)
                if len(samples[key]) < 4096:
                    samples[key].append(value)
        conn = models.get(model)
        if conn and number(row["providerFirst"]) is not None:
            entry = connections[conn]
            if "lastFirst" not in entry:
                entry["lastFirst"] = {"at": row["at"], "ms": row["providerFirst"]}
    timing = {
        k: {
            "count": v["count"],
            "max": v.get("max"),
            "mean": round(v["sum"] / v["count"], 2) if v["count"] else None,
        }
        for k, v in timers.items()
    }
    totals = []
    for (key, currency), values in grouped.items():
        # Do not silently add amounts in different or unspecified currencies.
        total = {"model": key if by == "model" else None, "key": key, "currency": currency, **values}
        if total.get("unpriced") == total["count"] or not currency:
            total["cost"] = None
        totals.append(total)
    tails = {
        k: {**distribution(values), "limited": timing[k]["count"] > len(values)}
        for k, values in samples.items()
    }
    return details, totals, timing, tails


def audit(c, since, code):
    rows = c.all(
        """SELECT n,at,actor,action,target,result,code FROM audit
                WHERE at>=? AND (?='' OR code=?) ORDER BY n DESC LIMIT 250""",
        since,
        code,
        code,
    )
    for row in rows:
        for key in ("actor", "target"):
            if not isinstance(row[key], str) or not re.fullmatch(r"[a-f0-9]{32}|all", row[key]):
                row[key] = None
        if not isinstance(row["action"], str) or not re.fullmatch(
            r"[a-zA-Z][a-zA-Z0-9_.-]{0,80}", row["action"]
        ):
            row["action"] = "other"
        if not isinstance(row["result"], str) or not re.fullmatch(r"[a-zA-Z_]{1,48}", row["result"]):
            row["result"] = None
        if not isinstance(row["code"], str) or not re.fullmatch(r"[a-f0-9]{12}", row["code"]):
            row["code"] = None
    return rows


def capacity(c, connections, stamp):
    """Same reservation predicates as quotas.consumption, across all time windows."""
    overview = {}
    for row in c.execute("""SELECT id,json_extract(meta,'$.limits.concurrent') ceiling
                            FROM resources WHERE kind='connection' AND deleted IS NULL"""):
        key = row["id"]
        if key in connections:
            limit = number(row["ceiling"])
            overview[key] = {
                "id": key,
                "limit": int(limit) if limit is not None else None,
                "reserved": 0,
                "waiting": 0,
                "oldestMs": None,
                "free": None,
            }
    for row in c.execute("""
        SELECT json_extract(reservation,'$.connection') AS provider,state,created
        FROM jobs WHERE state IN ('waiting','running')
        UNION ALL
        SELECT json_extract(u.counters,'$.connection'),coalesce(m.state,'running'),u.at
        FROM usage u LEFT JOIN media_jobs m ON m.id=u.id LEFT JOIN approvals a ON a.id=u.id
        WHERE m.state IN ('queued','running') OR a.state='running' OR json_extract(u.counters,'$._held')=1
    """):
        if (entry := overview.get(row["provider"])) is None:
            continue
        entry["reserved"] += 1
        if row["state"] in ("queued", "waiting"):
            entry["waiting"] += 1
            entry["oldestMs"] = max(entry["oldestMs"] or 0, stamp - row["created"])
    for key, entry in overview.items():
        if connections[key]["status"] != "configured":
            entry["free"] = 0
        elif entry["limit"] is not None:
            entry["free"] = max(0, entry["limit"] - entry["reserved"])
    return list(overview.values())


WORKER_STATES = {"ok", "busy", "offline", "absent", "unknown"}


def observe_workers(c, actor, result):
    previous = c.setting("ops.workers", {})
    latest = {}
    for name in ("office", "code"):
        old = previous.get(name, {})
        value = result["workers"][name]
        changed = value["state"] != old.get("state")
        if changed:
            c.audit(actor.id, "worker." + name, None, value["state"])
        latest[name] = {
            **value,
            "at": result["at"],
            "since": result["at"] if changed else old.get("since", result["at"]),
        }
    c.set("ops.workers", latest)
    return {"at": result["at"], "workers": latest}


def observed_workers(c):
    prior = c.setting("ops.workers", {})
    return {
        name: {
            "state": prior[name]["state"],
            "at": number(prior[name].get("at")),
            "ms": number(prior[name].get("ms")),
            "since": number(prior[name].get("since")),
        }
        for name in ("office", "code")
        if isinstance(prior.get(name), dict) and prior[name].get("state") in WORKER_STATES
    }


def incident(events):
    if len(events) != 1:
        return {"state": "missing" if not events else "ambiguous"}
    row = events[0]
    source = {"job.error": "job", "request.error": "request", "file.error": "file"}.get(
        row["action"], "other"
    )
    if row["action"] in ("probe.models", "probe.chat", "probe.stream", "probe.cancel"):
        source = "probe"
    category = {
        "ProviderAuth": "authentication",
        "ProviderDenied": "permission",
        "ProviderBusy": "rate",
        "TimeoutError": "timeout",
        "ConnectionError": "unreachable",
        "GatewayError": "gateway",
        "ServiceUnavailable": "unavailable",
        "StorageError": "storage",
        "PermissionError": "storage",
        "OperationalError": "database",
        "IntegrityError": "database",
    }.get(row["result"], "other")
    return {"state": "found", "source": source, "category": category, "at": row["at"]}


def diagnostics(c, viewer, hours, code):
    """Explicit allowlist for a shareable diagnostic. Never serialize the raw admin response."""
    data = summary(c, viewer, hours, code, by="currency")
    result = {
        k: data[k]
        for k in (
            "at",
            "since",
            "schema",
            "sqlite",
            "python",
            "process",
            "free",
            "disk",
            "bytes",
            "files",
            "activity",
            "timing",
            "percentiles",
            "outbound",
            "incident",
        )
    }
    result["connections"] = dict(Counter(x["status"] for x in data["connections"]))
    result["workers"] = data["workers"]
    result["capacity"] = {
        "limited": sum(x["limit"] is not None for x in data["capacity"]),
        "reserved": sum(x["reserved"] for x in data["capacity"]),
    }
    result["totals"] = [
        {k: v for k, v in row.items() if k not in ("model", "key")} for row in data["totals"]
    ]
    return result


def summary(c, viewer, hours, code, by="model"):
    stamp = now()
    since = stamp - hours * 3600000
    disk, storage = storage_metrics()
    connections, models = providers(c, viewer)
    activity, recent = jobs(c, stamp, since, connections.keys() | models.keys())
    records, totals, timing, tails = usage(c, since, connections, models, by=by, until=stamp)
    events = audit(c, 0 if code else since, code)
    return {
        "at": stamp,
        "since": since,
        "free": disk.free if disk else None,
        "disk": disk.total if disk else None,
        "bytes": storage,
        "python": sys.version.split()[0],
        "sqlite": sqlite3.sqlite_version,
        "schema": c.one("PRAGMA user_version")["user_version"],
        "process": system(),
        "jobs": recent,
        "activity": activity,
        "usage": records,
        "totals": totals,
        "timing": timing,
        "percentiles": tails,
        "outbound": outbound.report(since),
        "workers": observed_workers(c),
        "groupedBy": by,
        "capacity": capacity(c, connections, stamp),
        "connections": list(connections.values()),
        "components": components(c, connections),
        "audit": events,
        "incident": incident(events) if code else None,
        "files": c.one("SELECT count(*) count,coalesce(sum(length(data)),0) bytes FROM versions"),
    }
