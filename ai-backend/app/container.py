"""Wires services together once per process. Tests replace it via dependency overrides."""
from __future__ import annotations

from dataclasses import dataclass

from fastapi import Request

from app.config import Settings
from app.errors import AppError
from app.core.admin_auth import AdminAuth
from app.core.rate_limit import RateLimiter
from app.db.storage import SupabaseStorage
from app.db.supabase import SupabaseRepository
from app.services.chat import ChatService
from app.services.conversation import ConversationService
from app.services.embeddings import build_embed_model
from app.services.knowledge_admin import KnowledgeAdmin
from app.services.llm import OllamaChatModel, OllamaClient
from app.services.rag import RAGService
from app.services.gemini import GeminiChatModel, GeminiClient
from app.services.supabase_auth import SupabaseAuthClient


@dataclass
class Container:
    settings: Settings
    ollama: OllamaClient
    repository: SupabaseRepository | None
    rag: RAGService | None
    chat: ChatService
    rate_limiter: RateLimiter
    admin_auth: AdminAuth | None = None
    knowledge_admin: KnowledgeAdmin | None = None
    supabase_auth: SupabaseAuthClient | None = None
    track_limiter: RateLimiter | None = None
    gemini: GeminiClient | None = None
    storage: SupabaseStorage | None = None

    def __post_init__(self) -> None:
        s = self.settings
        if self.admin_auth is None:
            self.admin_auth = AdminAuth(s.admin_session_secret, s.admin_emails, s.admin_session_ttl_seconds)
        if self.storage is None and s.upload_storage == "supabase" and s.supabase_configured:
            self.storage = SupabaseStorage(s.supabase_url, s.supabase_service_role_key, s.upload_bucket)
        if self.knowledge_admin is None:
            self.knowledge_admin = KnowledgeAdmin(s, self.repository, storage=self.storage)
        if self.supabase_auth is None and s.supabase_configured:
            self.supabase_auth = SupabaseAuthClient(s.supabase_url, s.supabase_service_role_key, s.supabase_timeout_seconds)
        if self.track_limiter is None:
            self.track_limiter = RateLimiter(s.track_rate_limit_per_minute, s.track_rate_limit_per_minute * 60, 1000)

    async def aclose(self) -> None:
        await self.ollama.aclose()
        if self.repository:
            await self.repository.aclose()
        if self.supabase_auth:
            await self.supabase_auth.aclose()
        if self.gemini:
            await self.gemini.aclose()
        if self.storage:
            await self.storage.aclose()

    async def model_status(self) -> dict:
        """Readiness of the configured chat and embedding models (no secrets, no hosts)."""
        s = self.settings
        available: dict[str, set[str] | None] = {}
        for provider, client in (("ollama", self.ollama if s.uses_ollama else None), ("gemini", self.gemini if s.uses_gemini else None)):
            if client is None:
                continue
            try:
                available[provider] = await client.list_models()
            except AppError:
                available[provider] = None
        chat = available.get(s.llm_provider)
        embed = available.get(s.embedding_provider)
        return {
            "provider": s.llm_provider,
            "ok": chat is not None,
            "chat_model_ready": bool(chat) and s.chat_model_name in chat,
            "embedding_model_ready": bool(embed) and s.embedding_model in embed,
        }


def build_container(settings: Settings) -> Container:
    ollama = OllamaClient(settings)
    repository = SupabaseRepository(settings.supabase_url, settings.supabase_service_role_key, settings.supabase_timeout_seconds) if settings.supabase_configured else None
    rag = RAGService(settings, build_embed_model(settings), repository) if repository else None
    conversations = ConversationService(settings, repository)
    gemini = GeminiClient(settings) if settings.uses_gemini else None
    model = GeminiChatModel(gemini) if settings.llm_provider == "gemini" else OllamaChatModel(ollama)
    chat = ChatService(settings, model, rag, conversations)
    limiter = RateLimiter(settings.rate_limit_per_minute, settings.rate_limit_per_day, settings.max_concurrent_streams_per_client)
    return Container(settings, ollama, repository, rag, chat, limiter, gemini=gemini)


def get_container(request: Request) -> Container:
    return request.app.state.container
