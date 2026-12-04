// Minimal static server for local preview: node live_preview.js [port]
// Requests to /api/* are proxied to the AI backend (AI_BACKEND_URL, default http://127.0.0.1:8010),
// so the browser talks to one origin and no backend URL or secret is baked into the site.
const http = require('http');
const fs = require('fs');
const path = require('path');

const root = __dirname;
const port = Number(process.argv[2] || process.env.PORT || 5173);
const backend = new URL(process.env.AI_BACKEND_URL || 'http://127.0.0.1:8010');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.map': 'application/json', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.pdf': 'application/pdf', '.ico': 'image/x-icon' };

function proxy(req, res) {
  const upstream = http.request({
    hostname: backend.hostname, port: backend.port || 80, path: req.url, method: req.method,
    headers: { ...req.headers, host: backend.host, 'x-forwarded-for': req.socket.remoteAddress || '' },
  }, up => {
    res.writeHead(up.statusCode, up.headers);
    up.pipe(res);
  });
  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { code: 'backend_unreachable', message: 'The AI assistant backend is not running.' } }));
  });
  // Stop generating: when the browser aborts, abort upstream too so the backend sees the disconnect.
  res.on('close', () => { if (!res.writableEnded) upstream.destroy(); });
  req.pipe(upstream);
}

http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) return proxy(req, res);
  // The upload page moved into the owner dashboard.
  if (/^\/feed-data\/?(\?|$)/.test(req.url)) { res.writeHead(301, { Location: '/dashboard#knowledge' }); return res.end(); }
  const url = decodeURIComponent(req.url.split('?')[0]);
  let file = path.normalize(path.join(root, url));
  if (!file.startsWith(root)) { res.writeHead(403); return res.end('Forbidden'); }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  // Never serve server-side files (backend code, .env, uploaded documents) from the static server.
  const rel = path.relative(root, file).split(path.sep);
  if (rel[0] === 'ai-backend' || rel[0] === 'node_modules' || rel.some(p => p.startsWith('.'))) { res.writeHead(404); return res.end('Not found'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}).listen(port, () => console.log(`ADARSH portfolio running at http://localhost:${port} (API -> ${backend.origin})`));
