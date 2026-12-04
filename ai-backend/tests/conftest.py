from __future__ import annotations

import os
import sys
from pathlib import Path
from typing import AsyncIterator

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
# Unit tests must never read the developer's real .env.
os.environ.setdefault("SUPABASE_URL", "")

from app.config import Settings  # noqa: E402
from app.db.supabase import DocumentMatch, StoredExchange  # noqa: E402
from app.errors import LLMUnavailableError  # noqa: E402


def make_settings(**overrides) -> Settings:
    base = dict(_env_file=None, supabase_url="", supabase_service_role_key="", portfolio_owner_name="Adarsh", context_window_turns=4, rate_limit_per_minute=100, rate_limit_per_day=1000)
    base.update(overrides)
    return Settings(**base)


class FakeLLM:
    """Streams a canned answer and records the prompt it received."""

    def __init__(self, answer: str = "Here is an answer.", fail: Exception | None = None, fail_after: int | None = None):
        self.answer = answer
        self.fail = fail
        self.fail_after = fail_after
        self.calls: list[list[dict]] = []

    async def stream_chat(self, messages) -> AsyncIterator[str]:
        self.calls.append(messages)
        if self.fail and self.fail_after is None:
            raise self.fail
        for i, word in enumerate(self.answer.split(" ")):
            if self.fail_after is not None and i == self.fail_after:
                raise self.fail or LLMUnavailableError("boom")
            yield word if i == 0 else " " + word


class FakeRAG:
    def __init__(self, matches: list[DocumentMatch] | None = None, entities: list[str] | None = None, fail: Exception | None = None):
        self.matches = matches or []
        self._entities = entities or []
        self.fail = fail
        self.queries: list[str] = []

    async def retrieve(self, query: str, top_k=None):
        from app.services.rag import RetrievalResult

        self.queries.append(query)
        if self.fail:
            raise self.fail
        return RetrievalResult(self.matches)

    async def entities(self):
        return self._entities

    async def knowledge_base_status(self):
        return {"documents": len(self.matches), "embedding_model_match": True}


class FakeRepository:
    def __init__(self, fail_writes: bool = False):
        self.rows: list[dict] = []
        self.fail_writes = fail_writes
        self.history_reads = 0

    async def insert_exchange(self, conversation_id, question, answer, meta=None):
        from app.errors import DatabaseError

        if self.fail_writes:
            raise DatabaseError("write failed")
        self.rows.append({"conversation_id": conversation_id, "question": question, "answer": answer, **(meta or {})})

    async def recent_exchanges(self, conversation_id, limit):
        self.history_reads += 1
        rows = [r for r in self.rows if r["conversation_id"] == conversation_id][-limit:]
        return [StoredExchange(r["question"], r["answer"]) for r in rows]

    async def ping(self):
        return None

    async def aclose(self):
        return None


PROJECT_MATCH = DocumentMatch(
    content="Project: ShipFast Commerce\nAdarsh's role: Full-Stack Developer\nTechnologies used: Next.js, Node.js, PostgreSQL, Stripe, Docker\n\nDescription: Multi-vendor e-commerce platform.",
    metadata={"category": "Project", "title": "ShipFast Commerce", "entity": "ShipFast Commerce"},
    similarity=0.82,
)


@pytest.fixture
def settings():
    return make_settings()
