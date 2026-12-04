// Voice interaction state machine: IDLE -> LISTENING -> PROCESSING -> SPEAKING -> IDLE.
// Pure reducer (no browser APIs) so every transition is unit-tested.

export const VoiceState = Object.freeze({ IDLE: 'idle', LISTENING: 'listening', PROCESSING: 'processing', SPEAKING: 'speaking' });

export const initialVoiceState = { state: VoiceState.IDLE, paused: false, error: null, speakingId: null };

const ERROR_MESSAGES = {
  'permission-denied': 'Microphone access was blocked. Allow it in your browser’s site settings to talk to me.',
  'no-microphone': 'No microphone was found. Plug one in or type your question instead.',
  'unsupported': 'Voice input isn’t supported in this browser. Try Chrome, Edge or Safari, or type your question.',
  'network': 'The browser’s speech service couldn’t be reached. Check your connection or type your question.',
  'no-speech': 'I didn’t catch anything. Tap the mic and try again.',
  'recognition': 'Speech recognition stopped unexpectedly. Please try again.',
  'synthesis': 'I couldn’t read the answer aloud, but it’s shown in the chat.',
  'llm': null, // the chat shows its own error message
};

export function voiceErrorMessage(code) {
  return ERROR_MESSAGES[code] ?? ERROR_MESSAGES.recognition;
}

export function voiceReducer(current, event) {
  const s = current.state;
  switch (event.type) {
    case 'START_LISTENING':
      // Starting the mic always wins: any speech is stopped by the controller first.
      return { ...initialVoiceState, state: VoiceState.LISTENING };
    case 'STOP_LISTENING':
      return s === VoiceState.LISTENING ? { ...current, state: VoiceState.IDLE } : current;
    case 'LISTEN_RESULT':
      if (s !== VoiceState.LISTENING) return current;
      return { ...current, state: event.autoSend ? VoiceState.PROCESSING : VoiceState.IDLE, error: null };
    case 'LISTEN_EMPTY':
      return s === VoiceState.LISTENING ? { ...current, state: VoiceState.IDLE, error: 'no-speech' } : current;
    case 'LISTEN_ERROR':
      return { ...current, state: s === VoiceState.LISTENING ? VoiceState.IDLE : s, error: event.code || 'recognition' };
    case 'SEND':
      return { ...current, state: VoiceState.PROCESSING, paused: false, error: null, speakingId: null };
    case 'SPEAK_STREAM_START':
      // Reading starts while the answer is still being generated.
      if (s !== VoiceState.PROCESSING && s !== VoiceState.SPEAKING) return current;
      return { ...current, state: VoiceState.SPEAKING, paused: false, speakingId: event.id ?? current.speakingId };
    case 'RESPONSE_DONE':
      if (s !== VoiceState.PROCESSING) return current; // already SPEAKING: keep reading
      return event.speak ? { ...current, state: VoiceState.SPEAKING, paused: false, speakingId: event.id ?? null } : { ...current, state: VoiceState.IDLE };
    case 'RESPONSE_ERROR':
      return s === VoiceState.PROCESSING ? { ...current, state: VoiceState.IDLE, error: event.code || null } : current;
    case 'SPEAK':
      // Replay a message on request (play button).
      if (s === VoiceState.LISTENING || s === VoiceState.PROCESSING) return current;
      return { ...current, state: VoiceState.SPEAKING, paused: false, error: null, speakingId: event.id ?? null };
    case 'PAUSE':
      return s === VoiceState.SPEAKING ? { ...current, paused: true } : current;
    case 'RESUME':
      return s === VoiceState.SPEAKING ? { ...current, paused: false } : current;
    case 'SPEAK_END':
    case 'STOP_SPEAKING':
      return s === VoiceState.SPEAKING ? { ...current, state: VoiceState.IDLE, paused: false, speakingId: null } : current;
    case 'SPEAK_ERROR':
      return s === VoiceState.SPEAKING ? { ...current, state: VoiceState.IDLE, paused: false, speakingId: null, error: 'synthesis' } : current;
    case 'CLOSE':
    case 'RESET':
      // Closing the chat stops the mic and any speech; a pending answer keeps PROCESSING.
      return { ...initialVoiceState, state: s === VoiceState.PROCESSING ? VoiceState.PROCESSING : VoiceState.IDLE };
    case 'DISMISS_ERROR':
      return { ...current, error: null };
    default:
      return current;
  }
}

/** Mascot pose for a machine state. Never LISTENING without an active mic, never SPEAKING when paused/stopped. */
export function mascotMode({ state, paused }) {
  if (state === VoiceState.LISTENING) return 'listening';
  if (state === VoiceState.PROCESSING) return 'thinking';
  if (state === VoiceState.SPEAKING && !paused) return 'speaking';
  return 'idle';
}
