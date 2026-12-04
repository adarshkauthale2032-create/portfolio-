import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUp, Check, Copy, Mic, MicOff, Minus, Pause, Play, RotateCcw, Square, Trash2, Volume2, VolumeX } from 'lucide-react';
import { Mascot, BotFace } from './Mascot.jsx';
import { Markdown } from './Markdown.jsx';
import { createElementBuild } from './chatBuild.js';
import { ChatError, fetchHealth, newConversationId, streamChat } from './lib/api.mjs';
import { chatIdentity } from '../analytics.mjs';
import { copyText } from './lib/clipboard.mjs';
import { createSpeechInput } from './lib/speechInput.mjs';
import { createSpeechOutput } from './lib/speechOutput.mjs';
import { VoiceState, initialVoiceState, mascotMode, voiceErrorMessage, voiceReducer } from './lib/voiceMachine.mjs';

const WELCOME = "Hey! I'm Adarsh's chatbot. You can ask me about his experience, projects, technical skills, architecture, or anything else. You can also talk to me using your voice!";
const SUGGESTIONS = ['Tell me about yourself.', 'What technologies do you work with?', 'Explain your best project.', 'What is your experience with AI and RAG?', 'How can I contact you?'];
const SOURCE_LABELS = { portfolio_rag: 'From the portfolio', general_knowledge: '', mixed: 'From the portfolio', assistant: 'About this assistant' };
const STORE_KEY = 'ak-chat-session';
const PREFS_KEY = 'ak-chat-prefs-v2';
const MAX_INPUT = 1000;
// Parts of the window the cursors build, in order.
const BUILD_ATOMS = '.chat-avatar, .chat-identity > span, .chat-head-actions, .voice-stage, .chat-welcome .mascot, .chat-body > .chat-msg, .chat-suggestions > button, .chat-composer textarea, .chat-mic, .chat-send, .chat-composer-foot';
const motionAllowed = () => document.documentElement.dataset.motion !== 'off' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
let idCounter = 0;
const uid = () => `${Date.now().toString(36)}-${(idCounter++).toString(36)}`;

function loadSession() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORE_KEY));
    if (saved?.conversationId) return { conversationId: saved.conversationId, messages: (saved.messages || []).filter(m => m.status !== 'streaming') };
  } catch {}
  return { conversationId: newConversationId(), messages: [] };
}
function loadPrefs() {
  try { return { speakReplies: false, autoSend: true, ...JSON.parse(localStorage.getItem(PREFS_KEY)) }; } catch { return { speakReplies: false, autoSend: true }; }
}

