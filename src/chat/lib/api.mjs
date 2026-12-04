// Browser client for the FastAPI backend. Only the public API base URL is known here:
// no model names, Ollama endpoints or Supabase keys ever reach the browser.

/* global CHAT_API_BASE */
export const API_BASE = (typeof CHAT_API_BASE !== 'undefined' ? CHAT_API_BASE : '').replace(/\/$/, '');

/** Incremental Server-Sent Events parser. feed() returns the complete events seen so far. */
export function createSSEParser() {
  let buffer = '';
  return {
    feed(chunk) {
      buffer += chunk.replace(/\r\n?/g, '\n');
      const events = [];
      let index;
      while ((index = buffer.indexOf('\n\n')) !== -1) {
        const raw = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        let event = 'message';
        const data = [];
        for (const line of raw.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
        }
        if (!data.length) continue;
        try { events.push({ event, data: JSON.parse(data.join('\n')) }); } catch { /* ignore malformed */ }
      }
      return events;
    },
  };
}

export class ChatError extends Error {
  constructor(code, message, retryAfter) { super(message); this.code = code; this.retryAfter = retryAfter; }
}

const FRIENDLY = {
  network: 'I can’t reach the assistant server right now. Check your connection and try again.',
  timeout: 'The answer is taking too long. Please try again.',
};

/**
 * POST /api/chat/stream and call onEvent({event, data}) for meta/token/done/error.
 * Abort with `signal` to stop generating.
 */
export async function streamChat({ conversationId, message, regenerate = false, identity = {}, inputMode = 'text', signal, onEvent, fetchImpl = globalThis.fetch, idleTimeoutMs = 150000 }) {
  let response;
  try {
    response = await fetchImpl(`${API_BASE}/api/chat/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ conversation_id: conversationId, message, regenerate, input_mode: inputMode === 'voice' ? 'voice' : 'text', ...identity }),
      signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ChatError('network', FRIENDLY.network);
  }
  if (!response.ok) {
    let body = null;
    try { body = await response.json(); } catch {}
    const retry = Number(response.headers.get?.('Retry-After')) || undefined;
    throw new ChatError(body?.error?.code || `http_${response.status}`, body?.error?.message || FRIENDLY.network, retry);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parser = createSSEParser();
  let timer;
  const idle = () => new Promise((_, reject) => { timer = setTimeout(() => reject(new ChatError('timeout', FRIENDLY.timeout)), idleTimeoutMs); });
  try {
    for (;;) {
      const { value, done } = await Promise.race([reader.read(), idle()]);
      clearTimeout(timer);
      if (done) break;
      for (const ev of parser.feed(decoder.decode(value, { stream: true }))) onEvent(ev);
    }
  } catch (err) {
    clearTimeout(timer);
    try { await reader.cancel(); } catch {}
    throw err;
  }
}

export async function fetchHealth({ fetchImpl = globalThis.fetch, signal } = {}) {
  try {
    const res = await fetchImpl(`${API_BASE}/api/health`, { signal });
    if (!res.ok) return { status: 'unavailable' };
    return await res.json();
  } catch {
    return { status: 'unavailable' };
  }
}

export function newConversationId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const b = globalThis.crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
