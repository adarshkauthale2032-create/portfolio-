// Browser test: launcher, chat window and streaming on desktop, tablet and mobile viewports.
// Uses the locally installed Chrome (CHROME_PATH to override) and a mock AI backend,
// so it runs without Ollama or Supabase:  npm run test:e2e
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';

const SITE_PORT = 5199;
const MOCK_PORT = 8799;
const CHROME = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(existsSync);

let mock, site, browser;
const requests = [];

before(async () => {
  mock = http.createServer((req, res) => {
    if (req.url === '/api/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ status: 'ok' })); }
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', async () => {
      requests.push(JSON.parse(body));
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('event: meta\ndata: {"conversation_id":"x","source":"portfolio_rag","sources":[]}\n\n');
      for (const word of '**Adarsh** builds full-stack apps with React and Node.js.'.split(' ')) {
        if (res.destroyed) return;
        res.write(`event: token\ndata: ${JSON.stringify({ text: word + ' ' })}\n\n`);
        await new Promise(r => setTimeout(r, 60));
      }
      res.end('event: done\ndata: {"source":"portfolio_rag","persisted":true}\n\n');
    });
  }).listen(MOCK_PORT);
  site = spawn(process.execPath, ['live_preview.js', String(SITE_PORT)], { env: { ...process.env, AI_BACKEND_URL: `http://127.0.0.1:${MOCK_PORT}` }, stdio: 'pipe' });
  await new Promise(resolve => site.stdout.once('data', resolve));
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
});

after(async () => {
  await browser?.close();
  site?.kill();
  mock?.close();
});

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900, mobile: false },
  { name: 'tablet', width: 820, height: 1180, mobile: false },
  { name: 'mobile', width: 390, height: 844, mobile: true },
  { name: 'small mobile', width: 320, height: 640, mobile: true },
];

for (const vp of VIEWPORTS) {
  test(`chat works and fits the screen on ${vp.name} (${vp.width}x${vp.height})`, { skip: !CHROME && 'Chrome not found' }, async () => {
    const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.mobile, hasTouch: vp.mobile, reducedMotion: 'reduce' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${SITE_PORT}/`, { waitUntil: 'networkidle' });

    // Launcher: fixed, bottom-right, inside the viewport, not covering the whole page.
    const launcher = page.getByRole('button', { name: 'Open AI assistant' });
    await launcher.waitFor();
    const lb = await launcher.boundingBox();
    assert.ok(lb.x + lb.width <= vp.width && lb.y + lb.height <= vp.height, 'launcher inside viewport');
    assert.ok(vp.width - (lb.x + lb.width) < 40 && vp.height - (lb.y + lb.height) < 40, 'launcher is bottom-right');
    assert.ok(lb.width <= 64, 'launcher stays small');

    await launcher.click();
    const dialog = page.getByRole('dialog', { name: 'AI portfolio assistant' });
    await dialog.waitFor({ state: 'visible' });
    await page.waitForTimeout(400);
    const db = await dialog.boundingBox();
    assert.ok(db.x >= -1 && db.y >= -1 && db.x + db.width <= vp.width + 1 && db.y + db.height <= vp.height + 1, `chat window inside viewport: ${JSON.stringify(db)}`);
    if (vp.mobile) assert.ok(db.width >= vp.width - 1 && db.height >= vp.height - 1, 'full-screen sheet on phones');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 0, `no horizontal overflow (${overflow}px)`);

    // Welcome message, suggestions, and composer controls are present.
    await dialog.getByText("Hey! I'm Adarsh's chatbot.", { exact: false }).waitFor();
    assert.equal(await dialog.getByRole('group', { name: 'Suggested questions' }).getByRole('button').count(), 5);
    for (const name of ['Start voice input', 'Send message', 'Clear conversation', 'Minimize chat']) {
      assert.ok(await dialog.getByRole('button', { name }).isVisible(), `${name} visible`);
    }

    // Ask a suggested question: stop button appears while streaming, markdown renders, timestamps shown.
    await dialog.getByRole('button', { name: 'Tell me about yourself.' }).click();
    await dialog.getByRole('button', { name: 'Stop generating' }).waitFor();
    await dialog.locator('.chat-msg.is-done strong', { hasText: 'Adarsh' }).waitFor({ timeout: 5000 });
    assert.equal(await dialog.getByText('From the portfolio').count(), 1);
    assert.ok(await dialog.getByRole('button', { name: 'Copy answer' }).isVisible());
    assert.ok(await dialog.getByRole('button', { name: 'Regenerate answer' }).isVisible());
    assert.ok((await dialog.locator('.chat-msg time').count()) >= 3);
    assert.match(requests.at(-1).conversation_id, /^[0-9a-f-]{36}$/);
    assert.deepEqual(Object.keys(requests.at(-1)).sort(), ['conversation_id', 'input_mode', 'message', 'regenerate']);

    // Minimize closes it and gives focus back to the launcher.
    await dialog.getByRole('button', { name: 'Minimize chat' }).click();
    await page.getByRole('button', { name: 'Open AI assistant' }).waitFor();
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('stop generating keeps the partial answer and marks it stopped', { skip: !CHROME && 'Chrome not found' }, async () => {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' })).newPage();
  await page.goto(`http://127.0.0.1:${SITE_PORT}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Open AI assistant' }).click();
  const dialog = page.getByRole('dialog', { name: 'AI portfolio assistant' });
  await dialog.locator('textarea').fill('What do you build?');
  await dialog.locator('textarea').press('Enter');
  await dialog.locator('.chat-msg.is-streaming .md').waitFor();
  await dialog.getByRole('button', { name: 'Stop generating' }).click();
  await dialog.locator('.chat-msg.is-stopped').waitFor();
  assert.ok(await dialog.getByText('Stopped.').isVisible());
  assert.ok(await dialog.getByRole('button', { name: 'Send message' }).isVisible());
});

test('voice permission denial shows a helpful message', { skip: !CHROME && 'Chrome not found' }, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    window.SpeechRecognition = class { start() {} stop() {} abort() {} };
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('denied', 'NotAllowedError'); };
  });
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${SITE_PORT}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Open AI assistant' }).click();
  const dialog = page.getByRole('dialog', { name: 'AI portfolio assistant' });
  await dialog.getByRole('button', { name: 'Start voice input' }).click();
  await dialog.getByText('Microphone access was blocked', { exact: false }).waitFor();
  assert.equal(await dialog.locator('.mascot--listening').count(), 0, 'mascot must not show listening when the mic is inactive');
  await context.close();
});

