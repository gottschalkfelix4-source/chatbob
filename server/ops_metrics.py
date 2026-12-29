"""Small process-local samples. No actor, host, operation, payload or request identifiers."""

from collections import Counter, deque
from threading import Lock
from time import monotonic_ns, time_ns


def percentile(values, percentile):
    if not values:
        return None
    return values[(len(values) * percentile + 99) // 100 - 1]


def distribution(values):
    ordered = sorted(values)
    return {
        "count": len(ordered),
        "mean": round(sum(ordered) / len(ordered), 2) if ordered else None,
        "max": ordered[-1] if ordered else None,
        "p50": percentile(ordered, 50),
        "p95": percentile(ordered, 95),
    }


class OutboundTiming:
    """Observe the existing FIFO. Nothing here opens, routes or retries a request."""

    def __init__(self, limit=4096):
        self.lock = Lock()
        self.pending = {}
        self.active = set()
        self.samples = deque(maxlen=limit)
        self.dropped = 0

    def begin(self):
        token = object()
        with self.lock:
            self.pending[token] = monotonic_ns()
        return token

    def finish_wait(self, token, result):
        with self.lock:
            since = self.pending.pop(token, None)
            if since is None:
                return
            elapsed = max(0, round((monotonic_ns() - since) / 1e6, 2))
            if result == "acquired":
                self.active.add(token)
            if len(self.samples) == self.samples.maxlen:
                self.dropped = self.samples[0][0]
            self.samples.append((time_ns() // 1000000, elapsed, result))

    def release(self, token):
        with self.lock:
            self.active.discard(token)

    def report(self, since):
        with self.lock:
            active = len(self.active)
            pending = len(self.pending)
            oldest = next(iter(self.pending.values()), None)
            limited = self.dropped >= since and bool(self.dropped)
            samples = [entry for entry in self.samples if entry[0] >= since]
        counts = Counter(entry[2] for entry in samples)
        return {
            "waiting": pending,
            "active": active,
            "oldestMs": max(0, round((monotonic_ns() - oldest) / 1e6, 2)) if oldest is not None else None,
            "wait": distribution(ms for _, ms, status in samples if status == "acquired"),
            "timeouts": counts["timeout"],
            "cancelled": counts["cancelled"],
            "limited": limited,
            "limit": self.samples.maxlen,
        }


outbound = OutboundTiming()


def http_category(status):
    return {502: "GatewayError", 503: "ServiceUnavailable", 504: "TimeoutError", 507: "StorageError"}.get(
        status, "ServerError"
    )
