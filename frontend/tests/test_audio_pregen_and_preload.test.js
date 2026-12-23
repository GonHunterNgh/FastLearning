import { test } from 'node:test';
import assert from 'node:assert/strict';

function mockLocalStorage(overrides = {}) {
  const store = new Map();
  store.set('quizlet_jenny_settings_v1', JSON.stringify({
    voiceId: 'us-female',
    voiceEmotion: 'articulate',
    speechRate: '0%',
    ...overrides,
  }));
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
}

test('P1 (Behavioral): AudioEngine.play sends voiceId and voiceEmotion to /api/tts for Studio TTS', async () => {
  mockLocalStorage({ voiceId: 'uk-female', voiceEmotion: 'natural' });
  const { AudioEngine } = await import('../src/services/audioEngine.js');
  const engine = new AudioEngine();

  let calledUrl = null;
  let payload = null;
  const origFetch = globalThis.fetch;
  const origAudio = globalThis.Audio;

  globalThis.Audio = class {
    constructor(src) {
      this.src = src;
      this.onended = null;
    }
    play() {
      queueMicrotask(() => { if (typeof this.onended === 'function') this.onended(); });
      return Promise.resolve();
    }
  };

  globalThis.fetch = async (url, opts = {}) => {
    calledUrl = String(url);
    try { payload = JSON.parse(opts.body); } catch (_) {}
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      arrayBuffer: async () => new ArrayBuffer(8),
      json: async () => ({}),
    };
  };

  try {
    await engine.play('resilient');
    assert.equal(calledUrl, '/api/tts');
    assert.equal(payload?.text, 'resilient');
    assert.equal(payload?.voice, 'uk-female');
    assert.equal(payload?.emotion, 'natural');
  } finally {
    globalThis.fetch = origFetch;
    globalThis.Audio = origAudio;
  }
});

test('P2 (Behavioral): AudioEngine.play uses BYOK speechVoice without emotion when speechKey is set', async () => {
  mockLocalStorage({ speechKey: 'user-key-123', speechVoice: 'en-US-JennyNeural', speechRegion: 'eastus' });
  const { AudioEngine } = await import('../src/services/audioEngine.js');
  const engine = new AudioEngine();

  let payload = null;
  const origFetch = globalThis.fetch;
  const origAudio = globalThis.Audio;

  globalThis.Audio = class {
    constructor(src) {
      this.src = src;
      this.onended = null;
    }
    play() {
      queueMicrotask(() => { if (typeof this.onended === 'function') this.onended(); });
      return Promise.resolve();
    }
  };

  globalThis.fetch = async (url, opts = {}) => {
    try { payload = JSON.parse(opts.body); } catch (_) {}
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      arrayBuffer: async () => new ArrayBuffer(8),
      json: async () => ({}),
    };
  };

  try {
    await engine.play('perseverance');
    assert.equal(payload?.voice, 'en-US-JennyNeural');
    assert.equal(payload?.emotion, undefined);
    assert.equal(payload?.speech_key, 'user-key-123');
    assert.equal(payload?.speech_region, 'eastus');
  } finally {
    globalThis.fetch = origFetch;
    globalThis.Audio = origAudio;
  }
});

test('P3 (Behavioral): AudioEngine.prefetchAudioBatch sends voiceId and voiceEmotion to /api/tts/prefetch', async () => {
  mockLocalStorage({ voiceId: 'us-female', voiceEmotion: 'energetic' });
  globalThis.localStorage.setItem('quizfast_token_v1', 'tok-prefetch');
  const { AudioEngine } = await import('../src/services/audioEngine.js');
  const engine = new AudioEngine();

  let prefetchPayload = null;
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (url, opts = {}) => {
    if (String(url).includes('/api/tts/prefetch')) {
      prefetchPayload = JSON.parse(opts.body);
      return { ok: true, status: 200, json: async () => ({ prefetched: 2 }) };
    }
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      arrayBuffer: async () => new ArrayBuffer(8),
    };
  };

  try {
    await engine.prefetchAudioBatch(['explore', 'knowledge']);
    assert.deepEqual(prefetchPayload?.words, ['explore', 'knowledge']);
    assert.equal(prefetchPayload?.voice, 'us-female');
    assert.equal(prefetchPayload?.emotion, 'energetic');
  } finally {
    globalThis.fetch = origFetch;
  }
});
