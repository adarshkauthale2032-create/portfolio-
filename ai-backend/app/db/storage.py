"""Supabase Storage for owner uploads (private bucket, service key, server side only).

Hosts like Render's free plan wipe the local disk on every restart, so uploads are mirrored
here and the local knowledge/uploads/ folder is rebuilt from the bucket when needed.
"""
from __future__ import annotations

import logging
from urllib.parse import quote

import httpx

from app.errors import DatabaseError

log = logging.getLogger(__name__)


class SupabaseStorage:
    def __init__(self, url: str, service_key: str, bucket: str, timeout: float = 30.0, transport: httpx.AsyncBaseTransport | None = None):
        headers = {"apikey": service_key}
        if service_key.startswith("eyJ"):  # legacy JWT service_role key
            headers["Authorization"] = f"Bearer {service_key}"
        self.bucket = bucket
        self._client = httpx.AsyncClient(base_url=url.rstrip("/") + "/storage/v1", headers=headers, timeout=timeout, transport=transport)

    async def aclose(self) -> None:
        await self._client.aclose()

    async def _call(self, method: str, path: str, **kwargs) -> httpx.Response:
        try:
            response = await self._client.request(method, path, **kwargs)
        except httpx.HTTPError as exc:
            raise DatabaseError(f"Storage {method} {path} failed: {exc.__class__.__name__}: {exc}") from exc
        if response.status_code >= 400:
            raise DatabaseError(f"Storage {method} {path} -> {response.status_code}: {response.text[:300]}")
        return response

    def _object(self, path: str) -> str:
        return f"/object/{self.bucket}/{quote(path)}"

    async def ensure_bucket(self, max_mb: int) -> None:
        try:
            await self._call("POST", "/bucket", json={"id": self.bucket, "name": self.bucket, "public": False, "file_size_limit": max_mb * 1024 * 1024})
        except DatabaseError as exc:
            if "already exists" not in str(exc).lower() and "409" not in str(exc):
                raise

    async def upload(self, path: str, data: bytes, content_type: str = "application/octet-stream") -> None:
        await self._call("POST", self._object(path), content=data, headers={"Content-Type": content_type, "x-upsert": "true"})

    async def download(self, path: str) -> bytes:
        return (await self._call("GET", self._object(path))).content

    async def delete(self, paths: list[str]) -> None:
        if paths:
            await self._call("DELETE", f"/object/{self.bucket}", json={"prefixes": paths})

    async def list_all(self, prefix: str = "") -> list[dict]:
        """Every file in the bucket (recursive): [{path, size, modified}]."""
        files: list[dict] = []
        offset = 0
        while True:
            body = {"prefix": prefix, "limit": 1000, "offset": offset, "sortBy": {"column": "name", "order": "asc"}}
            rows = (await self._call("POST", f"/object/list/{self.bucket}", json=body)).json()
            for row in rows:
                path = f"{prefix}/{row['name']}" if prefix else row["name"]
                if row.get("id") is None:  # a folder
                    files.extend(await self.list_all(path))
                else:
                    meta = row.get("metadata") or {}
                    files.append({"path": path, "size": int(meta.get("size") or 0), "updated_at": row.get("updated_at")})
            if len(rows) < 1000:
                return files
            offset += 1000
