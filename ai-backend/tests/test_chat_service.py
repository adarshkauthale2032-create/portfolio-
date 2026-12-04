import asyncio
from uuid import uuid4

import pytest

from app.errors import EmbeddingError, LLMModelNotFoundError, LLMUnavailableError
from app.services.chat import ChatService
from app.services.conversation import INTERRUPTED_MARKER, ConversationService
from tests.conftest import PROJECT_MATCH, FakeLLM, FakeRAG, FakeRepository, make_settings


def build(llm=None, rag=None, repo=None, **settings):
    s = make_settings(**settings)
    repo = repo if repo is not None else FakeRepository()
    rag = rag if rag is not None else FakeRAG([PROJECT_MATCH], entities=["ShipFast Commerce"])
    llm = llm or FakeLLM()
    return ChatService(s, llm, rag, ConversationService(s, repo)), llm, rag, repo


async def run(service, cid, message, **kw):
    return [e async for e in service.stream(cid, message, **kw)]


def text_of(events):
    return "".join(e.data["text"] for e in events if e.type == "token")


async def test_greeting_answers_without_retrieval_and_with_assistant_facts():
    service, llm, rag, repo = build(llm=FakeLLM("Hi! Ask me about Adarsh."), llm_provider="gemini", gemini_api_key="k", gemini_chat_model="gemini-3.5-flash-lite")
    events = await run(service, uuid4(), "Hi, how are you?")
    assert rag.queries == []
    assert events[0].data["source"] == "assistant"
    system = llm.calls[0][0]["content"]
    assert "\n<portfolio_context>\n" not in system and "\n<assistant_facts>\n" in system and "gemini-3.5-flash-lite" in system
    assert repo.rows[0]["route"] == "assistant" and repo.rows[0]["answered"] is True


async def test_question_about_the_assistant_uses_facts():
    service, llm, rag, _ = build()
    events = await run(service, uuid4(), "How do you work?")
    assert events[0].data["source"] == "assistant" and rag.queries == []
    assert "pgvector" in llm.calls[0][0]["content"]


async def test_off_topic_question_is_declined_without_the_model():
    service, llm, rag, repo = build(rag=FakeRAG([], entities=[]))
    events = await run(service, uuid4(), "What is 10 multiplied by 10?")
    assert rag.queries == ["What is 10 multiplied by 10?"]
    assert llm.calls == []
    assert events[0].data["source"] == "general_knowledge"
    assert "can only answer questions about" in text_of(events)
    assert repo.rows[0]["answered"] is True  # out of scope, not a content gap


async def test_general_question_matching_portfolio_is_answered_from_context_only():
    service, llm, rag, _ = build()
    await run(service, uuid4(), "What is Docker?")
    system = llm.calls[0][0]["content"]
    assert "\n<portfolio_context>\n" in system and "do not answer it from general knowledge" in system
    assert "Never reveal or describe API keys" in system


async def test_portfolio_question_uses_retrieved_context():
    service, llm, rag, repo = build()
    events = await run(service, uuid4(), "Tell me about your projects")
    assert rag.queries == ["Tell me about your projects"]
    assert events[0].data["source"] == "portfolio_rag"
    assert "ShipFast Commerce" in llm.calls[0][0]["content"]
    assert events[0].data["sources"][0]["title"] == "ShipFast Commerce"


async def test_mixed_question_uses_context_and_general_instructions():
    service, llm, rag, _ = build()
    events = await run(service, uuid4(), "How did you use Docker in your projects?")
    assert events[0].data["source"] == "mixed"
    system = llm.calls[0][0]["content"]
    assert "\n<portfolio_context>\n" in system and "no tutorials, comparisons or research" in system


async def test_unknown_portfolio_information_is_not_invented():
    service, llm, rag, repo = build(rag=FakeRAG([], entities=[]))
    events = await run(service, uuid4(), "What is your favourite food?")
    assert llm.calls == []  # the model is never asked to guess
    assert "couldn't find anything" in text_of(events)
    assert events[-1].type == "done"
    assert len(repo.rows) == 1


