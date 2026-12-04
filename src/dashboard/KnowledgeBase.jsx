import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, FileText, FolderUp, Loader2, RefreshCw, Trash2, Upload, X, AlertTriangle } from 'lucide-react';
import { API_BASE } from '../chat/lib/api.mjs';
import { adminApi } from './lib.mjs';

// Knowledge base: upload files or whole folders, list, delete and re-train. All checks happen on the server.
const ALLOWED = ['.pdf', '.md', '.markdown', '.txt'];
const MAX_MB = 25;
const ext = name => (name.match(/\.[^.]+$/)?.[0] || '').toLowerCase();
const fmtSize = b => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`);

// Read dropped folders recursively (Chrome, Edge, Firefox, Safari).
async function filesFromDrop(dataTransfer) {
  const entries = [...dataTransfer.items || []].map(i => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return [...dataTransfer.files].map(f => ({ file: f, path: f.name }));
  const out = [];
  const walk = async (entry, prefix) => {
    if (entry.isFile) { const file = await new Promise((res, rej) => entry.file(res, rej)); out.push({ file, path: prefix + file.name }); return; }
    const reader = entry.createReader();
    for (;;) {
      const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
      if (!batch.length) break;
      for (const child of batch) await walk(child, `${prefix}${entry.name}/`);
    }
  };
  for (const e of entries) await walk(e, '');
  return out;
}

export function KnowledgeBase({ onSignedOut }) {
  const [overview, setOverview] = useState(null);
  const [queue, setQueue] = useState([]);
  const [skipped, setSkipped] = useState([]);
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const filesInput = useRef(null);
  const folderInput = useRef(null);

  const refresh = useCallback(async () => {
    try { setOverview(await adminApi('/documents')); }
    catch (err) { if (err.status === 401) onSignedOut(); else setError(err.message); }
  }, [onSignedOut]);
  useEffect(() => { refresh(); }, [refresh]);
  const running = overview?.ingest?.state === 'running';
  useEffect(() => {
    if (!running) return;
    const id = setInterval(refresh, 2000);
    return () => clearInterval(id);
  }, [running, refresh]);

  const addFiles = items => {
    const ok = [], bad = [];
    for (const { file, path } of items) {
      if (file.name.startsWith('.')) continue;
      if (!ALLOWED.includes(ext(file.name))) bad.push({ path, reason: 'unsupported type' });
      else if (file.size > MAX_MB * 1048576) bad.push({ path, reason: `larger than ${MAX_MB} MB` });
      else if (!file.size) bad.push({ path, reason: 'empty file' });
      else ok.push({ file, path });
    }
    setQueue(q => { const seen = new Set(q.map(x => x.path)); return [...q, ...ok.filter(x => !seen.has(x.path))]; });
    setSkipped(bad);
    setResult(null);
  };

  const upload = () => {
    if (!queue.length) return;
    const form = new FormData();
    queue.forEach(({ file, path }) => { form.append('files', file, file.name); form.append('paths', path); });
    setProgress(0); setError(''); setResult(null);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE}/api/admin/documents`);
    xhr.setRequestHeader('X-Admin-Request', '1');
    xhr.upload.onprogress = e => { if (e.lengthComputable) setProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => {
      setProgress(null);
      let data = null;
      try { data = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status === 401) return onSignedOut();
      if (xhr.status >= 400) return setError(data?.error?.message || 'Upload failed.');
      setResult(data); setQueue([]); refresh();
    };
    xhr.onerror = () => { setProgress(null); setError('Upload failed: the AI backend is not reachable.'); };
    xhr.send(form);
  };

  const remove = async path => {
    if (!confirm(`Remove “${path}” from the knowledge base?`)) return;
    try { await adminApi(`/documents?path=${encodeURIComponent(path)}`, { method: 'DELETE' }); refresh(); }
    catch (err) { setError(err.message); }
  };
  const reingest = async () => { try { await adminApi('/ingest', { method: 'POST' }); refresh(); } catch (err) { setError(err.message); } };

  const ingest = overview?.ingest;
  return <div className="feed-dash" id="knowledge">
    <p className="muted dash-intro">Upload documents about Adarsh (CV, project write-ups, notes). The assistant learns from them automatically after each upload.</p>

    {overview && !overview.embedding_model_ready && <p className="feed-warn"><AlertTriangle size={16}/>The embedding model isn’t reachable right now (Ollama stopped, or the Gemini API key/network has a problem). Files will be saved, but the assistant can’t learn from them until it’s reachable again.</p>}
    {error && <p className="feed-error" role="alert">{error} <button onClick={() => setError('')} aria-label="Dismiss"><X size={14}/></button></p>}

    <section className={`feed-drop ${dragging ? 'is-over' : ''}`}
      onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
      onDrop={async e => { e.preventDefault(); setDragging(false); addFiles(await filesFromDrop(e.dataTransfer)); }}>
      <Upload size={30}/>
      <p><strong>Drop files or whole folders here</strong><br/><span className="muted">PDF, Markdown (.md) or text (.txt), up to {MAX_MB} MB each. Other files are skipped.</span></p>
      <div className="feed-pick">
        <button className="outline-button" onClick={() => filesInput.current.click()}><FileText size={16}/>Choose files</button>
        <button className="outline-button" onClick={() => folderInput.current.click()}><FolderUp size={16}/>Choose folder</button>
      </div>
      <input ref={filesInput} type="file" multiple accept={ALLOWED.join(',')} hidden onChange={e => { addFiles([...e.target.files].map(f => ({ file: f, path: f.name }))); e.target.value = ''; }}/>
      <input ref={folderInput} type="file" webkitdirectory="" directory="" multiple hidden onChange={e => { addFiles([...e.target.files].map(f => ({ file: f, path: f.webkitRelativePath || f.name }))); e.target.value = ''; }}/>
    </section>

    {skipped.length > 0 && <p className="feed-note">Skipped {skipped.length} file(s): {skipped.slice(0, 5).map(s => `${s.path} (${s.reason})`).join(', ')}{skipped.length > 5 ? '…' : ''}</p>}

    {queue.length > 0 && <section className="feed-card">
      <div className="feed-row-head"><h2>Ready to upload ({queue.length})</h2><button className="text-link" onClick={() => setQueue([])}>Clear</button></div>
      <ul className="feed-list">{queue.map(q => <li key={q.path}><FileText size={15}/><span>{q.path}</span><small>{fmtSize(q.file.size)}</small><button onClick={() => setQueue(list => list.filter(x => x.path !== q.path))} aria-label={`Remove ${q.path}`}><X size={14}/></button></li>)}</ul>
      {progress !== null && <div className="feed-progress" role="progressbar" aria-valuenow={progress}><span style={{ width: `${progress}%` }}/></div>}
      <button className="solid-button" onClick={upload} disabled={progress !== null}>{progress !== null ? <><Loader2 className="spin" size={16}/>Uploading {progress}%</> : <><Upload size={16}/>Upload and train the assistant</>}</button>
    </section>}

    {result && <p className="feed-ok"><CheckCircle2 size={16}/>Uploaded {result.saved.length} file(s).{result.rejected.length > 0 && ` Rejected: ${result.rejected.map(r => r.reason).join(' ')}`}</p>}

    {ingest && ingest.state !== 'idle' && <p className={`feed-status is-${ingest.state}`}>{ingest.state === 'running' ? <Loader2 className="spin" size={16}/> : ingest.state === 'done' ? <CheckCircle2 size={16}/> : <AlertTriangle size={16}/>}{ingest.message}</p>}

    <section className="feed-card">
      <div className="feed-row-head">
        <h2>Your documents ({overview?.files.length ?? '…'})</h2>
        <span className="muted feed-kb">{overview?.knowledge_base?.documents != null && `${overview.knowledge_base.documents} chunks in the knowledge base`}</span>
        <button className="text-link" onClick={reingest} disabled={running}><RefreshCw size={14}/>Re-train</button>
      </div>
      {overview?.files.length === 0 && <p className="muted">No documents uploaded yet.</p>}
      <ul className="feed-list">{overview?.files.map(f => <li key={f.path}><FileText size={15}/><span>{f.path}</span><small>{fmtSize(f.size)} · {new Date(f.modified * 1000).toLocaleDateString()}</small><button onClick={() => remove(f.path)} aria-label={`Delete ${f.path}`} disabled={running}><Trash2 size={14}/></button></li>)}</ul>
    </section>
  </div>;
}
