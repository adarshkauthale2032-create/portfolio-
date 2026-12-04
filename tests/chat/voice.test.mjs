import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VoiceState, initialVoiceState, mascotMode, voiceErrorMessage, voiceReducer } from '../../src/chat/lib/voiceMachine.mjs';
import { createSpeechInput, mapPermissionError, mapRecognitionError } from '../../src/chat/lib/speechInput.mjs';
import { createSpeechOutput, splitForSpeech, toSpeakableText } from '../../src/chat/lib/speechOutput.mjs';

const run = (...events) => events.reduce(voiceReducer, initialVoiceState);

// ---------- state machine ----------
test('full voice cycle: idle -> listening -> processing -> speaking -> idle', () => {
  let s = run({ type: 'START_LISTENING' });
  assert.equal(s.state, VoiceState.LISTENING);
  s = voiceReducer(s, { type: 'LISTEN_RESULT', autoSend: true });
  assert.equal(s.state, VoiceState.PROCESSING);
  s = voiceReducer(s, { type: 'RESPONSE_DONE', speak: true, id: 'a1' });
  assert.equal(s.state, VoiceState.SPEAKING);
  assert.equal(s.speakingId, 'a1');
  s = voiceReducer(s, { type: 'SPEAK_END' });
  assert.equal(s.state, VoiceState.IDLE);
});

test('recognised text without auto-send returns to idle so the user can edit it', () => {
  assert.equal(run({ type: 'START_LISTENING' }, { type: 'LISTEN_RESULT', autoSend: false }).state, VoiceState.IDLE);
});

test('permission denied ends listening with an error', () => {
  const s = run({ type: 'START_LISTENING' }, { type: 'LISTEN_ERROR', code: 'permission-denied' });
  assert.equal(s.state, VoiceState.IDLE);
  assert.equal(s.error, 'permission-denied');
  assert.match(voiceErrorMessage(s.error), /Microphone access was blocked/);
});

test('empty voice input', () => {
  const s = run({ type: 'START_LISTENING' }, { type: 'LISTEN_EMPTY' });
  assert.equal(s.state, VoiceState.IDLE);
  assert.equal(s.error, 'no-speech');
});

test('user stops listening', () => {
  assert.equal(run({ type: 'START_LISTENING' }, { type: 'STOP_LISTENING' }).state, VoiceState.IDLE);
});

test('LLM error while processing returns to idle', () => {
  assert.equal(run({ type: 'SEND' }, { type: 'RESPONSE_ERROR', code: 'llm' }).state, VoiceState.IDLE);
});

test('stop while speaking returns to idle immediately', () => {
  const s = run({ type: 'SEND' }, { type: 'RESPONSE_DONE', speak: true }, { type: 'PAUSE' }, { type: 'STOP_SPEAKING' });
  assert.deepEqual(s, { ...initialVoiceState });
});

test('speech synthesis error', () => {
  const s = run({ type: 'SEND' }, { type: 'RESPONSE_DONE', speak: true }, { type: 'SPEAK_ERROR' });
  assert.equal(s.state, VoiceState.IDLE);
  assert.equal(s.error, 'synthesis');
});

test('closing the chat stops listening and speaking', () => {
  assert.equal(run({ type: 'START_LISTENING' }, { type: 'CLOSE' }).state, VoiceState.IDLE);
  assert.equal(run({ type: 'SEND' }, { type: 'RESPONSE_DONE', speak: true }, { type: 'CLOSE' }).state, VoiceState.IDLE);
});

test('starting the mic interrupts speech (no conflicting audio sessions)', () => {
  const s = run({ type: 'SEND' }, { type: 'RESPONSE_DONE', speak: true }, { type: 'START_LISTENING' });
  assert.equal(s.state, VoiceState.LISTENING);
  assert.equal(s.speakingId, null);
});

test('stale events are ignored', () => {
  assert.equal(run({ type: 'SPEAK_END' }).state, VoiceState.IDLE);
  assert.equal(run({ type: 'LISTEN_RESULT', autoSend: true }).state, VoiceState.IDLE);
  assert.equal(run({ type: 'START_LISTENING' }, { type: 'SPEAK' }).state, VoiceState.LISTENING);
});

test('mascot never shows listening/speaking without the matching activity', () => {
  assert.equal(mascotMode(initialVoiceState), 'idle');
  assert.equal(mascotMode(run({ type: 'START_LISTENING' })), 'listening');
  assert.equal(mascotMode(run({ type: 'SEND' })), 'thinking');
  const speaking = run({ type: 'SEND' }, { type: 'RESPONSE_DONE', speak: true });
  assert.equal(mascotMode(speaking), 'speaking');
  assert.equal(mascotMode(voiceReducer(speaking, { type: 'PAUSE' })), 'idle');
  assert.equal(mascotMode(voiceReducer(speaking, { type: 'STOP_SPEAKING' })), 'idle');
});

