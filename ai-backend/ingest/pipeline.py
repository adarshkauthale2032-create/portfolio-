"""LlamaIndex ingestion pipeline: load -> clean -> split -> embed -> store in Supabase pgvector.

Incremental: every chunk gets a content hash (text + metadata + embedding model).
Unchanged chunks are not re-embedded; removed or changed chunks are deleted.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import re
import logging
from dataclasses import dataclass

from llama_index.core import Document
from llama_index.core.base.embeddings.base import BaseEmbedding
from llama_index.core.ingestion import IngestionPipeline
from llama_index.core.node_parser import MarkdownNodeParser, SentenceSplitter
from llama_index.core.schema import BaseNode, MetadataMode

from app.config import Settings
from app.db.supabase import SupabaseRepository
from app.services.embeddings import embed_documents
from app.services.vector_store import SupabaseRestVectorStore

log = logging.getLogger(__name__)


@dataclass
class IngestReport:
    documents: int
    chunks: int
    inserted: int
    deleted: int
    unchanged: int


_SENTENCE_END = re.compile(r"(?<=[.!?])\s+(?=[\"'(\[]?[A-Z0-9•\-])|\n{2,}|\n(?=\s*[-•*]\s)")


def split_sentences(text: str) -> list[str]:
    """Regex sentence splitter. Replaces NLTK's punkt (LlamaIndex's default), so ingestion
    needs no downloaded NLTK data and works the same on every machine."""
    parts = [p.strip() for p in _SENTENCE_END.split(text) if p and p.strip()]
    return [p + " " for p in parts] or [text]


def split_documents(documents: list[Document], chunk_size: int = 512, chunk_overlap: int = 64) -> list[BaseNode]:
    """Markdown is split on headings first, then everything is capped by a sentence-aware splitter."""
    splitter = SentenceSplitter(chunk_size=chunk_size, chunk_overlap=chunk_overlap, chunking_tokenizer_fn=split_sentences)
    pipeline = IngestionPipeline(transformations=[MarkdownNodeParser(), splitter])
    nodes = pipeline.run(documents=documents)
    for node in nodes:
        # MarkdownNodeParser records the heading path; keep it as a readable section name.
        node.metadata.pop("header_path", None)
        heading = re.match(r"^#{1,6}\s+(.+)", node.get_content(MetadataMode.NONE).lstrip())
        if heading and not node.metadata.get("section"):
            node.metadata["section"] = heading.group(1).strip()
    return [n for n in nodes if n.get_content(MetadataMode.NONE).strip()]


def chunk_hash(node: BaseNode, embedding_model: str) -> str:
    meta = {k: v for k, v in node.metadata.items() if k not in ("chunk_hash", "embedding_model")}
    raw = json.dumps({"text": node.get_content(MetadataMode.NONE), "meta": meta, "model": embedding_model}, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(raw.encode()).hexdigest()


async def ingest(documents: list[Document], *, settings: Settings, repository: SupabaseRepository, embed_model: BaseEmbedding, rebuild: bool = False, dry_run: bool = False) -> IngestReport:
    nodes = await asyncio.to_thread(split_documents, documents)
    for node in nodes:
        node.metadata["embedding_model"] = settings.embedding_model
        node.metadata["chunk_hash"] = chunk_hash(node, settings.embedding_model)
        node.excluded_embed_metadata_keys = list({*node.excluded_embed_metadata_keys, "chunk_hash", "embedding_model"})
    wanted = {n.metadata["chunk_hash"]: n for n in nodes}

    if dry_run:
        for n in nodes:
            log.info("[dry-run] %s | %s | %d chars", n.metadata.get("category"), n.metadata.get("title"), len(n.get_content(MetadataMode.NONE)))
        return IngestReport(len(documents), len(nodes), 0, 0, 0)

    if rebuild:
        await repository.delete_all_documents()
        existing: set[str] = set()
    else:
        existing = {m.get("chunk_hash") for m in await repository.document_metadata() if m.get("chunk_hash")}

    stale = sorted(existing - wanted.keys())
    new_nodes = [n for h, n in wanted.items() if h not in existing]

    if new_nodes:
        texts = [n.get_content(metadata_mode=MetadataMode.EMBED) for n in new_nodes]
        vectors = await embed_documents(embed_model, texts, settings.embedding_dimensions)
        for node, vector in zip(new_nodes, vectors):
            node.embedding = vector
        await SupabaseRestVectorStore(repository).async_add(new_nodes)
    if stale:
        await repository.delete_documents_by_hash(stale)

    return IngestReport(len(documents), len(nodes), len(new_nodes), len(stale), len(nodes) - len(new_nodes))
