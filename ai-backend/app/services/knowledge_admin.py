"""Owner uploads: store files safely in knowledge/uploads/ and run ingestion in the background."""
from __future__ import annotations

import asyncio
import logging
import re
import time
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath

from app.config import BACKEND_DIR, Settings
from app.errors import AppError, InvalidRequestError

log = logging.getLogger(__name__)

UPLOAD_DIR = BACKEND_DIR / "knowledge" / "uploads"
ALLOWED = {".pdf", ".md", ".markdown", ".txt"}


def safe_relative_path(name: str) -> PurePosixPath:
    """Keep the uploaded folder structure but make path traversal and odd names impossible."""
    name = unicodedata.normalize("NFKC", name or "").replace("\\", "/")
    parts = []
    for part in PurePosixPath(name).parts:
        if part in ("", ".", "..", "/"):
            continue
        cleaned = re.sub(r"[^\w.\- ()]+", "_", part).strip(" .")[:120]
        if cleaned and not cleaned.startswith("."):
            parts.append(cleaned)
    if not parts:
        raise InvalidRequestError("empty filename", public_message="A file has no usable name.")
    return PurePosixPath(*parts[-6:])  # cap folder depth


def validate_file(rel: PurePosixPath, head: bytes) -> None:
    suffix = rel.suffix.lower()
    if suffix not in ALLOWED:
        raise InvalidRequestError(f"bad type {suffix}", public_message=f"{rel.name}: only PDF, Markdown (.md) and text (.txt) files are accepted.")
    if suffix == ".pdf" and not head.startswith(b"%PDF"):
        raise InvalidRequestError("not a pdf", public_message=f"{rel.name} is not a valid PDF file.")
    if suffix != ".pdf" and b"\x00" in head:
        raise InvalidRequestError("binary text", public_message=f"{rel.name} does not look like a text file.")


@dataclass
class IngestStatus:
    state: str = "idle"  # idle | running | done | error
    message: str = ""
    started_at: float | None = None
    finished_at: float | None = None
    report: dict = field(default_factory=dict)


class KnowledgeAdmin:
    def __init__(self, settings: Settings, repository, upload_dir: Path = UPLOAD_DIR, ingest_fn=None):
        self.settings = settings
        self.repository = repository
        self.upload_dir = upload_dir
        self.status = IngestStatus()
        self._lock = asyncio.Lock()
        self._task: asyncio.Task | None = None
        self._ingest_fn = ingest_fn

    def list_files(self) -> list[dict]:
        if not self.upload_dir.exists():
            return []
        files = []
        for p in sorted(self.upload_dir.rglob("*")):
            if p.is_file() and p.suffix.lower() in ALLOWED and not p.name.startswith("."):
                st = p.stat()
                files.append({"path": p.relative_to(self.upload_dir).as_posix(), "size": st.st_size, "modified": int(st.st_mtime)})
        return files

    def resolve(self, rel: PurePosixPath) -> Path:
        target = (self.upload_dir / rel).resolve()
        if self.upload_dir.resolve() not in target.parents:
            raise InvalidRequestError("path escape", public_message="Invalid file path.")
        return target

    def save(self, rel: PurePosixPath, data: bytes) -> str:
        validate_file(rel, data[:1024])
        target = self.resolve(rel)
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_name(target.name + ".part")
        tmp.write_bytes(data)
        tmp.replace(target)
        return rel.as_posix()

    def delete(self, rel_path: str) -> None:
        target = self.resolve(safe_relative_path(rel_path))
        if not target.is_file():
            raise InvalidRequestError("missing", public_message="That file no longer exists.")
        target.unlink()
        parent = target.parent
        while parent != self.upload_dir.resolve() and not any(parent.iterdir()):
            parent.rmdir()
            parent = parent.parent

    async def _default_ingest(self) -> dict:
        from app.services.embeddings import build_embed_model
        from ingest.loaders import load_sources
        from ingest.pipeline import ingest

        documents = await asyncio.to_thread(load_sources, BACKEND_DIR / "knowledge" / "sources.json")
        report = await ingest(documents, settings=self.settings, repository=self.repository, embed_model=build_embed_model(self.settings))
        return report.__dict__

    def start_ingest(self) -> bool:
        if self._task and not self._task.done():
            return False
        self._task = asyncio.get_running_loop().create_task(self._run())
        return True

    async def _run(self) -> None:
        async with self._lock:
            self.status = IngestStatus(state="running", message="Reading and embedding documents…", started_at=time.time())
            try:
                report = await (self._ingest_fn or self._default_ingest)()
                self.status = IngestStatus("done", f"Knowledge base updated: {report.get('inserted', 0)} new chunks, {report.get('deleted', 0)} removed, {report.get('unchanged', 0)} unchanged.", self.status.started_at, time.time(), report)
            except AppError as exc:
                log.error("ingest failed: %s", exc)
                hint = " Is Ollama running with the nomic-embed-text model?" if exc.code == "embedding_error" else ""
                self.status = IngestStatus("error", exc.public_message + hint, self.status.started_at, time.time())
            except Exception:  # noqa: BLE001
                log.exception("ingest crashed")
                self.status = IngestStatus("error", "Ingestion failed. Check the server log for details.", self.status.started_at, time.time())
