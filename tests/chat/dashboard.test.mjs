import { test } from 'node:test';
import assert from 'node:assert/strict';
import { delta, niceTicks, parseAuthHash, shortId } from '../../src/dashboard/lib.mjs';
import { SESSION_IDLE_MS, chatIdentity, getIds, track, trackingAllowed } from '../../src/analytics.mjs';

function fakeWindow({ nav = {}, store = {} } = {}) {
  const data = { ...store };
  const sent = [];
  return {
    sent, data,
    navigator: { sendBeacon: (url, blob) => { sent.push({ url, blob }); return true; }, ...nav },
    localStorage: { getItem: k => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, removeItem: k => { delete data[k]; } },
    location: { pathname: '/' },
    document: { referrer: 'https://www.linkedin.com/' },
  };
}

test('magic-link hash: token, expired link, nothing', () => {
  assert.deepEqual(parseAuthHash('#access_token=abc&refresh_token=r&type=magiclink'), { accessToken: 'abc' });
  assert.match(parseAuthHash('#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid').error, /expired or was already used/);
  assert.deepEqual(parseAuthHash(''), {});
  assert.deepEqual(parseAuthHash('#knowledge'), {});
});

test('delta compares with the previous period', () => {
  assert.deepEqual(delta(15, 10), { text: '+50%', dir: 'up' });
  assert.deepEqual(delta(5, 10), { text: '−50%', dir: 'down' });
  assert.deepEqual(delta(3, 0), { text: 'New', dir: 'up' });
  assert.deepEqual(delta(0, 0), { text: 'No change', dir: 'flat' });
  assert.equal(delta(null, 3), null);
});

test('niceTicks gives clean integer axes', () => {
  assert.deepEqual(niceTicks(0), [0, 1]);
  assert.deepEqual(niceTicks(7), [0, 2, 4, 6, 8]);
  assert.deepEqual(niceTicks(130), [0, 50, 100, 150]);
  assert.equal(shortId('a3f9c2d1-0000-4000-8000-000000000000'), '#a3f9c2');
});

test('visitor ID is stable; session rolls over after 30 idle minutes', () => {
  const win = fakeWindow();
  const a = getIds(win, 1000);
  const b = getIds(win, 1000 + 60_000);
  assert.equal(a.visitorId, b.visitorId);
  assert.equal(a.sessionId, b.sessionId);
  assert.equal(b.newSession, false);
  const c = getIds(win, 1000 + 60_000 + SESSION_IDLE_MS + 1);
  assert.equal(c.visitorId, a.visitorId);
  assert.notEqual(c.sessionId, a.sessionId);
});

test('privacy signals, automation and the owner opt-out disable tracking', () => {
  assert.equal(trackingAllowed(fakeWindow()), true);
  assert.equal(trackingAllowed(fakeWindow({ nav: { globalPrivacyControl: true } })), false);
  assert.equal(trackingAllowed(fakeWindow({ nav: { doNotTrack: '1' } })), false);
  assert.equal(trackingAllowed(fakeWindow({ nav: { webdriver: true } })), false);
  const owner = fakeWindow({ store: { 'ak-no-track': '1' } });
  assert.equal(track('pageview', undefined, { win: owner }), false);
  assert.equal(owner.sent.length, 0);
  assert.deepEqual(chatIdentity(owner), {});
});

test('track sends an anonymous beacon with the referrer only on page views', async () => {
  const win = fakeWindow();
  track('pageview', undefined, { win });
  track('section', 'About', { win });
  const [pv, sec] = await Promise.all(win.sent.map(s => s.blob.text().then(JSON.parse)));
  assert.equal(win.sent[0].url, '/api/track');
  assert.equal(pv.event, 'pageview');
  assert.equal(pv.referrer, 'https://www.linkedin.com/');
  assert.equal(sec.label, 'About');
  assert.equal(sec.referrer, undefined);
  assert.deepEqual(Object.keys(pv).sort(), ['event', 'path', 'referrer', 'session_id', 'visitor_id']);
  assert.deepEqual(Object.keys(chatIdentity(win)).sort(), ['session_id', 'visitor_id']);
});
