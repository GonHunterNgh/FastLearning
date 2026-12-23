import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, '..');

function createStorageMock(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
    _store: store,
  };
}

test('audioEngine: initMobilePriming detaches global listeners once AudioContext is running', async () => {
  const { AudioEngine } = await import('../src/services/audioEngine.js');

  const origWindow = globalThis.window;

  try {
    const listeners = new Map();
    globalThis.window = {
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent() {},
    };
    class RunningAudioCtx {
      constructor() { this.state = 'running'; this.destination = {}; }
      createBuffer() { return {}; }
      createBufferSource() { return { connect() {}, start() {} }; }
    }
    const primedEngine = new AudioEngine({ AudioContextClass: RunningAudioCtx });
    assert.equal(primedEngine._mobilePrimingBound, true);
    const clickCountBefore = listeners.get('click')?.size || 0;
    assert.ok(clickCountBefore >= 1);

    primedEngine._mobilePrimingHandler();
    assert.equal(primedEngine._mobilePrimingBound, false, 'initMobilePriming must detach listeners once AudioContext is running');
    assert.equal(primedEngine._mobilePrimingHandler, null);
  } finally {
    globalThis.window = origWindow;
  }
});

test('dictionaryApi: playDictionaryAudio routes through human-audio LRU cache and never calls /api/tts', async () => {
  const { playDictionaryAudio } = await import('../src/services/dictionaryApi.js');
  const { audioEngine } = await import('../src/services/audioEngine.js');

  const origFetch = globalThis.fetch;
  const origAudio = globalThis.Audio;
  const origLs = globalThis.localStorage;
  const origUrl = globalThis.URL;

  let humanGets = 0;
  let ttsPosts = 0;
  try {
    globalThis.localStorage = createStorageMock({
      quizlet_jenny_settings_v1: JSON.stringify({ useLocalKokoroTTS: false }),
    });
    globalThis.URL = {
      createObjectURL: () => `blob:dict-${humanGets}`,
      revokeObjectURL: () => {},
    };
    globalThis.Audio = class {
      constructor(src) { this.src = src; this.onended = null; }
      play() { queueMicrotask(() => this.onended?.()); return Promise.resolve(); }
      pause() {}
    };
    globalThis.fetch = async (url) => {
      const s = String(url);
      if (s.includes('/api/dict/human-audio')) {
        humanGets++;
        return { ok: true, status: 200, blob: async () => new Blob([new Uint8Array(64)], { type: 'audio/mpeg' }) };
      }
      if (s.includes('/api/tts')) {
        ttsPosts++;
        return { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(8) };
      }
      return { ok: true, json: async () => ({}) };
    };

    const word = 'dictionary-cache-word-unique';
    await playDictionaryAudio(word, { accent: 'uk' });
    await playDictionaryAudio(word, { accent: 'uk' });
    await playDictionaryAudio(word, { accent: 'uk' });

    assert.equal(humanGets, 1, 'Repeat clicks must reuse audioEngine LRU cache instead of re-fetching human-audio');
    assert.equal(ttsPosts, 0, 'playDictionaryAudio must never call /api/tts');
    audioEngine.stop();
  } finally {
    globalThis.fetch = origFetch;
    globalThis.Audio = origAudio;
    globalThis.localStorage = origLs;
    globalThis.URL = origUrl;
  }
});

test('auth.js: getExportReportCsvUrl revokes created Blob URL cleanly after download click', async () => {
  const { getExportReportCsvUrl } = await import('../src/services/auth.js');
  const origFetch = globalThis.fetch;
  const origUrl = globalThis.URL;
  const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const origLs = globalThis.localStorage;

  const revoked = [];
  let clicked = false;
  try {
    globalThis.localStorage = createStorageMock({ quizfast_token_v1: 'tok' });
    globalThis.fetch = async () => ({ ok: true, blob: async () => new Blob(['a,b\n1,2'], { type: 'text/csv' }) });
    globalThis.URL = {
      createObjectURL: () => 'blob:csv-report-1',
      revokeObjectURL: (u) => revoked.push(u),
    };
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        createElement: () => ({
          href: '',
          download: '',
          click: () => { clicked = true; },
          remove: () => {},
        }),
        body: { appendChild: () => {} },
      },
    });

    const url = await getExportReportCsvUrl({ period: 'today' });
    assert.equal(url, 'blob:csv-report-1');
    assert.equal(clicked, true);
    await new Promise((r) => setTimeout(r, 1050));
    assert.deepEqual(revoked, ['blob:csv-report-1'], 'Blob URL must be revoked cleanly after download');
  } finally {
    globalThis.fetch = origFetch;
    globalThis.URL = origUrl;
    globalThis.localStorage = origLs;
    if (origDoc) Object.defineProperty(globalThis, 'document', origDoc);
    else delete globalThis.document;
  }
});

