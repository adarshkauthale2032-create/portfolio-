"""Server-side Supabase access through PostgREST, using the service-role key.

All database operations live here so the rest of the app never builds SQL or
HTTP requests to the database itself.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any, Sequence
from uuid import UUID

import httpx

from app.errors import DatabaseError

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class StoredExchange:
    question: str
    answer: str


@dataclass(frozen=True)
class DocumentMatch:
    content: str
    metadata: dict[str, Any]
    similarity: float


EXCHANGE_META_FIELDS = ("visitor_id", "session_id", "input_mode", "route", "answered")
EVENT_FIELDS = ("visitor_id", "session_id", "event", "path", "label", "referrer_host", "country", "device", "browser")


def vector_literal(values: Sequence[float]) -> str:
    """pgvector text format: [0.1,0.2,...]"""
    return "[" + ",".join(f"{float(v):.7g}" for v in values) + "]"


class SupabaseRepository:
    def __init__(self, url: str, service_key: str, timeout: float = 8.0, transport: httpx.AsyncBaseTransport | None = None):
        if not url or not service_key:
            raise DatabaseError("Supabase URL or service-role key is not configured")
        headers = {"apikey": service_key, "Content-Type": "application/json"}
        # Legacy service_role keys are JWTs and also go in Authorization; new sb_secret_ keys must not.
        if service_key.startswith("eyJ"):
            headers["Authorization"] = f"Bearer {service_key}"
        self._client = httpx.AsyncClient(base_url=url.rstrip("/") + "/rest/v1", headers=headers, timeout=timeout, transport=transport)

    async def aclose(self) -> None:
        await self._client.aclose()

    async def _request(self, method: str, path: str, **kwargs) -> httpx.Response:
        try:
            response = await self._client.request(method, path, **kwargs)
        except httpx.HTTPError as exc:
            raise DatabaseError(f"Supabase request failed: {exc.__class__.__name__}: {exc}") from exc
        if response.status_code >= 400:
            raise DatabaseError(f"Supabase {method} {path} -> {response.status_code}: {response.text[:300]}")
        return response

    # ---- chat history -----------------------------------------------------
    async def insert_exchange(self, conversation_id: UUID, question: str, answer: str, meta: dict[str, Any] | None = None) -> None:
        # Only whitelisted fields are written; id and created_at are set by the database.
        payload: dict[str, Any] = {"conversation_id": str(conversation_id), "question": question, "answer": answer}
        for key in EXCHANGE_META_FIELDS:
            value = (meta or {}).get(key)
            if value is not None:
                payload[key] = str(value) if isinstance(value, UUID) else value
        await self._request("POST", "/chat_messages", json=payload, headers={"Prefer": "return=minimal"})

    async def recent_exchanges(self, conversation_id: UUID, limit: int) -> list[StoredExchange]:
        if limit <= 0:
            return []
        params = {"conversation_id": f"eq.{conversation_id}", "select": "question,answer,created_at", "order": "created_at.desc", "limit": str(limit)}
        rows = (await self._request("GET", "/chat_messages", params=params)).json()
        return [StoredExchange(r["question"], r["answer"]) for r in reversed(rows)]

    # ---- knowledge base ---------------------------------------------------
    async def match_documents(self, embedding: Sequence[float], top_k: int, threshold: float) -> list[DocumentMatch]:
        body = {"query_embedding": vector_literal(embedding), "match_count": top_k, "similarity_threshold": threshold}
        rows = (await self._request("POST", "/rpc/match_portfolio_documents", json=body)).json()
        return [DocumentMatch(r["content"], r.get("metadata") or {}, float(r["similarity"])) for r in rows]

    async def document_metadata(self) -> list[dict[str, Any]]:
        rows = (await self._request("GET", "/portfolio_documents", params={"select": "metadata", "limit": "10000"})).json()
        return [r.get("metadata") or {} for r in rows]

    async def count_documents(self) -> int:
        response = await self._request("GET", "/portfolio_documents", params={"select": "id", "limit": "1"}, headers={"Prefer": "count=exact"})
        content_range = response.headers.get("content-range", "*/0")
        total = content_range.rsplit("/", 1)[-1]
        return int(total) if total.isdigit() else 0

    async def insert_documents(self, rows: list[dict[str, Any]], batch_size: int = 50) -> None:
        for i in range(0, len(rows), batch_size):
            batch = [{"content": r["content"], "embedding": vector_literal(r["embedding"]), "metadata": r["metadata"]} for r in rows[i:i + batch_size]]
            await self._request("POST", "/portfolio_documents", json=batch, headers={"Prefer": "return=minimal"})

    async def delete_documents_by_hash(self, hashes: Sequence[str], batch_size: int = 100) -> None:
        hashes = list(hashes)
        for i in range(0, len(hashes), batch_size):
            joined = ",".join(f'"{h}"' for h in hashes[i:i + batch_size])
            await self._request("DELETE", "/portfolio_documents", params={"metadata->>chunk_hash": f"in.({joined})"})

    async def delete_documents_by_ref_doc(self, ref_doc_id: str) -> None:
        await self._request("DELETE", "/portfolio_documents", params={"metadata->>ref_doc_id": f"eq.{ref_doc_id}"})

    async def delete_all_documents(self) -> None:
        await self._request("DELETE", "/portfolio_documents", params={"id": "not.is.null"})

    # ---- analytics --------------------------------------------------------
    async def insert_event(self, event: dict[str, Any]) -> None:
        payload = {k: (str(v) if isinstance(v, UUID) else v) for k, v in event.items() if k in EVENT_FIELDS and v is not None}
        await self._request("POST", "/site_events", json=payload, headers={"Prefer": "return=minimal"})

    async def rpc(self, name: str, body: dict[str, Any]) -> Any:
        return (await self._request("POST", f"/rpc/{name}", json=body)).json()

    async def conversation_messages(self, conversation_id: UUID, limit: int = 200) -> list[dict[str, Any]]:
        params = {"conversation_id": f"eq.{conversation_id}", "select": "question,answer,created_at,route,input_mode,answered,visitor_id", "order": "created_at.asc", "limit": str(limit)}
        return (await self._request("GET", "/chat_messages", params=params)).json()

    async def ping(self) -> None:
        await self._request("GET", "/chat_messages", params={"select": "id", "limit": "1"})
