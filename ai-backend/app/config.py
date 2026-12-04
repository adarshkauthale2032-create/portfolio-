"""Application settings, loaded from environment variables (and ai-backend/.env)."""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field, field_validator
from typing import Annotated

from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", env_file_encoding="utf-8", extra="ignore")

    # --- General -----------------------------------------------------------
    environment: str = "development"
    log_level: str = "INFO"
    assistant_name: str = "AK Assistant"
    portfolio_owner_name: str = "Adarsh"
    cors_origins: Annotated[list[str], NoDecode] = Field(default_factory=lambda: ["http://localhost:5173", "http://127.0.0.1:5173"])
    # Only enable when the API sits behind a proxy you control (it trusts X-Forwarded-For).
    trust_proxy_headers: bool = False

    # --- Supabase (server side only; never shipped to the browser) ----------
    supabase_url: str = ""
    supabase_service_role_key: str = ""
    supabase_timeout_seconds: float = 8.0
    # Where dashboard uploads live: "local" (knowledge/uploads/ only) or "supabase" (also mirrored
    # to a private Storage bucket; use on hosts whose disk is wiped on restart, e.g. Render free).
    upload_storage: str = "local"
    upload_bucket: str = "knowledge-uploads"
    # Re-run (incremental) ingestion when the server starts: unchanged chunks are not re-embedded.
    ingest_on_startup: bool = False

    # --- Which AI writes the answers: "ollama" (local model) or "gemini" (Google Gemini API) --
    llm_provider: str = "ollama"

    # --- Google Gemini API (server side only) -----------------------------------
    gemini_api_key: str = ""
    gemini_base_url: str = "https://generativelanguage.googleapis.com/v1beta"
    gemini_chat_model: str = "gemini-3.5-flash-lite"
    # Thinking tokens add latency; 0 turns them off. Leave empty for models that don't support it.
    gemini_thinking_budget: int | None = 0
    # Gemini 3+ models take a thinking *level* instead of a budget: minimal, low, medium or high.
    gemini_thinking_level: str = "low"
    gemini_timeout_seconds: float = 60.0

    # --- Ollama LLM ----------------------------------------------------------
    ollama_base_url: str = "http://127.0.0.1:11434"
    ollama_chat_model: str = "gemma3:4b"
    ollama_connect_timeout_seconds: float = 5.0
    ollama_read_timeout_seconds: float = 120.0
    ollama_keep_alive: str = "30m"
    llm_temperature: float = 0.3
    llm_num_ctx: int = 4096
    llm_max_tokens: int = 700

    # --- Embeddings (must be identical for ingestion and querying) -----------
    embedding_provider: str = "ollama"  # "ollama" or "gemini" (then EMBEDDING_MODEL=gemini-embedding-001)
    embedding_model: str = "nomic-embed-text"
    embedding_dimensions: int = 768
    embedding_document_prefix: str = "search_document: "
    embedding_query_prefix: str = "search_query: "

    # --- RAG -------------------------------------------------------------------
    rag_top_k: int = Field(default=5, ge=1, le=20)
    rag_similarity_threshold: float = Field(default=0.45, ge=0.0, le=1.0)
    rag_max_context_chars: int = 6000

    # --- Conversation ------------------------------------------------------------
    context_window_turns: int = Field(default=6, ge=0, le=30)
    context_answer_max_chars: int = 1200
    conversation_cache_size: int = 500
    conversation_cache_ttl_seconds: int = 7200
    max_message_chars: int = Field(default=1000, ge=10, le=4000)

    # --- Owner dashboard (/dashboard): Supabase magic-link sign-in -----------------
    # Only these emails can sign in (comma separated). Each needs a Supabase Auth user.
    admin_emails: Annotated[list[str], NoDecode] = Field(default_factory=list)
    # Random string (>= 32 chars) that signs the dashboard session cookie.
    admin_session_secret: str = ""
    admin_session_ttl_seconds: int = 7200
    admin_max_file_mb: int = 25
    # Public address of the site: magic links send the owner back to <public_site_url>/dashboard.
    # The same URL must be in Supabase Auth -> URL configuration -> Redirect URLs.
    public_site_url: str = "http://localhost:5173"

    # --- Visitor analytics -----------------------------------------------------------
    analytics_enabled: bool = True
    track_rate_limit_per_minute: int = 60

    # --- Abuse protection ----------------------------------------------------------
    rate_limit_per_minute: int = 12
    rate_limit_per_day: int = 300
    max_concurrent_streams_per_client: int = 2

    @field_validator("cors_origins", "admin_emails", mode="before")
    @classmethod
    def _split_origins(cls, value):
        if isinstance(value, str) and not value.strip().startswith("["):
            return [o.strip() for o in value.split(",") if o.strip()]
        return value

    @field_validator("admin_emails")
    @classmethod
    def _lower_emails(cls, value: list[str]) -> list[str]:
        return [e.strip().lower() for e in value if e and e.strip()]

    @field_validator("gemini_thinking_budget", mode="before")
    @classmethod
    def _empty_budget(cls, value):
        return None if value == "" else value

    @property
    def uses_ollama(self) -> bool:
        return "ollama" in (self.llm_provider, self.embedding_provider)

    @property
    def uses_gemini(self) -> bool:
        return "gemini" in (self.llm_provider, self.embedding_provider)

    @property
    def chat_model_name(self) -> str:
        return self.gemini_chat_model if self.llm_provider == "gemini" else self.ollama_chat_model

    @property
    def supabase_configured(self) -> bool:
        return bool(self.supabase_url and self.supabase_service_role_key)


@lru_cache
def get_settings() -> Settings:
    return Settings()
