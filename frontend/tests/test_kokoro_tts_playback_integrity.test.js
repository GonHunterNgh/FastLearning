/**

 * TDD regression tests for 4 Kokoro TTS bugs:

 *  K1. Worker đã render ở đúng speed → BufferSource KHÔNG được nhân playbackRate.

 *  K2. Cache key phải chứa speed VÀ emotion.

 *  K3. Giới hạn chờ foreground áp dụng cả khi model đang (re)load.

 *  K4. clearPrefetchQueue() không được xóa sạch queue khi 1 request timeout.

 */

import test from 'node:test';

import assert from 'node:assert/strict';

import { AudioEngine } from '../src/services/audioEngine.js';

import { KokoroClient, rateToKokoroSpeed } from '../src/services/kokoroClient.js';



const SETTINGS_KEY = 'quizlet_jenny_settings_v1';



function mockLocalStorage(overrides = {}) {

  const store = new Map();

  store.set(SETTINGS_KEY, JSON.stringify({

    useLocalKokoroTTS: true, kokoroVoice: 'bf_emma',

    kokoroEmotion: 'articulate', speechRate: '0%', ...overrides,

  }));

  globalThis.localStorage = {

    getItem: (k) => store.get(k) ?? null,

    setItem: (k, v) => store.set(k, String(v)),

    removeItem: (k) => store.delete(k),

  };

}

function snapshotGlobals() {

  return { localStorage: globalThis.localStorage, fetch: globalThis.fetch,

           Audio: globalThis.Audio, window: globalThis.window };

}

function restoreAll(snap) {

  for (const [k, v] of Object.entries(snap)) {

    if (v === undefined) delete globalThis[k]; else globalThis[k] = v;

  }

}



// AudioContext ghi lại playbackRate của từng BufferSource khi start()

function createRecordingCtx(record) {

  return class {

    constructor() { this.state = 'running'; this.destination = {}; }

    async decodeAudioData() { return { duration: 1 }; }

    createBufferSource() {

      const src = { buffer: null, playbackRate: { value: 1 }, onended: null,
                    connect() {}, disconnect() {}, stop() {},
                    start() {
                      record.push(src.playbackRate.value);
                      queueMicrotask(() => { if (typeof src.onended === 'function') src.onended(); });
                    } };

      return src;

    }

  };

}

function stubAudio(record) {
  globalThis.Audio = class {
    constructor(s) {
      this.src = s;
      this.playbackRate = 1;
      this.onended = null;
      this.onerror = null;
    }
    play() {
      record.push(this.playbackRate);
      queueMicrotask(() => { if (typeof this.onended === 'function') this.onended(); });
      return Promise.resolve();
    }
    pause() {}
  };
}



/* ---------- K1 ---------- */

test('K1: _playFromBuffer giữ playbackRate = 1 cho Kokoro', async () => {

  const rates = [];

  const engine = new AudioEngine({ AudioContextClass: createRecordingCtx(rates) });

  engine.audioBufferCache.set('kokoro_key', { duration: 1 });

  await engine._playFromBuffer('kokoro_key', true, 1.38, engine.getOrCreateAudioContext(), null);

  assert.equal(rates.length, 1);

  assert.equal(rates[0], 1, 'Worker đã render đúng speed — nhân thêm => 1.38² ≈ 1.9x, méo cao độ');

});



test('K1: _playFromBuffer giữ playbackRate = 1 cho Azure (regression)', async () => {

  const rates = [];

  const engine = new AudioEngine({ AudioContextClass: createRecordingCtx(rates) });

  engine.audioBufferCache.set('azure_key', { duration: 1 });

  await engine._playFromBuffer('azure_key', false, 1.2, engine.getOrCreateAudioContext(), null);

  assert.equal(rates[0], 1);

});



test('K1: play() Kokoro ở +20% không chạm playbackRate', async () => {

  const snap = snapshotGlobals(); mockLocalStorage({ speechRate: '+20%' });

  const rec = []; stubAudio(rec);

  globalThis.fetch = async () => ({ ok:true, json:async()=>({}), arrayBuffer:async()=>new ArrayBuffer(8) });

  const { kokoroClient } = await import('../src/services/kokoroClient.js');

  const engine = new AudioEngine({ AudioContextClass: createRecordingCtx(rec) });

  const orig = { status: kokoroClient.status, worker: kokoroClient.worker, synthesize: kokoroClient.synthesize };

  try {

    kokoroClient.status = 'ready';
    kokoroClient.worker = {}; // Synthesis is mocked; represent a live worker too.

    kokoroClient.synthesize = async (_t,_v,rate,_p,emo) => {

      assert.equal(rateToKokoroSpeed(rate, emo), 1.1); // 1.2 * 0.92 = 1.104

      return new Blob(['pcm'], { type: 'audio/wav' });

    };

    await engine.play('integrity-word', { rate: '+20%' });

    for (const r of rec) assert.equal(r, 1, `Không được gán playbackRate != 1, nhận ${r}`);

  } finally { kokoroClient.status = orig.status;
    kokoroClient.worker = orig.worker;

              kokoroClient.synthesize = orig.synthesize; restoreAll(snap); }

});



