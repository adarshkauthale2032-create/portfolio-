# Portfolio AI Assistant: backend and setup

A floating chat assistant for the portfolio. It answers questions about Adarsh from his portfolio data using RAG, answers general technical questions from the model's own knowledge, streams responses, and supports two-way voice with an animated mouse mascot.

## Architecture

```
Browser (React chat widget, lazy-loaded)
   │  POST /api/chat/stream  (Server-Sent Events)
   ▼
FastAPI backend (ai-backend/app)
   ├── Query classifier ......... portfolio / general / mixed (rule-based, instant)
   ├── RAG service (LlamaIndex)
   │      ├── Embedding model ... nomic-embed-text via Ollama (OllamaEmbedding)
   │      └── Vector store ...... Supabase pgvector, table portfolio_documents
   ├── LLM service .............. Ollama chat API, streaming (default gemma3:4b)
   └── Conversation service ..... Supabase PostgreSQL, table chat_messages
```

| Layer | Where |
|---|---|
| Frontend widget | `src/chat/` (`ChatLauncher.jsx` in the main bundle, `ChatWindow.jsx` lazy chunk) |
| Voice state machine, STT, TTS | `src/chat/lib/voiceMachine.mjs`, `speechInput.mjs`, `speechOutput.mjs` |
| Mascot | `src/chat/Mascot.jsx` + `src/chat/chat.css` (SVG + CSS, no animation library) |
| API routes and schemas | `ai-backend/app/api/` |
| Business logic | `ai-backend/app/services/` (`chat.py`, `classifier.py`, `rag.py`, `conversation.py`, `prompts.py`) |
| LLM and embeddings | `ai-backend/app/services/llm.py`, `embeddings.py` |
| Database access | `ai-backend/app/db/supabase.py` (PostgREST + service key, server side only) |
| LlamaIndex vector store | `ai-backend/app/services/vector_store.py` |
| Ingestion | `ai-backend/ingest/` (`python -m ingest`) |
| Knowledge sources | `ai-backend/knowledge/sources.json`, `ai-backend/knowledge/docs/*.md`, `src/data/*.json` |
| Migration | `ai-backend/migrations/001_init.sql` |

How a question is routed:

- **Portfolio** ("What are your skills?"): the question is embedded, the closest chunks are retrieved from pgvector (top-k plus a similarity threshold), and the model answers only from them. If nothing relevant is found, the assistant says so with a fixed message and the model is not called, so it cannot invent facts.
- **General** ("What is Docker?", "10 × 10?"): no retrieval. The model answers from general knowledge and is told not to claim anything about Adarsh.
- **Mixed** ("How did you use Docker in your projects?"): retrieval plus general knowledge, and the answer keeps the two apart. The chat shows a badge for each answer: *From the portfolio*, *General knowledge* or *Portfolio + general knowledge*.
- **Follow-ups** ("tell me more about it"): these keep the previous route and are searched together with the previous question. Only the last `CONTEXT_WINDOW_TURNS` exchanges are sent to the model, and they are cached in memory so most turns make no history query.

## 1. Prerequisites

- Python 3.10+
- Node.js 18+
- A Supabase project
- Ollama

## 2. Ollama

```bash
curl -fsSL https://ollama.com/install.sh | sh     # Linux; macOS/Windows: https://ollama.com/download
ollama pull gemma3:4b          # chat model (about 3.3 GB). For low-RAM CPU machines use gemma3:1b
ollama pull nomic-embed-text   # embedding model, 768 dimensions
curl http://127.0.0.1:11434/api/tags              # check it is running
```

Model choice: `gemma3:4b` follows instructions and handles grounded answers well, and runs on a 12-core CPU without a GPU (a few tokens per second). `gemma3:1b` is faster but more likely to drift from the context. `gemma3:12b` needs a GPU with 12 GB or more. The model is set only by `OLLAMA_CHAT_MODEL`.

## 3. Supabase

1. Run `migrations/001_init.sql` in the Supabase SQL editor. It is safe to re-run. It enables `vector`, creates `chat_messages` and `portfolio_documents` (768-dimension vectors, HNSW index), creates the `match_portfolio_documents()` search function, enables Row Level Security and revokes access from `anon` and `authenticated`. Only the backend's secret key can read or write.
2. Copy the project URL and the **secret** key (or the legacy `service_role` key) from *Project Settings → API keys* into `.env`. Never put this key in frontend code.

3. Run `migrations/002_analytics.sql` (also safe to re-run). It adds the `site_events` table, analytics columns on `chat_messages` (`visitor_id`, `session_id`, `route`, `input_mode`, `answered`) and the `analytics_summary()` / `analytics_conversations()` functions used by the dashboard. Only the service role can call them.
4. Dashboard sign-in (*Authentication* settings): turn **off** "Allow new users to sign up", set the *Site URL* to your site, add `<site>/dashboard` to *Redirect URLs*, and create one user per owner email (*Users → Add user*, or the admin API). Put the same emails in `ADMIN_EMAILS`.

