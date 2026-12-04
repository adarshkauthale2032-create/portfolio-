// Browser test: owner dashboard sign-in (magic link), analytics, conversations, knowledge base,
// plus the public site's anonymous tracking. Uses a mock backend: no Supabase or email needed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';

const SITE_PORT = 5198;
const MOCK_PORT = 8798;
const CHROME = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(existsSync);
const OWNER = 'owner@example.com';
const VALID_TOKEN = 'valid-magic-link-access-token-123456';

const days = Array.from({ length: 30 }, (_, i) => {
  const d = new Date(Date.UTC(2026, 10, 5 + i));
  return { day: d.toISOString().slice(0, 10), visitors: 3 + (i % 7) * 2, visits: 4 + (i % 7) * 3, page_views: 6 + i, questions: i % 4 };
});
const ANALYTICS = {
  from: '', to: '', tz: 'UTC', days: 30,
  totals: { unique_visitors: 128, visits: 190, page_views: 402, new_visitors: 101, returning_visitors: 27, questions: 64, chat_visitors: 22, conversations: 30, unanswered: 2, voice_questions: 9, project_opens: 41, resume_downloads: 7 },
  previous: { unique_visitors: 100, visits: 200, page_views: 300, questions: 0 },
  daily: days,
  sections: [{ name: 'Work', count: 120 }, { name: 'About', count: 80 }],
  projects: [{ name: 'ShipFast Commerce', count: 20 }],
  referrers: [{ name: 'Direct', count: 90 }, { name: 'linkedin.com', count: 40 }],
  countries: [{ name: 'IN', count: 70 }, { name: 'US', count: 20 }],
  devices: [{ name: 'desktop', count: 80 }, { name: 'mobile', count: 48 }],
  browsers: [{ name: 'Chrome', count: 90 }],
  routes: [{ name: 'portfolio_rag', count: 50 }, { name: 'general_knowledge', count: 14 }],
  top_questions: [{ question: 'What projects has Adarsh built?', count: 9, last_asked: new Date().toISOString(), answered: true }],
  unanswered_questions: [{ question: 'What is his notice period?', created_at: new Date().toISOString(), visitor_id: 'a3f9c2d1-0000-4000-8000-000000000000', conversation_id: '11111111-1111-4111-8111-111111111111' }],
};

let mock, site, browser;
const state = { signedIn: false, linkRequests: [], track: [], chat: [] };

const json = (res, code, body, headers = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };

