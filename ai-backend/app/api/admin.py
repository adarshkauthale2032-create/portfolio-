"""Owner-only endpoints behind /dashboard: magic-link sign-in, visitor analytics and the knowledge base."""
from __future__ import annotations

import logging
import re
from datetime import datetime, timedelta, timezone
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, File, Form, Query, Request, Response, UploadFile
from pydantic import BaseModel, Field

from app.api.routes import _client_id
from app.container import Container, get_container
from app.core.admin_auth import COOKIE_NAME, AdminDisabledError, AuthError, normalize_email
from app.errors import AppError, DatabaseError, InvalidRequestError
from app.services.knowledge_admin import safe_relative_path

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/admin")
MAX_FILES_PER_REQUEST = 200
_EMAIL = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,63}$")
LINK_SENT_MESSAGE = "A sign-in link is on its way. Check your inbox (and spam). The link works once, for 15 minutes."


class NotRegisteredError(AppError):
    code = "not_registered"
    status_code = 403
    public_message = "This email is not registered for the dashboard. Please contact the admin to get access."


class MagicLinkBody(BaseModel):
    email: str = Field(min_length=3, max_length=254)


class SessionBody(BaseModel):
    access_token: str = Field(min_length=20, max_length=4096)


def _csrf(request: Request) -> None:
    # Browsers can't send this custom header cross-site without a CORS preflight we never allow.
    if request.headers.get("x-admin-request") != "1":
        raise AuthError("missing csrf header")


def require_admin(request: Request, container: Container = Depends(get_container)) -> Container:
    container.admin_auth.verify(request.cookies.get(COOKIE_NAME))
    if request.method != "GET":
        _csrf(request)
    return container


# ---------- sign-in ----------
@router.post("/magic-link")
async def magic_link(body: MagicLinkBody, request: Request, container: Container = Depends(get_container)):
    """Email a Supabase magic link, but only to a registered owner email (ADMIN_EMAILS)."""
    _csrf(request)
    auth = container.admin_auth
    auth.require_enabled()
    if not container.supabase_auth:
        raise AdminDisabledError("supabase not configured")
    email = normalize_email(body.email)
    if not _EMAIL.match(email):
        raise InvalidRequestError("bad email", public_message="Please enter a valid email address.")
    auth.throttle_link_request(_client_id(request, container), email)
    if not auth.is_allowed(email):
        log.warning("admin.magic_link refused for an unregistered email")
        raise NotRegisteredError("email not in ADMIN_EMAILS")
    redirect = container.settings.public_site_url.rstrip("/") + "/dashboard"
    await container.supabase_auth.send_magic_link(email, redirect)
    log.info("admin.magic_link sent")
    return {"sent": True, "message": LINK_SENT_MESSAGE}


@router.post("/session")
async def create_session(body: SessionBody, request: Request, response: Response, container: Container = Depends(get_container)):
    """Exchange the access token from the magic link for the dashboard's own session cookie."""
    _csrf(request)
    auth = container.admin_auth
    auth.require_enabled()
    if not container.supabase_auth:
        raise AdminDisabledError("supabase not configured")
    user = await container.supabase_auth.get_user(body.access_token)
    if not user:
        raise AuthError("invalid supabase token", public_message="This sign-in link is invalid or has expired. Please request a new one.")
    email = normalize_email(user.get("email", ""))
    if not user.get("email_confirmed_at") or not auth.is_allowed(email):
        await container.supabase_auth.sign_out(body.access_token)
        raise AuthError("email not allowed", public_message="This email can’t access the dashboard.")
    await container.supabase_auth.sign_out(body.access_token)  # the link can't be reused for another session
    token = auth.issue(email)
    response.set_cookie(COOKIE_NAME, token, max_age=auth.ttl, httponly=True, samesite="strict", secure=container.settings.environment == "production", path="/api/admin")
    log.info("admin.signed_in")
    return {"authenticated": True, "email": email}


@router.post("/logout")
async def logout(request: Request, response: Response, container: Container = Depends(get_container)):
    container.admin_auth.revoke(request.cookies.get(COOKIE_NAME))
    response.delete_cookie(COOKIE_NAME, path="/api/admin")
    return {"authenticated": False}


@router.get("/session")
async def session(request: Request, container: Container = Depends(get_container)):
    try:
        return {"authenticated": True, "email": container.admin_auth.verify(request.cookies.get(COOKIE_NAME))}
    except (AuthError, AdminDisabledError):
        return {"authenticated": False, "configured": container.admin_auth.enabled and container.supabase_auth is not None}