The chat history stores `conversation_id` (a random UUID generated in the browser), `question`, `answer`, `created_at`, and anonymous analytics: the browser's random visitor and visit IDs, whether the question was typed or spoken, the route, and whether it was answered. No names, emails, phone numbers, IP addresses or login data are stored. Rate limiting uses a salted hash of the IP address, held only in memory.

### Owner dashboard (`/dashboard`)

- **Sign-in**: Supabase magic link. `POST /api/admin/magic-link` emails a one-time link only if the address is in `ADMIN_EMAILS` (the reply is identical for every address, and requests are throttled per client and per email). The link returns to `/dashboard#access_token=…`; the page posts the token to `POST /api/admin/session`, the backend checks it with Supabase, checks the email again, signs the Supabase session out and sets its own HttpOnly, SameSite=Strict cookie (2 hours). Every other `/api/admin/*` call needs that cookie, and changes also need the `X-Admin-Request: 1` header.
- **Email delivery**: Supabase's built-in email only reaches members of your Supabase organization and sends about 2 emails per hour. Invite each owner email to the organization, or configure custom SMTP (*Authentication → Emails → SMTP*), for example Resend or Gmail SMTP.
- **Tabs**: *Overview* (unique visitors, visits, page views, chatbot questions with change vs the previous period; daily charts; sections, projects, referrers, countries, devices; most-asked and unanswered questions), *Conversations* (every chat with its anonymous visitor ID), and *Knowledge base* (the upload/re-train tool that used to be `/feed-data`, which now redirects here).
- **Tracking** (`POST /api/track`, sent with `navigator.sendBeacon`): a random visitor ID in `localStorage`, a visit ID that renews after 30 minutes idle, page views, sections seen, projects opened, resume and contact clicks. No cookies, IP addresses or raw user agents. Not tracked: browsers sending Global Privacy Control or Do Not Track, automated browsers, bots, and the owner's own browser after signing in ("Don't count my visits"). Country is filled in from `x-vercel-ip-country` / `cf-ipcountry` only when `TRUST_PROXY_HEADERS=true`.

## 4. Backend

```bash
cd ai-backend
python3 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
cp .env.example .env          # then fill in SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
.venv/bin/python -m ingest    # build the knowledge base (needs Ollama + Supabase)
.venv/bin/uvicorn app.main:app --reload --port 8010
```

Interactive API docs (development only): http://localhost:8010/api/docs

## 5. Knowledge base and ingestion

The site's own data files are the source of truth, so the assistant and the website always agree:

| Source | Becomes |
|---|---|
| `src/data/profile.json` | introduction, skills, education, each job, experience overview, awards, contact |
| `src/data/projects.json` | one document per project (role, stack, year, description) |
| `src/data/certificates.json` | certifications |
| `ai-backend/knowledge/docs/*.md` | FAQ and anything else in Markdown |
| `Asset/cv/*.pdf` | the resume, skipped while it is still the placeholder |
| `ai-backend/knowledge/uploads/**` | any `.pdf`, `.md` or `.txt` you add |

```bash
.venv/bin/python -m ingest --dry-run   # show the chunks; no Ollama or Supabase calls
.venv/bin/python -m ingest             # incremental: embeds only new or changed chunks, deletes removed ones
.venv/bin/python -m ingest --rebuild   # wipe and re-embed (required after changing EMBEDDING_MODEL)
```

**Adding your own documents:** put `.pdf`, `.md` or `.txt` files (subfolders are fine) in `ai-backend/knowledge/uploads/`, then run `.venv/bin/python -m ingest`. To remove a document, delete the file and run the same command again. Scanned PDFs (images only, no text layer) can't be read.

The pipeline uses LlamaIndex: Documents → `MarkdownNodeParser` → `SentenceSplitter` (512 tokens, 64 overlap) → `OllamaEmbedding` → `SupabaseRestVectorStore`. Every chunk stores `source`, `category`, `title`, `section`, `entity`, `embedding_model` and a `chunk_hash` in its metadata. Querying uses the same `build_embed_model()` factory, so the model and dimensions always match. `/api/health` reports `embedding_model_match`. To add knowledge, edit the JSON or Markdown files and run `python -m ingest`. The chatbot never re-ingests on a request.

## 6. Frontend

The widget is already wired into `src/app.jsx` as `<ChatLauncher/>`. Its styles are in `src/chat/chat.css`.

```bash
npm install
npm run build                 # CHAT_API_BASE='' means call /api on the same origin
npm start                     # http://localhost:5173; /api/* is proxied to AI_BACKEND_URL (default http://127.0.0.1:8010)
```

If the backend is on another domain, build with `CHAT_API_BASE=https://api.example.com npm run build` and add the site's origin to `CORS_ORIGINS`.

## 7. Run everything locally

```bash
ollama serve                  # if it is not already running as a service
scripts/dev-ai.sh             # builds the site, starts the API on :8010 and the site on :5173
```

## 8. Tests