test('opening plays the cursor build animation and the chat sits above everything', { skip: !CHROME && 'Chrome not found' }, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${SITE_PORT}/#portfolio`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Open AI assistant' }).click();
  // While building, parts are hidden until a cursor reaches them.
  await page.waitForFunction(() => document.querySelectorAll('.chat-window .bw-pending').length > 0, null, { timeout: 5000, polling: 50 });
  // Then everything is revealed and the build canvas is cleared.
  await page.waitForFunction(() => document.querySelectorAll('.chat-window .bw-pending').length === 0, null, { timeout: 10000 });
  const topmost = await page.evaluate(() => {
    const r = document.querySelector('.chat-window').getBoundingClientRect();
    return [[r.left + 10, r.top + 10], [r.left + r.width / 2, r.top + r.height / 2], [r.right - 10, r.bottom - 10]]
      .every(([x, y]) => document.elementFromPoint(x, y)?.closest('.chat-window'));
  });
  assert.ok(topmost, 'nothing on the page overlaps the open chat');
  const z = await page.evaluate(() => Number(getComputedStyle(document.querySelector('.chat-window')).zIndex));
  assert.ok(z > 300, `chat z-index ${z} is above the page swarm canvas (300)`);
  await context.close();
});

test('typing during the build skips straight to the finished window', { skip: !CHROME && 'Chrome not found' }, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${SITE_PORT}/#portfolio`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Open AI assistant' }).click();
  await page.waitForTimeout(150);
  await page.locator('.chat-window textarea').press('a');
  await page.waitForFunction(() => document.querySelectorAll('.chat-window .bw-pending').length === 0, null, { timeout: 500 });
  await context.close();
});

test('voice question is sent automatically and the answer is read aloud', { skip: !CHROME && 'Chrome not found' }, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    window.__spoken = [];
    // Fake microphone: "hears" a question shortly after start.
    window.SpeechRecognition = class {
      start() {
        setTimeout(() => {
          const result = Object.assign([{ transcript: 'Tell me about yourself' }], { isFinal: true });
          this.onresult?.({ resultIndex: 0, results: [result] });
          this.onend?.();
        }, 200);
      }
      stop() {} abort() {}
    };
    navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [] });
    // Fake speech engine: records what would be spoken.
    const synth = { speaking: false, paused: false, getVoices: () => [], pause() {}, resume() {}, cancel() {},
      speak(u) { window.__spoken.push(u.text); setTimeout(() => { u.onstart?.(); setTimeout(() => u.onend?.(), 50); }, 10); } };
    Object.defineProperty(window, 'speechSynthesis', { value: synth });
    window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
  });
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${SITE_PORT}/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Open AI assistant' }).click();
  const dialog = page.getByRole('dialog', { name: 'AI portfolio assistant' });
  await dialog.getByRole('button', { name: 'Start voice input' }).click();
  await dialog.locator('.chat-msg.is-user', { hasText: 'Tell me about yourself' }).waitFor({ timeout: 4000 });
  await page.waitForFunction(() => window.__spoken.join(' ').includes('Adarsh builds full-stack apps'), null, { timeout: 6000 });
  const spoken = await page.evaluate(() => window.__spoken.join(' '));
  assert.ok(!spoken.includes('**'), 'markdown is not read out');
  assert.equal(requests.at(-1).input_mode, 'voice', 'voice questions are recorded as voice');
  await context.close();
});
