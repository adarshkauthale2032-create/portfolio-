// Build swarm: a flock of small 3D cursors that "builds" the page in real time.
// Every element is hidden until a cursor flies to it, drags out a blueprint box,
// then types the text in or fades the media in. Drawn on one fixed canvas.

export const EASE_OUT = t => 1 - (1 - t) ** 3;
export const EASE_IN = t => t ** 3;
export const EASE_IN_OUT = t => t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
export const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
export const BLUE = '47,140,255';
const ARROW = 'M3 2L3 21.5L8.2 16.6L11.8 24.6L15.3 23.1L11.8 15.2L18.8 15.2Z';
export const PALETTE = [
  ['#ffffff', '#7de3e1', '#1f7f8a'],
  ['#ffffff', '#f4a9bb', '#9c3f5a'],
  ['#ffffff', '#bba9f5', '#4f40a0'],
  ['#ffffff', '#f7c9a2', '#a0612f'],
  ['#ffffff', '#9ad3ff', '#2a66a3'],
  ['#ffffff', '#e4e1f5', '#6f6c8c'],
];
const ATOMS = [
  '.site-header .wordmark', '.desktop-nav a', '.motion-toggle', '.header-contact', '.menu-toggle',
  '.hero-top > span', '.hero-title', '.hero-portrait', '.hero-intro > *', '.hero-manifesto', '.hero-stats > *', '.hero-bottom > *',
  '.section-heading .eyebrow', '.section-heading h2', '.section-heading .text-link', '.filters', '.search-box', '.project-card',
  '.brand-heading p', '.brand-heading > div', '.brand-logo',
  '.recognition-intro > *', '.recognition-list-head', '.recognition-row', '.award-expand',
  '.breakdown-copy > *', '.comparison-stage', '.comparison-caption',
  '.about-lead .eyebrow', '.about-lead h2', '.about-lead > p', '.education-panel > *', '.process-panel .panel-heading', '.process-row', '.quote-panel',
  '.experience-row', '.awards-panel > *',
  '.contact-intro > *', '.contact-links > *', '.contact-reel', '.project-brief',
  '.footer > *',
].join(', ');
const TEXT = 'h1, h2, h3, h4, p, blockquote, .hero-title, .eyebrow, .desktop-nav a, .wordmark, .hero-top > span, .text-link, .recognition-list-head, .comparison-caption, .header-contact, .motion-toggle, .hero-location';
const MEDIA = '.hero-portrait, .project-card, .comparison-stage, .contact-reel, .quote-panel, .brand-logo, .software-row';

export function sprite([hi, mid, lo], scale) {
  const c = document.createElement('canvas');
  c.width = 26 * scale; c.height = 30 * scale;
  const g = c.getContext('2d');
  g.scale(scale, scale);
  const path = new Path2D(ARROW);
  g.save();
  g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = 3; g.shadowOffsetX = 1; g.shadowOffsetY = 2;
  for (let k = 4; k >= 1; k--) { g.save(); g.translate(k * 0.55, k * 0.7); g.fillStyle = lo; g.fill(path); g.restore(); }
  g.restore();
  const face = g.createLinearGradient(3, 2, 17, 23);
  face.addColorStop(0, hi); face.addColorStop(0.45, mid); face.addColorStop(1, lo);
  g.fillStyle = face; g.fill(path);
  g.lineJoin = 'round'; g.lineWidth = 0.9; g.strokeStyle = 'rgba(8,8,8,.85)'; g.stroke(path);
  g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = 1;
  g.beginPath(); g.moveTo(4.6, 5.5); g.lineTo(4.6, 17); g.stroke();
  return c;
}

