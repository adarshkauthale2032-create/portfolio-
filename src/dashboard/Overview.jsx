import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, CheckCircle2, FileUp, Mic, Minus, Table2 } from 'lucide-react';
import { COUNTRY, ROUTE_LABEL, dayLabel, delta, fmt, niceTicks, relativeTime } from './lib.mjs';

// Series colours (validated for the dark surface): visitors = slot 1 blue, visits = slot 2 orange.
const SERIES = [
  { key: 'visitors', label: 'Unique visitors', color: 'var(--series-1)' },
  { key: 'visits', label: 'Visits', color: 'var(--series-2)' },
];

function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

function StatTile({ label, value, change, hero }) {
  const d = change;
  const Icon = d?.dir === 'up' ? ArrowUpRight : d?.dir === 'down' ? ArrowDownRight : Minus;
  return <div className={`stat-tile ${hero ? 'is-hero' : ''}`}>
    <span className="stat-label">{label}</span>
    <strong className="stat-value">{fmt(value)}</strong>
    {d && <span className={`stat-delta is-${d.dir}`}><Icon size={13} aria-hidden="true"/>{d.text}<span className="sr-only"> compared with the previous period</span><em aria-hidden="true"> vs previous</em></span>}
  </div>;
}

function MiniStat({ label, value, icon, tone }) {
  return <div className={`mini-stat ${tone ? `is-${tone}` : ''}`}>{icon}<span>{label}</span><strong>{fmt(value)}</strong></div>;
}

