// Text-to-speech. Browser speechSynthesis adapter with one active session at a time.
//   const tts = createSpeechOutput(); tts.speak(id, markdown, { onStart, onEnd, onError, onBoundary });
//   tts.pause(); tts.resume(); tts.stop();
// Swap this module for a provider-backed implementation (e.g. a /api/tts endpoint) later.

/** Strip Markdown so the voice reads prose, not symbols or code. */
export function toSpeakableText(markdown) {
  return String(markdown || '')
    .replace(/```[\s\S]*?```/g, ' (code example shown in the chat) ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/(\*\*|__|\*|_|~~)(.+?)\1/g, '$2')
    .replace(/_\[|\]_/g, '')
    .replace(/https?:\/\/\S+/g, 'the link in the chat')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Chrome cuts off long utterances, so speak sentence-sized chunks in sequence. */
export function splitForSpeech(text, max = 220) {
  const sentences = text.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) || [];
  const chunks = [];
  let current = '';
  for (const raw of sentences) {
    const s = raw.trim();
    if (!s) continue;
    if ((current + ' ' + s).trim().length > max && current) { chunks.push(current); current = s; }
    else current = (current + ' ' + s).trim();
  }
  if (current) chunks.push(current);
  return chunks.flatMap(c => (c.length <= max ? [c] : c.match(new RegExp(`.{1,${max}}(\\s|$)`, 'g')).map(x => x.trim())));
}

/**
 * Index just after the last speakable piece of streamed Markdown, never inside an unfinished
 * ``` code block. 0 = nothing ready yet.
 * - Normally cuts at complete sentences, list items or paragraphs (natural speech).
 * - With { eager: true } (the voice is idle, waiting for text) it also cuts at a clause
 *   (comma, semicolon, colon, dash) or after ~10 words, so speaking starts almost immediately.
 */
export function speakableBoundary(text, { eager = false } = {}) {
  const outsideCode = end => (text.slice(0, end).match(/```/g) || []).length % 2 === 0;
  const lastMatch = re => {
    let cut = 0;
    let m;
    while ((m = re.exec(text))) {
      const end = m.index + m[0].length;
      if (outsideCode(end)) cut = end;
    }
    return cut;
  };
  const sentence = lastMatch(/[.!?]["')\]*]*\s+|\n{2,}|\n(?=\s*(?:[-*+]|\d+\.)\s)/g);
  if (sentence || !eager) return sentence;
  const clause = lastMatch(/[,;:\u2013\u2014]\s+/g);
  if (clause >= 20) return clause;
  // No punctuation yet: after ~10 words, speak up to the last complete word.
  const words = text.trim().split(/\s+/);
  if (words.length > 10 && /\s$/.test(text) && outsideCode(text.length)) return text.length;
  if (words.length > 10) {
    const lastSpace = text.trimEnd().lastIndexOf(' ');
    if (lastSpace > 0 && outsideCode(lastSpace)) return lastSpace + 1;
  }
  return 0;
}

export function isSpeechOutputSupported(win = globalThis.window) {
  return !!(win && win.speechSynthesis && win.SpeechSynthesisUtterance);
}

export function createSpeechOutput({ win = globalThis.window } = {}) {
  const synth = win?.speechSynthesis;
  let session = 0; // increments on every speak/stop: stale callbacks are ignored
  const spoken = new Set();

  function pickVoice(lang) {
    const voices = synth?.getVoices?.() || [];
    const base = (lang || 'en').slice(0, 2);
    return voices.find(v => v.lang?.startsWith(base) && /natural|google|samantha|daniel|aria|jenny/i.test(v.name)) || voices.find(v => v.lang?.startsWith(base)) || null;
  }

  const api = {
    supported: isSpeechOutputSupported(win),
    hasSpoken: id => spoken.has(id),
    /**
     * Speak `markdown`. With { once: true } an id that was already auto-spoken is skipped,
     * so the same answer is never read twice automatically.
     */
    speak(id, markdown, { onStart, onEnd, onError, onBoundary, once = false, lang } = {}) {
      if (!api.supported) { onError?.('synthesis'); return false; }
      if (once && spoken.has(id)) return false;
      api.stop();
      const chunks = splitForSpeech(toSpeakableText(markdown));
      if (!chunks.length) { onEnd?.(); return false; }
      spoken.add(id);
      const mine = ++session;
      const voice = pickVoice(lang || win.navigator?.language);
      let index = 0;
      const next = () => {
        if (mine !== session) return;
        if (index >= chunks.length) { session++; onEnd?.(); return; }
        const u = new win.SpeechSynthesisUtterance(chunks[index++]);
        if (voice) u.voice = voice;
        u.rate = 1.02;
        u.pitch = 1.05;
        u.onstart = () => { if (mine === session && index === 1) onStart?.(); };
        u.onboundary = e => { if (mine === session) onBoundary?.(e); };
        u.onend = () => next();
        u.onerror = e => {
          if (mine !== session) return;
          if (e?.error === 'interrupted' || e?.error === 'canceled') return; // caused by our own stop()
          session++;
          onError?.('synthesis');
        };
        synth.speak(u);
      };
      next();
      return true;
    },
    /**
     * Speak an answer while it is still streaming in (like Google voice search reading results).
     * push(delta) with each new chunk of Markdown; complete sentences are queued as they arrive.
     * end() when the answer is complete; onEnd fires after the last sentence has been spoken.
     */
    stream(id, { onStart, onEnd, onError, onBoundary, lang } = {}) {
      if (!api.supported) { onError?.('synthesis'); return null; }
      api.stop();
      spoken.add(id);
      const mine = ++session;
      const voice = pickVoice(lang || win.navigator?.language);
      const queue = [];
      let buffer = '';
      let busy = false;
      let ended = false;
      let started = false;
      const pump = () => {
        if (mine !== session || busy) return;
        const text = queue.shift();
        if (text === undefined) {
          if (ended) { session++; onEnd?.(); }
          return;
        }
        busy = true;
        const u = new win.SpeechSynthesisUtterance(text);
        if (voice) u.voice = voice;
        u.rate = 1.02;
        u.pitch = 1.05;
        u.onstart = () => { if (mine === session && !started) { started = true; onStart?.(); } };
        u.onboundary = e => { if (mine === session) onBoundary?.(e); };
        u.onend = () => { busy = false; if (!queue.length && !ended) take(false); else pump(); };
        u.onerror = e => {
          busy = false;
          if (mine !== session) return;
          if (e?.error === 'interrupted' || e?.error === 'canceled') return;
          session++;
          onError?.('synthesis');
        };
        synth.speak(u);
      };
      const take = final => {
        // While the voice is idle and waiting, speak the next phrase as soon as it is usable.
        const cut = final ? buffer.length : speakableBoundary(buffer, { eager: !busy && queue.length === 0 });
        if (cut <= 0) return;
        const piece = buffer.slice(0, cut);
        buffer = buffer.slice(cut);
        splitForSpeech(toSpeakableText(piece)).forEach(chunk => queue.push(chunk));
        pump();
      };
      return {
        push(delta) { if (mine === session && delta) { buffer += delta; take(false); } },
        end() { if (mine === session) { ended = true; take(true); pump(); } },
        get active() { return mine === session; },
      };
    },
    pause() { if (synth?.speaking) synth.pause(); },
    resume() { if (synth?.paused) synth.resume(); },
    stop() {
      session++;
      try { synth?.cancel(); } catch {}
    },
  };
  return api;
}
