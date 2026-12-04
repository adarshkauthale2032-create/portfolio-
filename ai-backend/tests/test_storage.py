import asyncio
import json
from pathlib import PurePosixPath

import httpx
import pytest

from app.db.storage import SupabaseStorage
from app.services.knowledge_admin import KnowledgeAdmin
from tests.conftest import FakeRepository, make_settings

PDF = b"%PDF-1.4\nx"


class FakeBucket:
    """In-memory Supabase Storage REST API (only what SupabaseStorage uses)."""

    def __init__(self):
        self.objects: dict[str, bytes] = {}
        self.headers: list[httpx.Headers] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.headers.append(request.headers)
        path = request.url.path.removeprefix("/storage/v1")
        if request.method == "POST" and path.startswith("/object/list/b"):
            prefix = json.loads(request.content)["prefix"]
            base = prefix + "/" if prefix else ""
            names = {}
            for key in self.objects:
                if key.startswith(base):
                    head, _, rest = key[len(base):].partition("/")
                    names[head] = None if rest else {"size": len(self.objects[key])}
            rows = [{"name": n, "id": None if m is None else "id", "metadata": m, "updated_at": "2026-01-02T00:00:00Z"} for n, m in sorted(names.items())]
            return httpx.Response(200, json=rows)
        if request.method == "POST" and path.startswith("/object/b/"):
            assert request.headers["x-upsert"] == "true"
            self.objects[httpx.URL(path).path.removeprefix("/object/b/")] = request.content
            return httpx.Response(200, json={"Key": path})
        if request.method == "GET" and path.startswith("/object/b/"):
            key = path.removeprefix("/object/b/")
            return httpx.Response(200, content=self.objects[key]) if key in self.objects else httpx.Response(404, json={"error": "not found"})
        if request.method == "DELETE" and path == "/object/b":
            for key in json.loads(request.content)["prefixes"]:
                self.objects.pop(key, None)
            return httpx.Response(200, json=[])
        return httpx.Response(400, json={"error": "unexpected"})


@pytest.fixture
def bucket():
    return FakeBucket()


def make_admin(tmp_path, bucket):
    storage = SupabaseStorage("https://x.supabase.co", "sb_secret_abc", "b", transport=httpx.MockTransport(bucket.handler))
    return KnowledgeAdmin(make_settings(), FakeRepository(), upload_dir=tmp_path, storage=storage)


def test_save_list_delete_mirror_to_bucket(tmp_path, bucket):
    admin = make_admin(tmp_path, bucket)

    async def run():
        await admin.save(PurePosixPath("Docs/cv.pdf"), PDF)
        await admin.save(PurePosixPath("notes.md"), b"# hi")
        assert set(bucket.objects) == {"Docs/cv.pdf", "notes.md"}
        assert (tmp_path / "Docs" / "cv.pdf").read_bytes() == PDF
        files = await admin.list_files()
        assert [(f["path"], f["size"]) for f in files] == [("Docs/cv.pdf", len(PDF)), ("notes.md", 4)]
        assert files[0]["modified"] > 0
        await admin.delete("Docs/cv.pdf")
        assert set(bucket.objects) == {"notes.md"} and not (tmp_path / "Docs").exists()

    asyncio.run(run())
    assert all(h["apikey"] == "sb_secret_abc" and "authorization" not in h for h in bucket.headers)


def test_sync_rebuilds_wiped_disk(tmp_path, bucket):
    bucket.objects = {"a/cv.pdf": PDF, "b.txt": b"hello"}
    (tmp_path / "stale.md").write_text("old")
    admin = make_admin(tmp_path, bucket)
    report = asyncio.run(admin.sync_from_storage())
    assert report == {"downloaded": 2, "removed": 1, "total": 2}
    assert (tmp_path / "a" / "cv.pdf").read_bytes() == PDF and not (tmp_path / "stale.md").exists()
    assert asyncio.run(admin.sync_from_storage())["downloaded"] == 0  # already in step


def test_ingest_syncs_first(tmp_path, bucket):
    bucket.objects = {"cv.pdf": PDF}
    seen = []

    async def fake_ingest():
        seen.append(sorted(p.name for p in tmp_path.iterdir()))
        return {"inserted": 1}

    admin = make_admin(tmp_path, bucket)
    admin._ingest_fn = fake_ingest
    asyncio.run(admin._run())
    assert seen == [["cv.pdf"]] and admin.status.state == "done"


def test_storage_error_surfaces_and_keeps_local_copy_unchanged(tmp_path):
    storage = SupabaseStorage("https://x.supabase.co", "k", "b", transport=httpx.MockTransport(lambda r: httpx.Response(500, text="boom")))
    admin = KnowledgeAdmin(make_settings(), FakeRepository(), upload_dir=tmp_path, storage=storage)
    from app.errors import DatabaseError
    with pytest.raises(DatabaseError):
        asyncio.run(admin.save(PurePosixPath("x.txt"), b"hi"))
    assert not (tmp_path / "x.txt").exists()
