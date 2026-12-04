// "Live build" opening for the chat window, in the same style as the page's cursor swarm
// (src/swarm.js): 3D cursors fly out of the launcher, drag a blueprint frame for the window,
// then block out each part (box + size label), type the text in or fade the media in, and leave.
import { BLUE, EASE_IN, EASE_IN_OUT, EASE_OUT, PALETTE, clamp, sprite } from '../swarm.js';

const TEXTY = el => !el.matches('svg, textarea, input, .mascot, .chat-mic, .chat-send, .chat-head-actions, .chat-avatar') && !!el.textContent.trim() && !el.querySelector('svg, textarea, input, img');

export function createElementBuild(canvas, { frame, atoms: elements, origin, cursors = 6, onDone = () => {} }) {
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

  let now = performance.now();
  const t0 = now;
  const sprites = PALETTE.map(c => sprite(c, dpr * 2));
  const size = W < 800 ? 0.75 : 0.85;
  const go = (a, to, dur, ease = EASE_OUT) => { a.tween = { fx: a.x, fy: a.y, to: typeof to === 'function' ? to : () => to, t0: now, dur, ease }; };

  const agents = Array.from({ length: cursors }, (_, i) => ({
    x: origin.x + (Math.random() - 0.5) * 30, y: origin.y + (Math.random() - 0.5) * 30, px: origin.x, py: origin.y,
    sprite: sprites[i % sprites.length], shape: 'arrow', trail: [], tween: null, job: null, vf: 0, visT0: now + i * 40, leaving: false, phase: Math.random() * 6,
  }));

  // Everything starts hidden, exactly like the page sections before their cursor arrives.
  const atoms = elements.map((el, order) => {
    el.classList.add('bw-pending');
    return { el, order, kind: TEXTY(el) ? 'text' : 'media', state: 'pending', draw: 0, alpha: 0, fill: 0 };
  });
  const live = new Set();
  const frameAtom = { el: frame, kind: 'frame', state: 'active', draw: 0, alpha: 1, fill: 0.6 };
  live.add(frameAtom);
  const FRAME_MS = 520;
  frame.animate([{ clipPath: 'inset(100% 0 0 100%)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: FRAME_MS, easing: 'cubic-bezier(.65,0,.35,1)' });

  // Cursor 0 drags the window frame from the launcher corner to its top-left.
  const lead = agents[0];
  lead.job = { atom: frameAtom, step: 'frame', t0: now };

  function reveal(atom, dur) {
    const el = atom.el;
    el.classList.remove('bw-pending');
    atom.anim = atom.kind === 'text'
      ? el.animate([{ clipPath: 'inset(-25% 100% -25% -4%)' }, { clipPath: 'inset(-25% -4% -25% -4%)' }], { duration: dur, easing: `steps(${clamp(el.textContent.trim().length, 6, 28)}, end)`, fill: 'backwards' })
      : el.animate([{ opacity: 0, filter: 'blur(8px) brightness(1.6)' }, { opacity: 1, filter: 'blur(0px) brightness(1)' }], { duration: dur, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'backwards' });
  }
  function done(atom) { atom.el.classList.remove('bw-pending'); atom.state = 'done'; atom.fadeT = now; }

  function startJob(a, atom) {
    atom.state = 'active';
    live.add(atom);
    const r = atom.el.getBoundingClientRect();
    const dur = clamp(Math.hypot(a.x - r.left, a.y - r.top) * 0.7, 160, 380);
    a.job = { atom, step: 'fly', t0: now, dur };
    a.shape = 'arrow';
    go(a, () => { const rr = atom.el.getBoundingClientRect(); return { x: rr.left, y: rr.top }; }, dur);
  }

  function runJob(a) {
    const j = a.job, atom = j.atom, r = atom.el.getBoundingClientRect();
    if (j.step === 'frame') {
      const p = clamp((now - j.t0) / FRAME_MS, 0, 1), e = EASE_IN_OUT(p);
      atom.draw = e;
      a.shape = 'cross';
      a.x = r.right - r.width * e; a.y = r.bottom - r.height * e;
      if (p === 1) { atom.state = 'done'; atom.fadeT = now; a.job = null; a.shape = 'arrow'; }
      return;
    }
    if (j.step === 'fly' && now - j.t0 >= j.dur) {
      j.step = 'draw'; j.t0 = now; j.dur = clamp(180 + Math.hypot(r.width, r.height) * 0.4, 220, 420);
      a.shape = 'cross'; a.tween = null; atom.alpha = 1;
    }
    if (j.step === 'draw') {
      const p = clamp((now - j.t0) / j.dur, 0, 1), e = EASE_IN_OUT(p);
      atom.draw = e;
      if (atom.kind === 'media') atom.fill = e;
      a.x = r.left + r.width * e; a.y = r.top + r.height * e;
      if (p === 1) {
        j.step = 'reveal'; j.t0 = now; j.fx = a.x; j.fy = a.y;
        j.dur = atom.kind === 'text' ? clamp(atom.el.textContent.trim().length * 9, 260, 620) : 360;
        a.shape = atom.kind === 'text' ? 'ibeam' : 'arrow';
        reveal(atom, j.dur);
      }
    }
    if (j.step === 'reveal') {
      const p = clamp((now - j.t0) / j.dur, 0, 1);
      if (atom.kind === 'text') { a.x = r.left + r.width * p; a.y = r.top + r.height / 2; }
      else { const e = EASE_OUT(p); a.x = j.fx + (r.left + r.width / 2 - j.fx) * e; a.y = j.fy + (r.top + r.height * 0.55 - j.fy) * e; atom.fill = 1 - p; }
      if (p === 1) { done(atom); a.job = null; a.shape = 'arrow'; }
    }
  }

  const leave = a => {
    a.leaving = true; a.visT0 = now;
    go(a, { x: origin.x + (Math.random() - 0.5) * 60, y: origin.y + (Math.random() - 0.5) * 40 }, 420, EASE_IN);
  };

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
    if (a.vf <= 0) return;
    const tilt = clamp((a.x - a.px) / 18, -1, 1);
    if (a.shape === 'arrow') {
      if (Math.hypot(a.x - a.px, a.y - a.py) > 3) a.trail.forEach((t, k) => drawSprite(a, t.x, t.y, 0.04 + (k / a.trail.length) * 0.16, tilt));
      drawSprite(a, a.x, a.y + Math.sin(now / 600 + a.phase) * 1.5, 1, tilt);
      return;
    }
    ctx.save();
    ctx.globalAlpha = a.vf;
    ctx.translate(a.x, a.y);
    ctx.lineCap = 'round';
    const lines = a.shape === 'cross' ? [[-7, 0, 7, 0], [0, -7, 0, 7]] : [[0, -9, 0, 9], [-3, -9, 3, -9], [-3, 9, 3, 9]];
    for (const [w, color] of [[3.2, 'rgba(0,0,0,.65)'], [1.4, '#ffffff']]) {
      ctx.lineWidth = w; ctx.strokeStyle = color; ctx.beginPath();
      lines.forEach(([x1, y1, x2, y2]) => { ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); });
      ctx.stroke();
    }
    ctx.restore();
  }
  function drawBox(atom) {
    const r = atom.el.getBoundingClientRect();
    const al = atom.alpha;
    let x, y, w, h;
    if (atom.kind === 'frame') { w = r.width * atom.draw; h = r.height * atom.draw; x = Math.round(r.right - w) + 0.5; y = Math.round(r.bottom - h) + 0.5; }
    else { x = Math.round(r.left) + 0.5; y = Math.round(r.top) + 0.5; w = r.width * atom.draw; h = r.height * atom.draw; }
    if (atom.fill > 0 && atom.kind !== 'frame') {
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
      const px = clamp(x + w / 2 - pw / 2, 2, W - pw - 2), py = atom.kind === 'frame' ? Math.max(y - 22, 2) : Math.min(y + h + 6, H - 20);
      ctx.fillStyle = `rgba(${BLUE},${0.95 * al})`;
      ctx.beginPath(); ctx.roundRect ? ctx.roundRect(px, py, pw, 16, 3) : ctx.rect(px, py, pw, 16); ctx.fill();
      ctx.fillStyle = `rgba(255,255,255,${al})`; ctx.fillText(label, px + 6, py + 11.5);
    }
  }

  let raf = 0;
  let finished = false;
  let leavingAt = 0;
  const frameLoop = t => {
    now = t;
    raf = requestAnimationFrame(frameLoop);
    // Hand out the next part to every free cursor once the frame is in place.
    if (now - t0 > FRAME_MS * 0.6) {
      for (const a of agents) {
        if (a.job || a.leaving) continue;
        const next = atoms.find(x => x.state === 'pending');
        if (!next) break;
        startJob(a, next);
      }
    }
    const allDone = frameAtom.state === 'done' && atoms.every(x => x.state === 'done');
    if (allDone && !leavingAt) { leavingAt = now; agents.forEach(leave); }

    agents.forEach(a => {
      a.vf = a.leaving ? 1 - EASE_IN(clamp((now - a.visT0) / 420, 0, 1)) : EASE_OUT(clamp((now - a.visT0) / 300, 0, 1));
      a.px = a.x; a.py = a.y;
      if (a.tween) {
        const tw = a.tween, p = clamp((now - tw.t0) / tw.dur, 0, 1), e = tw.ease(p), to = tw.to();
        a.x = tw.fx + (to.x - tw.fx) * e; a.y = tw.fy + (to.y - tw.fy) * e;
        if (p === 1) a.tween = null;
      }
      if (a.job) runJob(a);
      else if (!a.leaving && !a.tween) { a.x += Math.sin(now / 300 + a.phase) * 0.3; }
      a.trail.push({ x: a.px, y: a.py });
      if (a.trail.length > 4) a.trail.shift();
    });

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    live.forEach(atom => {
      if (atom.state === 'done') {
        atom.alpha = 1 - (now - atom.fadeT) / 300;
        if (atom.alpha <= 0) { live.delete(atom); return; }
      }
      drawBox(atom);
    });
    agents.forEach(drawAgent);
    if (leavingAt && now - leavingAt > 460 && !live.size) api.finish();
  };
  raf = requestAnimationFrame(frameLoop);

  const api = {
    /** Stop now and show everything (close, typing, reduced motion). */
    finish() {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(raf);
      removeEventListener('resize', resize);
      atoms.forEach(a => { a.el.classList.remove('bw-pending'); a.anim?.finish(); });
      frame.getAnimations().forEach(an => { if (an.effect?.getKeyframes?.()[0]?.clipPath) an.finish(); });
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      onDone();
    },
    get running() { return !finished; },
  };
  return api;
}