test('PWA & Theme Hardening: manifest.json, index.html, and HandsFreeAudioModal.jsx meet white-label, brand, and Commute Audio contracts', () => {
  // 1. manifest.json
  const manifest = JSON.parse(fs.readFileSync(path.join(frontendDir, 'public', 'manifest.json'), 'utf8'));
  assert.equal(manifest.start_url, '/home');
  assert.equal(manifest.orientation, 'any');
  assert.equal(manifest.theme_color, '#c0392b');
  assert.equal(manifest.background_color, '#f6f7fb');

  // 2. index.html
  const indexHtml = fs.readFileSync(path.join(frontendDir, 'index.html'), 'utf8');
  assert.equal(indexHtml.includes('Azure Speech'), false, 'index.html must not expose Azure Speech vendor name');
  assert.equal(indexHtml.includes('OpenCode Zen'), false, 'index.html must not expose OpenCode Zen vendor name');
  assert.equal(indexHtml.includes('#4255ff'), false, 'index.html must not contain legacy #4255ff indigo');
  assert.ok(indexHtml.includes('#c0392b'), 'index.html boot recovery CTA must use Crimson #c0392b');

  // 3. HandsFreeAudioModal.jsx
  const modalSrc = fs.readFileSync(path.join(frontendDir, 'src', 'components', 'HandsFreeAudioModal.jsx'), 'utf8');
  assert.ok(modalSrc.includes('toggleActiveRecallMode'), 'HandsFreeAudioModal must expose Active Recall toggle');
  assert.ok(modalSrc.includes('setRecallPauseMs'), 'HandsFreeAudioModal must expose recall pause selector (2s/3s/5s)');
  assert.ok(modalSrc.includes('toggleWakeLock'), 'HandsFreeAudioModal must expose Wake Lock toggle');
  assert.ok(modalSrc.includes('role="dialog"'), 'HandsFreeAudioModal must include dialog ARIA role');
  assert.equal(modalSrc.includes('rgba(255, 255, 255, 0.08)'), false, 'Must not use invisible Light Mode rgba(255,255,255,0.08)');
  assert.equal(modalSrc.includes('rgba(66, 85, 255'), false, 'Must not use legacy #4255ff blue glow');
  assert.equal(modalSrc.includes('backdropFilter'), false, 'Must avoid unguarded mobile backdropFilter');
});

test('audioEngine: skipIdbSave prevents redundant IDB writes on IDB cache hits', async () => {
  const { AudioEngine } = await import('../src/services/audioEngine.js');
  const { resetLocalAudioDbState } = await import('../src/services/localAudioStorage.js');

  const origIdb = globalThis.indexedDB;
  const origLs = globalThis.localStorage;
  let putCalls = 0;

  try {
    resetLocalAudioDbState();
    globalThis.localStorage = createStorageMock({
      quizfast_audio_cache_version_v2: '2',
      quizlet_jenny_settings_v1: JSON.stringify({ voiceId: 'uk-female' }),
    });
    const fakeStore = new Map();
    globalThis.indexedDB = {
      open() {
        const req = {};
        queueMicrotask(() => {
          req.result = {
            onclose: null,
            onversionchange: null,
            objectStoreNames: { contains: () => true },
            transaction() {
              const tx = { oncomplete: null, onerror: null, onabort: null };
              return {
                ...tx,
                set oncomplete(fn) { tx.oncomplete = fn; },
                get oncomplete() { return tx.oncomplete; },
                set onerror(fn) { tx.onerror = fn; },
                set onabort(fn) { tx.onabort = fn; },
                objectStore() {
                  return {
                    get(k) {
                      const r = {};
                      queueMicrotask(() => { r.result = fakeStore.get(k); r.onsuccess?.(); tx.oncomplete?.(); });
                      return r;
                    },
                    put(rec) {
                      putCalls++;
                      const r = {};
                      queueMicrotask(() => { fakeStore.set(rec.key, rec); r.onsuccess?.(); tx.oncomplete?.(); });
                      return r;
                    },
                    index() {
                      return {
                        openCursor() {
                          const r = {};
                          queueMicrotask(() => { r.result = null; r.onsuccess?.({ target: r }); tx.oncomplete?.(); });
                          return r;
                        },
                      };
                    },
                  };
                },
              };
            },
          };
          req.onsuccess?.();
        });
        return req;
      },
    };

    const engine = new AudioEngine();
    const blob = new Blob(['wav-bytes'], { type: 'audio/wav' });

    // Direct ingest with skipIdbSave: true must NOT call IDB put
    await engine.ingestAudioBlob('skip-word', 'uk-female', blob, false, 'skip-word__uk-female__0%', { skipIdbSave: true });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(putCalls, 0, 'ingestAudioBlob({ skipIdbSave: true }) must not trigger redundant IDB writes');
  } finally {
    resetLocalAudioDbState();
    if (origIdb === undefined) delete globalThis.indexedDB;
    else globalThis.indexedDB = origIdb;
    globalThis.localStorage = origLs;
  }
});