/* ---------- K2 ---------- */

test('K2: key khác nhau giữa các speed', () => {

  const c = new KokoroClient();

  const k100 = c._buildCacheKey('hello','bf_emma',1.0);

  const k120 = c._buildCacheKey('hello','bf_emma',1.2);

  const k092 = c._buildCacheKey('hello','bf_emma',0.92);

  assert.notEqual(k100, k120);

  assert.notEqual(k120, k092);

  assert.ok(String(k120).includes('1.2'));

  assert.ok(String(k092).includes('0.92'));

});



test('K2: key khác nhau giữa các emotion kể cả mặc định', () => {

  const c = new KokoroClient();

  const kArt = c._buildCacheKey('resilience','af_bella',1.0,'articulate');

  const kNat = c._buildCacheKey('resilience','af_bella',1.0,'natural');

  const kEne = c._buildCacheKey('resilience','af_bella',1.0,'energetic');

  assert.notEqual(kArt, kNat, 'articulate trước đây bị gộp vào key mặc định');

  assert.notEqual(kNat, kEne); assert.notEqual(kArt, kEne);

});



test('K2: cùng tham số → cùng key (dedupe giữ nguyên)', () => {

  const c = new KokoroClient();

  assert.equal(c._buildCacheKey('Hello','bf_emma',1.2,'energetic'),

               c._buildCacheKey('hello ','bf_emma',1.2,'energetic'));

});



test('K2: prefetchWords và synthesize khớp key với cùng rate', async () => {

  const c = new KokoroClient(); c.status='ready'; c.pausePrefetch();

  c.worker = { postMessage() {} };

  const expected = c._buildCacheKey('dedupe_check','bf_emma',

                    rateToKokoroSpeed('-15%','articulate'),'articulate');

  await c.prefetchWords([{ word:'dedupe_check' }],'bf_emma','-15%',{ emotion:'articulate' });

  const q = c._prefetchQueue.find(i => i.word === 'dedupe_check');

  assert.ok(q); assert.equal(q.cacheKey, expected);

});



test('K2: prefetchWords forward rate gốc (không phải numericSpeed) vào queue', async () => {

  const c = new KokoroClient(); c.pausePrefetch(); c.worker = { postMessage() {} };

  await c.prefetchWords(['rate_forward'],'bf_emma','-20%',{ emotion:'natural' });

  const q = c._prefetchQueue.find(i => i.word === 'rate_forward');

  assert.equal(q.speed, '-20%', 'Giữ rate gốc để synthesize tính emotion đúng 1 lần');

  assert.equal(q.cacheKey,

    c._buildCacheKey('rate_forward','bf_emma', rateToKokoroSpeed('-20%','natural'),'natural'));

});



test('K2: audioBufferCache key của engine có speed', () => {

  const e = new AudioEngine();

  assert.notEqual(e.getKokoroBufferKey('speedword','bf_emma',1.0,'articulate'),

                  e.getKokoroBufferKey('speedword','bf_emma',1.2,'articulate'));

});



test('K2: engine và client dùng chung 1 nguồn key', async () => {

  const e = new AudioEngine();

  const { kokoroClient } = await import('../src/services/kokoroClient.js');

  assert.equal(e.getKokoroBufferKey('unify','af_bella',1.0,'energetic'),

               kokoroClient._buildCacheKey('unify','af_bella',1.0,'energetic'));

});



/* ---------- K3 ---------- */

test('K3: model đang load vẫn tôn trọng timeout foreground tường minh', async () => {

  const snap = snapshotGlobals(); mockLocalStorage(); stubAudio([]);

  let azure = 0;

  globalThis.fetch = async (url) => {

    if (String(url).includes('/api/tts') && !String(url).includes('prefetch')) azure++;

    return { ok:true, json:async()=>({}), arrayBuffer:async()=>new ArrayBuffer(8) };

  };

  const { kokoroClient } = await import('../src/services/kokoroClient.js');

  const engine = new AudioEngine();

  const orig = { status: kokoroClient.status, worker: kokoroClient.worker, synthesize: kokoroClient.synthesize,

                 isWorkerBusy: kokoroClient.isWorkerBusy };

  try {

    kokoroClient.status = 'loading';
    kokoroClient.worker = {}; // Existing worker is loading its model.

    kokoroClient.isWorkerBusy = () => false;

    kokoroClient.synthesize = () => new Promise(r => setTimeout(() => r(new Blob(['pcm'])), 120));

    await engine.play('slow-load-word', { kokoroTimeoutMs: 40 });

    assert.equal(azure, 1, 'Hết timeout tường minh phải chuyển sang Azure dù model đang nạp');

  } finally { kokoroClient.status = orig.status;
    kokoroClient.worker = orig.worker;

              kokoroClient.synthesize = orig.synthesize;

              kokoroClient.isWorkerBusy = orig.isWorkerBusy; restoreAll(snap); }

});



