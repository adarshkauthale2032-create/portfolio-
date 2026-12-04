# Project Guide: Adarsh Kauthale Portfolio + AI Assistant

This is the single, complete reference for this repository. It explains what the project is, how it is built, how data flows, how the database is laid out, how to set it up from scratch, how to run and test it, and how it is deployed. It is written so that a developer, or another AI assistant, can understand and work on the project from this file alone.

---

## 1. What this project is

A personal portfolio website for **Adarsh Kauthale** (Software Developer / Full-Stack), with three main parts:

1. **Public portfolio site** (`/`): a React single-page site with cinematic animations, including a canvas "cursor swarm" that appears to build each section. It has sections for Home, Work (projects), Awards/Certificates, About, Experience and Contact.
2. **AI portfolio assistant (chatbot)**: a floating robot button that opens a chat window. Visitors can type or speak questions.
   - The assistant answers questions about Adarsh from his documents, using RAG (retrieval-augmented generation) over Supabase pgvector.
   - It answers general questions from the LLM's own knowledge.
   - Answers stream word by word (SSE) and can be read aloud while they are still streaming.
3. **Owner dashboard** (`/dashboard`): a private page, signed in by Supabase magic link and limited to allow-listed emails. It shows:
   - visitor analytics: unique visitors, visits, page views, sections, projects, referrers, countries and devices;
   - chatbot analytics: questions, unanswered questions and full conversations;
   - the **knowledge-base manager**, where the owner uploads PDFs, Markdown or text and the assistant re-learns from them.

The portfolio is public. The dashboard and everything under `/api/admin/*` are owner-only.

---

## 2. Current status (as of December 2026)

| Piece | Where it runs | Status |
|---|---|---|
| Static site (`index.html`, `dashboard/`, `Asset/`) | Vercel project `adarsh-kauthale-portfolio`, https://adarsh-kauthale-portfolio.vercel.app | Live (deployed with `vercel deploy --prod` from a local folder; GitHub auto-deploy is **not** connected). `vercel.json` rewrites `/api/*` to the Render backend |
| AI backend (FastAPI) | Render free web service `adarsh-portfolio-api-eu` (Frankfurt), https://adarsh-portfolio-api-eu.onrender.com | Live. Sleeps after 15 min idle (first request then takes ~1 min) |
| LLM + embeddings (production) | Google Gemini API | `gemini-3.5-flash-lite` (chat, temperature 0) + `gemini-embedding-001` (768-dim embeddings) |
| LLM + embeddings (local option) | Ollama on the owner's machine | `gemma3:4b` + `nomic-embed-text`. **Do not ingest with Ollama** while production uses Gemini: one database = one embedding model |
| Database, Auth, Storage | Supabase (Postgres + pgvector + Auth + Storage bucket `knowledge-uploads`) | Migrations `001` and `002` applied; magic-link auth configured for localhost and the Vercel `/dashboard` |
| Source code | GitHub `adarshkauthale2032-create/portfolio-` | Render deploys branch `feature/gemini-provider` (merge to `main`, then switch Render to `main`) |

The assistant only answers questions about Adarsh (from the knowledge base), about itself (fixed architecture description in `app/services/prompts.py`), and small talk. Everything else is declined.

---

## 3. Tech stack

**Frontend**
- React 19, Framer Motion 12, lucide-react icons, highlight.js (code highlighting in chat answers).
- esbuild bundler (`scripts/build.mjs`): ESM output with code splitting. The chat window is a lazily loaded chunk.
- No framework router. Two HTML entry points: `index.html` (portfolio) and `dashboard/index.html`.
- Web Speech API: `SpeechRecognition` for voice input and `speechSynthesis` for read-aloud.
- Plain CSS: `src/styles.css`, `src/chat/chat.css`, `src/dashboard/dashboard.css`. Dark theme with red accent (`--red:#e32b3c`).

**Backend** (`ai-backend/`)
- Python 3.10+, FastAPI, uvicorn, httpx, pydantic-settings.
- LlamaIndex (`llama-index-core`, `llama-index-embeddings-ollama`) for chunking and embeddings, and pypdf for PDF text.
- Talks to Supabase through the **PostgREST HTTP API** and the **GoTrue Auth API** with the server-side secret key. There is no Supabase Python SDK and no direct Postgres connection.
- Talks to Ollama over HTTP (`/api/chat` streaming NDJSON, `/api/embed`).

**Data / AI**
- Supabase Postgres with the `vector` extension: `vector(768)` columns and an HNSW cosine index.
- Ollama: `gemma3:4b` chat model and `nomic-embed-text` embedding model (768 dimensions). Embeddings use the prefixes `search_document: ` for chunks and `search_query: ` for questions.

**Testing**: pytest + pytest-asyncio (backend); `node:test` (frontend unit); Playwright-core driving the locally installed Google Chrome (browser end-to-end tests).

**Hosting**: Vercel for the static site. The backend is planned to run on a VM or Docker host.

---

## 4. Repository layout

