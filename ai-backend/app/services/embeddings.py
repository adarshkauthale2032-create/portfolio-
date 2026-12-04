"""Embedding model (LlamaIndex). One factory is used by both ingestion and querying,
so the model, instructions and dimensions can never drift apart."""
from __future__ import annotations

from typing import Sequence

from llama_index.core.base.embeddings.base import BaseEmbedding

from app.config import Settings
from app.errors import EmbeddingError


def build_embed_model(settings: Settings) -> BaseEmbedding:
    if settings.embedding_provider == "ollama":
        from llama_index.embeddings.ollama import OllamaEmbedding

        return OllamaEmbedding(
            model_name=settings.embedding_model,
            base_url=settings.ollama_base_url,
            query_instruction=settings.embedding_query_prefix or None,
            text_instruction=settings.embedding_document_prefix or None,
            keep_alive=settings.ollama_keep_alive,
            embed_batch_size=16,
            client_kwargs={"timeout": settings.ollama_read_timeout_seconds},
        )
    if settings.embedding_provider == "gemini":
        from app.services.gemini import GeminiEmbedding

        if not settings.gemini_api_key:
            raise ValueError("EMBEDDING_PROVIDER=gemini needs GEMINI_API_KEY")
        # Gemini uses task types (document vs. query) instead of text prefixes.
        return GeminiEmbedding(model_name=settings.embedding_model, api_key=settings.gemini_api_key, base_url=settings.gemini_base_url,
                               dimensions=settings.embedding_dimensions, timeout_seconds=settings.gemini_timeout_seconds, embed_batch_size=50)
    raise ValueError(f"Unsupported EMBEDDING_PROVIDER '{settings.embedding_provider}'")


def check_dimensions(vectors: Sequence[Sequence[float]], expected: int, model: str) -> None:
    for vector in vectors:
        if len(vector) != expected:
            raise EmbeddingError(f"Embedding model '{model}' returned {len(vector)} dimensions; database schema expects {expected}")


async def embed_query(embed_model: BaseEmbedding, text: str, expected_dims: int) -> list[float]:
    try:
        vector = await embed_model.aget_query_embedding(text)
    except EmbeddingError:
        raise
    except Exception as exc:  # noqa: BLE001 - provider errors vary (connection, 404 model, timeout)
        raise EmbeddingError(f"Query embedding failed: {exc.__class__.__name__}: {exc}") from exc
    check_dimensions([vector], expected_dims, getattr(embed_model, "model_name", "?"))
    return vector


async def embed_documents(embed_model: BaseEmbedding, texts: list[str], expected_dims: int) -> list[list[float]]:
    try:
        vectors = await embed_model.aget_text_embedding_batch(texts)
    except Exception as exc:  # noqa: BLE001
        raise EmbeddingError(f"Document embedding failed: {exc.__class__.__name__}: {exc}") from exc
    check_dimensions(vectors, expected_dims, getattr(embed_model, "model_name", "?"))
    return vectors
