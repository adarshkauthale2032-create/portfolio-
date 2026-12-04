import { build } from 'esbuild';
import { rmSync } from 'node:fs';

// The chat window is code-split (React.lazy), so the bundle is ESM with chunks.
// CHAT_API_BASE: public URL of the AI backend ('' = same origin, e.g. via a proxy/rewrite).
rmSync('Asset/dist/chunks', { recursive: true, force: true });
await build({
  entryPoints: ['src/app.jsx', 'src/dashboard/dashboard.jsx'],
  bundle: true,
  minify: true,
  sourcemap: true,
  format: 'esm',
  splitting: true,
  outdir: 'Asset/dist',
  entryNames: '[name]',
  chunkNames: 'chunks/[name]-[hash]',
  loader: { '.jsx': 'jsx' },
  jsx: 'automatic',
  target: ['es2020'],
  define: {
    'process.env.NODE_ENV': '"production"',
    CHAT_API_BASE: JSON.stringify(process.env.CHAT_API_BASE || ''),
  },
});