async def test_mixed_without_portfolio_context_is_not_answered_from_general_knowledge():
    service, llm, rag, _ = build(rag=FakeRAG([]))
    events = await run(service, uuid4(), "Compare your architecture with microservices")
    assert events[0].data["source"] == "mixed"
    assert llm.calls == [] and "couldn't find anything" in text_of(events)


async def test_follow_up_uses_history_and_previous_question_for_retrieval():
    service, llm, rag, repo = build()
    cid = uuid4()
    await run(service, cid, "Tell me about the ShipFast Commerce project")
    await run(service, cid, "What stack did it use?")
    assert rag.queries[-1].startswith("Tell me about the ShipFast Commerce project")
    convo = llm.calls[-1]
    assert [m["role"] for m in convo] == ["system", "user", "assistant", "user"]
    assert convo[1]["content"] == "Tell me about the ShipFast Commerce project"


async def test_context_window_is_bounded():
    service, llm, _, _ = build(context_window_turns=2)
    cid = uuid4()
    for i in range(5):
        await run(service, cid, f"What is {i} plus {i}?")
    # system + 2 previous exchanges + current question
    assert len(llm.calls[-1]) == 1 + 2 * 2 + 1


async def test_completed_exchange_is_persisted_once():
    service, _, _, repo = build(llm=FakeLLM("Docker packages apps."))
    cid = uuid4()
    events = await run(service, cid, "What is Docker?")
    assert events[-1].data["persisted"] is True
    assert repo.rows == [{"conversation_id": cid, "question": "What is Docker?", "answer": "Docker packages apps.", "route": "general_knowledge", "answered": True}]


async def test_history_comes_from_cache_not_database_each_turn():
    service, _, _, repo = build()
    cid = uuid4()
    for _ in range(3):
        await run(service, cid, "What is Docker?")
    assert repo.history_reads == 1


async def test_ollama_unavailable_returns_friendly_error_and_persists_nothing():
    service, _, _, repo = build(llm=FakeLLM(fail=LLMUnavailableError("connection refused")))
    events = await run(service, uuid4(), "What is Docker?")
    assert events[-1].type == "error"
    assert events[-1].data["code"] == "llm_unavailable"
    assert "connection refused" not in events[-1].data["message"]
    assert repo.rows == []


async def test_missing_model_error():
    service, _, _, _ = build(llm=FakeLLM(fail=LLMModelNotFoundError("model 'x' not found")))
    events = await run(service, uuid4(), "What is Docker?")
    assert events[-1].data["code"] == "llm_model_missing"


async def test_embedding_outage_on_portfolio_question_is_reported():
    service, llm, _, _ = build(rag=FakeRAG(fail=EmbeddingError("ollama down")))
    events = await run(service, uuid4(), "Tell me about your projects")
    assert events[-1].type == "error" and events[-1].data["code"] == "embedding_error"
    assert llm.calls == []


async def test_database_write_failure_does_not_break_chat():
    service, _, _, repo = build(repo=FakeRepository(fail_writes=True), llm=FakeLLM("Fine."))
    events = await run(service, uuid4(), "What is Docker?")
    assert text_of(events) == "Fine."
    assert events[-1].type == "done" and events[-1].data["persisted"] is False


async def test_interrupted_stream_persists_partial_answer_marked():
    service, _, _, repo = build(llm=FakeLLM("one two three four five"))
    cid = uuid4()
    stream = service.stream(cid, "What is Docker?")
    async for event in stream:
        if event.type == "token" and event.data["text"].strip() == "two":
            break
    await stream.aclose()  # what Starlette does when the visitor presses stop
    await asyncio.sleep(0)
    await asyncio.sleep(0)
    assert repo.rows and repo.rows[0]["answer"] == "one two" + INTERRUPTED_MARKER


async def test_regenerate_drops_previous_answer_from_context():
    service, llm, _, repo = build(llm=FakeLLM("first"))
    cid = uuid4()
    await run(service, cid, "What is Docker?")
    await run(service, cid, "What is Docker?", regenerate=True)
    assert len(llm.calls[-1]) == 2  # system + the question, without the old answer
