"""LlamaIndex vector store backed by the `portfolio_documents` table in Supabase.

LlamaIndex's stock Supabase store needs a direct Postgres connection and manages its
own `vecs` schema. This adapter instead goes through the server-side PostgREST
repository, so it uses the schema from migrations/001_init.sql, Row Level Security
stays on, and no database password is needed.
"""
from __future__ import annotations

from typing import Any, Sequence

from llama_index.core.bridge.pydantic import PrivateAttr
from llama_index.core.schema import BaseNode, MetadataMode, TextNode
from llama_index.core.vector_stores.types import BasePydanticVectorStore, VectorStoreQuery, VectorStoreQueryResult

from app.db.supabase import SupabaseRepository


class SupabaseRestVectorStore(BasePydanticVectorStore):
    stores_text: bool = True
    similarity_threshold: float = 0.45

    _repository: SupabaseRepository = PrivateAttr()

    def __init__(self, repository: SupabaseRepository, similarity_threshold: float = 0.45, **kwargs: Any):
        super().__init__(similarity_threshold=similarity_threshold, **kwargs)
        self._repository = repository

    @classmethod
    def class_name(cls) -> str:
        return "SupabaseRestVectorStore"

    @property
    def client(self) -> SupabaseRepository:
        return self._repository

    # --- async API (used by the app) ---------------------------------------
    async def async_add(self, nodes: Sequence[BaseNode], **kwargs: Any) -> list[str]:
        rows = []
        for node in nodes:
            if node.embedding is None:
                raise ValueError(f"Node {node.node_id} has no embedding")
            metadata = {**node.metadata, "node_id": node.node_id, "ref_doc_id": node.ref_doc_id}
            rows.append({"content": node.get_content(metadata_mode=MetadataMode.NONE), "embedding": node.embedding, "metadata": metadata})
        await self._repository.insert_documents(rows)
        return [n.node_id for n in nodes]

    async def aquery(self, query: VectorStoreQuery, **kwargs: Any) -> VectorStoreQueryResult:
        if query.query_embedding is None:
            raise ValueError("query_embedding is required")
        threshold = kwargs.get("similarity_threshold", self.similarity_threshold)
        matches = await self._repository.match_documents(query.query_embedding, query.similarity_top_k, threshold)
        nodes, scores, ids = [], [], []
        for match in matches:
            node_id = str(match.metadata.get("node_id") or match.metadata.get("chunk_hash"))
            nodes.append(TextNode(id_=node_id, text=match.content, metadata=match.metadata))
            scores.append(match.similarity)
            ids.append(node_id)
        return VectorStoreQueryResult(nodes=nodes, similarities=scores, ids=ids)

    async def adelete(self, ref_doc_id: str, **delete_kwargs: Any) -> None:
        await self._repository.delete_documents_by_ref_doc(ref_doc_id)

    # --- sync API: the FastAPI app is fully async ---------------------------------
    def add(self, nodes: Sequence[BaseNode], **kwargs: Any) -> list[str]:
        raise NotImplementedError("Use async_add")

    def query(self, query: VectorStoreQuery, **kwargs: Any) -> VectorStoreQueryResult:
        raise NotImplementedError("Use aquery")

    def delete(self, ref_doc_id: str, **delete_kwargs: Any) -> None:
        raise NotImplementedError("Use adelete")