// ---------- speech input ----------
class FakeRecognition {
  static last;
  constructor() { FakeRecognition.last = this; }
  start() { this.started = true; }
  stop() { this.onend?.(); }
  abort() { this.onerror?.({ error: 'aborted' }); this.onend?.(); }
}

test('unsupported browser reports unsupported', async () => {
  const stt = createSpeechInput({ win: { navigator: {} } });
  let error;
  assert.equal(await stt.start({ onError: c => { error = c; } }), false);
  assert.equal(error, 'unsupported');
});

test('microphone permission denial is reported', async () => {
  const win = { SpeechRecognition: FakeRecognition, navigator: { mediaDevices: { getUserMedia: async () => { const e = new Error('denied'); e.name = 'NotAllowedError'; throw e; } } } };
  let error;
  assert.equal(await createSpeechInput({ win }).start({ onError: c => { error = c; } }), false);
  assert.equal(error, 'permission-denied');
});

test('missing microphone is reported', () => {
  assert.equal(mapPermissionError({ name: 'NotFoundError' }), 'no-microphone');
  assert.equal(mapRecognitionError('audio-capture'), 'no-microphone');
  assert.equal(mapRecognitionError('not-allowed'), 'permission-denied');
  assert.equal(mapRecognitionError('aborted'), null);
});

test('recognised speech is delivered as interim then final text', async () => {
  const win = { SpeechRecognition: FakeRecognition, navigator: { language: 'en-US', mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) } } };
  const interim = [];
  let final;
  await createSpeechInput({ win }).start({ onInterim: t => interim.push(t), onFinal: t => { final = t; } });
  const rec = FakeRecognition.last;
  const result = (text, isFinal) => Object.assign([{ transcript: text }], { isFinal });
  rec.onresult({ resultIndex: 0, results: [result('tell me', false)] });
  rec.onresult({ resultIndex: 0, results: [result('tell me about you', true)] });
  rec.onend();
  assert.deepEqual(interim, ['tell me', 'tell me about you']);
  assert.equal(final, 'tell me about you');
});

// ---------- speech output ----------
function fakeSynth() {
  const synth = {
    queue: [], speaking: false, paused: false, cancelled: 0,
    speak(u) { this.queue.push(u); this.speaking = true; queueMicrotask(() => u.onstart?.()); },
    cancel() { this.cancelled++; const q = this.queue; this.queue = []; this.speaking = false; q.forEach(u => u.onerror?.({ error: 'interrupted' })); },
    pause() { this.paused = true; }, resume() { this.paused = false; },
    getVoices: () => [],
    finishCurrent() { const u = this.queue.shift(); u?.onend?.(); },
  };
  class Utterance { constructor(text) { this.text = text; } }
  return { synth, win: { speechSynthesis: synth, SpeechSynthesisUtterance: Utterance, navigator: { language: 'en-US' } } };
}

test('markdown is converted to speakable text', () => {
  const text = toSpeakableText('## Skills\n- **React** and `Node.js`\n- [Docs](https://x.dev)\n```js\nconst a=1\n```');
  assert.equal(text, 'Skills React and Node.js Docs (code example shown in the chat)');
});

test('long text is split into utterance-sized chunks', () => {
  const chunks = splitForSpeech('One sentence here. '.repeat(40), 100);
  assert.ok(chunks.length > 5 && chunks.every(c => c.length <= 100));
});

test('stop-speaking cancels audio and suppresses further chunks and callbacks', () => {
  const { synth, win } = fakeSynth();
  const tts = createSpeechOutput({ win });
  let ended = 0, errors = 0;
  tts.speak('m1', 'First sentence. '.repeat(30), { onEnd: () => ended++, onError: () => errors++ });
  assert.equal(synth.queue.length, 1);
  tts.stop();
  assert.equal(synth.cancelled >= 1, true);
  synth.finishCurrent();
  assert.equal(synth.queue.length, 0);
  assert.equal(ended, 0);
  assert.equal(errors, 0); // our own cancel is not reported as an error
});

test('an answer is auto-spoken only once', () => {
  const { synth, win } = fakeSynth();
  const tts = createSpeechOutput({ win });
  assert.equal(tts.speak('m1', 'Hello there.', { once: true }), true);
  synth.finishCurrent();
  assert.equal(tts.speak('m1', 'Hello there.', { once: true }), false);
  assert.equal(tts.speak('m1', 'Hello there.'), true); // explicit replay is allowed
});

test('pause and resume delegate to speechSynthesis', () => {
  const { synth, win } = fakeSynth();
  const tts = createSpeechOutput({ win });
  tts.speak('m1', 'Hello.');
  tts.pause();
  assert.equal(synth.paused, true);
  tts.resume();
  assert.equal(synth.paused, false);
});

test('chunks play in order and onEnd fires after the last one', () => {
  const { synth, win } = fakeSynth();
  let ended = 0;
  createSpeechOutput({ win }).speak('m1', 'A. '.repeat(200), { onEnd: () => ended++ });
  let guard = 0;
  while (synth.queue.length && guard++ < 50) synth.finishCurrent();
  assert.equal(ended, 1);
});

