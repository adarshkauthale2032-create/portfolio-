"""Retrieval over the portfolio knowledge base: LlamaIndex retriever on Supabase pgvector."""
from __future__ import annotations

import logging
import time
from dataclasses import dataclass

from llama_index.core.base.embeddings.base import BaseEmbedding
from llama_index.core.vector_stores.types import VectorStoreQuery

from app.config import Settings
from app.db.supabase import DocumentMatch, SupabaseRepository
from app.errors import DatabaseError
from app.services.embeddings import embed_query
from app.services.vector_store import SupabaseRestVectorStore

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class RetrievalResult:
    matches: list[DocumentMatch]

    @property
    def found(self) -> bool:
        return bool(self.matches)


class RAGService:
    def __init__(self, settings: Settings, embed_model: BaseEmbedding, repository: SupabaseRepository, entity_ttl_seconds: int = 600):
        self.settings = settings
        self.embed_model = embed_model
        self.repository = repository
        self.store = SupabaseRestVectorStore(repository, similarity_threshold=settings.rag_similarity_threshold)
        self._entities: list[str] = []
        self._entities_loaded_at = 0.0
        self._entity_ttl = entity_ttl_seconds

    async def retrieve(self, query: str, top_k: int | None = None) -> RetrievalResult:
        vector = await embed_query(self.embed_model, query, self.settings.embedding_dimensions)
        result = await self.store.aquery(VectorStoreQuery(query_embedding=vector, similarity_top_k=top_k or self.settings.rag_top_k))
        matches = [DocumentMatch(n.get_content(), n.metadata, s) for n, s in zip(result.nodes or [], result.similarities or [])]
        log.info("rag.retrieve matches=%d top=%.3f", len(matches), matches[0].similarity if matches else 0.0)
        return RetrievalResult(matches)

    async def entities(self) -> list[str]:
        """Project titles, companies, certificate names etc. from KB metadata (cached)."""
        if self._entities and time.monotonic() - self._entities_loaded_at < self._entity_ttl:
            return self._entities
        try:
            metadata = await self.repository.document_metadata()
        except DatabaseError:
            log.warning("Could not load knowledge-base entities", exc_info=True)
            return self._entities
        self._entities = sorted({str(m[k]) for m in metadata for k in ("entity", "company") if m.get(k)})
        self._entities_loaded_at = time.monotonic()
        return self._entities

    async def knowledge_base_status(self) -> dict:
        metadata = await self.repository.document_metadata()
        models = {m.get("embedding_model") for m in metadata}
        return {
            "documents": len(metadata),
            "embedding_model_match": (models == {self.settings.embedding_model}) if metadata else None,
        }


def format_context(matches: list[DocumentMatch], max_chars: int) -> str:
    blocks, used = [], 0
    for i, match in enumerate(matches, 1):
        meta = match.metadata
        label = " / ".join(str(meta[k]) for k in ("category", "title", "section") if meta.get(k))
        block = f"[{i}] ({label})\n{match.content.strip()}"
        if blocks and used + len(block) > max_chars:
            break
        blocks.append(block[:max_chars])
        used += len(block)
    return "\n\n".join(blocks)
