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
- `src/chat/` — AI assistant widget: floating launcher, lazy-loaded chat window, voice (Web Speech API) and the mouse mascot
- `ai-backend/` — FastAPI + LlamaIndex + Ollama + Supabase pgvector backend for the assistant, see [ai-backend/README.md](ai-backend/README.md)
- `live_preview.js` — zero-dependency local static server