export default function ChatWindow({ open, onClose, onUnread }) {
  const initial = useMemo(loadSession, []);
  const [conversationId, setConversationId] = useState(initial.conversationId);
  const [messages, setMessages] = useState(initial.messages);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [health, setHealth] = useState('checking');
  const [prefs, setPrefs] = useState(loadPrefs);
  const [voice, dispatch] = useReducer(voiceReducer, initialVoiceState);
  const [welcomeTime] = useState(() => Date.now());
  const [voiceTurn, setVoiceTurn] = useState(false);

  const abortRef = useRef(null);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const mascotRef = useRef(null);
  const windowRef = useRef(null);
  const buildCanvasRef = useRef(null);
  const buildRef = useRef(null);
  const voiceDraftRef = useRef(false);
  const stickToBottom = useRef(true);
  const openRef = useRef(open);
  openRef.current = open;

  const stt = useMemo(() => createSpeechInput(), []);
  const tts = useMemo(() => createSpeechOutput(), []);

  // ---- persistence & prefs --------------------------------------------------
  useEffect(() => {
    try { sessionStorage.setItem(STORE_KEY, JSON.stringify({ conversationId, messages: messages.filter(m => m.status !== 'streaming').slice(-60) })); } catch {}
  }, [conversationId, messages]);
  useEffect(() => { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch {} }, [prefs]);

  // ---- health / online indicator ------------------------------------------------
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const check = () => fetchHealth().then(h => { if (alive) setHealth(h.status === 'ok' || h.status === 'degraded' ? 'online' : 'offline'); });
    check();
    const id = setInterval(check, 60000);
    return () => { alive = false; clearInterval(id); };
  }, [open]);

  // ---- opening "live build": cursors draw the window and build each part ---------------
  useEffect(() => {
    if (!open || !motionAllowed()) return;
    const win = windowRef.current;
    let build = null;
    const raf = requestAnimationFrame(() => {
      const box = win.getBoundingClientRect();
      // Build what is on screen inside the window (last messages only when there is history).
      const atoms = [...win.querySelectorAll(BUILD_ATOMS)].filter(el => {
        const r = el.getBoundingClientRect();
        return r.width && r.height && r.bottom > box.top && r.top < box.bottom;
      }).slice(-16);
      const launcher = document.querySelector('.chat-launcher')?.getBoundingClientRect();
      const origin = launcher ? { x: launcher.left + launcher.width / 2, y: launcher.top + launcher.height / 2 } : { x: box.right, y: box.bottom };
      build = buildRef.current = createElementBuild(buildCanvasRef.current, { frame: win, atoms, origin, cursors: window.innerWidth < 600 ? 4 : 6 });
    });
    // Typing or clicking skips straight to the finished window.
    const skip = () => buildRef.current?.finish();
    win.addEventListener('keydown', skip);
    win.addEventListener('pointerdown', skip);
    return () => {
      cancelAnimationFrame(raf);
      win.removeEventListener('keydown', skip);
      win.removeEventListener('pointerdown', skip);
      build?.finish();
    };
  }, [open]);

  // ---- open / close: focus, escape, stop audio ----------------------------------------
  useEffect(() => {
    if (open) {
      const t = setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 220);
      const onKey = e => { if (e.key === 'Escape' && windowRef.current?.contains(document.activeElement)) onClose(); };
      window.addEventListener('keydown', onKey);
      return () => { clearTimeout(t); window.removeEventListener('keydown', onKey); };
    }
    // Closing the window: stop the mic and any speech immediately. A pending answer keeps streaming.
    stt.abort(); tts.stop(); dispatch({ type: 'CLOSE' });
  }, [open, onClose, stt, tts]);
  useEffect(() => () => { stt.abort(); tts.stop(); abortRef.current?.abort(); }, [stt, tts]);

  // Lock page scroll behind the full-screen sheet on phones.
  useEffect(() => {
    if (!open || !window.matchMedia('(max-width: 600px)').matches) return;
    const old = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = old; };
  }, [open]);

  // ---- scrolling -----------------------------------------------------------------
  const onScroll = () => {
    const el = listRef.current;
    if (el) stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };
  useEffect(() => {
    const el = listRef.current;
    if (el && messages.length && stickToBottom.current) el.scrollTo({ top: el.scrollHeight, behavior: document.documentElement.dataset.motion === 'off' ? 'auto' : 'smooth' });
  }, [messages, voice.state]);

  // ---- speech output ---------------------------------------------------------------
  const pulse = useCallback(() => {
    const el = mascotRef.current;
    if (!el) return;
    el.style.setProperty('--level', String(0.55 + Math.random() * 0.45));
    clearTimeout(el._decay);
    el._decay = setTimeout(() => el.style.setProperty('--level', '0.2'), 180);
  }, []);
  const speakMessage = useCallback((msg, { auto = false } = {}) => {
    stt.abort();
    const started = tts.speak(msg.id, msg.text, {
      once: auto,
      onEnd: () => dispatch({ type: 'SPEAK_END' }),
      onError: () => dispatch({ type: 'SPEAK_ERROR' }),
      onBoundary: pulse,
    });
    if (!started && auto) dispatch({ type: 'SPEAK_END' });
    if (started && !auto) dispatch({ type: 'SPEAK', id: msg.id });
    return started;
  }, [stt, tts, pulse]);
  const stopSpeaking = () => { tts.stop(); dispatch({ type: 'STOP_SPEAKING' }); };
  const togglePause = () => {
    if (voice.paused) { tts.resume(); dispatch({ type: 'RESUME' }); } else { tts.pause(); dispatch({ type: 'PAUSE' }); }
  };

  // ---- sending ---------------------------------------------------------------------
  const patch = (id, fn) => setMessages(list => list.map(m => (m.id === id ? { ...m, ...fn(m) } : m)));

  const ask = useCallback(async (text, { regenerateId = null, byVoice = false } = {}) => {
    const message = text.trim().slice(0, MAX_INPUT);
    if (!message || abortRef.current) return;
    tts.stop(); stt.abort();
    dispatch({ type: 'SEND' });
    const speak = (byVoice || prefs.speakReplies) && tts.supported;
    const assistantId = uid();
    setVoiceTurn(byVoice);
    // Read the answer aloud while it streams in, sentence by sentence (like Google voice search).
    const reader = speak ? tts.stream(assistantId, {
      onStart: () => dispatch({ type: 'SPEAK_STREAM_START', id: assistantId }),
      onEnd: () => { dispatch({ type: 'SPEAK_END' }); setVoiceTurn(false); },
      onError: () => { dispatch({ type: 'SPEAK_ERROR' }); setVoiceTurn(false); },
      onBoundary: pulse,
    }) : null;
    const now = Date.now();
    setMessages(list => {
      const base = regenerateId ? list.filter(m => m.id !== regenerateId) : [...list, { id: uid(), role: 'user', text: message, time: now }];
      return [...base, { id: assistantId, role: 'assistant', text: '', time: now, status: 'streaming', question: message }];
    });
    stickToBottom.current = true;
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;

    // Batch streamed tokens into one render per animation frame.
    let pending = '';
    let frame = 0;
    const flush = () => { frame = 0; const add = pending; pending = ''; if (add) patch(assistantId, m => ({ text: m.text + add })); };
    let finalText = '';
    let failed = null;
    try {
      await streamChat({
        conversationId, message, regenerate: !!regenerateId, signal: controller.signal,
        identity: chatIdentity(), inputMode: byVoice ? 'voice' : 'text',
        onEvent: ({ event, data }) => {
          if (event === 'meta') patch(assistantId, () => ({ source: data.source }));
          else if (event === 'token') { pending += data.text; finalText += data.text; reader?.push(data.text); if (!frame) frame = requestAnimationFrame(flush); }
          else if (event === 'error') failed = new ChatError(data.code, data.message);
        },
      });
      if (!failed && !finalText.trim()) failed = new ChatError('empty', 'I didn’t get an answer back. Please try again.');
    } catch (err) {
      failed = err;
    } finally {
      cancelAnimationFrame(frame); flush();
      abortRef.current = null;
      setBusy(false);
    }

    if (failed) {
      // Stopped or failed: silence the partial reading too.
      if (reader?.active) { tts.stop(); dispatch({ type: 'STOP_SPEAKING' }); }
      setVoiceTurn(false);
    }
    if (failed?.name === 'AbortError') {
      patch(assistantId, m => ({ status: 'stopped', text: m.text }));
      dispatch({ type: 'RESPONSE_ERROR' });
      return;
    }
    if (failed) {
      const note = failed.code === 'rate_limited' || failed.code?.startsWith?.('http_429') ? `${failed.message}` : failed.message || 'Something went wrong. Please try again.';
      patch(assistantId, m => ({ status: 'error', error: note, text: m.text }));
      dispatch({ type: 'RESPONSE_ERROR', code: 'llm' });
      return;
    }
    patch(assistantId, () => ({ status: 'done', text: finalText }));
    if (!openRef.current) onUnread?.();
    if (reader?.active && openRef.current) {
      dispatch({ type: 'RESPONSE_DONE', speak: true, id: assistantId });
      reader.end(); // speak the last sentence; onEnd returns the mascot to idle
    } else {
      if (reader?.active) tts.stop();
      dispatch({ type: 'RESPONSE_DONE', speak: false });
      setVoiceTurn(false);
    }
  }, [conversationId, prefs.speakReplies, onUnread, pulse, stt, tts]);

  const submit = e => {
    e?.preventDefault();
    if (busy) return;
    const byVoice = voiceDraftRef.current;
    voiceDraftRef.current = false;
    const text = input;
    if (!text.trim()) { inputRef.current?.focus(); return; }
    setInput('');
    ask(text, { byVoice });
  };
  const stopGenerating = () => abortRef.current?.abort();
  const regenerate = msg => ask(msg.question, { regenerateId: msg.id });
  const clearChat = () => {
    abortRef.current?.abort(); tts.stop(); stt.abort();
    dispatch({ type: 'RESET' });
    setMessages([]); setInput(''); setConversationId(newConversationId());
    inputRef.current?.focus();
  };

  // ---- voice input -----------------------------------------------------------------
  const startListening = async () => {
    if (busy) return;
    tts.stop();
    dispatch({ type: 'START_LISTENING' });
    const autoSend = prefs.autoSend;
    await stt.start({
      onInterim: text => setInput(text),
      onFinal: text => {
        setInput(text);
        dispatch({ type: 'LISTEN_RESULT', autoSend });
        if (autoSend) { setInput(''); ask(text, { byVoice: true }); }
        else { voiceDraftRef.current = true; setTimeout(() => inputRef.current?.focus(), 0); }
      },
      onEnd: text => { if (!text) dispatch({ type: 'LISTEN_EMPTY' }); },
      onError: code => dispatch({ type: 'LISTEN_ERROR', code }),
    });
  };
  const stopListening = () => { stt.stop(); dispatch({ type: 'STOP_LISTENING' }); };

  // ---- textarea autosize ---------------------------------------------------------------
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [input]);

  const mode = mascotMode(voice);
  const listening = voice.state === VoiceState.LISTENING;
  const speaking = voice.state === VoiceState.SPEAKING;
  const errorText = voice.error && voice.error !== 'llm' ? voiceErrorMessage(voice.error) : null;
  const showStage = messages.length > 0 && (listening || speaking || !!errorText || (voiceTurn && voice.state === VoiceState.PROCESSING));
  const lastAssistant = [...messages].reverse().find(m => m.role === 'assistant');
  const statusLabel = { idle: speaking && voice.paused ? 'Paused' : 'Tap the mic to talk', listening: 'Listening…', thinking: 'Thinking…', speaking: 'Speaking…' }[mode];

  const voiceControls = <div className="voice-controls">
    {listening && <button type="button" className="voice-btn" onClick={stopListening}><Square size={13}/>Stop listening</button>}
    {speaking && <>
      <button type="button" className="voice-btn" onClick={togglePause} aria-label={voice.paused ? 'Resume speaking' : 'Pause speaking'}>{voice.paused ? <Play size={13}/> : <Pause size={13}/>}{voice.paused ? 'Resume' : 'Pause'}</button>
      <button type="button" className="voice-btn" onClick={stopSpeaking}><Square size={13}/>Stop</button>
    </>}
  </div>;

  const instantOpen = open && motionAllowed();
  return <>
  <canvas ref={buildCanvasRef} className="chat-build-canvas" aria-hidden="true"/>
  <motion.section ref={windowRef} id="ak-chat-window" className="chat-window" role="dialog" aria-modal="false" aria-label="AI portfolio assistant" aria-hidden={!open}
    initial={false} animate={open ? { opacity: 1, y: 0, scale: 1, pointerEvents: 'auto', visibility: 'visible' } : { opacity: 0, y: 24, scale: .97, pointerEvents: 'none', transitionEnd: { visibility: 'hidden' } }}
    transition={instantOpen ? { duration: 0 } : { duration: .32, ease: [0.22, 1, 0.36, 1] }}>
    <header className="chat-head">
      <div className="chat-identity">
        <span className={`chat-avatar is-${mode}`}><BotFace size={34}/><i className={`chat-presence is-${health}`}/></span>
        <span><strong>AK ASSISTANT</strong><small className={`is-${health}`}>{health === 'online' ? (mode === 'idle' ? 'Online · ready to help' : statusLabel) : health === 'checking' ? 'Connecting…' : 'Offline · try again soon'}</small></span>
      </div>
      <div className="chat-head-actions">
        <button type="button" className="chat-icon-btn" onClick={() => setPrefs(p => ({ ...p, speakReplies: !p.speakReplies }))} aria-pressed={prefs.speakReplies} aria-label={prefs.speakReplies ? 'Stop reading answers aloud' : 'Read answers aloud'} title={prefs.speakReplies ? 'Voice replies on' : 'Voice replies off'}>{prefs.speakReplies ? <Volume2 size={16}/> : <VolumeX size={16}/>}</button>
        <button type="button" className="chat-icon-btn" onClick={clearChat} aria-label="Clear conversation" title="Clear conversation" disabled={!messages.length && !input}><Trash2 size={16}/></button>
        <button type="button" className="chat-icon-btn" onClick={onClose} aria-label="Minimize chat" title="Minimize"><Minus size={16}/></button>
      </div>
    </header>

    <AnimatePresence initial={false}>{showStage && <motion.div className="voice-stage" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: .28 }}>
      <div className="voice-stage-inner">
        <Mascot ref={mascotRef} mode={mode} size={92}/>
        <div className="voice-stage-copy" aria-live="polite">
          <strong>{errorText ? 'Voice' : statusLabel}</strong>
          {errorText ? <p className="voice-error">{errorText} <button type="button" onClick={() => dispatch({ type: 'DISMISS_ERROR' })}>Dismiss</button></p> : listening ? <p>{input || 'Go ahead, I’m listening.'}</p> : speaking ? <p>Reading the answer aloud.</p> : <p>Finding the answer. I’ll read it out as it comes in.</p>}
          {voiceControls}
        </div>
      </div>
    </motion.div>}</AnimatePresence>

    <div className="chat-body" ref={listRef} onScroll={onScroll} aria-live="polite" aria-relevant="additions">
      {messages.length === 0 && <div className="chat-welcome">
        <Mascot ref={mascotRef} mode={mode} size={132}/>
        <p className="chat-welcome-status" aria-live="polite">{mode === 'idle' ? '' : statusLabel}</p>
        {errorText && <p className="voice-error">{errorText} <button type="button" onClick={() => dispatch({ type: 'DISMISS_ERROR' })}>Dismiss</button></p>}
        {(listening || speaking) && voiceControls}
      </div>}
      <div className="chat-msg is-assistant">
        <div className="chat-bubble"><p>{WELCOME}</p></div>
        <span className="chat-meta"><time dateTime={new Date(welcomeTime).toISOString()}>{timeFmt.format(welcomeTime)}</time></span>
      </div>
      {messages.length === 0 && <div className="chat-suggestions" role="group" aria-label="Suggested questions">
        {SUGGESTIONS.map((q, i) => <motion.button type="button" key={q} onClick={() => ask(q)} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: .08 + i * .05 }}>{q}</motion.button>)}
      </div>}
      {messages.map(m => <Message key={m.id} m={m} isLast={m.id === lastAssistant?.id} busy={busy}
        speakingThis={speaking && voice.speakingId === m.id} onSpeak={() => (speaking && voice.speakingId === m.id ? stopSpeaking() : speakMessage(m))}
        onRegenerate={() => regenerate(m)} canSpeak={tts.supported}/>)}
    </div>

    <form className="chat-composer" onSubmit={submit}>
      <label className="sr-only" htmlFor="ak-chat-input">Message the AI assistant</label>
      <textarea id="ak-chat-input" ref={inputRef} rows={1} value={input} maxLength={MAX_INPUT} placeholder={listening ? 'Listening…' : 'Ask about projects, skills, experience…'}
        onChange={e => { setInput(e.target.value); if (!e.target.value) voiceDraftRef.current = false; }}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e); }}/>
      <button type="button" className={`chat-mic ${listening ? 'is-live' : ''}`} onClick={listening ? stopListening : startListening} disabled={busy}
        aria-label={listening ? 'Stop voice input' : 'Start voice input'} aria-pressed={listening} title={stt.supported ? (listening ? 'Stop listening' : 'Talk to the assistant') : 'Voice input is not supported in this browser'}>
        {listening ? <MicOff size={17}/> : <Mic size={17}/>}
      </button>
      {busy
        ? <button type="button" className="chat-send is-stop" onClick={stopGenerating} aria-label="Stop generating"><Square size={14}/></button>
        : <button type="submit" className="chat-send" disabled={!input.trim()} aria-label="Send message"><ArrowUp size={18}/></button>}
      <div className="chat-composer-foot">
        <label className="chat-toggle"><input type="checkbox" checked={prefs.autoSend} onChange={e => setPrefs(p => ({ ...p, autoSend: e.target.checked }))}/>Send voice messages automatically</label>
        <span className={input.length > MAX_INPUT * .9 ? 'is-near' : ''}>{input.length > MAX_INPUT * .7 ? `${input.length}/${MAX_INPUT}` : 'AI can make mistakes'}</span>
      </div>
    </form>
  </motion.section>
  </>;
}

