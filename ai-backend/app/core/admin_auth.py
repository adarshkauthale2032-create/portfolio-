"""Owner-only sessions for the dashboard (/dashboard).

Sign-in is a Supabase magic link sent only to the emails in ADMIN_EMAILS:
  1. POST /api/admin/magic-link  -> the backend asks Supabase Auth to email a one-time link
                                    (only when the email is on the allowlist; the reply is the same either way).
  2. The link opens /dashboard#access_token=...; the page posts that token to /api/admin/session.
  3. The backend checks the token with Supabase, checks the email again, then sets its own
     HttpOnly, SameSite=Strict session cookie signed with HMAC. The Supabase session is signed out.

Magic-link requests are throttled per client and per email.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import time
from collections import defaultdict, deque

from app.errors import AppError, RateLimitedError

COOKIE_NAME = "ak_admin"


class AuthError(AppError):
    code = "unauthorized"
    status_code = 401
    public_message = "Please sign in to the dashboard."


class AdminDisabledError(AppError):
    code = "admin_disabled"
    status_code = 503
    public_message = "The dashboard is not configured on this server."


def normalize_email(email: str) -> str:
    return (email or "").strip().lower()


class AdminAuth:
    def __init__(self, session_secret: str, allowed_emails: list[str], session_ttl_seconds: int = 7200, *,
                 link_requests_per_client: int = 5, link_requests_per_email: int = 3, link_window_seconds: int = 900, clock=time.time):
        self._secret = (session_secret or "").encode()
        self.allowed = {normalize_email(e) for e in allowed_emails if normalize_email(e)}
        self.ttl = session_ttl_seconds
        self._clock = clock
        self._limits = {"client": link_requests_per_client, "email": link_requests_per_email}
        self._window = link_window_seconds
        self._requests: dict[str, deque[float]] = defaultdict(deque)
        self._revoked: dict[str, float] = {}

    @property
    def enabled(self) -> bool:
        return bool(self.allowed and len(self._secret) >= 32)

    def require_enabled(self) -> None:
        if not self.enabled:
            raise AdminDisabledError("ADMIN_EMAILS or ADMIN_SESSION_SECRET missing")

    def is_allowed(self, email: str) -> bool:
        return normalize_email(email) in self.allowed

    def throttle_link_request(self, client: str, email: str) -> None:
        """Raise RateLimitedError when a client or an email asks for too many sign-in links."""
        now = self._clock()
        for kind, key in (("client", f"c:{client}"), ("email", f"e:{normalize_email(email)}")):
            q = self._requests[key]
            while q and now - q[0] > self._window:
                q.popleft()
            if len(q) >= self._limits[kind]:
                err = RateLimitedError(retry_after=int(self._window - (now - q[0])) + 1, detail=f"magic link throttle ({kind})")
                err.public_message = "Too many sign-in links were requested. Please wait 15 minutes and try again."
                raise err
        for key in (f"c:{client}", f"e:{normalize_email(email)}"):
            self._requests[key].append(now)

    # ---- session cookie ---------------------------------------------------
    def _sign(self, payload: str) -> str:
        return hmac.new(self._secret, payload.encode(), hashlib.sha256).hexdigest()

    def issue(self, email: str) -> str:
        self.require_enabled()
        email = normalize_email(email)
        if not self.is_allowed(email):
            raise AuthError("email not allowed", public_message="This email can’t access the dashboard.")
        encoded = base64.urlsafe_b64encode(email.encode()).decode().rstrip("=")
        payload = f"{int(self._clock()) + self.ttl}.{secrets.token_urlsafe(16)}.{encoded}"
        return f"{payload}.{self._sign(payload)}"

    def verify(self, token: str | None) -> str:
        """Return the signed-in owner's email, or raise AuthError."""
        self.require_enabled()
        if not token or token.count(".") != 3:
            raise AuthError("no session")
        expires, nonce, encoded, signature = token.split(".")
        if not hmac.compare_digest(signature, self._sign(f"{expires}.{nonce}.{encoded}")):
            raise AuthError("bad signature")
        if not expires.isdigit() or int(expires) < self._clock() or nonce in self._revoked:
            raise AuthError("expired session", public_message="Your session has expired. Please sign in again.")
        try:
            email = base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4)).decode()
        except ValueError as exc:
            raise AuthError("bad email") from exc
        if not self.is_allowed(email):  # removed from ADMIN_EMAILS after signing in
            raise AuthError("email no longer allowed")
        return email

    def revoke(self, token: str | None) -> None:
        if token and token.count(".") == 3:
            expires, nonce, _, _ = token.split(".")
            now = self._clock()
            self._revoked = {n: e for n, e in self._revoked.items() if e > now}
            self._revoked[nonce] = float(expires) if expires.isdigit() else now + self.ttl
