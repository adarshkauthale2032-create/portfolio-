import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdown, parseInline, safeHref } from '../../src/chat/lib/markdown.mjs';
import { ChatError, createSSEParser, newConversationId, streamChat } from '../../src/chat/lib/api.mjs';

// ---------- markdown ----------
test('parses headings, lists, code and inline marks', () => {
  const blocks = parseMarkdown('## Stack\n\n- **React** with `hooks`\n- Node\n\n1. one\n2. two\n\n```python\nprint(1)\n```\n\nDone *now*.');
  assert.deepEqual(blocks.map(b => b.type), ['heading', 'list', 'list', 'code', 'paragraph']);
  assert.equal(blocks[1].ordered, false);
  assert.equal(blocks[2].ordered, true);
  assert.equal(blocks[3].lang, 'python');
  assert.equal(blocks[3].text, 'print(1)');
  assert.deepEqual(blocks[1].items[0].map(n => n.type), ['strong', 'text', 'code']);
});

test('unterminated code fence while streaming still renders as code', () => {
  const [block] = parseMarkdown('```js\nconst a = 1;');
  assert.equal(block.type, 'code');
  assert.equal(block.closed, false);
});

test('raw HTML is kept as text, never markup', () => {
  const [p] = parseMarkdown('<img src=x onerror=alert(1)>');
  assert.equal(p.children[0].type, 'text');
  assert.equal(p.children[0].text, '<img src=x onerror=alert(1)>');
});

test('only safe link protocols are allowed', () => {
  assert.equal(safeHref('https://example.com'), 'https://example.com');
  assert.equal(safeHref('mailto:a@b.c'), 'mailto:a@b.c');
  assert.equal(safeHref('javascript:alert(1)'), null);
  const nodes = parseInline('[x](javascript:alert(1))');
  assert.ok(nodes.every(n => n.type !== 'link'));
});

// ---------- SSE ----------
test('SSE parser handles events split across chunks', () => {
  const p = createSSEParser();
  assert.deepEqual(p.feed('event: token\ndata: {"te'), []);
  const events = p.feed('xt":"Hi"}\n\nevent: done\ndata: {"source":"general_knowledge"}\n\n');
  assert.deepEqual(events, [{ event: 'token', data: { text: 'Hi' } }, { event: 'done', data: { source: 'general_knowledge' } }]);
});

function streamResponse(chunks, init = {}) {
  const enc = new TextEncoder();
  const body = new ReadableStream({ start(c) { chunks.forEach(x => c.enqueue(enc.encode(x))); c.close(); } });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' }, ...init });
}

test('streamChat posts the documented request and yields events', async () => {
  let request;
  const fetchImpl = async (url, opts) => { request = { url, body: JSON.parse(opts.body) }; return streamResponse(['event: meta\ndata: {"source":"mixed"}\n\n', 'event: token\ndata: {"text":"Hey"}\n\nevent: done\ndata: {}\n\n']); };
  const events = [];
  await streamChat({ conversationId: 'c1', message: 'hi', fetchImpl, onEvent: e => events.push(e.event) });
  assert.equal(request.url, '/api/chat/stream');
  assert.deepEqual(request.body, { conversation_id: 'c1', message: 'hi', regenerate: false, input_mode: 'text' });
  assert.deepEqual(events, ['meta', 'token', 'done']);
});

test('streamChat surfaces the server error message (e.g. rate limit)', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ error: { code: 'rate_limited', message: 'Slow down' } }), { status: 429, headers: { 'Retry-After': '20' } });
  await assert.rejects(streamChat({ conversationId: 'c', message: 'x', fetchImpl, onEvent() {} }), e => e instanceof ChatError && e.code === 'rate_limited' && e.retryAfter === 20);
});

test('streamChat reports a network failure in friendly words', async () => {
  const fetchImpl = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(streamChat({ conversationId: 'c', message: 'x', fetchImpl, onEvent() {} }), e => e.code === 'network' && /can’t reach/.test(e.message));
});

test('stop generating aborts the request', async () => {
  const controller = new AbortController();
  const fetchImpl = (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
  const pending = streamChat({ conversationId: 'c', message: 'x', fetchImpl, signal: controller.signal, onEvent() {} });
  controller.abort();
  await assert.rejects(pending, e => e.name === 'AbortError');
});

test('conversation ids are random UUIDs', () => {
  const a = newConversationId();
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(a, newConversationId());
});
