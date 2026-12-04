from pathlib import PurePosixPath

import pytest
from fastapi.testclient import TestClient

from app.container import Container
from app.core.admin_auth import AdminAuth, AuthError
from app.core.rate_limit import RateLimiter
from app.errors import InvalidRequestError, RateLimitedError
from app.main import create_app
from app.services.chat import ChatService
from app.services.conversation import ConversationService
from app.services.knowledge_admin import KnowledgeAdmin, safe_relative_path
from tests.conftest import FakeLLM, FakeRAG, FakeRepository, make_settings
from tests.test_api import FakeOllama

OWNER = "owner@example.com"
CSRF = {"X-Admin-Request": "1"}
PDF = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\n"
GOOD_TOKEN = "good-supabase-access-token-1234567890"
STRANGER_TOKEN = "stranger-supabase-access-token-123456"


class FakeSupabaseAuth:
    """Stands in for Supabase Auth: records sent links and resolves access tokens to users."""

    def __init__(self):
        self.sent: list[tuple[str, str]] = []
        self.signed_out: list[str] = []
        self.users = {GOOD_TOKEN: {"email": "Owner@Example.com", "email_confirmed_at": "2026-01-01T00:00:00Z"},
                      STRANGER_TOKEN: {"email": "someone@else.com", "email_confirmed_at": "2026-01-01T00:00:00Z"}}

    async def send_magic_link(self, email, redirect_to):
        self.sent.append((email, redirect_to))

    async def get_user(self, token):
        return self.users.get(token)

    async def sign_out(self, token):
        self.signed_out.append(token)

    async def aclose(self):
        return None


class AnalyticsRepo(FakeRepository):
    def __init__(self):
        super().__init__()
        self.events: list[dict] = []
        self.rpcs: list[tuple[str, dict]] = []

    async def insert_event(self, event):
        self.events.append(event)

    async def rpc(self, name, body):
        self.rpcs.append((name, body))
        return {"totals": {"unique_visitors": 3}} if name == "analytics_summary" else [{"conversation_id": "c"}]

    async def conversation_messages(self, cid, limit=200):
        return [{"question": "q", "answer": "a"}]


@pytest.fixture
def setup(tmp_path):
    s = make_settings(admin_emails=[OWNER], admin_session_secret="s" * 48, public_site_url="https://adarsh.dev")
    repo, rag = AnalyticsRepo(), FakeRAG([])
    ingests = []

    async def fake_ingest():
        ingests.append(1)
        return {"inserted": 1, "deleted": 0, "unchanged": 0}

    admin = KnowledgeAdmin(s, repo, upload_dir=tmp_path, ingest_fn=fake_ingest)
    sb_auth = FakeSupabaseAuth()
    container = Container(s, FakeOllama(), repo, rag, ChatService(s, FakeLLM(), rag, ConversationService(s, repo)), RateLimiter(100, 1000, 2), knowledge_admin=admin, supabase_auth=sb_auth)
    with TestClient(create_app(s, container)) as client:
        client.sb_auth, client.repo = sb_auth, repo
        yield client, tmp_path, ingests


def login(client, token=GOOD_TOKEN):
    return client.post("/api/admin/session", json={"access_token": token}, headers=CSRF)


# ---------- sessions ----------
def test_session_token_tamper_expiry_and_allowlist():
    now = [1000.0]
    auth = AdminAuth("k" * 48, [OWNER], session_ttl_seconds=60, clock=lambda: now[0])
    token = auth.issue("OWNER@example.com")
    assert auth.verify(token) == OWNER
    with pytest.raises(AuthError):
        auth.verify(token[:-1] + ("0" if token[-1] != "0" else "1"))
    with pytest.raises(AuthError):
        auth.issue("intruder@example.com")
    now[0] += 61
    with pytest.raises(AuthError):
        auth.verify(token)


def test_session_invalid_after_email_removed_from_allowlist():
    token = AdminAuth("k" * 48, [OWNER]).issue(OWNER)
    with pytest.raises(AuthError):
        AdminAuth("k" * 48, ["other@example.com"]).verify(token)


def test_magic_link_throttle():
    auth = AdminAuth("k" * 48, [OWNER])
    for _ in range(3):
        auth.throttle_link_request("c1", OWNER)
    with pytest.raises(RateLimitedError):
        auth.throttle_link_request("c2", OWNER)  # per-email limit, even from another client


def test_dashboard_disabled_without_configuration():
    from app.core.admin_auth import AdminDisabledError

    with pytest.raises(AdminDisabledError):
        AdminAuth("", []).issue("a@b.co")


# ---------- magic link endpoints ----------
def test_magic_link_sent_only_to_registered_owner(setup):
    client, _, _ = setup
    owner = client.post("/api/admin/magic-link", json={"email": " Owner@Example.com "}, headers=CSRF)
    stranger = client.post("/api/admin/magic-link", json={"email": "someone@else.com"}, headers=CSRF)
    assert owner.status_code == 200 and owner.json()["sent"] is True
    assert stranger.status_code == 403
    assert stranger.json()["error"] == {"code": "not_registered", "message": "This email is not registered for the dashboard. Please contact the admin to get access."}
    assert client.sb_auth.sent == [(OWNER, "https://adarsh.dev/dashboard")]  # no email sent to strangers


def test_magic_link_requires_csrf_header_and_valid_email(setup):
    client, _, _ = setup
    assert client.post("/api/admin/magic-link", json={"email": OWNER}).status_code == 401
    assert client.post("/api/admin/magic-link", json={"email": "not-an-email"}, headers=CSRF).status_code == 422
    assert client.sb_auth.sent == []


