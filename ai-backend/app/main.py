"""FastAPI entry point: uvicorn app.main:app"""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import Settings, get_settings
from app.container import Container, build_container
from app.errors import AppError, RateLimitedError

log = logging.getLogger("app")


def _error(status: int, code: str, message: str, headers: dict | None = None) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": {"code": code, "message": message}}, headers=headers)


def create_app(settings: Settings | None = None, container: Container | None = None) -> FastAPI:
    settings = settings or get_settings()
    logging.basicConfig(level=settings.log_level.upper(), format="%(asctime)s %(levelname)s %(name)s: %(message)s")

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.container = container or build_container(settings)
        if not settings.supabase_configured:
            log.warning("Supabase is not configured: chat history and RAG are disabled")
        elif settings.ingest_on_startup:
            app.state.container.knowledge_admin.start_ingest()
        yield
        await app.state.container.aclose()

    is_prod = settings.environment == "production"
    app = FastAPI(title="Portfolio AI Assistant", version="1.0.0", lifespan=lifespan, docs_url=None if is_prod else "/api/docs", redoc_url=None, openapi_url=None if is_prod else "/api/openapi.json")
    app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_methods=["GET", "POST"], allow_headers=["Content-Type"], max_age=600)

    @app.exception_handler(RateLimitedError)
    async def _rate_limited(_: Request, exc: RateLimitedError):
        return _error(429, exc.code, exc.public_message, {"Retry-After": str(exc.retry_after)})

    @app.exception_handler(AppError)
    async def _app_error(_: Request, exc: AppError):
        log.warning("app_error %s: %s", exc.code, exc)
        return _error(exc.status_code, exc.code, exc.public_message)

    @app.exception_handler(RequestValidationError)
    async def _invalid(_: Request, exc: RequestValidationError):
        fields = {".".join(str(p) for p in e["loc"][1:]) for e in exc.errors()}
        message = "Please type a message first." if "message" in fields else "The request was not valid."
        return _error(422, "invalid_request", message)

    @app.exception_handler(Exception)
    async def _unhandled(_: Request, exc: Exception):
        log.exception("unhandled error")
        return _error(500, AppError.code, AppError.public_message)

    from app.api.admin import router as admin_router
    from app.api.analytics import router as analytics_router
    from app.api.routes import router

    app.include_router(router)
    app.include_router(analytics_router)
    app.include_router(admin_router)
    return app


app = create_app()
