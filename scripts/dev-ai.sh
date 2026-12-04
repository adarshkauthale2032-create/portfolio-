#!/usr/bin/env bash
# Local development: AI backend on :${AI_PORT:-8010} and the portfolio (with /api proxy) on :${SITE_PORT:-5173}.
set -euo pipefail
cd "$(dirname "$0")/.."
command -v ollama >/dev/null || { echo "Ollama is not installed: curl -fsSL https://ollama.com/install.sh | sh"; exit 1; }
curl -sf http://127.0.0.1:11434/api/tags >/dev/null || { echo "Ollama is not running: start it with 'ollama serve' (or: sudo systemctl start ollama)"; exit 1; }
npm run build
AI_PORT=${AI_PORT:-8010}
(cd ai-backend && .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port "$AI_PORT") &
API=$!
trap 'kill $API 2>/dev/null' EXIT
AI_BACKEND_URL=http://127.0.0.1:$AI_PORT node live_preview.js "${SITE_PORT:-5173}"
