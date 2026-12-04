"""Google Gemini API: streaming chat and embeddings (REST, server side only).

Used when LLM_PROVIDER=gemini and/or EMBEDDING_PROVIDER=gemini. The API key is sent in the
x-goog-api-key header from the backend only; it never reaches the browser.
"""
from __future__ import annotations

import asyncio
import json
import logging
import math
import re
from typing import Any, AsyncIterator

import httpx
from llama_index.core.base.embeddings.base import BaseEmbedding
from llama_index.core.bridge.pydantic import PrivateAttr

from app.config import Settings
from app.errors import EmbeddingError, LLMModelNotFoundError, LLMTimeoutError, LLMUnavailableError

log = logging.getLogger(__name__)

BUSY_MESSAGE = "The AI is very busy right now. Please try again in a minute."
RETRYABLE = {429, 500, 503}


def _timeout(settings: Settings) -> httpx.Timeout:
    return httpx.Timeout(settings.gemini_timeout_seconds, connect=10.0)


def _model_path(model: str) -> str:
    return model if model.startswith("models/") else f"models/{model}"


def _error_text(response: httpx.Response) -> str:
    try:
        err = response.json().get("error", {})
        return f"{err.get('status', '')} {err.get('message', '')}".strip()[:300]
    except ValueError:
        return response.text[:300]


def _raise_for_status(response: httpx.Response, what: str) -> None:
    if response.status_code < 400:
        return
    detail = f"Gemini {what} -> {response.status_code}: {_error_text(response)}"
    if response.status_code == 404:
        raise LLMModelNotFoundError(detail)
    if response.status_code in (429, 503):
        raise LLMUnavailableError(detail, public_message=BUSY_MESSAGE)
    if response.status_code in (400, 401, 403) and "key" in detail.lower():
        raise LLMUnavailableError(detail)  # invalid / restricted API key: configuration problem, logged only
    raise LLMUnavailableError(detail)


class GeminiClient:
    """Shared HTTP client for the Gemini REST API."""

    def __init__(self, settings: Settings, transport: httpx.AsyncBaseTransport | None = None):
        if not settings.gemini_api_key:
            raise LLMUnavailableError("GEMINI_API_KEY is not set")
        self.settings = settings
        self._client = httpx.AsyncClient(base_url=settings.gemini_base_url.rstrip("/"), headers={"x-goog-api-key": settings.gemini_api_key},
                                         timeout=_timeout(settings), transport=transport)

    async def aclose(self) -> None:
        await self._client.aclose()

    async def list_models(self) -> set[str]:
        try:
            response = await self._client.get("/models", params={"pageSize": 1000}, timeout=8.0)
        except httpx.HTTPError as exc:
            raise LLMUnavailableError(f"Gemini /models failed: {exc.__class__.__name__}: {exc}") from exc
        _raise_for_status(response, "list models")
        names: set[str] = set()
        for model in response.json().get("models", []):
            name = model.get("name", "")
            names.update({name, name.removeprefix("models/")})
        return names


def _uses_thinking_level(model: str) -> bool:
    """Gemini 3 and later replace thinkingBudget with thinkingLevel (sending a budget is rejected)."""
    match = re.match(r"(?:models/)?gemini-(\d+)", model)
    return bool(match) and int(match.group(1)) >= 3


def to_gemini_request(messages: list[dict[str, str]], settings: Settings) -> dict[str, Any]:
    """OpenAI/Ollama-style messages -> Gemini generateContent body."""
    system = "\n\n".join(m["content"] for m in messages if m["role"] == "system")
    contents = []
    for m in messages:
        if m["role"] == "system":
            continue
        role = "model" if m["role"] == "assistant" else "user"
        if contents and contents[-1]["role"] == role:  # Gemini expects alternating turns
            contents[-1]["parts"][0]["text"] += "\n\n" + m["content"]
        else:
            contents.append({"role": role, "parts": [{"text": m["content"]}]})
    config: dict[str, Any] = {"temperature": settings.llm_temperature, "maxOutputTokens": settings.llm_max_tokens}
    # Thinking adds latency and spends the output budget; a portfolio assistant needs little of it.
    if _uses_thinking_level(settings.gemini_chat_model):
        if settings.gemini_thinking_level:
            config["thinkingConfig"] = {"thinkingLevel": settings.gemini_thinking_level}
    elif settings.gemini_thinking_budget is not None:
        config["thinkingConfig"] = {"thinkingBudget": settings.gemini_thinking_budget}
    body: dict[str, Any] = {"contents": contents, "generationConfig": config}
    if system:
        body["systemInstruction"] = {"parts": [{"text": system}]}
    return body


