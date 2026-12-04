import React, { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BarChart3, Database, Loader2, LogOut, Mail, MailCheck, MessagesSquare, RefreshCw, ShieldCheck } from 'lucide-react';
import { OPT_OUT_KEY } from '../analytics.mjs';
import { KnowledgeBase } from './KnowledgeBase.jsx';
import { Overview } from './Overview.jsx';
import { Conversations } from './Conversations.jsx';
import { PERIODS, adminApi, parseAuthHash, timeZone } from './lib.mjs';
import './dashboard.css';

// Owner-only dashboard. Sign-in: Supabase magic link -> the backend checks the email against
// ADMIN_EMAILS and sets an HttpOnly session cookie. This page holds no password or key.

function SignIn({ notice }) {
  const [email, setEmail] = useState('');
  const [state, setState] = useState({ busy: false, sent: '', error: notice || '' });
  const submit = async e => {
    e.preventDefault();
    setState({ busy: true, sent: '', error: '' });
    try {
      const r = await adminApi('/magic-link', { method: 'POST', body: { email } });
      setState({ busy: false, sent: r.message, error: '' });
    } catch (err) { setState({ busy: false, sent: '', error: err.message }); }
  };
  return <form className="feed-card feed-login" onSubmit={submit}>
    <span className="feed-lock"><ShieldCheck size={20}/></span>
    <h1 className="display">DASHBOARD<span className="accent">.</span></h1>
    <p className="muted">Owner only. Enter your email and we’ll send you a one-time sign-in link.</p>
    {state.sent ? <p className="feed-ok" role="status"><MailCheck size={16}/>{state.sent}</p> : <>
      <label className="feed-field">Email
        <span className="feed-pass"><input type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" autoFocus required maxLength={254} placeholder="you@example.com"/></span>
      </label>
      {state.error && <p className="feed-error" role="alert">{state.error}</p>}
      <button className="solid-button feed-submit" disabled={state.busy || !email}>{state.busy ? <Loader2 className="spin" size={16}/> : <Mail size={16}/>}Send sign-in link</button>
    </>}
    {state.sent && <button type="button" className="text-link small" onClick={() => setState({ busy: false, sent: '', error: '' })}>Use a different email</button>}
  </form>;
}

const TABS = [
  { id: 'overview', label: 'Overview', icon: BarChart3 },
  { id: 'conversations', label: 'Conversations', icon: MessagesSquare },
  { id: 'knowledge', label: 'Knowledge base', icon: Database },
];

function Dashboard({ email, onSignedOut }) {
  const [tab, setTab] = useState(() => (TABS.some(t => `#${t.id}` === location.hash) ? location.hash.slice(1) : 'overview'));
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [focus, setFocus] = useState(null);
  const [excludeMe, setExcludeMe] = useState(() => { try { return localStorage.getItem(OPT_OUT_KEY) === '1'; } catch { return false; } });

  useEffect(() => { history.replaceState(null, '', tab === 'overview' ? location.pathname : `#${tab}`); }, [tab]);
  useEffect(() => { try { excludeMe ? localStorage.setItem(OPT_OUT_KEY, '1') : localStorage.removeItem(OPT_OUT_KEY); } catch {} }, [excludeMe]);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setData(await adminApi(`/analytics?days=${days}&tz=${encodeURIComponent(timeZone())}`)); }
    catch (err) { if (err.status === 401) onSignedOut(); else setError(err.message); }
    finally { setLoading(false); }
  }, [days, onSignedOut]);
  useEffect(() => { if (tab === 'overview') load(); }, [load, tab]);

  const signOut = async () => { try { await adminApi('/logout', { method: 'POST' }); } finally { onSignedOut(); } };
  const openConversation = id => { setFocus(id); setTab('conversations'); };

  return <div className="dash">
    <header className="dash-head">
      <div><span className="eyebrow">PORTFOLIO / OWNER DASHBOARD</span><h1 className="display">DASHBOARD<span className="accent">.</span></h1></div>
      <div className="dash-user">
        <span className="muted small">Signed in as <strong>{email}</strong></span>
        <label className="toggle small" title="Your own visits are not counted in this browser"><input type="checkbox" checked={excludeMe} onChange={e => setExcludeMe(e.target.checked)}/>Don’t count my visits</label>
        <button className="text-link" onClick={signOut}>Sign out <LogOut size={15}/></button>
      </div>
    </header>

    <div className="dash-toolbar">
      <nav className="dash-tabs" role="tablist" aria-label="Dashboard sections">
        {TABS.map(t => <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'is-active' : ''} onClick={() => setTab(t.id)}><t.icon size={15}/>{t.label}</button>)}
      </nav>
      {tab !== 'knowledge' && <div className="dash-filters">
        <div className="segmented" role="group" aria-label="Time period">
          {PERIODS.map(p => <button key={p.days} aria-pressed={days === p.days} className={days === p.days ? 'is-active' : ''} onClick={() => setDays(p.days)}>{p.label}</button>)}
        </div>
        {tab === 'overview' && <button className="icon-button" onClick={load} aria-label="Refresh" disabled={loading}><RefreshCw size={15} className={loading ? 'spin' : ''}/></button>}
      </div>}
    </div>

    {error && <p className="feed-error" role="alert">{error}</p>}
    {tab === 'overview' && (data ? <Overview data={data} onOpenKnowledge={() => setTab('knowledge')} onOpenConversation={openConversation}/> : !error && <div className="dash-loading"><Loader2 className="spin" size={22}/></div>)}
    {tab === 'conversations' && <Conversations days={days} focus={focus} onSignedOut={onSignedOut}/>}
    {tab === 'knowledge' && <KnowledgeBase onSignedOut={onSignedOut}/>}
  </div>;
}

function App() {
  const [auth, setAuth] = useState(null); // null = checking, false = signed out, string = owner email
  const [notice, setNotice] = useState('');
  useEffect(() => {
    const fromLink = parseAuthHash(location.hash);
    if (fromLink.accessToken || fromLink.error) history.replaceState(null, '', location.pathname); // never leave tokens in the URL
    if (fromLink.error) { setNotice(fromLink.error); setAuth(false); return; }
    const check = fromLink.accessToken
      ? adminApi('/session', { method: 'POST', body: { access_token: fromLink.accessToken } })
      : adminApi('/session');
    check.then(d => {
      if (d.authenticated) {
        // First sign-in on this browser: stop counting the owner's own visits (can be turned off in the header).
        if (fromLink.accessToken) { try { localStorage.setItem(OPT_OUT_KEY, '1'); } catch {} }
        setAuth(d.email);
      }
      else { if (d.configured === false) setNotice('The dashboard is not configured on the server yet (ADMIN_EMAILS / ADMIN_SESSION_SECRET).'); setAuth(false); }
    }).catch(err => { setNotice(err.message); setAuth(false); });
  }, []);
  const signedOut = useCallback(() => setAuth(false), []);
  return <main className="feed-page dash-page">
    <a className="wordmark" href="/">ADARSH<span>AK</span></a>
    {auth === null ? <Loader2 className="spin feed-center" size={22}/> : auth ? <Dashboard email={auth} onSignedOut={signedOut}/> : <SignIn notice={notice}/>}
  </main>;
}

createRoot(document.getElementById('root')).render(<App/>);
