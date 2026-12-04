"""Knowledge-base ingestion command.

    python -m ingest             # incremental: embed only new/changed chunks
    python -m ingest --rebuild   # wipe and re-embed everything (e.g. after changing EMBEDDING_MODEL)
    python -m ingest --dry-run   # show chunks without calling Ollama or Supabase
"""
from __future__ import annotations

import argparse
import asyncio
import logging
import sys
from pathlib import Path

from app.config import BACKEND_DIR, get_settings
from app.db.supabase import SupabaseRepository
from app.errors import AppError
from app.services.embeddings import build_embed_model
from ingest.loaders import load_sources
from ingest.pipeline import ingest


async def main() -> int:
    parser = argparse.ArgumentParser(description="Ingest portfolio documents into Supabase pgvector")
    parser.add_argument("--config", type=Path, default=BACKEND_DIR / "knowledge" / "sources.json")
    parser.add_argument("--rebuild", action="store_true", help="delete all chunks and re-embed everything")
    parser.add_argument("--dry-run", action="store_true", help="load and split only")
    args = parser.parse_args()

    settings = get_settings()
    logging.basicConfig(level=settings.log_level.upper(), format="%(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)

    documents = load_sources(args.config)
    if not documents:
        print("No documents found; check knowledge/sources.json", file=sys.stderr)
        return 1

    repository = None if args.dry_run else SupabaseRepository(settings.supabase_url, settings.supabase_service_role_key, timeout=30)
    try:
        report = await ingest(documents, settings=settings, repository=repository, embed_model=build_embed_model(settings), rebuild=args.rebuild, dry_run=args.dry_run)
    except AppError as exc:
        print(f"Ingestion failed: {exc}", file=sys.stderr)
        return 2
    finally:
        if repository:
            await repository.aclose()

    print(f"Documents: {report.documents} | chunks: {report.chunks} | embedded+inserted: {report.inserted} | deleted: {report.deleted} | unchanged: {report.unchanged}")
    print(f"Embedding model: {settings.embedding_model} ({settings.embedding_dimensions} dims)")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