```bash
cd ai-backend && .venv/bin/python -m pytest                 # backend unit tests (no network)
cd ai-backend && RUN_INTEGRATION=1 .venv/bin/python -m pytest -m integration   # real Supabase round trip
npm test                                                     # voice state machine, STT/TTS, markdown, SSE client
npm run test:e2e                                             # headless Chrome: desktop/tablet/mobile layouts, streaming, stop, mic denial
```

| Requirement | Test |
|---|---|
| General, portfolio and mixed questions | `tests/test_classifier.py`, `tests/test_chat_service.py` |
| Unknown portfolio information | `test_unknown_portfolio_information_is_not_invented` |
| Follow-up questions, bounded context | `test_follow_up_*`, `test_context_window_is_bounded` |
| Empty input, validation, forged DB fields, rate limit | `tests/test_api.py` |
| Database persistence | `test_completed_exchange_is_persisted_once`, `test_interrupted_*`, `tests/test_integration_supabase.py` |
| RAG retrieval and ingestion | `tests/test_rag_and_clients.py` |
| Ollama unavailable, missing model, timeout | `test_ollama_*` in `tests/test_chat_service.py`, `tests/test_api.py` and `tests/test_rag_and_clients.py` |
| Voice permission errors, stop speaking | `tests/chat/voice.test.mjs`, `tests/e2e/chat.e2e.test.mjs` |
| Mobile responsiveness | `tests/e2e/chat.e2e.test.mjs` (1440, 820, 390 and 320 px wide) |

## 9. API

### `POST /api/chat/stream`

Request (extra fields are rejected):

```json
{ "conversation_id": "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed", "message": "Explain your RAG project", "regenerate": false }
```

Response: `text/event-stream`

```
event: meta   data: {"conversation_id":"…","source":"portfolio_rag","sources":[{"category":"Project","title":"…"}]}
event: token  data: {"text":"Here "}            (repeated)
event: done   data: {"source":"portfolio_rag","persisted":true}
event: error  data: {"code":"llm_unavailable","message":"The AI model is offline right now…"}
```

If the client disconnects (the stop button), the backend stops generating and saves the partial answer marked *Response stopped before it finished*. Failed answers are not saved.

### `POST /api/chat`

Same request. The response arrives in one piece:

```json
{ "conversation_id": "…", "question": "Explain your RAG project", "answer": "Here is an explanation…", "source": "portfolio_rag" }
```

`source` is one of `portfolio_rag`, `general_knowledge` or `mixed`.

### `GET /api/health`

```json
{ "status": "ok", "assistant": "AK Assistant",
  "llm": { "ok": true, "chat_model_ready": true, "embedding_model_ready": true },
  "database": { "ok": true }, "knowledge_base": { "documents": 34, "embedding_model_match": true } }
```

`status` is `ok`, `degraded` (the model works but RAG or the database is down) or `unavailable`.

### Errors

Errors always have the shape `{"error": {"code", "message"}}`, and the message is safe to show to visitors. Stack traces, hosts and keys are only logged. The status codes are 422 (invalid or empty input, message too long), 429 (rate limited, with a `Retry-After` header), 503 (Ollama or the database is down) and 504 (model timeout).

## 10. Environment variables

See `.env.example` for every variable and its default. The required ones are `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`; the dashboard also needs `ADMIN_EMAILS`, `ADMIN_SESSION_SECRET` and `PUBLIC_SITE_URL`. Commonly tuned ones are `OLLAMA_CHAT_MODEL`, `RAG_TOP_K`, `RAG_SIMILARITY_THRESHOLD`, `CONTEXT_WINDOW_TURNS`, `RATE_LIMIT_PER_MINUTE` and `CORS_ORIGINS`. `.env` is git-ignored.

## 11. Production deployment

The site is static, but the backend needs a machine that can run Ollama (a VM, or a GPU host for larger models). Vercel cannot host Ollama.

1. **Backend**: on a VM, run `docker compose -f ai-backend/docker-compose.yml up -d --build`, pull the two models, then run `python -m ingest` inside the `api` container. Put Caddy or Nginx with TLS in front, for example at `https://api.yourdomain.com`. Set `ENVIRONMENT=production` (this turns off `/api/docs`), `CORS_ORIGINS=https://yourdomain.com`, and set `TRUST_PROXY_HEADERS=true` only behind that proxy.
2. **Frontend** (Vercel or any static host): the build command is `CHAT_API_BASE=https://api.yourdomain.com npm run build`, and the output directory is the repository root (`index.html` + `Asset/`). Alternatively, keep `CHAT_API_BASE` empty and add a rewrite from `/api/:path*` to the backend.
3. **Dashboard**: set `PUBLIC_SITE_URL=https://yourdomain.com` and add `https://yourdomain.com/dashboard` to Supabase's Redirect URLs (and update its Site URL). Add a redirect from `/feed-data` to `/dashboard` on the static host if old links matter.
4. The rate limiter and conversation cache are kept in memory, per process. Run one API instance, or move them to Redis before scaling out.

Before calling it production-ready, still to check: load testing against your real hardware's model throughput, TLS and CORS on the real domains, Supabase backups and log retention, and monitoring of `/api/health`.
