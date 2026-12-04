"""Typed errors. Each carries a visitor-safe message; internals are only logged."""
from __future__ import annotations


class AppError(Exception):
    code = "internal_error"
    status_code = 500
    public_message = "Something went wrong on our side. Please try again."

    def __init__(self, detail: str = "", public_message: str | None = None):
        super().__init__(detail or self.public_message)
        if public_message:
            self.public_message = public_message


class LLMUnavailableError(AppError):
    code = "llm_unavailable"
    status_code = 503
    public_message = "The AI model is offline right now. Please try again in a little while."


class LLMModelNotFoundError(LLMUnavailableError):
    code = "llm_model_missing"
    public_message = "The AI model is not installed on the server yet. Please try again later."


class LLMTimeoutError(LLMUnavailableError):
    code = "llm_timeout"
    status_code = 504
    public_message = "The AI model took too long to answer. Please try a shorter question."


class EmbeddingError(AppError):
    code = "embedding_error"
    status_code = 503
    public_message = "I couldn't search the portfolio right now. Please try again shortly."


class DatabaseError(AppError):
    code = "database_error"
    status_code = 503
    public_message = "The portfolio knowledge base is unavailable right now. Please try again shortly."


class RateLimitedError(AppError):
    code = "rate_limited"
    status_code = 429
    public_message = "You're sending messages a little too fast. Please wait a moment and try again."

    def __init__(self, retry_after: int, detail: str = ""):
        super().__init__(detail)
        self.retry_after = max(1, int(retry_after))


class InvalidRequestError(AppError):
    code = "invalid_request"
    status_code = 422
    public_message = "The request was not valid."