def test_session_from_magic_link_sets_secure_cookie(setup):
    client, _, _ = setup
    r = login(client)
    assert r.status_code == 200 and r.json()["email"] == OWNER
    cookie = r.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=strict" in cookie and "path=/api/admin" in cookie
    assert client.get("/api/admin/session").json() == {"authenticated": True, "email": OWNER}
    assert client.sb_auth.signed_out == [GOOD_TOKEN]  # Supabase session is not kept


def test_session_rejects_other_users_and_bad_tokens(setup):
    client, _, _ = setup
    assert login(client, STRANGER_TOKEN).status_code == 401
    assert login(client, "expired-or-forged-token-0000000000").status_code == 401
    assert "ak_admin" not in client.cookies
    assert client.get("/api/admin/session").json()["authenticated"] is False


def test_analytics_requires_login(setup):
    client, _, _ = setup
    assert client.get("/api/admin/analytics").status_code == 401
    assert client.get("/api/admin/conversations").status_code == 401
    assert client.repo.rpcs == []


def test_analytics_for_owner(setup):
    client, _, _ = setup
    login(client)
    r = client.get("/api/admin/analytics", params={"days": 7, "tz": "Asia/Kolkata"})
    assert r.status_code == 200 and r.json()["totals"]["unique_visitors"] == 3 and r.json()["tz"] == "Asia/Kolkata"
    name, body = client.repo.rpcs[-1]
    assert name == "analytics_summary" and body["p_tz"] == "Asia/Kolkata"
    assert client.get("/api/admin/analytics", params={"days": 9999}).status_code == 422
    assert client.get("/api/admin/analytics", params={"tz": "Not/AZone"}).json()["tz"] == "UTC"
    assert client.get("/api/admin/conversations").json()["conversations"] == [{"conversation_id": "c"}]
    assert client.get("/api/admin/conversations/6b1f0c1e-34a5-4f0e-9a3a-0c0b0a6c1d11").json()["messages"][0]["question"] == "q"


def test_upload_requires_login(setup):
    client, folder, _ = setup
    r = client.post("/api/admin/documents", files=[("files", ("a.pdf", PDF, "application/pdf"))], headers=CSRF)
    assert r.status_code == 401
    assert not any(folder.iterdir())


def test_upload_requires_csrf_header(setup):
    client, folder, _ = setup
    login(client)
    r = client.post("/api/admin/documents", files=[("files", ("a.pdf", PDF, "application/pdf"))])
    assert r.status_code == 401
    assert not any(folder.iterdir())


def test_upload_folder_and_trigger_ingest(setup):
    client, folder, ingests = setup
    login(client)
    files = [("files", ("cv.pdf", PDF, "application/pdf")), ("files", ("notes.md", b"# Notes\nHello", "text/markdown")), ("files", ("x.exe", b"MZ", "application/octet-stream"))]
    r = client.post("/api/admin/documents", files=files, data={"paths": ["Docs/cv.pdf", "Docs/sub/notes.md", "Docs/x.exe"]}, headers=CSRF)
    body = r.json()
    assert r.status_code == 200
    assert body["saved"] == ["Docs/cv.pdf", "Docs/sub/notes.md"]
    assert len(body["rejected"]) == 1 and "only PDF" in body["rejected"][0]["reason"]
    assert (folder / "Docs" / "sub" / "notes.md").read_text() == "# Notes\nHello"
    assert body["ingest_started"] is True
    listing = client.get("/api/admin/documents").json()
    assert [f["path"] for f in listing["files"]] == ["Docs/cv.pdf", "Docs/sub/notes.md"]


def test_fake_pdf_rejected(setup):
    client, folder, _ = setup
    login(client)
    r = client.post("/api/admin/documents", files=[("files", ("evil.pdf", b"<script>", "application/pdf"))], headers=CSRF)
    assert r.json()["saved"] == [] and "not a valid PDF" in r.json()["rejected"][0]["reason"]


def test_path_traversal_is_neutralised(setup):
    client, folder, _ = setup
    login(client)
    r = client.post("/api/admin/documents", files=[("files", ("x.txt", b"hi", "text/plain"))], data={"paths": ["../../../etc/passwd.txt"]}, headers=CSRF)
    assert r.json()["saved"] == ["etc/passwd.txt"]
    assert (folder / "etc" / "passwd.txt").exists()


def test_delete_document(setup):
    client, folder, _ = setup
    login(client)
    client.post("/api/admin/documents", files=[("files", ("a.txt", b"hello", "text/plain"))], data={"paths": ["dir/a.txt"]}, headers=CSRF)
    r = client.delete("/api/admin/documents", params={"path": "dir/a.txt"}, headers=CSRF)
    assert r.status_code == 200
    assert not (folder / "dir").exists()


def test_logout_revokes_session(setup):
    client, _, _ = setup
    login(client)
    token = client.cookies.get("ak_admin")
    client.post("/api/admin/logout", headers=CSRF)
    client.cookies.set("ak_admin", token, path="/api/admin")
    assert client.get("/api/admin/documents").status_code == 401


def test_safe_relative_path():
    assert safe_relative_path("a/../b/c.pdf") == PurePosixPath("a/b/c.pdf")
    assert safe_relative_path("C:\\Users\\me\\cv.pdf") == PurePosixPath("C_/Users/me/cv.pdf")
    assert safe_relative_path(".hidden/x.md") == PurePosixPath("hidden/x.md")  # no hidden folders
    with pytest.raises(InvalidRequestError):
        safe_relative_path("../..")
