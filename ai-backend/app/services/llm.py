"""Ollama chat communication (streaming). The Ollama endpoint never leaves the backend.
Embeddings go through LlamaIndex, see app/services/embeddings.py."""
from __future__ import annotations

import json
import logging
from typing import AsyncIterator, Protocol

import httpx

from app.config import Settings
from app.errors import LLMModelNotFoundError, LLMTimeoutError, LLMUnavailableError

log = logging.getLogger(__name__)


class ChatModel(Protocol):
    def stream_chat(self, messages: list[dict[str, str]]) -> AsyncIterator[str]: ...


def _timeout(settings: Settings) -> httpx.Timeout:
    return httpx.Timeout(settings.ollama_read_timeout_seconds, connect=settings.ollama_connect_timeout_seconds)


def _model_missing(response: httpx.Response) -> bool:
    return response.status_code == 404 or "not found" in response.text.lower()


class OllamaClient:
    """Shared HTTP client for Ollama's /api endpoints."""

    def __init__(self, settings: Settings, transport: httpx.AsyncBaseTransport | None = None):
        self.settings = settings
        self._client = httpx.AsyncClient(base_url=settings.ollama_base_url.rstrip("/"), timeout=_timeout(settings), transport=transport)

    async def aclose(self) -> None:
        await self._client.aclose()

    async def list_models(self) -> set[str]:
        try:
            response = await self._client.get("/api/tags", timeout=3.0)
            response.raise_for_status()
        except httpx.HTTPError as exc:
            raise LLMUnavailableError(f"Ollama /api/tags failed: {exc}") from exc
        names = set()
        for model in response.json().get("models", []):
            name = model.get("name", "")
            names.add(name)
            if name.endswith(":latest"):
                names.add(name.removesuffix(":latest"))
        return names


class OllamaChatModel:
    def __init__(self, client: OllamaClient):
        self._client = client._client
        self.settings = client.settings
        self.model = client.settings.ollama_chat_model

    async def stream_chat(self, messages: list[dict[str, str]]) -> AsyncIterator[str]:
        s = self.settings
        body = {
            "model": self.model,
            "messages": messages,
            "stream": True,
            "keep_alive": s.ollama_keep_alive,
            "options": {"temperature": s.llm_temperature, "num_ctx": s.llm_num_ctx, "num_predict": s.llm_max_tokens},
        }
        try:
            async with self._client.stream("POST", "/api/chat", json=body) as response:
                if response.status_code >= 400:
                    await response.aread()
                    if _model_missing(response):
                        raise LLMModelNotFoundError(f"Ollama model '{self.model}' not found: {response.text[:200]}")
                    raise LLMUnavailableError(f"Ollama chat failed {response.status_code}: {response.text[:200]}")
                async for line in response.aiter_lines():
                    if not line.strip():
                        continue
                    data = json.loads(line)
                    if data.get("error"):
                        raise LLMUnavailableError(f"Ollama stream error: {data['error']}")
                    token = (data.get("message") or {}).get("content", "")
                    if token:
                        yield token
                    if data.get("done"):
                        break
        except httpx.TimeoutException as exc:
            raise LLMTimeoutError(f"Ollama timed out: {exc!r}") from exc
        except httpx.HTTPError as exc:
            raise LLMUnavailableError(f"Ollama unreachable: {exc.__class__.__name__}: {exc}") from exc