```
.
├── index.html                  # Portfolio entry (loads Asset/dist/app.js + app.css)
├── dashboard/index.html        # Owner dashboard entry (noindex; loads Asset/dist/dashboard.js)
├── src/
│   ├── app.jsx                 # Portfolio React app (sections, project dialog, swarm, chat launcher, tracking)
│   ├── swarm.js                # Canvas "cursor build" animation engine (+ easing/colour helpers)
│   ├── styles.css              # Portfolio styles
│   ├── analytics.mjs           # Anonymous visitor tracking (visitor/session IDs, sendBeacon to /api/track)
│   ├── data/                   # Portfolio content (also ingested into the knowledge base)
│   │   ├── profile.json        #   experience, awards, career, skills, tools, education, contact
│   │   ├── projects.json       #   projects (title, role, stack, description, link)
│   │   ├── certificates.json
│   │   └── brands.json         #   tech-stack logos
│   ├── chat/                   # AI assistant UI
│   │   ├── ChatLauncher.jsx    #   floating robot button, teaser bubble, unread dot, lazy-loads ChatWindow
│   │   ├── ChatWindow.jsx      #   chat dialog: streaming, voice, markdown, copy/regenerate/clear, build animation
│   │   ├── Mascot.jsx          #   animated robot (idle/listening/thinking/speaking) + BotFace icon
│   │   ├── Markdown.jsx        #   safe markdown renderer with highlight.js
│   │   ├── chatBuild.js        #   opening "cursor build" animation for the chat window
│   │   ├── chat.css
│   │   └── lib/
│   │       ├── api.mjs         #   streamChat (SSE over fetch), SSE parser, fetchHealth, API_BASE
│   │       ├── voiceMachine.mjs#   pure reducer: IDLE → LISTENING → PROCESSING → SPEAKING
│   │       ├── speechInput.mjs #   SpeechRecognition wrapper + error mapping
│   │       ├── speechOutput.mjs#   speechSynthesis wrapper; streaming TTS (speaks while text streams)
│   │       ├── markdown.mjs    #   markdown → safe HTML tokens
│   │       └── clipboard.mjs
│   └── dashboard/              # Owner dashboard UI
│       ├── dashboard.jsx       #   app shell: magic-link sign-in, tabs, period filter, sign-out
│       ├── Overview.jsx        #   stat tiles, SVG line/column charts, bar lists, top/unanswered questions
│       ├── Conversations.jsx   #   conversation list + full threads
│       ├── KnowledgeBase.jsx   #   upload files/folders, list/delete, re-train
│       ├── lib.mjs             #   adminApi client, parseAuthHash, delta, niceTicks, formatting
│       └── dashboard.css
├── Asset/
│   ├── dist/                   # BUILD OUTPUT (committed): app.js, dashboard.js, chunks/, *.css, maps
│   ├── img/ svg/ cv/           # images, logos, résumé PDF (Asset/cv/Adarsh_Resume.pdf)
├── scripts/
│   ├── build.mjs               # esbuild build (entries: src/app.jsx, src/dashboard/dashboard.jsx)
│   └── dev-ai.sh               # starts backend (port 8010) + static server (5173) together
├── live_preview.js             # tiny Node static server for local dev; proxies /api/* to the backend
├── tests/
│   ├── chat/*.test.mjs         # frontend unit tests (node:test)
│   └── e2e/*.e2e.test.mjs      # browser tests (Playwright + local Chrome, mock backend)
├── vercel.json                 # Vercel build/output config, /feed-data redirect, noindex header for /dashboard
├── .vercelignore               # keeps ai-backend/, tests, .env*, etc. out of Vercel uploads
├── Prompt.md                   # the original product specification the assistant was built from
├── README.md                   # portfolio README
└── ai-backend/
    ├── app/
    │   ├── main.py             # FastAPI app factory: CORS, error handlers, routers
    │   ├── config.py           # Settings (env vars), see section 9
    │   ├── container.py        # dependency wiring (one Container per process; tests override it)
    │   ├── errors.py           # typed errors with visitor-safe public messages
    │   ├── api/
    │   │   ├── routes.py       #   /api/chat/stream, /api/chat, /api/health
    │   │   ├── analytics.py    #   /api/track (public, anonymous)
    │   │   ├── admin.py        #   /api/admin/* (magic link, session, analytics, conversations, documents)
    │   │   └── schemas.py      #   pydantic request/response models (extra="forbid")
    │   ├── core/
    │   │   ├── admin_auth.py   #   allow-list, HMAC-signed session cookie, magic-link throttling
    │   │   └── rate_limit.py   #   in-memory per-client limits (minute/day/concurrent streams)
    │   ├── db/supabase.py      #   SupabaseRepository: every DB call (PostgREST + RPC)
    │   └── services/
    │       ├── chat.py         #   orchestration: classify → retrieve → prompt → stream → persist
    │       ├── classifier.py   #   rule-based router: portfolio_rag / general_knowledge / mixed
    │       ├── rag.py          #   retrieval, entity list (cached), knowledge-base status
    │       ├── prompts.py      #   system prompt, route instructions, "not found" answer
    │       ├── conversation.py #   history cache (LRU/TTL) + persistence
    │       ├── llm.py          #   Ollama client + streaming chat model
    │       ├── embeddings.py   #   LlamaIndex OllamaEmbedding builder + dimension checks
    │       ├── vector_store.py #   LlamaIndex vector store backed by Supabase REST
    │       ├── knowledge_admin.py # upload validation/storage + background ingestion job
    │       └── supabase_auth.py#   GoTrue client: send magic link, get user, sign out
    ├── ingest/                 # knowledge-base ingestion CLI: python -m ingest [--rebuild] [--dry-run]
    │   ├── loaders.py          #   source loaders (profile/projects/certificates JSON, markdown, pdf, text, uploads)
    │   ├── pipeline.py         #   chunking (Markdown + sentence splitter), hashing, incremental upsert
    │   └── __main__.py
    ├── knowledge/
    │   ├── sources.json        # which files are ingested
    │   ├── docs/faq.md         # hand-written FAQ
    │   └── uploads/            # owner uploads from the dashboard (GIT-IGNORED, private)
    ├── migrations/
    │   ├── 001_init.sql        # chat_messages, portfolio_documents, match_portfolio_documents()
    │   └── 002_analytics.sql   # site_events, chat analytics columns, analytics_summary(), analytics_conversations()
    ├── tests/                  # pytest suite (unit + optional Supabase integration)
    ├── requirements.txt / requirements-dev.txt
    ├── Dockerfile / docker-compose.yml
    ├── .env.example            # every setting with comments (copy to .env)
    └── README.md               # backend-focused setup notes
```

Files that are **never committed** (see `.gitignore`): `ai-backend/.env`, `.env*`, `ai-backend/.venv/`, `ai-backend/knowledge/uploads/*`, `.vercel/`, `node_modules/`.

---

## 5. Architecture

### 5.1 Overview

