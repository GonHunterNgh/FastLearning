import { test } from 'node:test';
import assert from 'node:assert/strict';

const localStore = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
    setItem: (k, v) => localStore.set(k, String(v)),
    removeItem: (k) => localStore.delete(k),
  },
});

const createdUrls = [];
const revokedUrls = [];
Object.defineProperty(globalThis, 'URL', {
  configurable: true,
  value: {
    createObjectURL: (blob) => {
      const url = `blob:mock-${createdUrls.length + 1}-${blob.size}`;
      createdUrls.push(url);
      return url;
    },
    revokeObjectURL: (url) => revokedUrls.push(url),
  },
});

const { AudioPlayerEngine } = await import('../src/services/audioPlayerEngine.js');

test('AudioPlayerEngine defaults speakMeaningEnabled to true and persists toggle', () => {
  localStore.clear();
  const engine = new AudioPlayerEngine();
  assert.equal(engine.getState().speakMeaningEnabled, true);
  engine.toggleSpeakMeaning();
  assert.equal(engine.getState().speakMeaningEnabled, false);
  assert.equal(localStore.get('quizfast_handsfree_speak_vi_v1'), 'false');
  engine.destroy();
});

test('AudioPlayerEngine requests Kokoro-VI with hands_free_meaning purpose and caches blob URL', async () => {
  const requests = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    requests.push({ url, body: JSON.parse(opts.body) });
    return {
      ok: true,
      headers: { get: () => 'audio/mpeg' },
      blob: async () => new Blob([new Uint8Array(512)], { type: 'audio/mpeg' }),
    };
  };

  const engine = new AudioPlayerEngine();
  try {
    const url1 = await engine._fetchVietnameseAudioUrl('hành trình, chuyến đi');
    const url2 = await engine._fetchVietnameseAudioUrl('hành trình, chuyến đi');
    assert.ok(url1 && url1.startsWith('blob:mock-'));
    assert.equal(url1, url2);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, '/api/tts');
    assert.equal(requests[0].body.voice, 'vi-female');
    assert.equal(requests[0].body.purpose, 'hands_free_meaning');
  } finally {
    engine.destroy();
    globalThis.fetch = origFetch;
  }
});

test('AudioPlayerEngine timeout pauses VI audio so it never overlaps next card', async () => {
  let paused = false;
  let resetTime = null;
  const origAudio = globalThis.Audio;
  const origSetTimeout = globalThis.setTimeout;
  globalThis.Audio = class FakeAudio {
    constructor() {
      this.src = '';
      this.currentTime = 5;
    }
    play() { return Promise.resolve(); }
    pause() { paused = true; }
  };
  globalThis.setTimeout = (fn) => {
    fn();
    return 1;
  };

  const engine = new AudioPlayerEngine();
  engine.isPlaying = true;
  try {
    const ok = await engine._playVietnameseAudioUrl('blob:mock-long', engine._runGen);
    assert.equal(ok, true);
    assert.equal(paused, true);
    resetTime = engine._viAudio.currentTime;
    assert.equal(resetTime, 0);
  } finally {
    engine.destroy();
    globalThis.Audio = origAudio;
    globalThis.setTimeout = origSetTimeout;
  }
});
