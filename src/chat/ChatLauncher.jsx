import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import { BotFace } from './Mascot.jsx';
import { track } from '../analytics.mjs';

// The chat window (markdown, highlighting, voice) is a separate chunk loaded on demand,
// so it never blocks the portfolio's first paint.
const loadWindow = () => import('./ChatWindow.jsx');
const ChatWindow = lazy(loadWindow);
const SEEN_KEY = 'ak-chat-seen';

function readSeen() { try { return localStorage.getItem(SEEN_KEY) === '1'; } catch { return true; } }

export function ChatLauncher({ hidden = false }) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [unread, setUnread] = useState(() => !readSeen());
  const [teaser, setTeaser] = useState(false);
  const buttonRef = useRef(null);

  useEffect(() => {
    // Prefetch the chat chunk when the browser is idle; show a one-time greeting bubble.
    const idle = window.requestIdleCallback || (cb => setTimeout(cb, 2500));
    const handle = idle(() => loadWindow().catch(() => {}));
    const t = !readSeen() ? setTimeout(() => setTeaser(true), 6000) : null;
    const t2 = t ? setTimeout(() => setTeaser(false), 16000) : null;
    return () => { window.cancelIdleCallback?.(handle); clearTimeout(t); clearTimeout(t2); };
  }, []);

  const openChat = () => {
    setMounted(true); setOpen(true); setUnread(false); setTeaser(false);
    track('chat_open');
    try { localStorage.setItem(SEEN_KEY, '1'); } catch {}
  };
  const close = useCallback(() => { setOpen(false); requestAnimationFrame(() => buttonRef.current?.focus()); }, []);
  const onUnread = useCallback(() => setUnread(true), []);

  return <div className={`chat-root ${hidden ? 'is-hidden' : ''}`}>
    <AnimatePresence>{teaser && !open && <motion.div className="chat-teaser" initial={{ opacity: 0, y: 10, scale: .96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: .3 }}>
      <button className="chat-teaser-text" onClick={openChat}>Hi! Ask me anything about Adarsh’s work. 👋</button>
      <button className="chat-teaser-close" onClick={() => setTeaser(false)} aria-label="Dismiss"><X size={13}/></button>
    </motion.div>}</AnimatePresence>
    <button ref={buttonRef} className={`chat-launcher ${open ? 'is-open' : ''}`} onClick={() => (open ? close() : openChat())} onPointerEnter={() => loadWindow().catch(() => {})}
      aria-label={open ? 'Close AI assistant' : 'Open AI assistant'} aria-expanded={open} aria-controls="ak-chat-window" aria-haspopup="dialog">
      {!open && <span className="chat-waves" aria-hidden="true"><i/><i/><i/></span>}
      <span className="chat-launcher-icon">{open ? <X size={22}/> : <BotFace size={34}/>}</span>
      {unread && !open && <span className="chat-unread" aria-label="New message"/>}
    </button>
    {mounted && <Suspense fallback={open ? <div className="chat-window chat-window--loading" role="status"><span className="chat-loader"/>Loading assistant…</div> : null}>
      <ChatWindow open={open} onClose={close} onUnread={onUnread}/>
    </Suspense>}
  </div>;
}