```mermaid
flowchart LR
  subgraph Browser
    P[Portfolio SPA<br/>index.html] --> CL[ChatLauncher / ChatWindow]
    P --> AN[analytics.mjs<br/>sendBeacon]
    D[Dashboard SPA<br/>/dashboard]
  end
  subgraph Static["Static host (Vercel / live_preview.js)"]
    S[index.html, dashboard/, Asset/dist]
  end
  subgraph API["FastAPI backend (ai-backend)"]
    R1["/api/chat/stream (SSE)"]
    R2["/api/track"]
    R3["/api/admin/*"]
    CS[ChatService] --> CLS[Classifier]
    CS --> RAG[RAGService]
    CS --> CONV[ConversationService]
  end
  subgraph Ollama
    LLM[gemma3:4b]
    EMB[nomic-embed-text]
  end
  subgraph Supabase
    PG[(Postgres + pgvector<br/>chat_messages, portfolio_documents, site_events)]
    AUTH[Auth / GoTrue<br/>magic links]
  end
  Browser -- "same-origin /api/* (proxy or rewrite)" --> API
  Browser --> S
  R1 --> CS
  RAG -- embed query --> EMB
  RAG -- match_portfolio_documents RPC --> PG
  CS -- stream --> LLM
  CONV --> PG
  R2 --> PG
  R3 --> PG
  R3 --> AUTH
```

Key design points:
- **The browser never sees secrets.** It only knows `API_BASE`, which is empty, meaning same origin. The Supabase secret key, Ollama URL and model names stay on the server.
- **Same-origin API.** Locally, `live_preview.js` proxies `/api/*` to the backend (`AI_BACKEND_URL`, default `http://127.0.0.1:8010`). In production, use a Vercel rewrite, or build with `CHAT_API_BASE=https://api.example.com` and set `CORS_ORIGINS`.
- **Row Level Security everywhere** with no policies for `anon` or `authenticated`. Only the backend's service key can read or write.

### 5.2 Chat request flow (`POST /api/chat/stream`)

1. The browser sends `{conversation_id, message, regenerate, input_mode, visitor_id?, session_id?}`. `conversation_id` is a UUID made by the browser per chat. `input_mode` is `"text"` or `"voice"`.
2. Validation and protection:
   - pydantic rejects unknown fields;
   - messages are NFKC-normalised, with control characters stripped;
   - length is limited by `MAX_MESSAGE_CHARS`;
   - the per-client rate limit applies (IP hashed with a salt, kept in memory), with at most N concurrent streams per client.
3. `ConversationService.history()` returns the last `CONTEXT_WINDOW_TURNS` exchanges. It reads from an in-memory LRU/TTL cache first, then Supabase.
4. `classify()` routes the question:
   - **portfolio_rag**: about Adarsh. Triggered by second person ("you", "your"), portfolio topics (projects, skills, experience…), the owner's name, or known entity names taken from knowledge-base metadata.
   - **general_knowledge**: anything else (e.g. "What is Docker?"). No retrieval.
   - **mixed**: both, e.g. "How did Adarsh use Docker, and what is Docker?".
   - Follow-ups ("tell me more", "what about it") inherit the previous route. Retrieval then uses the previous question plus the new one.
5. Retrieval, for portfolio and mixed questions: the question is embedded with `search_query: ` (nomic-embed-text), then `match_portfolio_documents()` returns the top `RAG_TOP_K` chunks with cosine similarity ≥ `RAG_SIMILARITY_THRESHOLD`.
   - Portfolio question with no match: a fixed "I couldn't find that in Adarsh's portfolio…" answer is returned **without calling the LLM**, and saved as `answered=false`.
6. The prompt is built from the system prompt and route instructions, plus the context block `[1] (Category / Title) …` and the history.
   - The system prompt talks about Adarsh in the third person and never invents facts.
7. Ollama streams tokens, and each token is sent as an SSE `token` event.
8. When done, the exchange is saved in `chat_messages` with `route`, `answered` (from a "couldn't find…" heuristic), `input_mode`, `visitor_id` and `session_id`.
   - If the visitor presses Stop, the partial answer is saved in the background with the marker `_[Response stopped before it finished.]_`.

SSE event types: `meta {conversation_id, source, sources}` → `token {text}`* → `done {source, persisted}` or `error {code, message}`.

### 5.3 Voice flow (frontend)

`voiceMachine.mjs` is a pure reducer with the states `idle → listening → processing → speaking`. The robot mascot's pose is derived from that state, so it can never show "listening" without an active mic.
- Voice input uses `SpeechRecognition`. By default (`autoSend` preference) the recognised text is sent automatically.
- If the question was spoken, or "speak replies" is on, the answer is **read aloud while it streams**. `speechOutput.stream()` buffers tokens:
  - While the voice is idle, it speaks the first clause (a comma or about 10 words) at once.
  - After that it queues whole sentences.
  - Markdown is stripped, and code blocks are replaced with "(code example shown in the chat)".
- Stop, Pause and Resume are supported. Starting the mic always stops speech.

### 5.4 Knowledge-base ingestion

- Sources are listed in `ai-backend/knowledge/sources.json`:
  - `src/data/profile.json`, `projects.json`, `certificates.json`;
  - `knowledge/docs/*.md` (FAQ);
  - `Asset/cv/*.pdf` (skipped if it contains "Placeholder resume");
  - `knowledge/uploads/**/*` (owner uploads: `.pdf`, `.md`, `.markdown`, `.txt`).
- Pipeline (`ingest/pipeline.py`):
  - LlamaIndex `MarkdownNodeParser`, then `SentenceSplitter` (512 tokens, 64 overlap). It uses a regex sentence tokenizer, deliberately **not** NLTK.
  - Every chunk gets `chunk_hash = sha256(content + metadata + embedding_model)`.
  - **Incremental**: only new hashes are embedded and inserted, and vanished hashes are deleted. `--rebuild` wipes and re-embeds everything; `--dry-run` only loads and splits (no embedding, no writes). `--config` points to another sources file.
- Triggers: the CLI (`python -m ingest`), or automatically after each dashboard upload or delete. The dashboard runs it as a background job and the UI polls its status.

