from __future__ import annotations

import asyncio
import json
import logging
import time

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, StreamingResponse

from app.api.schemas import ChatRequest, ChatResponse, ErrorResponse
from app.container import Container, get_container
from app.core.rate_limit import client_key
from app.errors import AppError, InvalidRequestError

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api")


def _client_id(request: Request, container: Container) -> str:
    ip = request.client.host if request.client else "unknown"
    if container.settings.trust_proxy_headers:
        forwarded = request.headers.get("x-forwarded-for", "")
        if forwarded:
            ip = forwarded.split(",")[0].strip()
    return client_key(ip)


def _validate_length(payload: ChatRequest, container: Container) -> None:
    limit = container.settings.max_message_chars
    if len(payload.message) > limit:
        raise InvalidRequestError("message too long", public_message=f"Please keep messages under {limit} characters.")


def _sse(event: str, data: dict) -> bytes:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n".encode()


@router.post("/chat/stream", responses={422: {"model": ErrorResponse}, 429: {"model": ErrorResponse}})
async def chat_stream(payload: ChatRequest, request: Request, container: Container = Depends(get_container)):
    """Server-Sent Events: meta, token*, then done or error."""
    _validate_length(payload, container)
    key = _client_id(request, container)
    container.rate_limiter.check(key)

    async def body():
        with container.rate_limiter.stream_slot(key):
            try:
                async for event in container.chat.stream(payload.conversation_id, payload.message, regenerate=payload.regenerate, meta=payload.analytics_meta()):
                    yield _sse(event.type, event.data)
            except asyncio.CancelledError:
                log.info("chat.stream cancelled by client")
                raise
            except Exception:  # noqa: BLE001 - never leak internals into the stream
                log.exception("chat.stream failed")
                yield _sse("error", {"code": "internal_error", "message": AppError.public_message})

    return StreamingResponse(body(), media_type="text/event-stream", headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no", "Connection": "keep-alive"})


@router.post("/chat", response_model=ChatResponse, responses={422: {"model": ErrorResponse}, 429: {"model": ErrorResponse}, 503: {"model": ErrorResponse}})
async def chat(payload: ChatRequest, request: Request, container: Container = Depends(get_container)):
    """Non-streaming variant: same pipeline, answer returned in one JSON body."""
    _validate_length(payload, container)
    key = _client_id(request, container)
    container.rate_limiter.check(key)
    parts, source = [], "general_knowledge"
    with container.rate_limiter.stream_slot(key):
        async for event in container.chat.stream(payload.conversation_id, payload.message, regenerate=payload.regenerate, meta=payload.analytics_meta()):
            if event.type == "meta":
                source = event.data["source"]
            elif event.type == "token":
                parts.append(event.data["text"])
            elif event.type == "error":
                return JSONResponse(status_code=503, content={"error": {"code": event.data["code"], "message": event.data["message"]}})
    return ChatResponse(conversation_id=payload.conversation_id, question=payload.message, answer="".join(parts).strip(), source=source)


_health_cache: dict = {"at": 0.0, "body": None}


@router.get("/health")
async def health(container: Container = Depends(get_container)):
    """Dependency status without exposing hosts, keys or stack traces."""
    if _health_cache["body"] and time.monotonic() - _health_cache["at"] < 10:
        return _health_cache["body"]
    s = container.settings
    llm = {"ok": False, "chat_model_ready": False, "embedding_model_ready": False}
    try:
        models = await container.ollama.list_models()
        llm.update(ok=True, chat_model_ready=s.ollama_chat_model in models, embedding_model_ready=s.embedding_model in models)
    except AppError:
        pass
    database = {"ok": False}
    knowledge_base = {"documents": 0, "embedding_model_match": None}
    if container.repository:
        try:
            await container.repository.ping()
            database["ok"] = True
            knowledge_base = await container.rag.knowledge_base_status()
        except AppError:
            pass
    ready = llm["ok"] and llm["chat_model_ready"]
    status = "ok" if ready and database["ok"] and knowledge_base["documents"] and llm["embedding_model_ready"] else ("degraded" if ready else "unavailable")
    body = {"status": status, "assistant": s.assistant_name, "llm": llm, "database": database, "knowledge_base": knowledge_base}
    _health_cache.update(at=time.monotonic(), body=body)
    return body
