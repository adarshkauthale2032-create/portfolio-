# ADARSH — Software Developer Portfolio

One-page dark cinematic portfolio for a software developer (React 19 + Framer Motion, bundled with esbuild into a static site), with a "live build" intro: a swarm of 3D cursors blueprints and builds each section as it scrolls into view.

## Run locally

```bash
npm install
npm run build   # src/ -> Asset/dist/app.js + Asset/dist/app.css
npm start       # http://localhost:5173  (/api is proxied to the AI backend on :8010)
```

AI assistant (needs Ollama and the backend's `.env`): `scripts/dev-ai.sh`. Tests: `npm test`, `npm run test:e2e`, and `pytest` in `ai-backend/`.

`index.html` + `Asset/` is the complete static site and can be hosted anywhere.

## Structure

- `src/app.jsx` — all sections and Framer Motion animation
- `src/swarm.js` — the 3D cursor build swarm (canvas)
- `src/styles.css` — styles
- `src/data/` — profile (experience, awards, skills, contact), projects, tech-stack logos and certificates
- `src/chat/` — AI assistant widget: floating launcher, lazy-loaded chat window, voice (Web Speech API) and the robot mascot
- `src/dashboard/` + `dashboard/index.html` — private owner dashboard (analytics, chatbot conversations, knowledge-base uploads)
- `ai-backend/` — FastAPI + LlamaIndex backend for the assistant (Gemini in production, Ollama locally; Supabase pgvector), see [ai-backend/README.md](ai-backend/README.md)
- `vercel.json` — Vercel build, redirects and the `/api` rewrite to the backend
- `deploy/vps/` — alternative self-hosted setup (systemd + Caddy) for any small Linux VPS
- `live_preview.js` — zero-dependency local static server

## Live deployment

| What | Where | URL |
|---|---|---|
| Portfolio website + `/dashboard` (static files) | **Vercel**, project `adarsh-kauthale-portfolio` | https://adarsh-kauthale-portfolio.vercel.app |
| AI backend (FastAPI): chat, analytics, dashboard API | **Render**, free web service `adarsh-portfolio-api-eu`, Frankfurt | https://adarsh-portfolio-api-eu.onrender.com |
| AI model: answers + embeddings | **Google Gemini API** | `gemini-3.5-flash-lite` (temperature 0), `gemini-embedding-001` (768-dim) |
| Database, vector search, dashboard sign-in, uploaded files | **Supabase**: Postgres + pgvector, Auth (magic link), Storage bucket `knowledge-uploads` | project `bpzohcygpayogbazxvxo` |
| Source code | **GitHub** `adarshkauthale2032-create/portfolio-` | Render builds from branch `feature/gemini-provider` |

### How a chat message travels

```
Visitor's browser ──► Vercel (adarsh-kauthale-portfolio.vercel.app)
   │  index.html, JS, CSS, images are served directly by Vercel
   │
   └─ POST /api/chat/stream ──► Vercel rewrite (vercel.json) ──► Render: FastAPI
                                                                   │ 1. classify question (greeting / about the bot / portfolio / off-topic)
                                                                   │ 2. embed question ──► Gemini embeddings
                                                                   │ 3. find similar chunks ──► Supabase pgvector
                                                                   │ 4. write answer ──► Gemini chat (streams back)
                                                                   │ 5. save the exchange ──► Supabase chat_messages
   ◄──────────── answer streams back word by word (Server-Sent Events) ◄┘
```

The site calls `/api/...` on its own domain (the build leaves `CHAT_API_BASE` empty), and Vercel forwards it to Render. So the browser never talks to Render directly: there is no CORS problem, the dashboard's sign-in cookie stays first-party, and no key is ever in the browser. Only the Render server holds the Gemini and Supabase keys.

### What you need (accounts and keys)

| Account | Used for | Where the secret lives |
|---|---|---|
| Vercel | Hosting the static site | Vercel CLI login on the deploying machine |
| Render | Hosting the backend | Render API key (only needed to manage it from the CLI/API) |
| Google AI Studio | `GEMINI_API_KEY` | Render environment variables (and local `ai-backend/.env`) |
| Supabase | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (secret key), Auth redirect URLs | Render environment variables (and local `ai-backend/.env`) |
| GitHub | Code that Render builds | Public repo |

Never commit `ai-backend/.env`, `.env*`, `API.txt` or `ai-backend/knowledge/uploads/`.

### Render settings

- Root directory `ai-backend`, build `pip install -r requirements.txt`, start `uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 1`, health check `/api/health`.
- Keep the region in the EU or US: Google blocks Gemini from Render's Singapore region ("User location is not supported").
- Production environment variables:
  - `ENVIRONMENT=production`, `TRUST_PROXY_HEADERS=true`, `PYTHON_VERSION=3.12.8`;
  - `CORS_ORIGINS` and `PUBLIC_SITE_URL` = `https://adarsh-kauthale-portfolio.vercel.app`;
  - `LLM_PROVIDER=gemini`, `EMBEDDING_PROVIDER=gemini`, `EMBEDDING_MODEL=gemini-embedding-001`;
  - `GEMINI_API_KEY`, `GEMINI_CHAT_MODEL=gemini-3.5-flash-lite`, `GEMINI_THINKING_LEVEL=minimal`, `LLM_TEMPERATURE=0`;
  - `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`;
  - `ADMIN_EMAILS`, `ADMIN_SESSION_SECRET`;
  - `UPLOAD_STORAGE=supabase`, `UPLOAD_BUCKET=knowledge-uploads`, `INGEST_ON_STARTUP=true`.
- Free-plan behaviour: the service sleeps after 15 minutes without traffic, so the first message after that takes about a minute. An external cron (e.g. cron-job.org) opening `/api/health` every 10 minutes keeps it awake. The disk is wiped on restart, which is why uploads are kept in Supabase Storage and the knowledge base is refreshed on startup (only changed chunks are re-embedded).
- The repo is linked by public URL, so a push does **not** deploy by itself. Use **Manual Deploy** in the Render dashboard, call `POST https://api.render.com/v1/services/<service-id>/deploys`, or connect the GitHub account in Render to enable auto-deploy.

### Deploying changes

- **Frontend** (anything in `src/`, `index.html`, `vercel.json`): `npm run build`, then `vercel deploy --prod --yes` from the repository root. `.vercelignore` keeps `ai-backend/`, tests and env files out of the upload.
- **Backend** (anything in `ai-backend/`): push to GitHub, then trigger a Render deploy (see above). Check `https://adarsh-kauthale-portfolio.vercel.app/api/health` afterwards: it should say `"status":"ok"`.
- **Knowledge base**: upload documents in `/dashboard` → Knowledge base. They go to Supabase Storage and are embedded with Gemini straight away.
- **Supabase Auth**: the dashboard's magic link only works for addresses in `ADMIN_EMAILS`, and `https://adarsh-kauthale-portfolio.vercel.app/dashboard` must stay in Auth → URL Configuration → Redirect URLs.

One database means one embedding model: don't run ingestion with local Ollama embeddings against the production Supabase project, or search stops matching.

Full details (architecture, database, API, troubleshooting): [PROJECT_GUIDE.md](PROJECT_GUIDE.md).

