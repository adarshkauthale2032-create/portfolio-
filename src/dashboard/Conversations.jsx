import React, { useEffect, useState } from 'react';
import { AlertTriangle, ChevronDown, Loader2, MessageSquare, Mic } from 'lucide-react';
import { Markdown } from '../chat/Markdown.jsx';
import { ROUTE_LABEL, adminApi, fmt, relativeTime, shortId, timeZone } from './lib.mjs';

function Thread({ id, onSignedOut }) {
  const [messages, setMessages] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    adminApi(`/conversations/${id}`).then(d => setMessages(d.messages)).catch(err => (err.status === 401 ? onSignedOut() : setError(err.message)));
  }, [id, onSignedOut]);
  if (error) return <p className="feed-error">{error}</p>;
  if (!messages) return <Loader2 className="spin" size={18}/>;
  return <ol className="thread">{messages.map((m, i) => <li key={i}>
    <div className="thread-q"><span className="who">Visitor{m.input_mode === 'voice' && <Mic size={12} aria-label="asked by voice"/>}</span><p>{m.question}</p></div>
    <div className="thread-a">
      <span className="who">Assistant · {ROUTE_LABEL[m.route] || 'Answer'} · {new Date(m.created_at).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })}{m.answered === false && <span className="tag is-warn"><AlertTriangle size={11}/>Not answered</span>}</span>
      <Markdown text={m.answer}/>
    </div>
  </li>)}</ol>;
}

export function Conversations({ days, focus, onSignedOut }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(focus || null);
  useEffect(() => { if (focus) setOpen(focus); }, [focus]);
  useEffect(() => {
    setRows(null);
    adminApi(`/conversations?days=${days}&tz=${encodeURIComponent(timeZone())}&limit=100`).then(d => setRows(d.conversations)).catch(err => (err.status === 401 ? onSignedOut() : setError(err.message)));
  }, [days, onSignedOut]);
  if (error) return <p className="feed-error">{error}</p>;
  if (!rows) return <div className="dash-loading"><Loader2 className="spin" size={22}/></div>;
  const known = open && rows.some(r => r.conversation_id === open);
  return <section className="dash-card">
    <div className="dash-card-head"><h2>Chatbot conversations ({fmt(rows.length)})</h2>
      <span className="muted small">Each visitor has an anonymous ID (like #a3f9c2), so you can see when the same person comes back.</span></div>
    {open && !known && <div className="conv is-open"><div className="conv-body"><Thread id={open} onSignedOut={onSignedOut}/></div></div>}
    {rows.length === 0 ? <p className="muted small">No conversations in this period.</p> :
      <ul className="conv-list">{rows.map(c => {
        const isOpen = open === c.conversation_id;
        return <li key={c.conversation_id} className={`conv ${isOpen ? 'is-open' : ''}`}>
          <button className="conv-head" onClick={() => setOpen(isOpen ? null : c.conversation_id)} aria-expanded={isOpen}>
            <MessageSquare size={15} aria-hidden="true"/>
            <span className="conv-first">{c.first_question}</span>
            <span className="conv-meta">
              <span className="visitor-id" title="Anonymous visitor ID">{shortId(c.visitor_id)}</span>
              <span>{fmt(c.questions)} question{c.questions === 1 ? '' : 's'}</span>
              {c.used_voice && <Mic size={13} aria-label="used voice"/>}
              {c.unanswered > 0 && <span className="tag is-warn"><AlertTriangle size={11}/>{c.unanswered} unanswered</span>}
              <span>{relativeTime(c.last_at)}</span>
            </span>
            <ChevronDown size={16} className="conv-chevron" aria-hidden="true"/>
          </button>
          {isOpen && <div className="conv-body"><Thread id={c.conversation_id} onSignedOut={onSignedOut}/></div>}
        </li>;
      })}</ul>}
  </section>;
}
