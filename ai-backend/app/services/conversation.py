"""Conversation persistence and the bounded context window.

Recent turns are cached in memory so most requests make no history query;
Supabase is the source of truth and is read only on a cache miss.
"""
from __future__ import annotations

import logging
import time
from collections import OrderedDict
from dataclasses import dataclass
from uuid import UUID

from app.config import Settings
from app.db.supabase import StoredExchange, SupabaseRepository

log = logging.getLogger(__name__)

INTERRUPTED_MARKER = "\n\n_[Response stopped before it finished.]_"


@dataclass
class _Entry:
    turns: list[StoredExchange]
    touched: float


class ConversationService:
    def __init__(self, settings: Settings, repository: SupabaseRepository | None):
        self.settings = settings
        self.repository = repository
        self._cache: OrderedDict[UUID, _Entry] = OrderedDict()

    def _get_cached(self, conversation_id: UUID) -> list[StoredExchange] | None:
        entry = self._cache.get(conversation_id)
        if not entry:
            return None
        if time.monotonic() - entry.touched > self.settings.conversation_cache_ttl_seconds:
            self._cache.pop(conversation_id, None)
            return None
        self._cache.move_to_end(conversation_id)
        return entry.turns

    def _store(self, conversation_id: UUID, turns: list[StoredExchange]) -> None:
        keep = max(self.settings.context_window_turns, 1)
        self._cache[conversation_id] = _Entry(turns[-keep:], time.monotonic())
        self._cache.move_to_end(conversation_id)
        while len(self._cache) > self.settings.conversation_cache_size:
            self._cache.popitem(last=False)

    async def history(self, conversation_id: UUID) -> list[StoredExchange]:
        """Last N exchanges, oldest first, for the LLM context window."""
        window = self.settings.context_window_turns
        if window == 0:
            return []
        cached = self._get_cached(conversation_id)
        if cached is not None:
            return cached[-window:]
        turns: list[StoredExchange] = []
        if self.repository:
            try:
                turns = await self.repository.recent_exchanges(conversation_id, window)
            except Exception:  # noqa: BLE001 - chat keeps working without history
                log.warning("Could not load conversation history", exc_info=True)
        self._store(conversation_id, turns)
        return turns

    def drop_last(self, conversation_id: UUID) -> None:
        """Used by regenerate: the previous answer must not be in the new answer's context."""
        cached = self._get_cached(conversation_id)
        if cached:
            self._store(conversation_id, cached[:-1])

    async def save(self, conversation_id: UUID, question: str, answer: str, *, interrupted: bool = False, meta: dict | None = None) -> bool:
        if interrupted:
            answer = answer.rstrip() + INTERRUPTED_MARKER
        turns = list(self._get_cached(conversation_id) or [])
        self._store(conversation_id, turns + [StoredExchange(question, answer)])
        if not self.repository:
            return False
        try:
            await self.repository.insert_exchange(conversation_id, question, answer[:32000], meta)
            return True
        except Exception:  # noqa: BLE001 - a failed write must not break the visitor's chat
            log.error("Could not persist chat exchange", exc_info=True)
            return False
