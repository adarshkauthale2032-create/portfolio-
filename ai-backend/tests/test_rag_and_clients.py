import json
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from llama_index.core.base.embeddings.base import BaseEmbedding
from llama_index.core.bridge.pydantic import PrivateAttr

from app.db.supabase import DocumentMatch, SupabaseRepository
from app.errors import DatabaseError, EmbeddingError, LLMModelNotFoundError, LLMTimeoutError, LLMUnavailableError
from app.services.embeddings import embed_query
from app.services.llm import OllamaChatModel, OllamaClient
from app.services.rag import RAGService, format_context
from ingest.loaders import load_sources
from ingest.pipeline import chunk_hash, ingest, split_documents
from tests.conftest import make_settings

ROOT = Path(__file__).resolve().parents[1]


# ---------- Ollama chat client ----------
def ollama(handler):
    return OllamaChatModel(OllamaClient(make_settings(), transport=httpx.MockTransport(handler)))


async def collect(model):
    return [t async for t in model.stream_chat([{"role": "user", "content": "hi"}])]


async def test_ollama_streams_tokens():
    lines = [{"message": {"content": "Hel"}}, {"message": {"content": "lo"}}, {"done": True}]
    model = ollama(lambda req: httpx.Response(200, text="\n".join(json.dumps(l) for l in lines)))
    assert await collect(model) == ["Hel", "lo"]


async def test_ollama_connection_refused():
    def handler(req):
        raise httpx.ConnectError("refused")
    with pytest.raises(LLMUnavailableError):
        await collect(ollama(handler))


async def test_ollama_model_missing():
    model = ollama(lambda req: httpx.Response(404, json={"error": "model 'gemma3:4b' not found"}))
    with pytest.raises(LLMModelNotFoundError):
        await collect(model)


async def test_ollama_timeout():
    def handler(req):
        raise httpx.ReadTimeout("slow")
    with pytest.raises(LLMTimeoutError):
        await collect(ollama(handler))


# ---------- Supabase repository ----------
async def test_repository_inserts_only_allowed_fields_with_server_key():
    seen = {}

    def handler(req: httpx.Request):
        seen["headers"], seen["body"], seen["path"] = req.headers, json.loads(req.content), req.url.path
        return httpx.Response(201)

    repo = SupabaseRepository("https://x.supabase.co", "sb_secret_abc", transport=httpx.MockTransport(handler))
    cid = uuid4()
    await repo.insert_exchange(cid, "q", "a")
    assert seen["path"] == "/rest/v1/chat_messages"
    assert seen["body"] == {"conversation_id": str(cid), "question": "q", "answer": "a"}
    assert seen["headers"]["apikey"] == "sb_secret_abc"
    assert "authorization" not in seen["headers"]  # new-style secret keys are not JWTs


async def test_repository_errors_become_database_error():
    repo = SupabaseRepository("https://x.supabase.co", "k", transport=httpx.MockTransport(lambda r: httpx.Response(500, text="db down")))
    with pytest.raises(DatabaseError):
        await repo.recent_exchanges(uuid4(), 5)


async def test_match_documents_sends_vector_and_parses_rows():
    def handler(req):
        body = json.loads(req.content)
        assert req.url.path.endswith("/rpc/match_portfolio_documents")
        assert body["query_embedding"].startswith("[") and body["match_count"] == 3
        return httpx.Response(200, json=[{"id": "1", "content": "c", "metadata": {"title": "T"}, "similarity": 0.9}])

    repo = SupabaseRepository("https://x.supabase.co", "k", transport=httpx.MockTransport(handler))
    matches = await repo.match_documents([0.1] * 768, 3, 0.5)
    assert matches[0].similarity == 0.9 and matches[0].metadata["title"] == "T"


# ---------- embeddings + retrieval ----------
class FakeEmbedding(BaseEmbedding):
    dims: int = 768
    _calls: list = PrivateAttr(default_factory=list)

    def _vec(self, text):
        return [float(len(text) % 7)] + [0.0] * (self.dims - 1)

    def _get_query_embedding(self, query):
        return self._vec(query)

    async def _aget_query_embedding(self, query):
        self._calls.append(query)
        return self._vec(query)

    def _get_text_embedding(self, text):
        return self._vec(text)

    async def _aget_text_embedding(self, text):
        self._calls.append(text)
        return self._vec(text)


async def test_embedding_dimension_mismatch_is_detected():
    with pytest.raises(EmbeddingError):
        await embed_query(FakeEmbedding(model_name="x", dims=384), "hello", 768)


