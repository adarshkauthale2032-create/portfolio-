"""Chat orchestration: classify -> (retrieve) -> prompt -> stream LLM -> persist.

Emits a small event stream that the API turns into SSE (or collects for /api/chat):
  meta  {conversation_id, source, sources}
  token {text}
  done  {source, persisted}
  error {code, message}
"""
from __future__ import annotations

import asyncio
import logging
import re
from dataclasses import dataclass, field
from typing import Any, AsyncIterator
from uuid import UUID

from app.config import Settings
from app.errors import AppError, EmbeddingError, DatabaseError
from app.services.classifier import Route, classify
from app.services.conversation import ConversationService
from app.services.llm import ChatModel
from app.services.prompts import assistant_facts, build_messages, not_found_answer, out_of_scope_answer
from app.services.rag import RAGService, format_context

log = logging.getLogger(__name__)

# The model was told to say so when the portfolio has no answer: count those as "unanswered"
# so the owner can see which documents to add.
_NO_ANSWER = re.compile(
    r"\b(couldn['’]t|could not|can['’]t|cannot|don['’]t have|do not have|wasn['’]t able|was not able|no information|not mentioned)\b"
    r"[^.?!]{0,80}\b(find|information|details|mention|portfolio|documents?|share)",
    re.I,
)


def looks_unanswered(route: "Route", answer: str) -> bool:
    return route in (Route.PORTFOLIO, Route.MIXED) and bool(_NO_ANSWER.search(answer[:400]))


@dataclass
class ChatEvent:
    type: str
    data: dict[str, Any] = field(default_factory=dict)


class ChatService:
    def __init__(self, settings: Settings, llm: ChatModel, rag: RAGService | None, conversations: ConversationService):
        self.settings = settings
        self.llm = llm
        self.rag = rag
        self.conversations = conversations
        self._last_route: dict[UUID, Route] = {}
        self._background: set[asyncio.Task] = set()

    def _persist_in_background(self, conversation_id: UUID, question: str, answer: str, interrupted: bool, meta: dict) -> None:
        # A task survives the request being cancelled (visitor pressed stop / closed the tab).
        task = asyncio.get_running_loop().create_task(self.conversations.save(conversation_id, question, answer, interrupted=interrupted, meta=meta))
        self._background.add(task)
        task.add_done_callback(self._background.discard)

    async def stream(self, conversation_id: UUID, message: str, *, regenerate: bool = False, meta: dict | None = None) -> AsyncIterator[ChatEvent]:
        """meta: anonymous analytics stored with the exchange (visitor_id, session_id, input_mode)."""
        s = self.settings
        meta = dict(meta or {})
        owner = s.portfolio_owner_name
        history = await self.conversations.history(conversation_id)
        if regenerate and history and history[-1].question == message:
            history = history[:-1]
            self.conversations.drop_last(conversation_id)

        previous_route = self._last_route.get(conversation_id)
        if previous_route is None and history:
            previous_route = Route.PORTFOLIO  # resumed conversation: assume portfolio follow-ups are possible
        entities = await self.rag.entities() if self.rag else []
        decision = classify(message, entities=entities, owner_name=owner, previous_route=previous_route)
        route = decision.route
        log.info("chat.classify route=%s reason=%s follow_up=%s", route.value, decision.reason, decision.is_follow_up)

        context: str | None = None
        sources: list[dict[str, Any]] = []
        if decision.needs_retrieval:
            query = message
            if decision.is_follow_up and history:
                query = f"{history[-1].question}\n{message}"  # resolve "it"/"that" against the last question
            try:
                if not self.rag:
                    raise DatabaseError("Knowledge base is not configured")
                result = await self.rag.retrieve(query)
            except (EmbeddingError, DatabaseError) as exc:
                log.error("chat.retrieval_failed %s", exc)
                if route != Route.GENERAL:
                    yield ChatEvent("error", {"code": exc.code, "message": exc.public_message})
                    return
                result = None  # general: nothing to look up, so it is declined below
            if result and result.found:
                context = format_context(result.matches, s.rag_max_context_chars)
                sources = [{k: m.metadata.get(k) for k in ("category", "title", "section") if m.metadata.get(k)} for m in result.matches]
            elif route in (Route.PORTFOLIO, Route.MIXED, Route.GENERAL):
                # Nothing in the portfolio matches: answer without the model, so it can't drift off-topic.
                answer = out_of_scope_answer(owner) if route == Route.GENERAL else not_found_answer(owner)
                self._last_route[conversation_id] = route
                yield ChatEvent("meta", {"conversation_id": str(conversation_id), "source": route.value, "sources": []})
                yield ChatEvent("token", {"text": answer})
                persisted = await self.conversations.save(conversation_id, message, answer, meta={**meta, "route": route.value, "answered": route == Route.GENERAL})
                yield ChatEvent("done", {"source": route.value, "persisted": persisted})
                return

        self._last_route[conversation_id] = route
        yield ChatEvent("meta", {"conversation_id": str(conversation_id), "source": route.value, "sources": sources})

        messages = build_messages(assistant_name=s.assistant_name, owner=owner, route=route, question=message, history=history, context=context, answer_max_chars=s.context_answer_max_chars,
                                  facts=assistant_facts(owner=owner, chat_model=s.chat_model_name, llm_provider=s.llm_provider, embedding_model=s.embedding_model))
        parts: list[str] = []
        completed = False
        try:
            async for token in self.llm.stream_chat(messages):
                parts.append(token)
                yield ChatEvent("token", {"text": token})
            completed = True
        except AppError as exc:
            log.error("chat.llm_failed %s: %s", exc.code, exc)
            yield ChatEvent("error", {"code": exc.code, "message": exc.public_message})
            return
        finally:
            answer = "".join(parts).strip()
            if not completed and answer:
                # Interrupted (stop button / disconnect): keep what was shown, clearly marked.
                self._persist_in_background(conversation_id, message, answer, True, {**meta, "route": route.value, "answered": not looks_unanswered(route, answer)})

        if not answer:
            yield ChatEvent("error", {"code": "empty_answer", "message": "The model returned an empty answer. Please try rephrasing."})
            return
        persisted = await self.conversations.save(conversation_id, message, answer, meta={**meta, "route": route.value, "answered": not looks_unanswered(route, answer)})
        yield ChatEvent("done", {"source": route.value, "persisted": persisted})
