// Speech-to-text. Browser Web Speech API adapter behind a small interface so a server-side
// STT provider (e.g. Whisper) can replace it later without touching the UI:
//   const stt = createSpeechInput(); stt.start({ onInterim, onFinal, onEnd, onError }); stt.stop(); stt.abort();

export function isSpeechInputSupported(win = globalThis.window) {
  return !!(win && (win.SpeechRecognition || win.webkitSpeechRecognition));
}

export function mapRecognitionError(error) {
  switch (error) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'permission-denied';
    case 'audio-capture':
      return 'no-microphone';
    case 'network':
      return 'network';
    case 'no-speech':
      return 'no-speech';
    case 'aborted':
      return null; // we aborted on purpose
    default:
      return 'recognition';
  }
}

export function mapPermissionError(err) {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'permission-denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'no-microphone';
  return 'recognition';
}

export function createSpeechInput({ win = globalThis.window, lang } = {}) {
  let recognition = null;
  let finalText = '';
  let errored = false;

  async function ensurePermission() {
    // Triggers the browser's permission prompt with a clear error if denied or no device exists.
    const media = win.navigator?.mediaDevices;
    if (!media?.getUserMedia) return;
    const stream = await media.getUserMedia({ audio: true });
    stream.getTracks().forEach(t => t.stop());
  }

  return {
    supported: isSpeechInputSupported(win),
    async start({ onInterim, onFinal, onEnd, onError } = {}) {
      if (!isSpeechInputSupported(win)) { onError?.('unsupported'); return false; }
      try { await ensurePermission(); } catch (err) { onError?.(mapPermissionError(err)); return false; }
      const Recognition = win.SpeechRecognition || win.webkitSpeechRecognition;
      recognition = new Recognition();
      recognition.lang = lang || win.navigator?.language || 'en-US';
      recognition.interimResults = true;
      recognition.continuous = false;
      recognition.maxAlternatives = 1;
      finalText = '';
      errored = false;
      recognition.onresult = e => {
        let interim = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript;
        }
        onInterim?.((finalText + interim).trim());
      };
      recognition.onerror = e => {
        const code = mapRecognitionError(e.error);
        if (code) { errored = true; onError?.(code); }
      };
      recognition.onend = () => {
        recognition = null;
        if (errored) return;
        const text = finalText.trim();
        if (text) onFinal?.(text);
        onEnd?.(text);
      };
      try { recognition.start(); } catch { onError?.('recognition'); return false; }
      return true;
    },
    /** Stop and keep what was heard so far. */
    stop() { try { recognition?.stop(); } catch {} },
    /** Stop and discard. */
    abort() { errored = true; try { recognition?.abort(); } catch {} recognition = null; },
    get active() { return !!recognition; },
  };
}
