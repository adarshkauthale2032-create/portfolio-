import json
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.container import Container
from app.core.rate_limit import RateLimiter
from app.errors import LLMUnavailableError
from app.main import create_app
from app.services.chat import ChatService
from app.services.conversation import ConversationService
from tests.conftest import PROJECT_MATCH, FakeLLM, FakeRAG, FakeRepository, make_settings


class FakeOllama:
    def __init__(self, models=("gemma3:4b", "nomic-embed-text"), down=False):
        self.models, self.down = set(models), down

    async def list_models(self):
        if self.down:
            raise LLMUnavailableError("down")
        return self.models

    async def aclose(self):
        pass


def client(llm=None, per_minute=100, ollama=None, repo=None):
    s = make_settings(rate_limit_per_minute=per_minute)
    repo = repo or FakeRepository()
    rag = FakeRAG([PROJECT_MATCH])
    chat = ChatService(s, llm or FakeLLM("Hello there."), rag, ConversationService(s, repo))
    container = Container(s, ollama or FakeOllama(), repo, rag, chat, RateLimiter(per_minute, 1000, 2))
    return TestClient(create_app(s, container)), repo


def sse_events(body: str):
    events = []
    for block in body.strip().split("\n\n"):
        lines = dict(line.split(": ", 1) for line in block.split("\n"))
        events.append((lines["event"], json.loads(lines["data"])))
    return events


def test_chat_returns_documented_shape():
    c, repo = client()
    with c:
        cid = str(uuid4())
        r = c.post("/api/chat", json={"conversation_id": cid, "message": "What is Docker?"})
    assert r.status_code == 200
    assert r.json() == {"conversation_id": cid, "question": "What is Docker?", "answer": "Hello there.", "source": "general_knowledge"}


def test_stream_emits_meta_tokens_done():
    c, _ = client()
    with c:
        r = c.post("/api/chat/stream", json={"conversation_id": str(uuid4()), "message": "Tell me about your projects"})
    assert r.headers["content-type"].startswith("text/event-stream")
    events = sse_events(r.text)
    assert events[0][0] == "meta" and events[0][1]["source"] == "portfolio_rag"
    assert "".join(d["text"] for e, d in events if e == "token") == "Hello there."
    assert events[-1][0] == "done"


@pytest.mark.parametrize("message", ["", "   ", "\n\t"])
def test_empty_message_rejected(message):
    c, repo = client()
    with c:
        r = c.post("/api/chat", json={"conversation_id": str(uuid4()), "message": message})
    assert r.status_code == 422
    assert r.json()["error"]["message"] == "Please type a message first."
    assert repo.rows == []


def test_invalid_conversation_id_rejected():
    c, _ = client()
    with c:
        r = c.post("/api/chat", json={"conversation_id": "not-a-uuid", "message": "hi"})
    assert r.status_code == 422


def test_client_cannot_inject_database_fields():
    c, repo = client()
    with c:
        r = c.post("/api/chat", json={"conversation_id": str(uuid4()), "message": "hi", "answer": "forged", "created_at": "2000-01-01", "id": str(uuid4())})
    assert r.status_code == 422
    assert repo.rows == []


def test_message_length_limit():
    c, _ = client()
    with c:
        r = c.post("/api/chat", json={"conversation_id": str(uuid4()), "message": "a" * 1500})
    assert r.status_code == 422
    assert "1000" in r.json()["error"]["message"]


def test_rate_limit():
    c, _ = client(per_minute=2)
    with c:
        body = {"conversation_id": str(uuid4()), "message": "What is Docker?"}
        assert c.post("/api/chat", json=body).status_code == 200
        assert c.post("/api/chat", json=body).status_code == 200
        r = c.post("/api/chat", json=body)
    assert r.status_code == 429
    assert int(r.headers["retry-after"]) >= 1


def test_ollama_unavailable_returns_503_without_internals():
    c, _ = client(llm=FakeLLM(fail=LLMUnavailableError("httpx.ConnectError: [Errno 111] 127.0.0.1:11434")))
    with c:
        r = c.post("/api/chat", json={"conversation_id": str(uuid4()), "message": "What is Docker?"})
    assert r.status_code == 503
    assert "11434" not in r.text and "Errno" not in r.text


def test_unexpected_error_hides_stack_trace():
    class Boom(FakeLLM):
        async def stream_chat(self, messages):
            raise RuntimeError("secret internal detail")
            yield  # pragma: no cover

    c, _ = client(llm=Boom())
    with c:
        r = c.post("/api/chat/stream", json={"conversation_id": str(uuid4()), "message": "What is Docker?"})
    assert "secret internal detail" not in r.text
    assert sse_events(r.text)[-1][0] == "error"


def test_health_reports_status_without_secrets():
    c, _ = client(ollama=FakeOllama())
    with c:
        body = c.get("/api/health").json()
    assert body["llm"]["ok"] and body["llm"]["chat_model_ready"]
    assert "11434" not in json.dumps(body) and "supabase" not in json.dumps(body).lower()


def test_health_when_ollama_down():
    from app.api import routes

    routes._health_cache.update(at=0.0, body=None)
    c, _ = client(ollama=FakeOllama(down=True))
    with c:
        body = c.get("/api/health").json()
    routes._health_cache.update(at=0.0, body=None)
    assert body["status"] == "unavailable" and body["llm"]["ok"] is False


def test_cors_allows_portfolio_origin_only():
    c, _ = client()
    with c:
        ok = c.options("/api/chat", headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "POST"})
        bad = c.options("/api/chat", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"})
    assert ok.headers.get("access-control-allow-origin") == "http://localhost:5173"
    assert "access-control-allow-origin" not in bad.headers