test('K3: lỗi worker thật vẫn fallback Azure đúng 1 lần', async () => {

  const snap = snapshotGlobals(); mockLocalStorage(); stubAudio([]);

  let azure = 0;

  globalThis.fetch = async (url) => {

    if (String(url).includes('/api/tts') && !String(url).includes('prefetch')) azure++;

    return { ok:true, json:async()=>({}), arrayBuffer:async()=>new ArrayBuffer(8) };

  };

  const { kokoroClient } = await import('../src/services/kokoroClient.js');

  const engine = new AudioEngine();

  const orig = { status: kokoroClient.status, worker: kokoroClient.worker, synthesize: kokoroClient.synthesize };

  try {

    kokoroClient.status = 'ready';
    kokoroClient.worker = {}; // Synthesis is mocked; represent a live worker too.

    kokoroClient.synthesize = async () => { throw new Error('Worker OOM'); };

    await engine.play('broken-word', { kokoroTimeoutMs: 200 });

    assert.equal(azure, 1);

    await engine.play('broken-word', { kokoroTimeoutMs: 200 });

    assert.equal(azure, 1, 'Lỗi đã cache, không hammer Azure');

  } finally { kokoroClient.status = orig.status;
    kokoroClient.worker = orig.worker;

              kokoroClient.synthesize = orig.synthesize; restoreAll(snap); }

});



/* ---------- K4 ---------- */

test('K4: clearPrefetchQueue({ keepInFlight: true }) giữ nguyên queue', () => {

  const c = new KokoroClient();

  c._prefetchQueue.push({ word:'a', cacheKey:'k:a' }, { word:'b', cacheKey:'k:b' },

                        { word:'c', cacheKey:'k:c' });

  c.clearPrefetchQueue({ keepInFlight: true });

  assert.equal(c._prefetchQueue.length, 3, 'Timeout 1 từ không được xóa 3 từ khác');

});



test('K4: clearPrefetchQueue() không tham số vẫn xóa sạch khi đổi bộ', () => {

  const c = new KokoroClient();

  c._prefetchQueue.push({ word:'a' }, { word:'b' });

  c.clearPrefetchQueue();

  assert.equal(c._prefetchQueue.length, 0);

});



test('K4: 1 item lỗi không chặn các item prefetch còn lại', async () => {

  const c = new KokoroClient(); c.status='ready'; c._throttleDelayMs=0;

  const done = [];

  c.synthesize = async (t) => {

    done.push(t);

    if (t === 'fragile') throw new Error('KOKORO_SYNTHESIS_TIMEOUT');

    return new Blob(['ok']);

  };

  c._prefetchQueue = [

    { word:'fragile', voice:'bf_emma', speed:'0%', cacheKey:'k:f', urgency:'high', isHeadword:true },

    { word:'solid1',  voice:'bf_emma', speed:'0%', cacheKey:'k:s1', urgency:'high', isHeadword:true },

    { word:'solid2',  voice:'bf_emma', speed:'0%', cacheKey:'k:s2', urgency:'high', isHeadword:true },

  ];

  await c._processPrefetchQueue();

  assert.deepEqual(done, ['fragile','solid1','solid2']);

});



test('K4: play() của user timeout phải gọi clearPrefetchQueue({ keepInFlight: true })', async () => {

  const snap = snapshotGlobals(); mockLocalStorage(); stubAudio([]);

  globalThis.fetch = async () => ({ ok:true, json:async()=>({}), arrayBuffer:async()=>new ArrayBuffer(8) });

  const { kokoroClient } = await import('../src/services/kokoroClient.js');

  const engine = new AudioEngine();

  const orig = { status: kokoroClient.status, worker: kokoroClient.worker, synthesize: kokoroClient.synthesize,

                 isWorkerBusy: kokoroClient.isWorkerBusy,

                 clear: kokoroClient.clearPrefetchQueue.bind(kokoroClient) };

  const calls = [];

  try {

    kokoroClient.status = 'ready';
    kokoroClient.worker = {}; // Synthesis is mocked; represent a live worker too.

    kokoroClient.isWorkerBusy = () => true;

    kokoroClient.synthesize = () => new Promise((_, rej) =>

      setTimeout(() => rej(new Error('KOKORO_SYNTHESIS_TIMEOUT')), 30));

    kokoroClient.clearPrefetchQueue = (o) => calls.push(o || {});

    await engine.play('timeouted-word', { kokoroTimeoutMs: 10 });

    assert.ok(calls.some(o => o.keepInFlight === true));

  } finally { kokoroClient.status = orig.status;
    kokoroClient.worker = orig.worker;

              kokoroClient.synthesize = orig.synthesize;

              kokoroClient.isWorkerBusy = orig.isWorkerBusy;

              kokoroClient.clearPrefetchQueue = orig.clear; restoreAll(snap); }

});

