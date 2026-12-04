// Privacy-friendly visitor analytics for the owner dashboard.
// - A random visitor ID (localStorage) and a visit/session ID that rolls over after 30 minutes idle.
// - No cookies, no IP address, no fingerprinting. The server stores only anonymous fields.
// - Not tracked: Global Privacy Control / Do Not Track, automated browsers, and the owner's own
//   browser after signing in to /dashboard (localStorage "ak-no-track").
import { API_BASE } from './chat/lib/api.mjs';

const VISITOR_KEY = 'ak-vid';
const SESSION_KEY = 'ak-sid';
export const OPT_OUT_KEY = 'ak-no-track';
export const SESSION_IDLE_MS = 30 * 60 * 1000;

const uuid = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
  const r = (Math.random() * 16) | 0;
  return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
}));

function safeStorage(win) {
  try { const s = win.localStorage; s.setItem('ak-test', '1'); s.removeItem('ak-test'); return s; } catch { return null; }
}

export function trackingAllowed(win = globalThis.window) {
  if (!win) return false;
  const nav = win.navigator || {};
  if (nav.webdriver) return false;
  if (nav.globalPrivacyControl === true || nav.doNotTrack === '1' || win.doNotTrack === '1') return false;
  try { if (win.localStorage?.getItem(OPT_OUT_KEY) === '1') return false; } catch {}
  return true;
}

/** Stable anonymous visitor ID; a fresh session ID after SESSION_IDLE_MS without activity. */
export function getIds(win = globalThis.window, now = Date.now()) {
  const store = win && safeStorage(win);
  if (!store) return { visitorId: uuid(), sessionId: uuid(), newSession: true };
  let visitorId = store.getItem(VISITOR_KEY);
  if (!/^[0-9a-f-]{36}$/i.test(visitorId || '')) { visitorId = uuid(); store.setItem(VISITOR_KEY, visitorId); }
  let session = null;
  try { session = JSON.parse(store.getItem(SESSION_KEY) || 'null'); } catch {}
  const newSession = !session || !/^[0-9a-f-]{36}$/i.test(session.id || '') || now - (session.last || 0) > SESSION_IDLE_MS;
  const id = newSession ? uuid() : session.id;
  store.setItem(SESSION_KEY, JSON.stringify({ id, last: now }));
  return { visitorId, sessionId: id, newSession };
}

/** IDs for the chat request (null when the visitor opted out). */
export function chatIdentity(win = globalThis.window) {
  if (!trackingAllowed(win)) return {};
  const { visitorId, sessionId } = getIds(win);
  return { visitor_id: visitorId, session_id: sessionId };
}

export function track(event, label, { win = globalThis.window } = {}) {
  if (!trackingAllowed(win)) return false;
  const { visitorId, sessionId } = getIds(win);
  const body = JSON.stringify({
    visitor_id: visitorId, session_id: sessionId, event,
    path: (win.location?.pathname || '/').slice(0, 200),
    ...(label ? { label: String(label).slice(0, 120) } : {}),
    ...(event === 'pageview' && win.document?.referrer ? { referrer: win.document.referrer.slice(0, 500) } : {}),
  });
  const url = `${API_BASE}/api/track`;
  try {
    if (win.navigator?.sendBeacon && win.navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }))) return true;
  } catch {}
  try { win.fetch?.(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {}); } catch {}
  return true;
}

const SECTION_NAMES = { home: 'Home', portfolio: 'Work', awards: 'Awards', about: 'About', experience: 'Experience', contact: 'Contact' };

/** Page view + which sections were really seen + resume/contact clicks. Returns a cleanup function. */
export function startPageTracking(win = globalThis.window) {
  if (!trackingAllowed(win)) return () => {};
  track('pageview', undefined, { win });
  const seen = new Set();
  let observer = null;
  if (win.IntersectionObserver) {
    observer = new win.IntersectionObserver(entries => {
      for (const e of entries) {
        const id = e.target.id;
        if (e.isIntersecting && !seen.has(id)) { seen.add(id); track('section', SECTION_NAMES[id] || id, { win }); observer.unobserve(e.target); }
      }
    }, { threshold: 0.35 });
    // Sections mount with the app; observe after the first paint.
    win.setTimeout(() => win.document.querySelectorAll('section[id]').forEach(s => observer.observe(s)), 800);
  }
  const onClick = e => {
    const a = e.target.closest?.('a[href]');
    if (!a) return;
    const href = a.getAttribute('href') || '';
    if (/\.pdf($|\?)/i.test(href)) track('resume', a.textContent.trim().slice(0, 60) || 'Resume', { win });
    else if (/^mailto:/i.test(href)) track('contact', 'Email', { win });
    else if (/^tel:/i.test(href)) track('contact', 'Phone', { win });
    else if (/linkedin\.com/i.test(href)) track('contact', 'LinkedIn', { win });
    else if (/github\.com/i.test(href)) track('contact', 'GitHub', { win });
    else if (/wa\.me|whatsapp/i.test(href)) track('contact', 'WhatsApp', { win });
    else if (/instagram\.com/i.test(href)) track('contact', 'Instagram', { win });
  };
  win.document.addEventListener('click', onClick, true);
  return () => { observer?.disconnect(); win.document.removeEventListener('click', onClick, true); };
}
