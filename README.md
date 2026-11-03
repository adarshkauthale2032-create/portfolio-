# RENANDO — Cinematic Editor & VFX Portfolio

One-page dark film portfolio (React 19 + Framer Motion, bundled with esbuild into a static site), with a "live build" intro: a swarm of 3D cursors blueprints and builds each section as it scrolls into view.

## Run locally

```bash
npm install
npm run build   # src/ -> Asset/dist/app.js + Asset/dist/app.css
npm start       # http://localhost:5173
```

`index.html` + `Asset/` is the complete static site and can be hosted anywhere.

## Structure

- `src/app.jsx` — all sections and Framer Motion animation
- `src/swarm.js` — the 3D cursor build swarm (canvas)
- `src/styles.css` — styles
- `src/data/` — projects and brand logos
- `live_preview.js` — zero-dependency local static server
