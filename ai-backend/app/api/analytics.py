"""Public, anonymous visitor tracking: POST /api/track (sent with navigator.sendBeacon).

Stored per event: the browser's random visitor/session IDs, the event, page path, a label
(section or project name), the referring site's host name, country (only from a trusted
proxy header such as Vercel's), device type and browser family. Never the IP address or
the raw user agent.
"""
from __future__ import annotations

import logging
import re
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, Request, Response

from app.api.routes import _client_id
from app.api.schemas import TrackRequest
from app.container import Container, get_container
from app.errors import AppError, RateLimitedError

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api")

_BOT = re.compile(r"bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse|pagespeed|curl|wget|python-requests|httpx", re.I)
_COUNTRY = re.compile(r"^[A-Z]{2}$")


def device_type(ua: str) -> str:
    if re.search(r"ipad|tablet|kindle|silk|(android(?!.*mobile))", ua, re.I):
        return "tablet"
    if re.search(r"mobi|iphone|ipod|android|windows phone", ua, re.I):
        return "mobile"
    return "desktop"


def browser_family(ua: str) -> str:
    for name, pattern in (("Edge", r"edg/"), ("Opera", r"opr/|opera"), ("Samsung Internet", r"samsungbrowser"), ("Firefox", r"firefox|fxios"),
                          ("Chrome", r"chrome|crios|chromium"), ("Safari", r"safari")):
        if re.search(pattern, ua, re.I):
            return name
    return "Other"


def referrer_host(referrer: str | None, own_hosts: set[str]) -> str | None:
    if not referrer:
        return None
    try:
        host = (urlsplit(referrer).hostname or "").lower()
    except ValueError:
        return None
    host = host.removeprefix("www.")
    if not host or host in own_hosts or not re.fullmatch(r"[a-z0-9.-]{1,120}", host):
        return None
    return host


def _own_hosts(request: Request, container: Container) -> set[str]:
    hosts = {(urlsplit(container.settings.public_site_url).hostname or "").removeprefix("www."), "localhost", "127.0.0.1"}
    if request.headers.get("host"):
        hosts.add(request.headers["host"].split(":")[0].removeprefix("www."))
    return hosts


def _country(request: Request, container: Container) -> str | None:
    if not container.settings.trust_proxy_headers:
        return None
    value = (request.headers.get("x-vercel-ip-country") or request.headers.get("cf-ipcountry") or "").upper()
    return value if _COUNTRY.match(value) and value not in ("XX", "T1") else None


@router.post("/track", status_code=204)
async def track(payload: TrackRequest, request: Request, container: Container = Depends(get_container)):
    ua = request.headers.get("user-agent", "")
    if not container.settings.analytics_enabled or not container.repository or not ua or _BOT.search(ua):
        return Response(status_code=204)
    try:
        container.track_limiter.check(_client_id(request, container))
    except RateLimitedError:
        return Response(status_code=204)  # silently drop floods; analytics never bothers visitors
    event = {
        "visitor_id": payload.visitor_id,
        "session_id": payload.session_id,
        "event": payload.event,
        "path": (payload.path or "/")[:200],
        "label": payload.label,
        "referrer_host": referrer_host(payload.referrer, _own_hosts(request, container)) if payload.event == "pageview" else None,
        "country": _country(request, container),
        "device": device_type(ua),
        "browser": browser_family(ua),
    }
    try:
        await container.repository.insert_event(event)
    except AppError as exc:
        log.warning("track.insert_failed %s", exc)
    return Response(status_code=204)