test('synthesis failure is reported', () => {
  const { synth, win } = fakeSynth();
  let error;
  createSpeechOutput({ win }).speak('m1', 'Hello.', { onError: c => { error = c; } });
  synth.queue[0].onerror({ error: 'synthesis-failed' });
  assert.equal(error, 'synthesis');
});

test('missing speechSynthesis is reported as unsupported', () => {
  let error;
  const tts = createSpeechOutput({ win: {} });
  assert.equal(tts.supported, false);
  assert.equal(tts.speak('m', 'hi', { onError: c => { error = c; } }), false);
  assert.equal(error, 'synthesis');
});

// ---------- Google-style voice replies: read while the answer streams ----------
import { speakableBoundary } from '../../src/chat/lib/speechOutput.mjs';

test('streamed text is cut at complete sentences, never inside a code block', () => {
  assert.equal(speakableBoundary('Hello there. How are'), 13);
  assert.equal(speakableBoundary('No sentence yet'), 0);
  assert.equal(speakableBoundary('- one\n- two\n- th'), 12);
  const fenced = 'Intro. ```js\nconst a = 1. b\n';
  assert.equal(speakableBoundary(fenced), 7); // stops before the open fence
});

test('stream reading starts before the answer is complete and ends after the last sentence', async () => {
  const { synth, win } = fakeSynth();
  const tts = createSpeechOutput({ win });
  let started = 0, ended = 0;
  const reader = tts.stream('a1', { onStart: () => started++, onEnd: () => ended++ });
  reader.push('Adarsh is a software ');
  assert.equal(synth.queue.length, 0); // nothing complete yet
  reader.push('developer in Pune. He builds');
  assert.equal(synth.queue.length, 1); // first sentence is already speaking
  assert.equal(synth.queue[0].text, 'Adarsh is a software developer in Pune.');
  await Promise.resolve();
  assert.equal(started, 1);
  reader.push(' full-stack apps.');
  synth.finishCurrent();
  assert.equal(ended, 0); // answer not finished yet
  reader.end();
  assert.equal(synth.queue.at(-1).text, 'He builds full-stack apps.');
  synth.finishCurrent();
  assert.equal(ended, 1);
  assert.equal(tts.hasSpoken('a1'), true);
});

test('stopping a streamed reading ignores later text', () => {
  const { synth, win } = fakeSynth();
  const tts = createSpeechOutput({ win });
  let ended = 0;
  const reader = tts.stream('a1', { onEnd: () => ended++ });
  reader.push('First sentence. ');
  tts.stop();
  reader.push('Second sentence. ');
  reader.end();
  assert.equal(synth.queue.length, 0);
  assert.equal(reader.active, false);
  assert.equal(ended, 0);
});

test('voice turn: speaking can start while still processing, then returns to idle', () => {
  let s = run({ type: 'START_LISTENING' }, { type: 'LISTEN_RESULT', autoSend: true });
  assert.equal(s.state, VoiceState.PROCESSING);
  s = voiceReducer(s, { type: 'SPEAK_STREAM_START', id: 'a1' });
  assert.equal(s.state, VoiceState.SPEAKING);
  s = voiceReducer(s, { type: 'RESPONSE_DONE', speak: true, id: 'a1' });
  assert.equal(s.state, VoiceState.SPEAKING); // keeps reading the rest
  s = voiceReducer(s, { type: 'SPEAK_END' });
  assert.equal(s.state, VoiceState.IDLE);
  assert.equal(run({ type: 'SPEAK_STREAM_START' }).state, VoiceState.IDLE); // ignored when not answering
});

test('eager mode starts speaking at the first clause or after ~10 words', () => {
  assert.equal(speakableBoundary('Docker is a platform for containers, which', { eager: false }), 0);
  assert.equal(speakableBoundary('Docker is a platform for containers, which', { eager: true }), 37);
  const words = 'one two three four five six seven eight nine ten eleven twel';
  assert.equal(speakableBoundary(words, { eager: true }), words.lastIndexOf(' ') + 1);
  assert.equal(speakableBoundary('Short start', { eager: true }), 0);
  assert.equal(speakableBoundary('```js\nconst a = 1, b = 2, c = 3, d = 4, e = 5', { eager: true }), 0); // never inside code
});

test('first words are spoken before the first sentence is finished', () => {
  const { synth, win } = fakeSynth();
  const tts = createSpeechOutput({ win });
  const reader = tts.stream('a2', {});
  reader.push('Docker is an open-source platform for building containers, ');
  assert.equal(synth.queue.length, 1);
  assert.equal(synth.queue[0].text, 'Docker is an open-source platform for building containers,');
  reader.push('which package an app with everything it needs. ');
  assert.equal(synth.queue.length, 1); // waits for a full sentence while still speaking
  synth.finishCurrent();
  assert.equal(synth.queue[0].text, 'which package an app with everything it needs.');
});
