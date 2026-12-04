import json
import math

import httpx
import pytest

from app.errors import EmbeddingError, LLMModelNotFoundError, LLMUnavailableError
from app.services.embeddings import build_embed_model, embed_documents, embed_query
from app.services.gemini import GeminiChatModel, GeminiClient, GeminiEmbedding, to_gemini_request
from tests.conftest import make_settings

KEY = "test-gemini-key"


def settings(**kw):
    kw.setdefault("gemini_chat_model", "gemini-test-flash")
    return make_settings(llm_provider="gemini", gemini_api_key=KEY, **kw)


def sse(*chunks):
    return "".join(f"data: {json.dumps(c)}\r\n\r\n" for c in chunks)


def chat_model(handler, **kw):
    return GeminiChatModel(GeminiClient(settings(**kw), transport=httpx.MockTransport(handler)))


async def collect(model, messages=None):
    return [t async for t in model.stream_chat(messages or [{"role": "user", "content": "hi"}])]


def test_messages_become_gemini_request():
    body = to_gemini_request([
        {"role": "system", "content": "Be brief."},
        {"role": "user", "content": "Q1"},
        {"role": "assistant", "content": "A1"},
        {"role": "user", "content": "context"},
        {"role": "user", "content": "Q2"},
    ], settings())
    assert body["systemInstruction"] == {"parts": [{"text": "Be brief."}]}
    assert [c["role"] for c in body["contents"]] == ["user", "model", "user"]  # consecutive user turns merged
    assert body["contents"][2]["parts"][0]["text"] == "context\n\nQ2"
    assert body["generationConfig"]["thinkingConfig"] == {"thinkingBudget": 0}
    assert "thinkingConfig" not in to_gemini_request([{"role": "user", "content": "x"}], settings(gemini_thinking_budget=None))["generationConfig"]


def test_gemini3_uses_thinking_level_not_budget():
    body = to_gemini_request([{"role": "user", "content": "x"}], settings(gemini_chat_model="gemini-3.5-flash-lite", gemini_thinking_level="low"))
    assert body["generationConfig"]["thinkingConfig"] == {"thinkingLevel": "low"}
    body = to_gemini_request([{"role": "user", "content": "x"}], settings(gemini_chat_model="models/gemini-3-pro", gemini_thinking_level=""))
    assert "thinkingConfig" not in body["generationConfig"]


async def test_chat_streams_text_and_sends_key_in_header_only():
    seen = {}

    def handler(req: httpx.Request):
        seen["url"], seen["key"] = str(req.url), req.headers.get("x-goog-api-key")
        return httpx.Response(200, text=sse(
            {"candidates": [{"content": {"parts": [{"text": "thinking...", "thought": True}]}}]},
            {"candidates": [{"content": {"parts": [{"text": "Hel"}]}}]},
            {"candidates": [{"content": {"parts": [{"text": "lo"}]}, "finishReason": "STOP"}]},
        ))

    assert await collect(chat_model(handler)) == ["Hel", "lo"]
    assert seen["url"].endswith("/models/gemini-test-flash:streamGenerateContent?alt=sse")
    assert seen["key"] == KEY and KEY not in seen["url"]


@pytest.mark.parametrize("status,error", [(404, LLMModelNotFoundError), (429, LLMUnavailableError), (503, LLMUnavailableError), (400, LLMUnavailableError)])
async def test_chat_errors_are_typed(status, error):
    model = chat_model(lambda req: httpx.Response(status, json={"error": {"status": "X", "message": "API key not valid" if status == 400 else "nope"}}))
    model.retry_delay = 0
    with pytest.raises(error) as info:
        await collect(model)
    if status in (429, 503):
        assert "busy" in info.value.public_message
    assert KEY not in info.value.public_message