# ---------- analytics ----------
def _period(days: int, tz: str) -> tuple[datetime, datetime, str]:
    try:
        zone = ZoneInfo(tz)
    except (ZoneInfoNotFoundError, ValueError):
        tz, zone = "UTC", ZoneInfo("UTC")
    # Whole days in the owner's time zone, ending with today.
    today = datetime.now(zone).replace(hour=0, minute=0, second=0, microsecond=0)
    start = today - timedelta(days=days - 1)
    return start.astimezone(timezone.utc), (today + timedelta(days=1)).astimezone(timezone.utc), tz


def _require_db(container: Container):
    if not container.repository:
        raise DatabaseError("Supabase not configured", public_message="The database is not configured.")
    return container.repository


@router.get("/analytics")
async def analytics(days: int = Query(30, ge=1, le=365), tz: str = Query("UTC", max_length=64), container: Container = Depends(require_admin)):
    start, end, tz = _period(days, tz)
    data = await _require_db(container).rpc("analytics_summary", {"p_from": start.isoformat(), "p_to": end.isoformat(), "p_tz": tz})
    return {"from": start.isoformat(), "to": end.isoformat(), "tz": tz, "days": days, **(data or {})}


@router.get("/conversations")
async def conversations(days: int = Query(30, ge=1, le=365), tz: str = Query("UTC", max_length=64), limit: int = Query(50, ge=1, le=200), container: Container = Depends(require_admin)):
    start, end, _ = _period(days, tz)
    return {"conversations": await _require_db(container).rpc("analytics_conversations", {"p_from": start.isoformat(), "p_to": end.isoformat(), "p_limit": limit}) or []}


@router.get("/conversations/{conversation_id}")
async def conversation(conversation_id: UUID, container: Container = Depends(require_admin)):
    return {"conversation_id": str(conversation_id), "messages": await _require_db(container).conversation_messages(conversation_id)}


# ---------- knowledge base ----------
async def _overview(container: Container) -> dict:
    kb = {"documents": None, "embedding_model_match": None}
    if container.rag:
        try:
            kb = await container.rag.knowledge_base_status()
        except AppError:
            pass
    llm_ready = False
    try:
        models = await container.ollama.list_models()
        llm_ready = container.settings.embedding_model in models
    except AppError:
        pass
    st = container.knowledge_admin.status
    return {
        "files": container.knowledge_admin.list_files(),
        "knowledge_base": kb,
        "embedding_model_ready": llm_ready,
        "ingest": {"state": st.state, "message": st.message, "started_at": st.started_at, "finished_at": st.finished_at},
    }


@router.get("/documents")
async def documents(container: Container = Depends(require_admin)):
    return await _overview(container)


@router.post("/documents")
async def upload(files: list[UploadFile] = File(...), paths: list[str] = Form(default=[]), container: Container = Depends(require_admin)):
    if len(files) > MAX_FILES_PER_REQUEST:
        raise InvalidRequestError("too many files", public_message=f"Upload at most {MAX_FILES_PER_REQUEST} files at a time.")
    limit = container.settings.admin_max_file_mb * 1024 * 1024
    saved, rejected = [], []
    for i, upload_file in enumerate(files):
        name = paths[i] if i < len(paths) and paths[i] else (upload_file.filename or "")
        try:
            rel = safe_relative_path(name)
            data = await upload_file.read(limit + 1)
            if len(data) > limit:
                raise InvalidRequestError("too large", public_message=f"{rel.name} is larger than {container.settings.admin_max_file_mb} MB.")
            if not data:
                raise InvalidRequestError("empty", public_message=f"{rel.name} is empty.")
            saved.append(container.knowledge_admin.save(rel, data))
        except AppError as exc:
            rejected.append({"file": name, "reason": exc.public_message})
        finally:
            await upload_file.close()
    started = container.knowledge_admin.start_ingest() if saved else False
    return {"saved": saved, "rejected": rejected, "ingest_started": started}


@router.delete("/documents")
async def delete(path: str, container: Container = Depends(require_admin)):
    container.knowledge_admin.delete(path)
    return {"deleted": path, "ingest_started": container.knowledge_admin.start_ingest()}


@router.post("/ingest")
async def run_ingest(container: Container = Depends(require_admin)):
    return {"ingest_started": container.knowledge_admin.start_ingest()}