/** Two-series line chart (one shared axis) with crosshair tooltip, legend and direct end labels. */
function TrafficChart({ daily }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState(null);
  const [table, setTable] = useState(false);
  const H = 240, M = { t: 16, r: 92, b: 28, l: 40 };
  const w = width - M.l - M.r, h = H - M.t - M.b;
  const max = Math.max(0, ...daily.flatMap(d => SERIES.map(s => d[s.key])));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  const x = i => M.l + (daily.length <= 1 ? w / 2 : (i / (daily.length - 1)) * w);
  const y = v => M.t + h - (v / top) * h;
  const path = key => daily.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d[key]).toFixed(1)}`).join('');
  const labelEvery = Math.max(1, Math.ceil(daily.length / Math.max(2, Math.floor(w / 70))));
  const last = daily.length - 1;
  // Direct end labels: nudge apart when they would collide.
  const ends = SERIES.map(s => ({ ...s, v: daily[last]?.[s.key] ?? 0, y: y(daily[last]?.[s.key] ?? 0) }));
  if (ends.length === 2 && Math.abs(ends[0].y - ends[1].y) < 14) {
    const [a, b] = ends[0].y <= ends[1].y ? [ends[0], ends[1]] : [ends[1], ends[0]];
    const mid = (a.y + b.y) / 2; a.y = mid - 7; b.y = mid + 7;
  }
  const onMove = e => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * width;
    const i = Math.round(((px - M.l) / w) * (daily.length - 1));
    setHover(Math.min(last, Math.max(0, i)));
  };
  const hd = hover != null ? daily[hover] : null;
  return <section className="dash-card">
    <div className="dash-card-head">
      <h2>Visitors and visits per day</h2>
      <ul className="legend" aria-label="Legend">{SERIES.map(s => <li key={s.key}><span className="swatch is-line" style={{ background: s.color }}/>{s.label}</li>)}</ul>
      <button className="text-link small" onClick={() => setTable(t => !t)} aria-pressed={table}><Table2 size={14}/>{table ? 'Chart' : 'Table'}</button>
    </div>
    {table ? <div className="dash-table-wrap"><table className="dash-table">
      <thead><tr><th>Day</th><th>Unique visitors</th><th>Visits</th><th>Page views</th><th>Questions</th></tr></thead>
      <tbody>{[...daily].reverse().map(d => <tr key={d.day}><td>{dayLabel(d.day, { weekday: 'short', month: 'short', day: 'numeric' })}</td><td>{fmt(d.visitors)}</td><td>{fmt(d.visits)}</td><td>{fmt(d.page_views)}</td><td>{fmt(d.questions)}</td></tr>)}</tbody>
    </table></div> :
    <div className="chart" ref={ref}>
      <svg width={width} height={H} role="img" aria-label={`Line chart of unique visitors and visits per day. Total in the last day: ${fmt(daily[last]?.visitors)} visitors, ${fmt(daily[last]?.visits)} visits.`}
        onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={e => { if (e.pointerType === 'mouse') setHover(null); }}>
        {ticks.map(t => <g key={t}><line className="grid" x1={M.l} x2={M.l + w} y1={y(t)} y2={y(t)}/><text className="tick" x={M.l - 8} y={y(t)} dy="0.32em" textAnchor="end">{fmt(t)}</text></g>)}
        {daily.map((d, i) => (i % labelEvery === 0 || i === last) && (i === last || last - i >= labelEvery * 0.6) ? <text key={d.day} className="tick" x={x(i)} y={H - 8} textAnchor="middle">{dayLabel(d.day)}</text> : null)}
        {SERIES.map(s => <path key={s.key} d={path(s.key)} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"/>)}
        {ends.map(s => <g key={s.key}>
          <circle cx={x(last)} cy={y(s.v)} r="4" fill={s.color} stroke="var(--surface)" strokeWidth="2"/>
          <text className="end-label" x={x(last) + 10} y={s.y} dy="0.32em">{fmt(s.v)} <tspan className="end-name">{s.key === 'visitors' ? 'visitors' : 'visits'}</tspan></text>
        </g>)}
        {hd && <g>
          <line className="crosshair" x1={x(hover)} x2={x(hover)} y1={M.t} y2={M.t + h}/>
          {SERIES.map(s => <circle key={s.key} cx={x(hover)} cy={y(hd[s.key])} r="5" fill={s.color} stroke="var(--surface)" strokeWidth="2"/>)}
        </g>}
        <rect x={M.l} y={M.t} width={w} height={h} fill="transparent"/>
      </svg>
      {hd && <div className="chart-tip" style={{ left: Math.min(width - 170, Math.max(0, x(hover) + 12)), top: 10 }} role="status">
        <strong>{dayLabel(hd.day, { weekday: 'short', month: 'short', day: 'numeric' })}</strong>
        {SERIES.map(s => <span key={s.key}><i className="swatch" style={{ background: s.color }}/>{s.label}<b>{fmt(hd[s.key])}</b></span>)}
        <span><i className="swatch is-blank"/>Page views<b>{fmt(hd.page_views)}</b></span>
      </div>}
    </div>}
  </section>;
}

/** Questions per day (or per week for long periods): single-series columns with a hover tooltip. */
function QuestionsChart({ daily }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState(null);
  const weekly = daily.length > 92;
  const data = useMemo(() => {
    if (!weekly) return daily.map(d => ({ key: d.day, label: dayLabel(d.day), value: d.questions }));
    const out = [];
    daily.forEach((d, i) => { if (i % 7 === 0) out.push({ key: d.day, label: `Week of ${dayLabel(d.day)}`, value: 0 }); out[out.length - 1].value += d.questions; });
    return out;
  }, [daily, weekly]);
  const H = 180, M = { t: 14, r: 12, b: 26, l: 40 };
  const w = width - M.l - M.r, h = H - M.t - M.b;
  const ticks = niceTicks(Math.max(0, ...data.map(d => d.value)), 3);
  const top = ticks[ticks.length - 1];
  const band = w / Math.max(1, data.length);
  const gap = Math.min(2, band * 0.25);
  const bw = Math.max(1, band - gap);
  const r = Math.min(4, bw / 2);
  const labelEvery = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor(w / 70))));
  const total = data.reduce((a, d) => a + d.value, 0);
  const hd = hover != null ? data[hover] : null;
  return <section className="dash-card">
    <div className="dash-card-head"><h2>Questions asked to the chatbot {weekly ? 'per week' : 'per day'}</h2><span className="muted small">{fmt(total)} total</span></div>
    <div className="chart" ref={ref}>
      <svg width={width} height={H} role="img" aria-label={`Column chart of chatbot questions ${weekly ? 'per week' : 'per day'}, ${fmt(total)} in total.`} onPointerLeave={() => setHover(null)}>
        {ticks.map(t => <g key={t}><line className="grid" x1={M.l} x2={M.l + w} y1={M.t + h - (t / top) * h} y2={M.t + h - (t / top) * h}/><text className="tick" x={M.l - 8} y={M.t + h - (t / top) * h} dy="0.32em" textAnchor="end">{fmt(t)}</text></g>)}
        {data.map((d, i) => {
          const bh = (d.value / top) * h, x0 = M.l + i * band + gap / 2, y0 = M.t + h - bh;
          return <g key={d.key} onPointerEnter={() => setHover(i)} onPointerDown={() => setHover(i)}>
            <rect x={M.l + i * band} y={M.t} width={band} height={h} fill="transparent"/>
            {d.value > 0 && <path className={hover === i ? 'col is-hover' : 'col'} d={`M${x0},${M.t + h}V${y0 + r}Q${x0},${y0} ${x0 + r},${y0}H${x0 + bw - r}Q${x0 + bw},${y0} ${x0 + bw},${y0 + r}V${M.t + h}Z`}/>}
            {(i % labelEvery === 0) && (data.length - 1 - i >= labelEvery * 0.6 || i === data.length - 1) && <text className="tick" x={x0 + bw / 2} y={H - 8} textAnchor="middle">{dayLabel(d.key)}</text>}
          </g>;
        })}
        <line className="baseline" x1={M.l} x2={M.l + w} y1={M.t + h} y2={M.t + h}/>
      </svg>
      {hd && <div className="chart-tip" style={{ left: Math.min(width - 160, Math.max(0, M.l + hover * band + band + 6)), top: 6 }} role="status"><strong>{hd.label}</strong><span><i className="swatch" style={{ background: 'var(--series-1)' }}/>Questions<b>{fmt(hd.value)}</b></span></div>}
    </div>
  </section>;
}

function BarList({ title, rows, format = x => x, empty = 'No data yet.', unit }) {
  const max = Math.max(1, ...rows.map(r => r.count));
  return <section className="dash-card bar-list">
    <div className="dash-card-head"><h2>{title}</h2>{unit && <span className="muted small">{unit}</span>}</div>
    {rows.length === 0 ? <p className="muted small">{empty}</p> :
      <ul>{rows.map(r => <li key={r.name} title={`${format(r.name)}: ${fmt(r.count)}`}>
        <span className="bar-name">{format(r.name)}</span>
        <span className="bar-track"><span className="bar-fill" style={{ width: `${(r.count / max) * 100}%` }}/></span>
        <span className="bar-value">{fmt(r.count)}</span>
      </li>)}</ul>}
  </section>;
}

export function Overview({ data, onOpenKnowledge, onOpenConversation }) {
  const t = data.totals || {}, p = data.previous || {};
  const daily = data.daily || [];
  return <div className="dash-overview">
    <div className="stat-row">
      <StatTile hero label="Unique visitors" value={t.unique_visitors} change={delta(t.unique_visitors, p.unique_visitors)}/>
      <StatTile hero label="Total visits" value={t.visits} change={delta(t.visits, p.visits)}/>
      <StatTile label="Page views" value={t.page_views} change={delta(t.page_views, p.page_views)}/>
      <StatTile label="Chatbot questions" value={t.questions} change={delta(t.questions, p.questions)}/>
    </div>
    <div className="mini-row">
      <MiniStat label="New visitors" value={t.new_visitors}/>
      <MiniStat label="Returning visitors" value={t.returning_visitors}/>
      <MiniStat label="Visitors who chatted" value={t.chat_visitors}/>
      <MiniStat label="Asked by voice" value={t.voice_questions} icon={<Mic size={14} aria-hidden="true"/>}/>
      <MiniStat label="Projects opened" value={t.project_opens}/>
      <MiniStat label="Resume downloads" value={t.resume_downloads}/>
      <MiniStat label="Unanswered questions" value={t.unanswered} tone={t.unanswered ? 'warn' : null} icon={t.unanswered ? <AlertTriangle size={14} aria-hidden="true"/> : <CheckCircle2 size={14} aria-hidden="true"/>}/>
    </div>

    <TrafficChart daily={daily}/>
    <QuestionsChart daily={daily}/>

    <div className="dash-grid">
      <BarList title="Sections people looked at" rows={data.sections || []} unit="visits"/>
      <BarList title="Projects opened" rows={data.projects || []} unit="opens" empty="No project has been opened yet."/>
      <BarList title="Where visitors came from" rows={data.referrers || []} unit="visits"/>
      <BarList title="Countries" rows={data.countries || []} format={COUNTRY} unit="visitors" empty="Country is recorded once the site runs on Vercel."/>
      <BarList title="Devices" rows={data.devices || []} format={d => d[0].toUpperCase() + d.slice(1)} unit="visitors"/>
      <BarList title="Kinds of chatbot questions" rows={data.routes || []} format={r => ROUTE_LABEL[r] || r} unit="questions"/>
    </div>

    <div className="dash-grid two">
      <section className="dash-card">
        <div className="dash-card-head"><h2>Most asked questions</h2></div>
        {(data.top_questions || []).length === 0 ? <p className="muted small">No questions yet.</p> :
          <ol className="q-list">{data.top_questions.map(q => <li key={q.question}>
            <span className="q-text">{q.question}</span>
            <span className="q-meta">{fmt(q.count)}× · {relativeTime(q.last_asked)}{!q.answered && <span className="tag is-warn"><AlertTriangle size={11}/>Not answered</span>}</span>
          </li>)}</ol>}
      </section>
      <section className="dash-card">
        <div className="dash-card-head"><h2>Questions the chatbot couldn’t answer</h2><button className="text-link small" onClick={onOpenKnowledge}><FileUp size={14}/>Add documents</button></div>
        <p className="muted small">Upload a document that covers these, and the assistant will answer them next time.</p>
        {(data.unanswered_questions || []).length === 0 ? <p className="ok-note"><CheckCircle2 size={14}/>Every question in this period was answered.</p> :
          <ol className="q-list">{data.unanswered_questions.map((q, i) => <li key={i}>
            <button className="q-text link" onClick={() => onOpenConversation(q.conversation_id)}>{q.question}</button>
            <span className="q-meta">{relativeTime(q.created_at)}</span>
          </li>)}</ol>}
      </section>
    </div>
  </div>;
}