before(async () => {
  mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const data = body ? JSON.parse(body.startsWith('{') ? body : '{}') : {};
      const authed = (req.headers.cookie || '').includes('ak_admin=ok');
      if (url.pathname === '/api/track') { state.track.push(data); res.writeHead(204); return res.end(); }
      if (url.pathname === '/api/health') return json(res, 200, { status: 'ok' });
      if (url.pathname === '/api/admin/magic-link') {
        if (data.email.toLowerCase() !== OWNER) return json(res, 403, { error: { code: 'not_registered', message: 'This email is not registered for the dashboard. Please contact the admin to get access.' } });
        state.linkRequests.push(data.email); return json(res, 200, { sent: true, message: 'A sign-in link is on its way.' });
      }
      if (url.pathname === '/api/admin/session' && req.method === 'POST') {
        if (req.headers['x-admin-request'] !== '1' || data.access_token !== VALID_TOKEN) return json(res, 401, { error: { code: 'unauthorized', message: 'This sign-in link is invalid or has expired. Please request a new one.' } });
        return json(res, 200, { authenticated: true, email: OWNER }, { 'Set-Cookie': 'ak_admin=ok; Path=/api/admin; HttpOnly; SameSite=Strict' });
      }
      if (url.pathname === '/api/admin/session') return json(res, 200, authed ? { authenticated: true, email: OWNER } : { authenticated: false, configured: true });
      if (url.pathname === '/api/admin/logout') return json(res, 200, { authenticated: false }, { 'Set-Cookie': 'ak_admin=; Path=/api/admin; Max-Age=0' });
      if (!authed) return json(res, 401, { error: { code: 'unauthorized', message: 'Please sign in.' } });
      if (url.pathname === '/api/admin/analytics') return json(res, 200, { ...ANALYTICS, days: Number(url.searchParams.get('days')) });
      if (url.pathname === '/api/admin/conversations') return json(res, 200, { conversations: [{ conversation_id: '11111111-1111-4111-8111-111111111111', visitor_id: 'a3f9c2d1-0000-4000-8000-000000000000', questions: 2, unanswered: 1, used_voice: true, first_question: 'What is his notice period?', started_at: new Date().toISOString(), last_at: new Date().toISOString() }] });
      if (url.pathname.startsWith('/api/admin/conversations/')) return json(res, 200, { messages: [{ question: 'What is his notice period?', answer: 'I couldn’t find that in the portfolio.', created_at: new Date().toISOString(), route: 'portfolio_rag', input_mode: 'voice', answered: false }] });
      if (url.pathname === '/api/admin/documents') return json(res, 200, { files: [{ path: 'CV_Adarsh.pdf', size: 120000, modified: Date.now() / 1000 }], knowledge_base: { documents: 34 }, embedding_model_ready: true, ingest: { state: 'idle', message: '' } });
      json(res, 404, { error: { code: 'not_found', message: 'nope' } });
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

const opts = { skip: !CHROME && 'Chrome not found' };
const base = `http://127.0.0.1:${SITE_PORT}`;

test('old /feed-data address redirects to the dashboard', opts, async () => {
  const res = await fetch(`${base}/feed-data`, { redirect: 'manual' });
  assert.equal(res.status, 301);
  assert.equal(res.headers.get('location'), '/dashboard#knowledge');
});

test('signed-out visitors only see the magic-link form', opts, async () => {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${base}/dashboard`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: /dashboard/i }).waitFor();
  assert.equal(await page.getByRole('tab').count(), 0, 'no dashboard content before sign-in');
  assert.equal(await page.locator('input[type=password]').count(), 0, 'no password field any more');
  await page.getByLabel('Email').fill('stranger@example.com');
  await page.getByRole('button', { name: 'Send sign-in link' }).click();
  await page.getByRole('alert').getByText('not registered for the dashboard. Please contact the admin').waitFor();
  await page.getByLabel('Email').fill('Owner@Example.com');
  await page.getByRole('button', { name: 'Send sign-in link' }).click();
  await page.getByText('A sign-in link is on its way').waitFor();
  assert.deepEqual(state.linkRequests, ['Owner@Example.com']);
  await page.context().close();
});

test('an expired or reused link shows a clear message', opts, async () => {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${base}/dashboard#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired`, { waitUntil: 'networkidle' });
  await page.getByText('expired or was already used').waitFor();
  assert.equal(new URL(page.url()).hash, '', 'error removed from the URL');
  await page.goto('about:blank');
  await page.goto(`${base}/dashboard#access_token=forged-token-000000000000000&type=magiclink`, { waitUntil: 'networkidle' });
  await page.getByText('invalid or has expired').waitFor();
  assert.equal(await page.getByRole('tab').count(), 0);
  await page.context().close();
});

for (const vp of [{ name: 'desktop', width: 1440, height: 900 }, { name: 'mobile', width: 390, height: 844, mobile: true }]) {
  test(`magic link opens the dashboard with charts and tabs (${vp.name})`, opts, async () => {
    const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: !!vp.mobile, hasTouch: !!vp.mobile });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`${base}/dashboard#access_token=${VALID_TOKEN}&refresh_token=r&type=magiclink`, { waitUntil: 'networkidle' });
    await page.getByText(`Signed in as`).waitFor();
    assert.equal(new URL(page.url()).hash, '', 'access token is removed from the URL');
    assert.equal(await page.evaluate(() => localStorage.getItem('ak-no-track')), '1', "owner's own visits are excluded after sign-in");

    // Overview: tiles, deltas, both charts, lists.
    await page.getByText('Unique visitors', { exact: true }).first().waitFor();
    await page.getByText('128', { exact: true }).waitFor();
    await page.getByText('+28%').waitFor();
    assert.equal(await page.locator('.chart svg').count(), 2);
    assert.equal(await page.locator('.chart svg path[stroke]').count(), 2, 'two line series');
    await page.getByText('What is his notice period?').waitFor();
    await page.getByText('India').waitFor();

    // Hover tooltip on the traffic chart.
    await page.locator('.chart svg').first().scrollIntoViewIfNeeded();
    const svg = await page.locator('.chart svg').first().boundingBox();
    if (vp.mobile) await page.touchscreen.tap(svg.x + svg.width / 2, svg.y + svg.height / 2);
    else await page.mouse.move(svg.x + svg.width / 2, svg.y + svg.height / 2);
    await page.locator('.chart-tip').first().waitFor();
    if (process.env.SCREENSHOTS) await page.locator('.dash-card').first().screenshot({ path: `${process.env.SCREENSHOTS}/traffic-${vp.name}.png` });

    // Table view for accessibility.
    await page.getByRole('button', { name: 'Table' }).click();
    assert.ok(await page.locator('.dash-table tbody tr').count() === 30);

    // Period filter reloads data.
    await page.getByRole('button', { name: '7 days' }).click();
    await page.waitForFunction(() => document.querySelector('.segmented .is-active')?.textContent === '7 days');

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 0, `no horizontal overflow (${overflow}px)`);
    if (process.env.SCREENSHOTS) await page.screenshot({ path: `${process.env.SCREENSHOTS}/dashboard-${vp.name}.png`, fullPage: true });

    // Unanswered question -> opens that conversation.
    await page.getByRole('button', { name: 'What is his notice period?' }).click();
    await page.getByRole('tab', { name: 'Conversations', selected: true }).waitFor();
    await page.locator('.visitor-id', { hasText: '#a3f9c2' }).waitFor();
    await page.getByText('I couldn’t find that in the portfolio.').waitFor();

    // Knowledge base tab: the former /feed-data tools.
    await page.getByRole('tab', { name: 'Knowledge base' }).click();
    await page.getByText('Drop files or whole folders here').waitFor();
    await page.getByText('CV_Adarsh.pdf').waitFor();
    await page.getByRole('button', { name: 'Choose folder' }).waitFor();

    // Reload keeps the session (cookie); sign out ends it.
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByText('Signed in as').waitFor();
    await page.getByRole('button', { name: /sign out/i }).click();
    await page.getByRole('button', { name: 'Send sign-in link' }).waitFor();
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('public portfolio sends anonymous page, section, project and chat events', opts, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  // Automated browsers are excluded from analytics; pretend to be a normal visitor here.
  await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
  const page = await context.newPage();
  state.track.length = 0;
  await page.goto(`${base}/`, { waitUntil: 'networkidle' });
  await page.locator('#portfolio').scrollIntoViewIfNeeded();
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: 'Open AI assistant' }).click();
  await page.waitForFunction(() => true);
  await page.waitForTimeout(500);
  const events = state.track.map(e => e.event);
  assert.ok(events.includes('pageview'), `pageview sent: ${events}`);
  assert.ok(events.includes('section'), `section sent: ${events}`);
  assert.ok(events.includes('chat_open'), `chat_open sent: ${events}`);
  const ids = new Set(state.track.map(e => e.visitor_id));
  assert.equal(ids.size, 1, 'one visitor ID per browser');
  for (const e of state.track) assert.deepEqual(Object.keys(e).filter(k => !['visitor_id', 'session_id', 'event', 'path', 'label', 'referrer'].includes(k)), []);
  // Owner opt-out: nothing is sent.
  await page.evaluate(() => localStorage.setItem('ak-no-track', '1'));
  state.track.length = 0;
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  assert.equal(state.track.length, 0, 'owner browser is not tracked');
  await context.close();
});