async def test_chat_retries_when_overloaded_then_streams():
    calls = []

    def handler(req):
        calls.append(1)
        if len(calls) < 3:
            return httpx.Response(503, json={"error": {"status": "UNAVAILABLE", "message": "high demand"}})
        return httpx.Response(200, text=sse({"candidates": [{"content": {"parts": [{"text": "ok"}]}, "finishReason": "STOP"}]}))

    model = chat_model(handler)
    model.retry_delay = 0
    assert await collect(model) == ["ok"] and len(calls) == 3


async def test_chat_connection_error():
    def handler(req):
        raise httpx.ConnectError("blocked")
    with pytest.raises(LLMUnavailableError):
        await collect(chat_model(handler))


async def test_list_models_strips_prefix():
    client = GeminiClient(settings(), transport=httpx.MockTransport(lambda r: httpx.Response(200, json={"models": [{"name": "models/gemini-test-flash"}, {"name": "models/gemini-embedding-001"}]})))
    assert {"gemini-test-flash", "gemini-embedding-001"} <= await client.list_models()


def embed_handler(calls):
    def handler(req: httpx.Request):
        body = json.loads(req.content)
        calls.append(body)
        if len(calls) == 1 and body["requests"][0]["taskType"] == "RETRIEVAL_DOCUMENT" and "retry" in body["requests"][0]["content"]["parts"][0]["text"]:
            return httpx.Response(429, json={"error": {"details": [{"retryDelay": "0s"}]}})
        return httpx.Response(200, json={"embeddings": [{"values": [3.0, 4.0] + [0.0] * 766} for _ in body["requests"]]})
    return handler


async def test_embeddings_use_task_types_dimensions_and_normalise():
    calls = []
    model = GeminiEmbedding(model_name="gemini-embedding-001", api_key=KEY, base_url="https://x/v1beta", transport=httpx.MockTransport(embed_handler(calls)))
    q = await embed_query(model, "what projects?", 768)
    docs = await embed_documents(model, ["a", "b", "c"], 768)
    assert math.isclose(q[0], 0.6) and math.isclose(q[1], 0.8)  # unit length
    assert len(docs) == 3
    assert calls[0]["requests"][0]["taskType"] == "RETRIEVAL_QUERY"
    assert calls[1]["requests"][0]["taskType"] == "RETRIEVAL_DOCUMENT"
    assert all(r["outputDimensionality"] == 768 and r["model"] == "models/gemini-embedding-001" for r in calls[1]["requests"])


async def test_embeddings_retry_on_rate_limit():
    calls = []
    model = GeminiEmbedding(model_name="gemini-embedding-001", api_key=KEY, base_url="https://x/v1beta", transport=httpx.MockTransport(embed_handler(calls)))
    vectors = await embed_documents(model, ["please retry me"], 768)
    assert len(vectors) == 1 and len(calls) == 2


async def test_embedding_errors_become_embedding_error():
    model = GeminiEmbedding(model_name="gemini-embedding-001", api_key=KEY, base_url="https://x/v1beta", transport=httpx.MockTransport(lambda r: httpx.Response(403, json={"error": {"message": "denied"}})))
    with pytest.raises(EmbeddingError):
        await embed_query(model, "q", 768)


def test_factory_builds_gemini_embeddings_and_requires_key():
    model = build_embed_model(settings(embedding_provider="gemini", embedding_model="gemini-embedding-001"))
    assert isinstance(model, GeminiEmbedding) and model.dimensions == 768
    with pytest.raises(ValueError):
        build_embed_model(make_settings(embedding_provider="gemini", gemini_api_key=""))


async def test_container_uses_gemini_and_reports_status():
    from app.container import build_container

    s = settings(embedding_provider="gemini", embedding_model="gemini-embedding-001")
    container = build_container(s)
    try:
        assert isinstance(container.chat.llm, GeminiChatModel)

        async def fake_models():
            return {"gemini-test-flash", "gemini-embedding-001"}
        container.gemini.list_models = fake_models
        status = await container.model_status()
        assert status == {"provider": "gemini", "ok": True, "chat_model_ready": True, "embedding_model_ready": True}
    finally:
        await container.aclose()
