// Owner dashboard: API client and pure helpers (unit-tested in tests/chat/dashboard.test.mjs).
// The page holds no keys: sign-in is a Supabase magic link checked by the backend,
// which then sets its own HttpOnly session cookie.
import { API_BASE } from '../chat/lib/api.mjs';

export async function adminApi(path, { method = 'GET', body, fetchImpl = globalThis.fetch } = {}) {
  const res = await fetchImpl(`${API_BASE}/api/admin${path}`, {
    method, credentials: 'same-origin',
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(method !== 'GET' ? { 'X-Admin-Request': '1' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch {}
  if (!res.ok) {
    const e = new Error(data?.error?.message || (res.status === 404 || res.status === 502 ? 'The AI backend is not running.' : 'Request failed.'));
    e.status = res.status;
    throw e;
  }
  return data;
}

/** Read what Supabase put in the URL after the magic link: tokens or an error. */
export function parseAuthHash(hash) {
  const params = new URLSearchParams(String(hash || '').replace(/^#/, ''));
  if (params.get('access_token')) return { accessToken: params.get('access_token') };
  if (params.get('error') || params.get('error_description')) {
    const code = params.get('error_code') || params.get('error');
    const message = code === 'otp_expired'
      ? 'This sign-in link has expired or was already used. Request a new one below.'
      : (params.get('error_description') || 'Sign-in failed.').replace(/\+/g, ' ');
    return { error: message };
  }
  return {};
}

export const PERIODS = [
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: 365, label: '12 months' },
];

export const timeZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };

const nf = new Intl.NumberFormat('en');
export const fmt = n => (n == null ? '–' : nf.format(n));

/** Change vs the previous period of the same length: { text, dir } or null when there's no baseline. */
export function delta(current, previous) {
  if (current == null || previous == null) return null;
  if (previous === 0) return current === 0 ? { text: 'No change', dir: 'flat' } : { text: 'New', dir: 'up' };
  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct === 0) return { text: 'No change', dir: 'flat' };
  return { text: `${pct > 0 ? '+' : '−'}${Math.abs(pct)}%`, dir: pct > 0 ? 'up' : 'down' };
}

/** Clean y-axis ticks from 0 to a round maximum (integers, at least 0..1). */
export function niceTicks(max, count = 4) {
  const top = Math.max(1, max);
  const raw = top / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, Math.ceil([1, 2, 5, 10].map(m => m * mag).find(s => s >= raw)));
  const end = Math.ceil(top / step) * step;
  const ticks = [];
  for (let v = 0; v <= end; v += step) ticks.push(v);
  return ticks;
}

export const shortId = id => (id ? `#${String(id).replace(/-/g, '').slice(0, 6)}` : 'Unknown');

export const COUNTRY = code => {
  if (!code || code === '??') return 'Unknown';
  try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) || code; } catch { return code; }
};

export const ROUTE_LABEL = { portfolio_rag: 'About Adarsh', general_knowledge: 'Off-topic / general', mixed: 'Mixed', assistant: 'Small talk / about the bot', unknown: 'Unknown' };

export function dayLabel(day, opts = { month: 'short', day: 'numeric' }) {
  const [y, m, d] = String(day).split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en', opts);
}

export function relativeTime(iso, now = Date.now()) {
  const s = Math.round((now - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString('en', { month: 'short', day: 'numeric' });
}