class GeminiChatModel:
    def __init__(self, client: GeminiClient):
        self._client = client._client
        self.settings = client.settings
        self.model = client.settings.gemini_chat_model
        self.retries = 2
        self.retry_delay = 1.5

    async def stream_chat(self, messages: list[dict[str, str]]) -> AsyncIterator[str]:
        body = to_gemini_request(messages, self.settings)
        path = f"/{_model_path(self.model)}:streamGenerateContent"
        try:
            for attempt in range(self.retries + 1):
                async with self._client.stream("POST", path, params={"alt": "sse"}, json=body) as response:
                    if response.status_code in RETRYABLE and attempt < self.retries:
                        # Overloaded / rate limited before any text was sent: wait briefly and retry.
                        await response.aread()
                        log.warning("gemini.retry status=%s attempt=%s", response.status_code, attempt + 1)
                        await asyncio.sleep(self.retry_delay * (attempt + 1))
                        continue
                    if response.status_code >= 400:
                        await response.aread()
                        _raise_for_status(response, f"chat ({self.model})")
                    async for line in response.aiter_lines():
                        if not line.startswith("data:"):
                            continue
                        payload = line[5:].strip()
                        if not payload:
                            continue
                        data = json.loads(payload)
                        if data.get("error"):
                            raise LLMUnavailableError(f"Gemini stream error: {data['error']}")
                        for candidate in data.get("candidates", [])[:1]:
                            for part in (candidate.get("content") or {}).get("parts", []):
                                if part.get("text") and not part.get("thought"):
                                    yield part["text"]
                            reason = candidate.get("finishReason")
                            if reason and reason not in ("STOP", "MAX_TOKENS"):
                                log.warning("gemini.finish_reason %s", reason)
                    return
        except httpx.TimeoutException as exc:
            raise LLMTimeoutError(f"Gemini timed out: {exc!r}") from exc
        except httpx.HTTPError as exc:
            raise LLMUnavailableError(f"Gemini unreachable: {exc.__class__.__name__}: {exc}") from exc


def _normalize(vector: list[float]) -> list[float]:
    # Gemini only normalises full-size (3072) embeddings; cosine search expects unit vectors.
    norm = math.sqrt(sum(v * v for v in vector)) or 1.0
    return [v / norm for v in vector]


class GeminiEmbedding(BaseEmbedding):
    """LlamaIndex embedding backed by Gemini (task-typed: documents vs. questions)."""

    api_key: str
    base_url: str
    dimensions: int = 768
    timeout_seconds: float = 60.0
    max_retries: int = 4
    _transport: Any = PrivateAttr(default=None)

    def __init__(self, transport: httpx.AsyncBaseTransport | httpx.BaseTransport | None = None, **data: Any):
        super().__init__(**data)
        self._transport = transport

    @classmethod
    def class_name(cls) -> str:
        return "GeminiEmbedding"

    def _request(self, texts: list[str], task: str) -> tuple[str, dict]:
        model = _model_path(self.model_name)
        body = {"requests": [{"model": model, "content": {"parts": [{"text": t}]}, "taskType": task, "outputDimensionality": self.dimensions} for t in texts]}
        return f"{self.base_url.rstrip('/')}/{model}:batchEmbedContents", body

    def _parse(self, response: httpx.Response) -> list[list[float]]:
        if response.status_code >= 400:
            raise EmbeddingError(f"Gemini embeddings -> {response.status_code}: {_error_text(response)}")
        return [_normalize(e["values"]) for e in response.json().get("embeddings", [])]

    @staticmethod
    def _retry_after(response: httpx.Response, attempt: int) -> float:
        try:
            for detail in response.json().get("error", {}).get("details", []):
                if str(detail.get("retryDelay", "")).endswith("s"):
                    return min(60.0, float(detail["retryDelay"][:-1]))
        except (ValueError, TypeError):
            pass
        return min(60.0, 2.0 ** attempt * 2)

    async def _aembed(self, texts: list[str], task: str) -> list[list[float]]:
        url, body = self._request(texts, task)
        async with httpx.AsyncClient(headers={"x-goog-api-key": self.api_key}, timeout=self.timeout_seconds, transport=self._transport) as client:
            for attempt in range(self.max_retries + 1):
                try:
                    response = await client.post(url, json=body)
                except httpx.HTTPError as exc:
                    raise EmbeddingError(f"Gemini embeddings unreachable: {exc.__class__.__name__}: {exc}") from exc
                if response.status_code == 429 and attempt < self.max_retries:  # free-tier rate limit: wait and retry
                    await asyncio.sleep(self._retry_after(response, attempt))
                    continue
                return self._parse(response)
        raise EmbeddingError("Gemini embeddings: retries exhausted")

    def _embed(self, texts: list[str], task: str) -> list[list[float]]:
        url, body = self._request(texts, task)
        with httpx.Client(headers={"x-goog-api-key": self.api_key}, timeout=self.timeout_seconds, transport=self._transport) as client:
            try:
                return self._parse(client.post(url, json=body))
            except httpx.HTTPError as exc:
                raise EmbeddingError(f"Gemini embeddings unreachable: {exc.__class__.__name__}: {exc}") from exc

    # LlamaIndex interface -------------------------------------------------
    def _get_query_embedding(self, query: str) -> list[float]:
        return self._embed([query], "RETRIEVAL_QUERY")[0]

    async def _aget_query_embedding(self, query: str) -> list[float]:
        return (await self._aembed([query], "RETRIEVAL_QUERY"))[0]

    def _get_text_embedding(self, text: str) -> list[float]:
        return self._embed([text], "RETRIEVAL_DOCUMENT")[0]

    async def _aget_text_embedding(self, text: str) -> list[float]:
        return (await self._aembed([text], "RETRIEVAL_DOCUMENT"))[0]

    def _get_text_embeddings(self, texts: list[str]) -> list[list[float]]:
        return self._embed(texts, "RETRIEVAL_DOCUMENT")

    async def _aget_text_embeddings(self, texts: list[str]) -> list[list[float]]:
        return await self._aembed(texts, "RETRIEVAL_DOCUMENT")
