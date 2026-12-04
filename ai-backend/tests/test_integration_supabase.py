"""Round trip against the real Supabase project configured in .env.

    RUN_INTEGRATION=1 pytest -m integration
"""
import os
from uuid import uuid4

import httpx
import pytest

from app.config import Settings
from app.db.supabase import SupabaseRepository

pytestmark = [pytest.mark.integration, pytest.mark.skipif(os.getenv("RUN_INTEGRATION") != "1", reason="set RUN_INTEGRATION=1")]


def real_settings() -> Settings:
    if os.environ.get("SUPABASE_URL") == "":
        os.environ.pop("SUPABASE_URL")  # conftest blanks it for unit tests; use .env here
    return Settings()


@pytest.fixture
async def repo():
    s = real_settings()
    r = SupabaseRepository(s.supabase_url, s.supabase_service_role_key)
    yield r
    await r.aclose()


async def test_chat_exchange_round_trip(repo):
    cid = uuid4()
    try:
        await repo.insert_exchange(cid, "integration question", "integration answer")
        await repo.insert_exchange(cid, "second question", "second answer")
        history = await repo.recent_exchanges(cid, 5)
        assert [h.question for h in history] == ["integration question", "second question"]
    finally:
        await repo._request("DELETE", "/chat_messages", params={"conversation_id": f"eq.{cid}"})


async def test_anon_role_cannot_read_chat_history():
    """Row Level Security + revoked grants: a public key must see nothing."""
    s = real_settings()
    async with httpx.AsyncClient() as client:
        keys = os.getenv("SUPABASE_ANON_KEY")
        if not keys:
            pytest.skip("set SUPABASE_ANON_KEY to check anon access")
        r = await client.get(f"{s.supabase_url}/rest/v1/chat_messages", params={"select": "*"}, headers={"apikey": keys})
    assert r.status_code in (401, 403) or r.json() == []