export function createSwarm(canvas, { intro = false, build = true, onLoaded = () => {} } = {}) {
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  let W = 0, H = 0;
  const resize = () => {
    W = innerWidth; H = innerHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
  };
  resize();
  addEventListener('resize', resize);

  const start = performance.now();
  let now = start;
  const sprites = PALETTE.map(colors => sprite(colors, dpr * 2));
  const small = W < 800;
  const size = small ? 0.75 : 0.85;
  const go = (a, to, dur, ease = EASE_OUT) => { a.tween = { fx: a.x, fy: a.y, to: typeof to === 'function' ? to : () => to, t0: now, dur, ease }; };

  // Two flocks enter from opposite corners, like the reel's opening.
  const agents = Array.from({ length: small ? 8 : 16 }, (_, i) => {
    const flock = i % 2;
    const a = {
      x: flock ? W + 40 + Math.random() * 160 : -40 - Math.random() * 160,
      y: flock ? H * (0.15 + Math.random() * 0.25) : H * (0.65 + Math.random() * 0.25),
      px: 0, py: 0, sprite: sprites[i % sprites.length], shape: 'arrow', trail: [], tween: null, job: null,
      orbit: 18 + Math.random() * 30, phase: Math.random() * Math.PI * 2,
      // vis: 'in' (on screen), 'leaving' (vanish animation) or 'gone' (parked off screen)
      vis: intro ? 'in' : 'gone', visT0: start, vf: intro ? 1 : 0, idleSince: 0, stagger: Math.random() * 450,
    };
    a.px = a.x; a.py = a.y;
    if (!intro) return a;
    const cx = flock ? W * 0.62 : W * 0.44, cy = flock ? H * 0.42 : H * 0.6;
    go(a, { x: cx + (Math.random() - 0.5) * 140, y: cy + (Math.random() - 0.5) * 90 }, 850 + Math.random() * 350, EASE_IN_OUT);
    return a;
  });

  const atoms = [];
  const queue = [];
  const live = new Set();
  if (build) {
    const picked = [];
    for (const el of document.querySelectorAll(ATOMS)) {
      if (picked.some(p => p.contains(el))) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      picked.push(el);
      el.classList.add('bw-pending');
      const kind = el.matches(MEDIA) ? 'media' : el.matches(TEXT) || (!el.children.length && el.textContent.trim()) ? 'text' : 'block';
      atoms.push({ el, kind, order: atoms.length, big: r.width * r.height > 60000, state: 'pending', draw: 0, alpha: 0, fill: 0, since: 0, intro: intro && r.top < H && r.bottom > 0 });
    }
  }
  const introAtoms = atoms.filter(a => a.intro);
  let loaded = !intro;
  let rulers = 0;
  let introDoneAt = intro ? 0 : start;
  const reel = document.querySelector('.contact-reel');
  const guideX = () => document.querySelector('.hero-top')?.getBoundingClientRect().left ?? 40;

  function reveal(atom, dur) {
    const el = atom.el;
    el.classList.remove('bw-pending');
    if (atom.kind === 'text') {
      const steps = clamp(el.textContent.trim().length, 6, 32);
      atom.anim = el.animate([{ clipPath: 'inset(-25% 100% -25% -4%)' }, { clipPath: 'inset(-25% -4% -25% -4%)' }], { duration: dur, easing: `steps(${steps}, end)`, fill: 'backwards' });
    } else {
      atom.anim = el.animate([{ opacity: 0, filter: 'blur(8px) brightness(1.6)' }, { opacity: 1, filter: 'blur(0px) brightness(1)' }], { duration: dur, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'backwards' });
    }
  }
  function finish(atom) {
    atom.el.classList.remove('bw-pending');
    atom.state = 'done';
    atom.fadeT = now;
  }

  // A point just outside the viewport edge closest to (x, y).
  function offscreen(x, y, spread = 0) {
    const edges = [[x, 'l'], [W - x, 'r'], [y, 't'], [H - y, 'b']].sort((p, q) => p[0] - q[0]);
    const jitter = (Math.random() - 0.5) * spread;
    switch (edges[0][1]) {
      case 'l': return { x: -50, y: clamp(y + jitter, 0, H) };
      case 'r': return { x: W + 50, y: clamp(y + jitter, 0, H) };
      case 't': return { x: clamp(x + jitter, 0, W), y: -50 };
      default: return { x: clamp(x + jitter, 0, W), y: H + 50 };
    }
  }
  // Vanish: shrink, fade and fly out through the nearest edge.
  function leave(a) {
    a.vis = 'leaving'; a.visT0 = now; a.shape = 'arrow';
    go(a, offscreen(a.x, a.y, 160), 650, EASE_IN);
  }
  // Come back: fly in from the edge nearest the work, growing and fading in.
  function summon(a, tx, ty) {
    if (a.vis === 'in') return;
    if (a.vis === 'gone') {
      const p = offscreen(tx, ty, 240);
      a.x = a.px = p.x; a.y = a.py = p.y; a.trail = [];
      a.visT0 = now;
    } else a.visT0 = now - 450 * a.vf;
    a.vis = 'in';
  }

  function startJob(agent, atom, dist) {
    const r0 = atom.el.getBoundingClientRect();
    summon(agent, r0.left, r0.top);
    agent.idleSince = 0;
    atom.state = 'active';
    live.add(atom);
    agent.job = { atom, step: 'fly', t0: now, dur: clamp(dist * 0.9, 260, 700) };
    agent.shape = 'arrow';
    go(agent, () => { const r = atom.el.getBoundingClientRect(); return { x: r.left, y: r.top }; }, agent.job.dur);
  }

  function runJob(a) {
    const j = a.job, atom = j.atom, r = atom.el.getBoundingClientRect();
    if (j.step === 'fly' && now - j.t0 >= j.dur) {
      j.step = 'draw'; j.t0 = now; j.dur = clamp(260 + Math.hypot(r.width, r.height) * 0.25, 320, 650);
      a.shape = 'cross'; a.tween = null; atom.alpha = 1;
    }
    if (j.step === 'draw') {
      const p = clamp((now - j.t0) / j.dur, 0, 1), e = EASE_IN_OUT(p);
      atom.draw = e;
      if (atom.kind === 'media') atom.fill = e;
      a.x = r.left + r.width * e; a.y = r.top + r.height * e;
      if (p === 1) {
        j.step = 'reveal'; j.t0 = now; j.fx = a.x; j.fy = a.y;
        j.dur = atom.kind === 'text' ? clamp(atom.el.textContent.trim().length * 30, 320, 900) : 480;
        a.shape = atom.kind === 'text' ? 'ibeam' : 'arrow';
        reveal(atom, j.dur);
      }
    }
    if (j.step === 'reveal') {
      const p = clamp((now - j.t0) / j.dur, 0, 1);
      if (atom.kind === 'text') { a.x = r.left + r.width * p; a.y = r.top + r.height / 2; }
      else {
        const e = EASE_OUT(p);
        a.x = j.fx + (r.left + r.width * 0.5 - j.fx) * e; a.y = j.fy + (r.top + r.height * 0.55 - j.fy) * e;
        atom.fill = 1 - p;
      }
      if (p === 1) { finish(atom); a.job = null; a.shape = 'arrow'; }
    }
  }

  // Queue atoms as they scroll into view. Plain rect checks rather than an
  // IntersectionObserver, which treats clip-path animated elements as hidden.
  let lastScan = 0;
  function scan() {
    if (now - lastScan < 100) return;
    lastScan = now;
    for (const atom of atoms) {
      if (atom.state !== 'pending') continue;
      const r = atom.el.getBoundingClientRect();
      const visible = Math.min(r.bottom, H) - Math.max(r.top, 0);
      if (r.width && visible > Math.min(r.height, H) * 0.12 && r.right > 0 && r.left < W) { atom.state = 'queued'; queue.push(atom); }
    }
  }

  let pendingInView = 0;
  function assign() {
    const free = agents.filter(a => !a.job);
    // Big blocks (title, portrait, cards) get blocked out first, then the details.
    queue.sort((a, b) => b.big - a.big || a.order - b.order);
    pendingInView = 0;
    for (let i = 0; i < queue.length; i++) {
      const atom = queue[i], r = atom.el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > H) continue;
      pendingInView++;
      atom.since ||= now;
      // Too much to build at once (fast scroll): skip the show for stragglers.
      if (now - atom.since > 2600) { queue.splice(i--, 1); reveal(atom, 350); finish(atom); continue; }
      if (!free.length) continue;
      let best = 0, bestD = Infinity;
      free.forEach((a, k) => { const d = (a.x - r.left) ** 2 + (a.y - r.top) ** 2; if (d < bestD) { bestD = d; best = k; } });
      queue.splice(i--, 1);
      const agent = free.splice(best, 1)[0];
      if (agent.vis === 'gone') bestD = Math.min(bestD, 400 ** 2);
      startJob(agent, atom, Math.sqrt(bestD));
    }
  }

  // Finale: once per visit, the flock circles the featured card, then leaves.
  let orbitUntil = 0, orbitPlayed = false;
  const reelVisible = () => { const rr = reel?.getBoundingClientRect(); return rr && rr.top < H * 0.75 && rr.bottom > H * 0.25 ? rr : null; };

  function idle(a, i) {
    const rr = now < orbitUntil && reelVisible();
    if (rr) {
      const ang = now / 1300 + (i / agents.length) * Math.PI * 2;
      const tx = rr.left + rr.width / 2 + Math.cos(ang) * (rr.width / 2 + a.orbit);
      const ty = rr.top + rr.height / 2 + Math.sin(ang * 1.3) * (rr.height / 2 + a.orbit);
      summon(a, tx, ty);
      a.tween = null;
      a.x += (tx - a.x) * 0.06; a.y += (ty - a.y) * 0.06;
      a.idleSince = now;
      return;
    }
    // Nothing left to build on screen: vanish after a short, staggered pause.
    if (a.vis !== 'in') return;
    a.idleSince ||= now;
    if (now - a.idleSince > 350 + a.stagger) leave(a);
  }

  function drawSprite(a, x, y, alpha, tilt) {
    ctx.save();
    ctx.globalAlpha = alpha * a.vf;
    ctx.translate(x, y);
    ctx.transform(1 - Math.abs(tilt) * 0.35, tilt * 0.18, 0, 1, 0, 0);
    ctx.scale(size * (0.35 + 0.65 * a.vf), size * (0.35 + 0.65 * a.vf));
    ctx.drawImage(a.sprite, -3, -2, 26, 30);
    ctx.restore();
  }
  function drawAgent(a) {
    if (a.vis === 'gone') return;
    const tilt = clamp((a.x - a.px) / 18, -1, 1);
    const speed = Math.hypot(a.x - a.px, a.y - a.py);
    const bob = Math.sin(now / 600 + a.phase) * 1.5;
    if (a.shape === 'arrow') {
      if (speed > 3) a.trail.forEach((t, k) => drawSprite(a, t.x, t.y, 0.04 + (k / a.trail.length) * 0.16, tilt));
      drawSprite(a, a.x, a.y + bob, 1, tilt);
      return;
    }
    ctx.save();
    ctx.globalAlpha = a.vf;
    ctx.translate(a.x, a.y);
    ctx.lineCap = 'round';
    const lines = a.shape === 'cross'
      ? [[-7, 0, 7, 0], [0, -7, 0, 7]]
      : [[0, -9, 0, 9], [-3, -9, 3, -9], [-3, 9, 3, 9]];
    for (const [w, color] of [[3.2, 'rgba(0,0,0,.65)'], [1.4, '#ffffff']]) {
      ctx.lineWidth = w; ctx.strokeStyle = color; ctx.beginPath();
      lines.forEach(([x1, y1, x2, y2]) => { ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); });
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawBox(atom, guides) {
    const r = atom.el.getBoundingClientRect();
    if (r.bottom < -60 || r.top > H + 60) return;
    const x = Math.round(r.left) + 0.5, y = Math.round(r.top) + 0.5, w = r.width * atom.draw, h = r.height * atom.draw, al = atom.alpha;
    if (guides) {
      ctx.strokeStyle = `rgba(${BLUE},${0.2 * al})`; ctx.lineWidth = 1; ctx.beginPath();
      ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.moveTo(0, y + h); ctx.lineTo(W, y + h); ctx.moveTo(x, 0); ctx.lineTo(x, H);
      ctx.stroke();
    }
    if (atom.fill > 0) {
      const g = ctx.createLinearGradient(x, y, x + w, y + h);
      g.addColorStop(0, `rgba(160,185,215,${0.42 * atom.fill * al})`);
      g.addColorStop(1, `rgba(90,120,165,${0.32 * atom.fill * al})`);
      ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
    }
    ctx.strokeStyle = `rgba(${BLUE},${0.95 * al})`; ctx.lineWidth = 1; ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = `rgba(255,255,255,${al})`;
    for (const [hx, hy] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) { ctx.fillRect(hx - 2.5, hy - 2.5, 5, 5); ctx.strokeRect(hx - 2.5, hy - 2.5, 5, 5); }
    if (atom.draw > 0.6) {
      const label = `${Math.round(r.width)} × ${Math.round(r.height)}`;
      ctx.font = '600 10px Manrope, sans-serif';
      const pw = ctx.measureText(label).width + 12;
      const px = Math.max(x, x + w / 2 - pw / 2), py = Math.min(y + h + 6, H - 20);
      ctx.fillStyle = `rgba(${BLUE},${0.95 * al})`;
      ctx.beginPath(); ctx.roundRect ? ctx.roundRect(px, py, pw, 16, 3) : ctx.rect(px, py, pw, 16); ctx.fill();
      ctx.fillStyle = `rgba(255,255,255,${al})`; ctx.fillText(label, px + 6, py + 11.5);
    }
  }

  function drawRulers(al) {
    ctx.save();
    ctx.globalAlpha = al;
    ctx.fillStyle = 'rgba(18,96,210,.92)';
    ctx.fillRect(0, 0, W, 15); ctx.fillRect(0, 15, 15, H);
    ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 1; ctx.beginPath();
    for (let x = 20; x < W; x += 10) { const t = x % 100 === 0 ? 9 : x % 50 === 0 ? 6 : 3; ctx.moveTo(x + 0.5, 15); ctx.lineTo(x + 0.5, 15 - t); }
    for (let y = 20; y < H; y += 10) { const t = y % 100 === 0 ? 9 : y % 50 === 0 ? 6 : 3; ctx.moveTo(15, y + 0.5); ctx.lineTo(15 - t, y + 0.5); }
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.font = '8px ui-monospace, monospace';
    for (let x = 100; x < W; x += 100) ctx.fillText(String(x), x + 2, 8);
    const gx = Math.round(guideX()) + 0.5;
    ctx.strokeStyle = 'rgba(227,43,60,.85)'; ctx.beginPath(); ctx.moveTo(gx, 15); ctx.lineTo(gx, H); ctx.stroke();
    ctx.restore();
  }

  let raf = 0;
  const frame = t => {
    now = t;
    raf = requestAnimationFrame(frame);
    if (!loaded && now - start > 1150) { loaded = true; onLoaded(); }
    if (loaded) { scan(); assign(); }
    if (intro && !introDoneAt && loaded && introAtoms.every(a => a.state === 'done')) introDoneAt = now;
    rulers = !intro ? 0 : introDoneAt ? clamp(1 - (now - introDoneAt - 300) / 500, 0, 1) : clamp((now - start - 150) / 400, 0, 1);

    if (loaded && !orbitPlayed && !pendingInView && !agents.some(a => a.job) && reelVisible()) { orbitPlayed = true; orbitUntil = now + 3200; }

    agents.forEach((a, i) => {
      if (a.vis === 'in') a.vf = EASE_OUT(clamp((now - a.visT0) / 450, 0, 1));
      else if (a.vis === 'leaving') {
        a.vf = 1 - EASE_IN(clamp((now - a.visT0) / 650, 0, 1));
        if (a.vf <= 0) { a.vis = 'gone'; a.tween = null; a.trail = []; }
      }
      if (a.vis === 'gone' && !a.job) { if (loaded) idle(a, i); return; }
      a.px = a.x; a.py = a.y;
      if (a.tween) {
        const tw = a.tween, p = clamp((now - tw.t0) / tw.dur, 0, 1), e = tw.ease(p), to = tw.to();
        a.x = tw.fx + (to.x - tw.fx) * e; a.y = tw.fy + (to.y - tw.fy) * e;
        if (p === 1) a.tween = null;
      }
      if (a.job) runJob(a); else if (loaded) idle(a, i);
      a.trail.push({ x: a.px, y: a.py });
      if (a.trail.length > 4) a.trail.shift();
    });

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (rulers > 0) drawRulers(rulers);
    live.forEach(atom => {
      if (atom.state === 'done') {
        atom.alpha = 1 - (now - atom.fadeT) / 350;
        if (atom.alpha <= 0) { live.delete(atom); return; }
      }
      drawBox(atom, rulers > 0 && atom.intro);
    });
    agents.forEach(drawAgent);
  };
  raf = requestAnimationFrame(frame);

  return {
    setHidden(hidden) { canvas.style.opacity = hidden ? '0' : '1'; },
    destroy() {
      cancelAnimationFrame(raf);
      removeEventListener('resize', resize);
      atoms.forEach(a => { a.el.classList.remove('bw-pending'); a.anim?.finish(); });
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!loaded) onLoaded();
    },
  };
}
