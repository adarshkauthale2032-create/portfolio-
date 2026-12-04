from __future__ import annotations

import re
import unicodedata
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


class ChatRequest(BaseModel):
    # extra="forbid": the client cannot smuggle database fields (id, created_at, answer...).
    model_config = ConfigDict(extra="forbid")

    conversation_id: UUID
    message: str = Field(min_length=1, max_length=4000)
    regenerate: bool = False
    # Anonymous analytics (random IDs made by the visitor's browser) and how the question was asked.
    visitor_id: UUID | None = None
    session_id: UUID | None = None
    input_mode: Literal["text", "voice"] = "text"

    def analytics_meta(self) -> dict:
        return {"visitor_id": self.visitor_id, "session_id": self.session_id, "input_mode": self.input_mode}

    @field_validator("message")
    @classmethod
    def _clean(cls, value: str) -> str:
        value = _CONTROL.sub("", unicodedata.normalize("NFKC", value)).strip()
        if not value:
            raise ValueError("Message must not be empty")
        return value


Source = Literal["portfolio_rag", "general_knowledge", "mixed", "assistant"]


class ChatResponse(BaseModel):
    conversation_id: UUID
    question: str
    answer: str
    source: Source


class ErrorBody(BaseModel):
    code: str
    message: str


class ErrorResponse(BaseModel):
    error: ErrorBody


TrackEventName = Literal["pageview", "section", "project", "chat_open", "resume", "contact"]


def _clean_text(value: str | None) -> str | None:
    if value is None:
        return None
    value = _CONTROL.sub("", unicodedata.normalize("NFKC", value)).strip()
    return value or None


class TrackRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    visitor_id: UUID
    session_id: UUID
    event: TrackEventName
    path: str = Field(default="/", max_length=200)
    label: str | None = Field(default=None, max_length=120)
    referrer: str | None = Field(default=None, max_length=500)

    @field_validator("path", "label", "referrer")
    @classmethod
    def _clean_fields(cls, value: str | None) -> str | None:
        return _clean_text(value)
