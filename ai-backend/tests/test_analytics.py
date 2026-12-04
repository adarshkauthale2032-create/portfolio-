import json
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app.api.analytics import browser_family, device_type, referrer_host
from app.container import Container
from app.core.rate_limit import RateLimiter
from app.db.supabase import SupabaseRepository
from app.main import create_app
from app.services.chat import ChatService, looks_unanswered
from app.services.classifier import Route
from app.services.conversation import ConversationService
from tests.conftest import PROJECT_MATCH, FakeLLM, FakeRAG, make_settings
from tests.test_admin import AnalyticsRepo
from tests.test_api import FakeOllama

CHROME_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"


def client_for(**overrides):
    s = make_settings(public_site_url="https://adarsh.dev", **overrides)
    repo, rag = AnalyticsRepo(), FakeRAG([PROJECT_MATCH], entities=["ShipFast Commerce"])
    container = Container(s, FakeOllama(), repo, rag, ChatService(s, FakeLLM(), rag, ConversationService(s, repo)), RateLimiter(100, 1000, 2),
                          track_limiter=RateLimiter(3, 100, 10))
    return TestClient(create_app(s, container)), repo


def event(**kw):
    return {"visitor_id": str(uuid4()), "session_id": str(uuid4()), "event": "pageview", "path": "/", **kw}


def test_track_stores_only_anonymous_fields():
    client, repo = client_for(trust_proxy_headers=True)
    with client:
        r = client.post("/api/track", json=event(referrer="https://www.linkedin.com/feed/?x=1"), headers={"user-agent": IPHONE_UA, "x-vercel-ip-country": "in"})
        assert r.status_code == 204
    row = repo.events[0]
    assert row["referrer_host"] == "linkedin.com" and row["country"] == "IN"
    assert row["device"] == "mobile" and row["browser"] == "Safari"
    assert set(row) == {"visitor_id", "session_id", "event", "path", "label", "referrer_host", "country", "device", "browser"}  # no IP, no user agent


def test_track_ignores_country_header_from_untrusted_clients_and_own_referrer():
    client, repo = client_for(trust_proxy_headers=False)
    with client:
        client.post("/api/track", json=event(referrer="https://adarsh.dev/#about"), headers={"user-agent": CHROME_UA, "x-vercel-ip-country": "US"})
    assert repo.events[0]["country"] is None and repo.events[0]["referrer_host"] is None


def test_track_skips_bots_and_rejects_bad_input():
    client, repo = client_for()
    with client:
        assert client.post("/api/track", json=event(), headers={"user-agent": "Googlebot/2.1"}).status_code == 204
        assert repo.events == []
        assert client.post("/api/track", json=event(event="drop_table"), headers={"user-agent": CHROME_UA}).status_code == 422
        assert client.post("/api/track", json={**event(), "ip": "1.2.3.4"}, headers={"user-agent": CHROME_UA}).status_code == 422
        assert client.post("/api/track", json={**event(), "visitor_id": "x"}, headers={"user-agent": CHROME_UA}).status_code == 422


def test_track_flood_is_dropped_silently():
    client, repo = client_for()
    with client:
        codes = [client.post("/api/track", json=event(), headers={"user-agent": CHROME_UA}).status_code for _ in range(6)]
    assert codes == [204] * 6 and len(repo.events) == 3


def test_chat_saves_visitor_voice_and_route():
    client, repo = client_for()
    vid, sid = uuid4(), uuid4()
    with client:
        r = client.post("/api/chat", json={"conversation_id": str(uuid4()), "message": "Tell me about ShipFast Commerce", "visitor_id": str(vid), "session_id": str(sid), "input_mode": "voice"})
        assert r.status_code == 200
        assert client.post("/api/chat", json={"conversation_id": str(uuid4()), "message": "hi", "input_mode": "shout"}).status_code == 422
    row = repo.rows[-1]
    assert row["visitor_id"] == vid and row["session_id"] == sid and row["input_mode"] == "voice"
    assert row["route"] == "portfolio_rag" and row["answered"] is True


async def test_not_found_answers_are_marked_unanswered(settings):
    from tests.conftest import FakeRepository

    repo = FakeRepository()
    chat = ChatService(settings, FakeLLM(), FakeRAG([]), ConversationService(settings, repo))
    async for _ in chat.stream(uuid4(), "What is Adarsh's blood group?", meta={"input_mode": "text"}):
        pass
    assert repo.rows[-1]["answered"] is False


def test_looks_unanswered_heuristic():
    assert looks_unanswered(Route.PORTFOLIO, "I couldn't find any information about his salary in the portfolio.")
    assert looks_unanswered(Route.MIXED, "The portfolio doesn't mention it, and I don't have details about that.")
    assert not looks_unanswered(Route.PORTFOLIO, "Adarsh built ShipFast Commerce with Next.js and Stripe.")
    assert not looks_unanswered(Route.GENERAL, "I couldn't find a single definition, but Docker is a container tool.")


def test_ua_and_referrer_parsing():
    assert device_type(IPHONE_UA) == "mobile" and device_type(CHROME_UA) == "desktop"
    assert device_type("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)") == "tablet"
    assert browser_family(CHROME_UA) == "Chrome" and browser_family(CHROME_UA + " Edg/131.0") == "Edge"
    assert referrer_host("javascript:alert(1)", set()) is None
    assert referrer_host("https://WWW.Google.com/search?q=a", set()) == "google.com"


async def test_repository_writes_whitelisted_meta_and_events():
    seen = []

    def handler(req):
        seen.append((req.url.path, json.loads(req.content)))
        return httpx.Response(201)

    repo = SupabaseRepository("https://x.supabase.co", "sb_secret_k", transport=httpx.MockTransport(handler))
    vid = uuid4()
    await repo.insert_exchange(uuid4(), "q", "a", {"visitor_id": vid, "input_mode": "voice", "answered": False, "evil": "x", "session_id": None})
    await repo.insert_event({"visitor_id": vid, "session_id": vid, "event": "section", "label": "About", "ip": "1.2.3.4"})
    exchange, ev = seen[0][1], seen[1][1]
    assert exchange["visitor_id"] == str(vid) and exchange["answered"] is False and "evil" not in exchange and "session_id" not in exchange
    assert seen[1][0] == "/rest/v1/site_events" and "ip" not in ev and ev["label"] == "About"