test('F1: Azure fallback never populates kokoroKey cache and error marks are transient in RAM', async () => {
  const snap = snapshotGlobals(); mockLocalStorage(); stubAudio([]);
  globalThis.fetch = async () => ({ ok: true, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(8) });
  const { kokoroClient } = await import('../src/services/kokoroClient.js');
  const engine = new AudioEngine();
  const orig = { status: kokoroClient.status, worker: kokoroClient.worker, synthesize: kokoroClient.synthesize };

  try {
    kokoroClient.status = 'ready';
    kokoroClient.worker = {}; // Synthesis is mocked; represent a live worker too.
    kokoroClient.synthesize = async () => { throw new Error('Worker OOM'); };
    await engine.play('f1-test-word', { kokoroTimeoutMs: 100 });

    const speed = rateToKokoroSpeed('0%', 'articulate');
    const kokoroKey = engine.getKokoroBufferKey('f1-test-word', 'bf_emma', speed, 'articulate');
    const azureVoice = engine.activeVoice || 'en-GB-SoniaNeural';
    const azureKey = engine.getCacheKey('f1-test-word', azureVoice, '0%');

    assert.equal(engine.blobCache.has(kokoroKey), false, 'kokoroKey must not have Azure blob');
    assert.equal(engine.audioBufferCache.has(kokoroKey), false, 'kokoroKey must not have Azure audioBuffer');
    assert.equal(engine.blobCache.has(azureKey), true, 'azureKey must have Azure blob');
    assert.ok(engine._kokoroErrorCache.has(kokoroKey), '_kokoroErrorCache records worker error in RAM');

    // When model recovers and error cache is cleared, synthesize succeeds and kokoroKey is populated
    kokoroClient.synthesize = async () => new Blob([new Uint8Array(8)], { type: 'audio/wav' });
    engine.AudioContextClass = class {
      constructor() { this.state = 'running'; this.destination = {}; }
      async decodeAudioData() { return { duration: 1 }; }
      createBufferSource() {
        return { buffer: null, playbackRate: { value: 1 }, connect() {}, disconnect() {}, stop() {}, start() { queueMicrotask(() => this.onended && this.onended()); } };
      }
    };
    engine.audioCtx = new engine.AudioContextClass();
    engine.clearKokoroErrorCache();
    await engine.play('f1-test-word');
    assert.equal(engine._kokoroErrorCache.has(kokoroKey), false, '_kokoroErrorCache mark cleared on synthesis success');
    assert.equal(engine.audioBufferCache.has(kokoroKey), true, 'kokoroKey now cached with Kokoro audioBuffer');
  } finally {
    kokoroClient.status = orig.status;
    kokoroClient.worker = orig.worker;
    kokoroClient.synthesize = orig.synthesize;
    restoreAll(snap);
  }
});

test('F2: Synthesis timeout callback does not clear queue if token has changed', async () => {
  const snap = snapshotGlobals(); mockLocalStorage(); stubAudio([]);
  globalThis.fetch = async () => ({ ok: true, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(8) });
  const { kokoroClient } = await import('../src/services/kokoroClient.js');
  const engine = new AudioEngine();
  const orig = { status: kokoroClient.status, worker: kokoroClient.worker, synthesize: kokoroClient.synthesize, clear: kokoroClient.clearPrefetchQueue.bind(kokoroClient) };
  let clearCalls = 0;

  try {
    kokoroClient.status = 'ready';
    kokoroClient.worker = {}; // Synthesis is mocked; represent a live worker too.
    kokoroClient.synthesize = () => new Promise((_, rej) => setTimeout(() => rej(new Error('KOKORO_SYNTHESIS_TIMEOUT')), 50));
    kokoroClient.clearPrefetchQueue = () => { clearCalls++; };

    const p = engine.play('stale-word', { kokoroTimeoutMs: 20 });
    engine.stop();
    await p.catch(() => {});
    await new Promise(r => setTimeout(r, 40));

    assert.equal(clearCalls, 0, 'Timeout timer of stale playback must not clear prefetch queue of new card');
  } finally {
    kokoroClient.status = orig.status;
    kokoroClient.worker = orig.worker;
    kokoroClient.synthesize = orig.synthesize;
    kokoroClient.clearPrefetchQueue = orig.clear;
    restoreAll(snap);
  }
});