class MemoryRepo:
    """In-memory stand-in for SupabaseRepository's knowledge-base methods."""

    def __init__(self):
        self.docs = []

    async def document_metadata(self):
        return [d["metadata"] for d in self.docs]

    async def insert_documents(self, rows, batch_size=50):
        self.docs.extend(rows)

    async def delete_documents_by_hash(self, hashes, batch_size=100):
        self.docs = [d for d in self.docs if d["metadata"]["chunk_hash"] not in set(hashes)]

    async def delete_all_documents(self):
        self.docs = []

    async def match_documents(self, embedding, top_k, threshold):
        scored = [DocumentMatch(d["content"], d["metadata"], 0.9 - i * 0.1) for i, d in enumerate(self.docs)]
        return [m for m in scored if m.similarity >= threshold][:top_k]


async def test_rag_retrieval_respects_top_k_and_threshold():
    repo = MemoryRepo()
    repo.docs = [{"content": f"doc {i}", "metadata": {"title": f"T{i}"}, "embedding": []} for i in range(6)]
    rag = RAGService(make_settings(rag_top_k=3, rag_similarity_threshold=0.75), FakeEmbedding(model_name="m"), repo)
    result = await rag.retrieve("projects")
    assert [m.content for m in result.matches] == ["doc 0", "doc 1"]  # 0.9, 0.8 pass; 0.7 is below threshold


def test_format_context_labels_and_limits():
    matches = [DocumentMatch("x" * 300, {"category": "Project", "title": f"P{i}"}, 0.8) for i in range(5)]
    text = format_context(matches, max_chars=700)
    assert text.startswith("[1] (Project / P0)")
    assert "[4]" not in text


# ---------- ingestion ----------
def test_loaders_read_real_portfolio_sources():
    docs = load_sources(ROOT / "knowledge" / "sources.json")
    categories = {d.metadata["category"] for d in docs}
    assert {"About", "Skills", "Experience", "Education", "Project", "Certifications", "Achievements", "Contact", "FAQ"} <= categories
    assert not any(d.metadata.get("source", "").startswith("Asset/cv/") for d in docs)  # placeholder resume is skipped
    project = next(d for d in docs if d.metadata.get("entity") == "ShipFast Commerce")
    assert "Stripe" in project.text and project.metadata["category"] == "Project"


async def test_ingestion_is_incremental():
    docs = load_sources(ROOT / "knowledge" / "sources.json")
    settings = make_settings()
    repo, embed = MemoryRepo(), FakeEmbedding(model_name="nomic-embed-text")
    first = await ingest(docs, settings=settings, repository=repo, embed_model=embed)
    assert first.inserted == first.chunks > 20 and first.deleted == 0
    assert all(d["metadata"]["embedding_model"] == "nomic-embed-text" for d in repo.docs)
    assert all(len(d["embedding"]) == 768 for d in repo.docs)

    calls_before = len(embed._calls)
    second = await ingest(docs, settings=settings, repository=repo, embed_model=embed)
    assert second.inserted == 0 and second.unchanged == first.chunks
    assert len(embed._calls) == calls_before  # nothing re-embedded

    docs[0].set_content(docs[0].text + "\nNew sentence.")
    third = await ingest(docs, settings=settings, repository=repo, embed_model=embed)
    assert third.inserted >= 1 and third.deleted >= 1


def test_chunk_hash_changes_with_embedding_model():
    node = split_documents(load_sources(ROOT / "knowledge" / "sources.json"))[0]
    assert chunk_hash(node, "nomic-embed-text") != chunk_hash(node, "other-model")


def test_long_document_splits_without_nltk_data(monkeypatch):
    """Regression: long uploads (e.g. a CV PDF) crashed when NLTK refused its data folder."""
    import llama_index.core.utils as li_utils
    from llama_index.core import Document

    def no_nltk(*a, **k):
        raise AssertionError("NLTK sentence tokenizer must not be used")

    monkeypatch.setattr(li_utils, "get_tokenizer", li_utils.get_tokenizer)  # tokenizer for counting is fine
    monkeypatch.setattr(li_utils.GlobalsHelper, "punkt_tokenizer", property(no_nltk), raising=False)
    text = " ".join(f"Sentence number {i} describes a project built with React and Node.js." for i in range(400))
    nodes = split_documents([Document(text=text, metadata={"category": "Document", "title": "CV"})])
    assert len(nodes) > 3
    assert all(len(n.get_content()) < 4000 for n in nodes)
