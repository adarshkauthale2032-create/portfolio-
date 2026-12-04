"""Minimal Supabase Auth (GoTrue) client used for the owner's magic-link sign-in.

Server side only: it uses the service key, which never reaches the browser.
"""
from __future__ import annotations

import logging
from typing import Any

import httpx

from app.errors import AppError, RateLimitedError

log = logging.getLogger(__name__)


class SignInEmailError(AppError):
    code = "sign_in_email_failed"
    status_code = 502
    public_message = "The sign-in email couldn’t be sent right now. Please try again in a few minutes."


class SupabaseAuthClient:
    def __init__(self, url: str, service_key: str, timeout: float = 8.0, transport: httpx.AsyncBaseTransport | None = None):
        self._key = service_key
        self._client = httpx.AsyncClient(base_url=url.rstrip("/") + "/auth/v1", headers={"apikey": service_key, "Content-Type": "application/json"}, timeout=timeout, transport=transport)

    async def aclose(self) -> None:
        await self._client.aclose()

    async def send_magic_link(self, email: str, redirect_to: str) -> None:
        """Email a one-time sign-in link. create_user=False: only existing accounts get a link."""
        try:
            r = await self._client.post("/otp", params={"redirect_to": redirect_to}, json={"email": email, "create_user": False})
        except httpx.HTTPError as exc:
            raise SignInEmailError(f"otp request failed: {exc.__class__.__name__}") from exc
        if r.status_code == 429:
            err = RateLimitedError(retry_after=3600, detail="supabase email rate limit")
            err.public_message = "Supabase’s email limit was reached (a few sign-in emails per hour). Please wait a while and try again."
            raise err
        if r.status_code >= 400:
            raise SignInEmailError(f"otp -> {r.status_code}: {r.text[:300]}")

    async def get_user(self, access_token: str) -> dict[str, Any] | None:
        """The user for a Supabase access token, or None when the token is invalid or expired."""
        try:
            r = await self._client.get("/user", headers={"Authorization": f"Bearer {access_token}"})
        except httpx.HTTPError as exc:
            raise SignInEmailError(f"user lookup failed: {exc.__class__.__name__}", public_message="Sign-in couldn’t be checked right now. Please try again.") from exc
        if r.status_code in (401, 403):
            return None
        if r.status_code >= 400:
            raise SignInEmailError(f"user -> {r.status_code}: {r.text[:300]}", public_message="Sign-in couldn’t be checked right now. Please try again.")
        return r.json()

    async def sign_out(self, access_token: str) -> None:
        """Revoke the Supabase session: the dashboard keeps only its own cookie."""
        try:
            await self._client.post("/logout", params={"scope": "local"}, headers={"Authorization": f"Bearer {access_token}"})
        except httpx.HTTPError:
            log.info("supabase sign-out failed (ignored)")