function Message({ m, isLast, busy, speakingThis, onSpeak, onRegenerate, canSpeak }) {
  const [copied, setCopied] = useState(false);
  const user = m.role === 'user';
  const streaming = m.status === 'streaming';
  return <motion.div className={`chat-msg ${user ? 'is-user' : 'is-assistant'} ${m.status ? `is-${m.status}` : ''}`} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .25 }}>
    {!user && m.source && <span className="chat-source">{SOURCE_LABELS[m.source] || ''}</span>}
    <div className="chat-bubble">
      {user ? <p>{m.text}</p> : streaming && !m.text ? <span className="chat-typing" aria-label="Assistant is typing"><i/><i/><i/></span> : <Markdown text={m.text}/>}
      {streaming && m.text && <span className="chat-caret" aria-hidden="true"/>}
      {m.status === 'stopped' && <p className="chat-note">{m.text ? 'Stopped.' : 'Stopped before the answer started.'}</p>}
      {m.status === 'error' && <p className="chat-note is-error" role="alert">{m.error}</p>}
    </div>
    <span className="chat-meta">
      <time dateTime={new Date(m.time).toISOString()}>{timeFmt.format(m.time)}</time>
      {!user && !streaming && m.text && <>
        <button type="button" onClick={async () => { if (await copyText(m.text)) { setCopied(true); setTimeout(() => setCopied(false), 1500); } }} aria-label="Copy answer">{copied ? <Check size={12}/> : <Copy size={12}/>}{copied ? 'Copied' : 'Copy'}</button>
        {canSpeak && <button type="button" onClick={onSpeak} aria-label={speakingThis ? 'Stop reading aloud' : 'Read aloud'}>{speakingThis ? <Square size={11}/> : <Volume2 size={12}/>}{speakingThis ? 'Stop' : 'Listen'}</button>}
      </>}
      {!user && isLast && !streaming && !busy && m.question && <button type="button" onClick={onRegenerate} aria-label="Regenerate answer"><RotateCcw size={12}/>Regenerate</button>}
    </span>
  </motion.div>;
}