### 5.5 Dashboard sign-in (Supabase magic link)

1. The owner enters an email on `/dashboard`, which calls `POST /api/admin/magic-link` (requires the header `X-Admin-Request: 1`).
2. The backend normalises the email and throttles requests: 5 per client and 3 per email every 15 minutes.
   - If the email is **not** in `ADMIN_EMAILS`, it returns **403 `not_registered`**: "This email is not registered for the dashboard. Please contact the admin to get access." No email is sent.
   - If it is allowed, it calls Supabase `POST /auth/v1/otp?redirect_to=<PUBLIC_SITE_URL>/dashboard` with `create_user:false`.
3. The owner clicks the email link. Supabase verifies it and redirects to `/dashboard#access_token=…&refresh_token=…`.
4. `dashboard.jsx` reads the hash, **removes it from the URL right away**, and calls `POST /api/admin/session {access_token}`.
5. The backend:
   - calls Supabase `GET /auth/v1/user` with that token;
   - requires a confirmed email that is in `ADMIN_EMAILS`;
   - **signs the Supabase session out**, so the link and token can't be reused;
   - sets its own cookie `ak_admin`: HMAC-SHA256-signed with `ADMIN_SESSION_SECRET`, holding expiry + nonce + email. It is HttpOnly, SameSite=Strict, Path `/api/admin`, 2 hours, and Secure in production.
6. Every `/api/admin/*` call checks the cookie and that the email is still allowed. Calls that change anything also need `X-Admin-Request: 1` (CSRF guard). Logout revokes the nonce.
7. After the first sign-in, the dashboard sets `localStorage["ak-no-track"]="1"` so the owner's own visits aren't counted. A header checkbox toggles this.

### 5.6 Visitor analytics

- `src/analytics.mjs`:
  - **visitor ID**: a random UUID in `localStorage["ak-vid"]`, the same every time that browser returns;
  - **session (visit) ID**: kept in `localStorage["ak-sid"]` as `{id,last}` and renewed after **30 minutes** idle;
  - events are sent with `navigator.sendBeacon` to `POST /api/track`.
- Events:
  - `pageview` (with `document.referrer`);
  - `section` (first time each `section[id]` is ≥35% visible, per page load);
  - `project` (project dialog opened, label = title);
  - `chat_open`;
  - `resume` (click on a `.pdf` link);
  - `contact` (mailto, tel, LinkedIn, GitHub, WhatsApp or Instagram click).
