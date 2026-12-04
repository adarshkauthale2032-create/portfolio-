"""In-memory abuse protection: per-client sliding windows and concurrent-stream caps.

Client keys are salted hashes kept only in memory; IP addresses are never stored.
For multiple backend instances, swap this for a shared store (e.g. Redis).
"""
from __future__ import annotations

import hashlib
import secrets
import time
from collections import defaultdict, deque
from contextlib import contextmanager

from app.errors import RateLimitedError

_SALT = secrets.token_bytes(16)


def client_key(raw: str) -> str:
    return hashlib.sha256(_SALT + raw.encode()).hexdigest()[:24]


class RateLimiter:
    def __init__(self, per_minute: int, per_day: int, max_concurrent: int, clock=time.monotonic):
        self.per_minute = per_minute
        self.per_day = per_day
        self.max_concurrent = max_concurrent
        self._clock = clock
        self._minute: dict[str, deque[float]] = defaultdict(deque)
        self._day: dict[str, deque[float]] = defaultdict(deque)
        self._active: dict[str, int] = defaultdict(int)
        self._last_sweep = clock()

    def _sweep(self, now: float) -> None:
        if now - self._last_sweep < 300:
            return
        self._last_sweep = now
        for store in (self._minute, self._day):
            for key in [k for k, q in store.items() if not q]:
                store.pop(key, None)

    def check(self, key: str) -> None:
        now = self._clock()
        self._sweep(now)
        for window, limit, store in ((60, self.per_minute, self._minute), (86400, self.per_day, self._day)):
            q = store[key]
            while q and now - q[0] >= window:
                q.popleft()
            if len(q) >= limit:
                raise RateLimitedError(retry_after=window - (now - q[0]), detail=f"limit {limit}/{window}s")
        if self._active[key] >= self.max_concurrent:
            raise RateLimitedError(retry_after=5, detail="too many concurrent streams")
        self._minute[key].append(now)
        self._day[key].append(now)

    @contextmanager
    def stream_slot(self, key: str):
        self._active[key] += 1
        try:
            yield
        finally:
            self._active[key] -= 1
            if self._active[key] <= 0:
                self._active.pop(key, None)