- **Not tracked**:
  - `navigator.globalPrivacyControl` or Do Not Track;
  - `navigator.webdriver` (automated browsers, so tests don't pollute data);
  - the owner opt-out (`ak-no-track`);
  - bots, filtered by User-Agent on the server.
- The server stores only `visitor_id, session_id, event, path, label, referrer_host, country, device, browser`.
  - `referrer_host` is the host name without `www.`, and only for page views; the site's own host is dropped.
  - `country` comes from `x-vercel-ip-country` or `cf-ipcountry`, **only** when `TRUST_PROXY_HEADERS=true`.
  - `device` and `browser` are derived from the User-Agent.
  - **No IP address or raw User-Agent is stored.**
- Chat messages carry the same `visitor_id` and `session_id`, so the dashboard can link chats to visitors.
- The dashboard numbers are SQL aggregates over these rows:
  - **unique visitors** = `count(distinct visitor_id)`;
  - **visits** = `count(distinct session_id)`;
  - **page views** = the number of `pageview` rows;
  - **new vs returning** = whether the visitor's first-ever event falls inside the period;
  - every tile is also compared with the previous period of the same length.
- Caveats: the counts are per **browser**, not per person. Several devices, cleared storage or private windows inflate them; ad blockers, privacy signals and bots lower them.

---

## 6. Database (Supabase)

Migrations live in `ai-backend/migrations/`. Both are **idempotent** (safe to re-run) and must be applied **in order**.

### 6.1 `001_init.sql`

- Extensions: `vector`, `pgcrypto` (schema `extensions`).
- **`public.chat_messages`**: one row per completed question/answer exchange.

  | column | type | notes |
  |---|---|---|
  | id | uuid PK | `gen_random_uuid()` |
  | conversation_id | uuid not null | made by the browser |
  | question | text | 1–4000 chars |
  | answer | text | ≤ 32000 chars |
  | created_at | timestamptz | `now()` |
  | *(added by 002)* visitor_id | uuid | anonymous browser ID |
  | *(002)* session_id | uuid | visit ID |
  | *(002)* route | text | `portfolio_rag` / `general_knowledge` / `mixed` |
  | *(002)* input_mode | text | `text` / `voice` (check constraint) |
  | *(002)* answered | boolean not null default true | false when the bot couldn't answer |

  Indexes: `(conversation_id, created_at desc)`, `(created_at desc)`, `(visitor_id)`.

- **`public.portfolio_documents`**: the RAG knowledge base.

  | column | type | notes |
  |---|---|---|
  | id | uuid PK | |
  | content | text | chunk text |
  | embedding | `extensions.vector(768)` | must match `EMBEDDING_DIMENSIONS` |
  | metadata | jsonb | `category`, `title`, `section`, `entity`, `source`, `ref_doc_id`, `chunk_hash`, `embedding_model` |
  | created_at | timestamptz | |

  Indexes: HNSW `vector_cosine_ops` on `embedding`; GIN on `metadata`; **unique** on `(metadata->>'chunk_hash')`.

- **`public.match_portfolio_documents(query_embedding vector(768), match_count int = 5, similarity_threshold float = 0.5, filter jsonb = '{}')`**
  - Returns `(id, content, metadata, similarity)`, where similarity = `1 - cosine distance`, ordered by distance.
  - `match_count` is clamped to 1–20.
- RLS is enabled. Everything is revoked from `anon` and `authenticated`, and EXECUTE is granted only to `service_role`.

### 6.2 `002_analytics.sql`

- **`public.site_events`**

  | column | type | notes |
  |---|---|---|
  | id | bigint identity PK | |
  | visitor_id | uuid not null | |
  | session_id | uuid not null | |
  | event | text | one of `pageview, section, project, chat_open, resume, contact` |
  | path | text ≤200 | |
  | label | text ≤120 | section/project/contact name |
  | referrer_host | text ≤120 | |
  | country | text ≤2 | ISO code |
  | device | text | `desktop, tablet, mobile` |
  | browser | text ≤30 | |
  | created_at | timestamptz | |

  Indexes: `(created_at desc)`, `(visitor_id, created_at)`. RLS on, with nothing granted to `anon` or `authenticated`.

- Adds the analytics columns to `chat_messages` (see above).
- **`public.analytics_summary(p_from timestamptz, p_to timestamptz, p_tz text = 'UTC') → jsonb`** returns:
  - `totals`: `unique_visitors, visits, page_views, new_visitors, returning_visitors, questions, chat_visitors, conversations, unanswered, voice_questions, project_opens, resume_downloads`;
  - `previous`: the same window length immediately before;
  - `daily[]`: `{day, visitors, visits, page_views, questions}`, bucketed by day in `p_tz`;
  - `sections[]`, `projects[]`, `referrers[]`, `countries[]`, `devices[]`, `browsers[]`, `routes[]`: `{name, count}`;
  - `top_questions[]`: grouped case- and punctuation-insensitively, with `{question, count, last_asked, answered}`;
  - `unanswered_questions[]`: the latest 25.
- **`public.analytics_conversations(p_from, p_to, p_limit int = 50) → jsonb`**: one entry per conversation, with `conversation_id, visitor_id, started_at, last_at, questions, unanswered, used_voice, first_question` (newest first; limit 1–200).
- Both functions: EXECUTE is granted only to `service_role`.

### 6.3 Applying migrations

Use either method:
- **Supabase dashboard**: SQL Editor → paste `001_init.sql` → Run, then `002_analytics.sql` → Run.
- **Management API** (needs a personal access token `sbp_…`):
  ```bash
  python3 -c 'import json,sys;print(json.dumps({"query":open(sys.argv[1]).read()}))' ai-backend/migrations/002_analytics.sql \
   | curl -s -X POST -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" -H "Content-Type: application/json" \
     --data @- https://api.supabase.com/v1/projects/$PROJECT_REF/database/query
  ```
- Changing the embedding model or its dimensions: edit `vector(768)` in both the table and the function, update `EMBEDDING_*`, then run `python -m ingest --rebuild`.

### 6.4 Supabase Auth configuration (for the dashboard)

Set this under Authentication settings, or with the Management API `PATCH /v1/projects/{ref}/config/auth`:
- `site_url` = the public site, e.g. `http://localhost:5173` locally or `https://adarsh-kauthale-portfolio.vercel.app`.
- `uri_allow_list` must include `<site>/dashboard` (currently `http://localhost:5173/dashboard` and `http://127.0.0.1:5173/dashboard`). **Add the Vercel URL when the backend goes live.**
- `disable_signup = true`: nobody can create accounts.
- `mailer_otp_exp = 900`: links expire after 15 minutes.
- One Auth user per owner email, created with `email_confirm: true`, for example:
  ```bash
  curl -X POST "$SUPABASE_URL/auth/v1/admin/users" -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" \
    -H "Content-Type: application/json" -d '{"email":"owner@example.com","email_confirm":true}'
  ```
- **Email delivery limitation**: Supabase's built-in mailer, on the free plan, only delivers to **members of the Supabase organization** and only about **2 emails per hour**. Invite each owner email to the org, or configure custom SMTP (Authentication → Emails → SMTP; e.g. Resend or Gmail). Email templates can't be changed on the free plan without custom SMTP.
- Testing without sending email: `POST /auth/v1/admin/generate_link {"type":"magiclink","email":…,"redirect_to":…}` with the service key returns an `action_link` you can open directly.

---

## 7. Prerequisites

| Requirement | Version / notes |
|---|---|
| OS | Linux or macOS (developed on Ubuntu-like Linux, 12 CPU cores, 15 GB RAM, no GPU) |
| Node.js | 20+ (22 used); npm |
| Python | 3.10+ with `venv` |
| Ollama | latest; runs as a service on `127.0.0.1:11434` |
| Ollama models | `gemma3:4b` (~3.3 GB) and `nomic-embed-text` (~0.3 GB) |
| RAM / disk | ≥ 8 GB RAM (4B model on CPU); ≥ 10 GB free disk |
| Supabase project | free tier is fine; needs the **Project URL**, the **secret key** (`sb_secret_…`, or the legacy `service_role` JWT), and optionally a **personal access token** (`sbp_…`) for the Management API |
| Google Chrome or Chromium | only for the browser tests (`/usr/bin/google-chrome`, or set `CHROME_PATH`) |
| Vercel CLI | only for deployment (`npm i -g vercel`, `vercel login`) |
| GitHub CLI (`gh`) | optional, for pushing and PRs |
| Browser for voice | Chrome, Edge or Safari (Web Speech API); voice needs HTTPS or localhost |

---

## 8. Setup from scratch

```bash
# 1. Clone
git clone https://github.com/adarshkauthale2032-create/portfolio-.git
cd portfolio-

# 2. Frontend dependencies + build
npm install
npm run build                 # writes Asset/dist/{app,dashboard}.{js,css} + chunks/

# 3. Ollama + models
curl -fsSL https://ollama.com/install.sh | sh      # or download the release archive manually
ollama pull gemma3:4b
ollama pull nomic-embed-text
curl -s http://127.0.0.1:11434/api/tags            # should list both models

# 4. Backend environment
cd ai-backend
python3 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
cp .env.example .env
#   fill in SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
#   ADMIN_EMAILS (comma-separated owner emails), PUBLIC_SITE_URL,
#   ADMIN_SESSION_SECRET (generate below)
python3 -c "import secrets; print(secrets.token_urlsafe(48))"
chmod 600 .env

# 5. Database: apply migrations/001_init.sql then 002_analytics.sql (section 6.3)
# 6. Supabase Auth: configure redirect URLs, disable sign-ups, create owner users (section 6.4)

# 7. Build the knowledge base (embeds portfolio JSON, FAQ, résumé, uploads)
.venv/bin/python -m ingest          # --dry-run to preview, --rebuild to start over
cd ..
```

---

## 9. Configuration (`ai-backend/.env`)

All settings are read by `app/config.py` (pydantic-settings). `.env.example` documents every one of them.

| Variable | Default | Purpose |
|---|---|---|
| `ENVIRONMENT` | development | `production` turns off `/api/docs` and makes cookies Secure |
| `LOG_LEVEL` | INFO | |
| `ASSISTANT_NAME` | AK Assistant | name shown in prompts and health output |
| `PORTFOLIO_OWNER_NAME` | Adarsh | used in prompts, the classifier and the not-found answer |
| `CORS_ORIGINS` | localhost:5173 variants | comma list; only needed for a cross-origin frontend |
| `TRUST_PROXY_HEADERS` | false | trust `X-Forwarded-For` and country headers; enable **only** behind your own proxy or Vercel |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | (required) | server-side only |
| `SUPABASE_TIMEOUT_SECONDS` | 8 | |
| `OLLAMA_BASE_URL` | http://127.0.0.1:11434 | |
| `OLLAMA_CHAT_MODEL` | gemma3:4b | `gemma3:1b` gives faster but weaker answers |
| `OLLAMA_CONNECT_TIMEOUT_SECONDS` / `OLLAMA_READ_TIMEOUT_SECONDS` | 5 / 120 | |
| `OLLAMA_KEEP_ALIVE` | 30m | keeps the model loaded in RAM |
| `LLM_TEMPERATURE` / `LLM_NUM_CTX` / `LLM_MAX_TOKENS` | 0.3 / 4096 / 700 | |
| `EMBEDDING_PROVIDER` / `EMBEDDING_MODEL` / `EMBEDDING_DIMENSIONS` | ollama / nomic-embed-text / 768 | must match the DB column |
| `RAG_TOP_K` / `RAG_SIMILARITY_THRESHOLD` / `RAG_MAX_CONTEXT_CHARS` | 5 / 0.45 / 6000 | |
| `CONTEXT_WINDOW_TURNS` / `MAX_MESSAGE_CHARS` | 6 / 1000 | |
| `CONVERSATION_CACHE_SIZE` / `CONVERSATION_CACHE_TTL_SECONDS` | 500 / 7200 | |
| `RATE_LIMIT_PER_MINUTE` / `RATE_LIMIT_PER_DAY` / `MAX_CONCURRENT_STREAMS_PER_CLIENT` | 12 / 300 / 2 | chat limits per client |
| `ADMIN_EMAILS` | (empty = dashboard off) | allowed dashboard emails, comma separated |
| `ADMIN_SESSION_SECRET` | (required, ≥ 32 chars) | HMAC key for the `ak_admin` cookie |
| `ADMIN_SESSION_TTL_SECONDS` | 7200 | |
| `ADMIN_MAX_FILE_MB` | 25 | upload limit per file |
| `PUBLIC_SITE_URL` | http://localhost:5173 | magic links return to `<this>/dashboard` |
| `ANALYTICS_ENABLED` | true | |
| `TRACK_RATE_LIMIT_PER_MINUTE` | 60 | `/api/track` flood limit (extra events are dropped silently) |

Frontend build-time variable: `CHAT_API_BASE` (default empty, meaning same origin). For example: `CHAT_API_BASE=https://api.example.com npm run build`.

Static server variables (`live_preview.js`): `PORT` (or first argument, default 5173) and `AI_BACKEND_URL` (default `http://127.0.0.1:8010`).

---

## 10. Running locally

**Everything in one command** (backend on 8010 plus site on 5173):
```bash
./scripts/dev-ai.sh            # AI_PORT / SITE_PORT env vars override the ports
```

**Or separately:**
```bash
# terminal 1: backend
cd ai-backend && .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8010 --reload
# terminal 2: site (rebuild after frontend changes)
npm run build && npm start     # = node live_preview.js → http://localhost:5173
```

URLs:
- Portfolio and chatbot: http://localhost:5173
- Dashboard: http://localhost:5173/dashboard. `/feed-data` redirects to `/dashboard#knowledge`.
- API docs (development only): http://127.0.0.1:8010/api/docs
- Health: `curl http://localhost:5173/api/health`. Expect `"status":"ok"`, `llm.ok`, `database.ok` and `knowledge_base.documents > 0`.

**Port note:** the backend uses **8010** because port 8000 on the development machine is taken by an unrelated Symfony app. The Docker setup still exposes 8000 inside its own network.

`live_preview.js` refuses to serve `ai-backend/`, `node_modules/` and dot-files, so `.env` can never be fetched through it.

---

## 11. API reference

All errors have the shape `{"error": {"code", "message"}}`, and the message is safe to show to visitors. Status codes: 401 (admin session missing or invalid), 403 (`not_registered`), 422 (invalid input), 429 (rate limited, with `Retry-After`), 502/503 (Supabase, Ollama or email unavailable), 504 (model timeout).

### Public
| Method & path | Body / params | Response |
|---|---|---|
| `POST /api/chat/stream` | `{conversation_id: uuid, message: str, regenerate?: bool, input_mode?: "text"\|"voice", visitor_id?: uuid, session_id?: uuid}` | `text/event-stream`: `meta`, `token`*, `done` or `error` |
| `POST /api/chat` | same | `{conversation_id, question, answer, source}` (non-streaming) |
| `GET /api/health` | – | `{status: ok\|degraded\|unavailable, assistant, llm{ok, chat_model_ready, embedding_model_ready}, database{ok}, knowledge_base{documents, embedding_model_match}}`, cached for 10 s |
| `POST /api/track` | `{visitor_id, session_id, event, path?, label?, referrer?}` | `204` (always, unless the input is invalid → 422) |

### Owner (`/api/admin`)
Non-GET calls need the header `X-Admin-Request: 1`. Everything except the sign-in endpoints needs the `ak_admin` cookie.

| Method & path | Purpose |
|---|---|
| `POST /magic-link` `{email}` | Send a sign-in link (403 `not_registered` if not allowed; 429 if throttled) |
| `POST /session` `{access_token}` | Exchange the Supabase token from the link for the session cookie |
| `GET /session` | `{authenticated, email}` or `{authenticated:false, configured}` |
| `POST /logout` | Revoke the session |
| `GET /analytics?days=1..365&tz=Area/City` | `analytics_summary()` for whole days in that time zone (+ `from, to, tz, days`) |
| `GET /conversations?days&tz&limit` | `analytics_conversations()` |
| `GET /conversations/{id}` | All messages of one conversation |
| `GET /documents` | Uploaded files, chunk count, embedding-model readiness, ingest job status |
| `POST /documents` (multipart `files[]`, `paths[]`) | Upload files or folders (≤200 files, `ADMIN_MAX_FILE_MB` each; `.pdf` must start with `%PDF`); starts ingestion |
| `DELETE /documents?path=` | Delete an upload and re-ingest |
| `POST /ingest` | Re-train (run ingestion now) |

---

## 12. Frontend details

- **Build**: `npm run build` runs esbuild with two entries, minified, with source maps, ESM output and code splitting into `Asset/dist/chunks/`. `Asset/dist` **is committed** and is also rebuilt on Vercel.
- **Portfolio content** comes from `src/data/*.json`. Edit those files to change the site, then re-run `python -m ingest` so the assistant learns the changes too.
- **Chat preferences** are in `localStorage["ak-chat-prefs-v2"]`: `speakReplies`, `autoSend` (default true), and more.
- **localStorage keys**:
  - `ak-vid` (visitor ID), `ak-sid` (visit ID);
  - `ak-no-track` (owner opt-out);
  - `portfolio-motion` (animations on or off).
- **Animations**: `src/swarm.js` draws coloured cursors that appear to build each element. The chat window opens with the same effect (`chatBuild.js`) and sits above everything else (`--chat-z:1000`). Any key press or click skips the animation, and reduced-motion preferences are respected.
- **Accessibility**:
  - the chat is a dialog with focus management;
  - the mascot has `role="img"` with a state label;
  - the dashboard charts have hover/tap tooltips and a **Table** view, and colours pass colour-blind checks;
  - the pages respond at 320 px and up.

---

## 13. Deployment

### 13.1 Static site → Vercel (current)

- Project: `adarsh-kauthale-portfolio` (team `adarshkauthale2032-gmailcoms-projects`).
- Config: `vercel.json` sets `buildCommand: npm run build`, `outputDirectory: .`, the `/feed-data` → `/dashboard#knowledge` redirect, and an `X-Robots-Tag: noindex` header for `/dashboard`.
- `.vercelignore` **must** keep `ai-backend/` (secrets, uploads), `tests/`, `.env*`, `node_modules`, `Prompt.md` and `live_preview.js` out of the upload.
- Deploy from the repository root:
  ```bash
  vercel link --project adarsh-kauthale-portfolio --yes   # once
  vercel deploy --prod --yes
  ```
- The project had been **paused**; it was resumed with `POST /v1/projects/<id>/unpause`.
- Optional: `vercel git connect` to deploy on every push to `main`.

### 13.2 Backend → Render (current)

- Free web service, region **Frankfurt**. Do not use Singapore: Google rejects Gemini calls from there with "User location is not supported".
- Root directory `ai-backend`; build `pip install -r requirements.txt`; start `uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 1`; health check `/api/health`; `PYTHON_VERSION=3.12.8`.
- Created and managed through the Render REST API (`https://api.render.com/v1`, bearer API key). Because the repo is linked by public URL, **pushes do not auto-deploy**. Trigger one with `POST /v1/services/<id>/deploys {"commitId": "<sha>"}` or from the Render dashboard.
- Production env vars (set on Render, never in git):
  - `ENVIRONMENT=production`, `TRUST_PROXY_HEADERS=true`;
  - `CORS_ORIGINS` and `PUBLIC_SITE_URL` = `https://adarsh-kauthale-portfolio.vercel.app`;
  - `LLM_PROVIDER=gemini`, `EMBEDDING_PROVIDER=gemini`, `EMBEDDING_MODEL=gemini-embedding-001`;
  - `GEMINI_API_KEY`, `GEMINI_CHAT_MODEL=gemini-3.5-flash-lite`, `LLM_TEMPERATURE=0`;
  - `UPLOAD_STORAGE=supabase`, `UPLOAD_BUCKET=knowledge-uploads`, `INGEST_ON_STARTUP=true`;
  - `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_EMAILS`, `ADMIN_SESSION_SECRET` (its own random value).
- Render's disk is wiped on every restart. So dashboard uploads are mirrored to the private Supabase Storage bucket and copied back before each ingest. `INGEST_ON_STARTUP` re-runs the incremental ingest on boot, which only embeds chunks that changed.
- Gemini notes:
  - `gemini-2.5-flash` is not available to new API keys.
  - Gemini 3+ models need `thinkingLevel` (`GEMINI_THINKING_LEVEL`, default `low`), not `thinkingBudget`.
  - 429/503 "high demand" responses are retried twice before the visitor sees a "busy" message.
- Keep-awake (optional): an external cron (e.g. cron-job.org) calling `https://adarsh-portfolio-api-eu.onrender.com/api/health` every 10 minutes avoids the cold start.
- Alternative: `deploy/vps/` has a systemd + Caddy setup for any small Linux VPS.

Scaling note: the rate limiter, conversation cache, admin-session revocation list and ingest job state are **in-memory, per process**. Run one API instance, or move them to Redis.

---

## 14. Testing

```bash
# Backend: unit tests (mocks for Ollama/Supabase); ~98 pass, 2 integration tests skipped
cd ai-backend && .venv/bin/python -m pytest -q
# Backend: integration against the real Supabase in .env (chat row round trip; checks anon can't read history)
RUN_INTEGRATION=1 .venv/bin/python -m pytest -m integration

# Frontend: unit tests (voice machine, speech, SSE parser, markdown, analytics, dashboard helpers)
npm test                       # ~46 tests

# Browser end-to-end (builds first; uses local Chrome + mock backends; no Ollama/Supabase needed)
npm run test:e2e               # ~15 tests: chat on 4 viewports, voice flow, build animation,
                               # z-order, dashboard sign-in/charts/tabs, tracking + opt-out
SCREENSHOTS=/some/dir npm run test:e2e   # also saves dashboard screenshots
```

What the backend tests cover:
- classifier routing;
- the chat pipeline, including not-found, interruption and persistence;
- the API (SSE, validation, rate limits, health);
- RAG and Ollama clients and incremental ingestion;
- the long-PDF regression (no NLTK);
- the dashboard: allow-list, `not_registered`, cookie flags, CSRF, token reuse, upload validation, path traversal;
- analytics: anonymous fields only, bot filtering, trusted country header, flood limiting, chat metadata.

---

## 15. Security model (summary)

- Secrets live only in `ai-backend/.env` (mode 600, git-ignored, excluded from Vercel).
- Supabase:
  - RLS is on for every table, and `anon` and `authenticated` have no grants;
  - RPC functions are executable only by `service_role`;
  - the backend's new `sb_secret_` keys are sent only as the `apikey` header.
- Requests: pydantic `extra="forbid"` stops clients from setting database fields, input is normalised, and messages are length-limited.
- Abuse: per-client rate limits using salted IP hashes held in memory, so IPs are never stored, plus limits on concurrent streams and on tracking floods.
- Dashboard:
  - email allow-list; Supabase sign-ups are disabled;
  - magic links are one-time, expire after 15 minutes, and the Supabase session is revoked after the exchange;
  - the session cookie is HMAC-signed, HttpOnly, SameSite=Strict and scoped to `/api/admin`;
  - a CSRF header is required, and magic-link requests are throttled.
- Uploads:
  - only these extensions are allowed, and PDFs must start with the `%PDF` magic bytes;
  - paths are sanitised (no `..`, no hidden folders) and sizes are capped;
  - files are stored outside the web root.
- Errors and the frontend:
  - visitors only ever see safe messages, and stack traces stay in the logs;
  - the LLM's markdown is rendered safely, with no raw HTML.
- Privacy: no names, emails or IP addresses of visitors are stored. Global Privacy Control and Do Not Track are honoured.

---

## 16. Troubleshooting & gotchas

| Symptom | Cause / fix |
|---|---|
| Chat says "I can't reach the assistant server" | Backend not running, or the static server proxies to the wrong port. Start uvicorn on 8010 (`AI_BACKEND_URL`) |
| Chat status "Offline" on Vercel | Expected until the backend is hosted (13.2) |
| Health `llm.ok:false` | `systemctl status ollama`; `ollama list` must show both models |
| First answer is slow (~4 s before the first word) | CPU prompt processing. Use a GPU or `OLLAMA_CHAT_MODEL=gemma3:1b`. Keep `OLLAMA_KEEP_ALIVE` high |
| Portfolio questions get "couldn't find" | Knowledge base empty or stale: run `python -m ingest` (check `/api/health` → `knowledge_base.documents`) |
| `embedding_model_match:false` | Rows were embedded with a different model: `python -m ingest --rebuild` |
| Upload or ingest crashed on long PDFs with an NLTK permission error | Fixed: the pipeline uses a regex sentence splitter. If NLTK is ever re-enabled, fix permissions on LlamaIndex's `nltk_cache` (`chmod -R go-w`) |
| `CORS_ORIGINS` parse error | It must be a comma list; config uses `NoDecode` so plain strings work |
| Magic link never arrives | Built-in Supabase mail only reaches org members, about 2 per hour. Invite the email or set up SMTP. Check spam |
| "This email is not registered…" | The email isn't in `ADMIN_EMAILS` (backend `.env`). Add it, restart the API, and create its Supabase Auth user |
| Magic link opens but shows "expired or already used" | Links are one-time and expire after 15 minutes. Request a new one. The redirect URL must be in Supabase's allow list |
| Dashboard counts look low | Your own browser is excluded (`ak-no-track`); ad blockers and privacy signals also block tracking |
| Countries all "Unknown" | Only filled behind Vercel or Cloudflare with `TRUST_PROXY_HEADERS=true` |
| Voice input does nothing | Needs Chrome, Edge or Safari, mic permission, and HTTPS or localhost |

---

## 17. Conventions for contributors (human or AI)

- Keep all database access in `app/db/supabase.py`, and all secrets server-side.
- New settings go in `app/config.py` **and** `.env.example`, with a comment.
- New tables: write a new numbered, idempotent migration (`003_….sql`) with RLS enabled and revokes for `anon` and `authenticated`. Never edit an applied migration's meaning.
- Errors: raise an `AppError` subclass with a visitor-safe `public_message`.
- Frontend logic that can be pure (state machines, parsers, formatting) lives in `.mjs` modules with `node:test` coverage.
- After frontend changes, run `npm run build`. `Asset/dist` is committed.
- Run all three test suites before committing.
- Commit messages describe the change and why. This repository does not use AI or tool attribution lines in commits or PRs.
- Never commit `ai-backend/.env`, `.env*`, `.vercel/` or `ai-backend/knowledge/uploads/*`.

---

## 18. Roadmap / open items

1. Host the backend and Ollama (13.2), add the `/api` rewrite on Vercel, and add the Vercel `/dashboard` URL to Supabase.
2. Configure custom SMTP in Supabase so every owner email reliably receives magic links.
3. Connect the Vercel project to GitHub for automatic deploys from `main`.
4. Move the in-memory state (rate limits, caches, ingest status) to Redis if more than one API instance is needed.
5. Optional: a "leave your name/email" form in the chat to capture recruiter leads (stored with consent in a new table).
6. Optional: data retention job (e.g. delete `site_events` older than 13 months).
