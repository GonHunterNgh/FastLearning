import { test } from 'node:test';
import assert from 'node:assert/strict';

Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  },
});

const { AudioEngine, audioEngine } = await import('../src/services/audioEngine.js');
const { kokoroClient } = await import('../src/services/kokoroClient.js');

async function flushAudioTasks() {
  for (let i = 0; i < 40; i++) await Promise.resolve();
}

function foregroundAudioHarness(t, { status = 'ready', busy = false, joined = false } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(localStorage, 'getItem', (key) => key === 'quizfast_audio_cache_version_v2' ? '2' : key === 'quizlet_jenny_settings_v1'
    ? JSON.stringify({ useLocalKokoroTTS: true, kokoroVoice: 'bf_emma', kokoroEmotion: 'natural' }) : null);
  t.mock.property(kokoroClient, 'status', status);
  t.mock.property(kokoroClient, 'worker', {});
  t.mock.method(kokoroClient, 'isWorkerBusy', () => busy);
  t.mock.method(kokoroClient, 'hasInFlightRequest', () => joined);
  t.mock.method(kokoroClient, 'clearPrefetchQueue', () => {});
  t.mock.method(kokoroClient, 'loadModel', async () => {});
  let finish;
  t.mock.method(kokoroClient, 'synthesize', () => new Promise((resolve) => { finish = resolve; }));
  const cloud = t.mock.method(globalThis, 'fetch', async () => ({
    ok: true, arrayBuffer: async () => new ArrayBuffer(4),
  }));
  const engine = new AudioEngine();
  const played = [];
  t.mock.method(engine, 'fallbackHTML5Play', async (url) => { played.push(url); });
  t.after(() => {
    engine.stop();
    engine._unsubKokoroWord?.();
    engine._unsubKokoroDrain?.();
    engine._unsubKokoroStatus?.();
  });
  return { engine, cloud, played, finish: (blob) => finish(blob) };
}

for (const scenario of [
  { status: 'loading', budget: 700 },
  { status: 'loading', budget: 25, options: { kokoroTimeoutMs: 25 } },
  { busy: true, budget: 700 },
  { joined: true, budget: 700 },
  { budget: 400 },
]) {
  test(`foreground audio budget ${JSON.stringify(scenario)}`, async (t) => {
    const { engine, cloud } = foregroundAudioHarness(t, scenario);
    const pending = engine.play('budget word', scenario.options);
    await flushAudioTasks();
    t.mock.timers.tick(scenario.budget - 1);
    await flushAudioTasks();
    assert.equal(cloud.mock.callCount(), 0);
    t.mock.timers.tick(1);
    await flushAudioTasks();
    assert.equal(cloud.mock.callCount(), 1);
    await pending;
  });
}

test('foreground idle loads model in background and falls back immediately', async (t) => {
  const { engine, cloud } = foregroundAudioHarness(t, { status: 'idle' });
  await engine.play('idle word');
  assert.equal(kokoroClient.loadModel.mock.callCount(), 1);
  assert.equal(kokoroClient.synthesize.mock.callCount(), 0);
  assert.equal(cloud.mock.callCount(), 1);
});

test('foreground fallback reuses paid RAM cache', async (t) => {
  const { engine, cloud, played } = foregroundAudioHarness(t, { status: 'idle' });
  engine.blobCache.set(engine.getCacheKey('cached word'), 'blob:paid');
  await engine.play('cached word');
  assert.equal(cloud.mock.callCount(), 0);
  assert.deepEqual(played, ['blob:paid']);
});

test('foreground cancellation prevents old fallback from starting', async (t) => {
  const { engine, cloud, played } = foregroundAudioHarness(t);
  const pending = engine.play('old word');
  await flushAudioTasks();
  const controller = engine.activeAbortController;
  engine.stop();
  assert.equal(controller.signal.aborted, true);
  t.mock.timers.tick(120000);
  await flushAudioTasks();
  await pending;
  assert.equal(cloud.mock.callCount(), 0);
  assert.deepEqual(played, []);
});

test('foreground repeated clicks share synthesis and only latest playback starts', async (t) => {
  const { engine, cloud, played, finish } = foregroundAudioHarness(t);
  const first = engine.play('shared word');
  await flushAudioTasks();
  const second = engine.play('shared word');
  finish(new Blob(['shared'], { type: 'audio/wav' }));
  await Promise.all([first, second]);
  assert.equal(kokoroClient.synthesize.mock.callCount(), 1);
  assert.equal(cloud.mock.callCount(), 0);
  assert.equal(played.length, 1);
});

test('cancelled foreground request can be rejoined by the latest same-key play', async (t) => {
  const { engine, cloud, played, finish } = foregroundAudioHarness(t);
  const first = engine.play('cancel and rejoin');
  await flushAudioTasks();
  engine.stop();
  const second = engine.play('cancel and rejoin');
  await flushAudioTasks();
  const third = engine.play('cancel and rejoin');
  await flushAudioTasks();
  finish(new Blob(['shared'], { type: 'audio/wav' }));
  await Promise.all([first, second, third]);
  assert.equal(kokoroClient.synthesize.mock.callCount(), 1);
  assert.equal(cloud.mock.callCount(), 0);
  assert.equal(played.length, 1);
  assert.equal(engine.inFlightAudioPromises.size, 0);
});

test('foreground without worker never invokes main-thread synthesis', async (t) => {
  const { engine, cloud } = foregroundAudioHarness(t);
  kokoroClient.worker = null;
  await engine.play('no worker');
  assert.equal(kokoroClient.synthesize.mock.callCount(), 0);
  assert.equal(cloud.mock.callCount(), 1);
});

test('foreground fallback reuses decoded paid RAM audio', async (t) => {
  const { engine, cloud } = foregroundAudioHarness(t, { status: 'idle' });
  const key = engine.getCacheKey('decoded word');
  engine.audioBufferCache.set(key, {});
  t.mock.method(engine, 'getOrCreateAudioContext', () => ({ state: 'running' }));
  const playback = t.mock.method(engine, '_playFromBuffer', async () => {});
  await engine.play('decoded word');
  assert.equal(cloud.mock.callCount(), 0);
  assert.equal(playback.mock.calls[0].arguments[0], key);
});

test('foreground checks exact IDB keys before idle cloud fallback', async (t) => {
  const { engine, cloud, played } = foregroundAudioHarness(t, { status: 'idle' });
  const records = new Map();
  const reads = [];
  const store = {
    get(key) {
      reads.push(key);
      const request = {};
      queueMicrotask(() => { request.result = records.get(key); request.onsuccess(); });
      return request;
    },
    put() {},
  };
  const originalIndexedDB = globalThis.indexedDB;
  globalThis.indexedDB = {
    open() {
      const request = {};
      queueMicrotask(() => {
        request.result = { transaction: () => ({ objectStore: () => store }) };
        request.onsuccess();
      });
      return request;
    },
  };
  t.after(() => { globalThis.indexedDB = originalIndexedDB; records.clear(); });
  const kokoroKey = engine.getKokoroBufferKey('offline local', 'bf_emma', 1, 'natural');
  const azureKey = engine.getCacheKey('offline paid');
  records.set(kokoroKey, { audioBlob: new Blob(['local']) });
  records.set(azureKey, { audioBlob: new Blob(['paid']) });
  await engine.play('offline local');
  await engine.play('offline paid');
  assert.equal(cloud.mock.callCount(), 0);
  assert.equal(kokoroClient.synthesize.mock.callCount(), 0);
  assert.equal(played.length, 2);
  assert.ok(reads.includes(kokoroKey));
  assert.ok(reads.includes(azureKey));
  assert.ok(engine.blobCache.has(kokoroKey));
  assert.ok(engine.blobCache.has(azureKey));
});

test('late Kokoro result caches without overlapping new audio and replays hot', async (t) => {
  const { engine, cloud, played, finish } = foregroundAudioHarness(t);
  const pending = engine.play('late word');
  await flushAudioTasks();
  t.mock.timers.tick(400);
  await flushAudioTasks();
  assert.equal(cloud.mock.callCount(), 1);
  await pending;
  await engine.play('new word', { forceAzure: true });
  const before = played.length;
  finish(new Blob(['kokoro'], { type: 'audio/wav' }));
  await flushAudioTasks();
  assert.equal(played.length, before);
  const key = engine.getKokoroBufferKey('late word', 'bf_emma', 1, 'natural');
  assert.ok(engine.blobCache.has(key));
  await engine.play('late word');
  assert.equal(cloud.mock.callCount(), 2);
  assert.equal(kokoroClient.synthesize.mock.callCount(), 1);
  assert.equal(played.at(-1), engine.blobCache.get(key));
});

test('AudioEngine khởi tạo với giọng mặc định và cache LRU 60 phần tử', () => {
  const engine = new AudioEngine();
  const state = engine.getState();
  assert.equal(typeof state.activeVoice, 'string');
  assert.equal(state.cacheSize, 0);
  assert.equal(state.maxCacheSize, 60);
});

test('AudioEngine.extractWords bóc tách đúng Clean Text và Example', () => {
  const engine = new AudioEngine();
  const card = { term: 'abandon (v)\nNever abandon your dreams.', example: '' };
  const words = engine.extractWords(card);
  assert.deepEqual(words, ['abandon', 'Never abandon your dreams.']);
});

test('AudioEngine.extractWords loại bỏ thẻ rỗng và trùng lặp', () => {
  const engine = new AudioEngine();
  const cards = [
    { term: 'apple (n)' },
    { term: 'apple (n)' },
    null,
    { term: '' },
  ];
  const words = engine.extractWordsForCards(cards);
  assert.deepEqual(words, ['apple']);
});

test('prefetchCardsNow gửi đúng request tới /api/tts/prefetch', async (t) => {
  const fetchCalls = [];
  const origFetch = globalThis.fetch;
  t.mock.method(globalThis.localStorage, 'getItem', (k) => (k === 'quizfast_token_v1' ? 'mock_token' : null));
  globalThis.fetch = async (url, opts = {}) => {
    fetchCalls.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
    return { ok: true, json: async () => ({ status: 'ok' }) };
  };
  t.after(() => { globalThis.fetch = origFetch; });

  const engine = new AudioEngine();
  const cards = [{ term: 'galaxy (n)\nThe Milky Way is a galaxy.' }];
  await engine.prefetchCardsNow(cards);

  const prefetchReq = fetchCalls.find((c) => c.url === '/api/tts/prefetch');
  assert.ok(prefetchReq, 'Phải có request tới /api/tts/prefetch');
  assert.deepEqual(prefetchReq.body.words, ['galaxy', 'The Milky Way is a galaxy.']);
  assert.equal(prefetchReq.body.voice, engine.getVoice());

  const prewarmReqs = fetchCalls.filter((c) => c.url === '/api/tts');
  assert.equal(prewarmReqs.length, 2, 'Phải có 2 request prewarm blob tới /api/tts');
});

test('onCardChange trượt cửa sổ 10 từ và thoát trial mode sau 2 thẻ', async (t) => {
  const fetchCalls = [];
  const origFetch = globalThis.fetch;
  t.mock.method(globalThis.localStorage, 'getItem', (k) => (k === 'quizfast_token_v1' ? 'mock_token' : null));
  globalThis.fetch = async (url, opts = {}) => {
    fetchCalls.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
    return { ok: true, json: async () => ({ status: 'ok' }) };
  };
  t.after(() => { globalThis.fetch = origFetch; });

  const engine = new AudioEngine();
  const mockCards = Array.from({ length: 20 }, (_, i) => ({ term: `word${i} (n)` }));
  engine.setCards(mockCards);
  assert.equal(fetchCalls.length, 1, 'setCards phải prefetch 10 từ đầu');

  fetchCalls.length = 0;
  engine.onVoiceChanged('en-US-ChristopherNeural');
  assert.equal(engine.getState().isTrialMode, true, 'phải bật trial mode khi đổi giọng');
  assert.equal(fetchCalls.length, 1, 'phải prefetch 3 từ cho trial mode');

  fetchCalls.length = 0;
  engine.onCardChange(2); // Vượt qua trialBaseIndex >= 2
  assert.equal(engine.getState().isTrialMode, false, 'phải thoát trial mode');
  assert.equal(fetchCalls.length, 1, 'phải khôi phục sliding window 10 từ');
});

test('prewarm kích hoạt resume và tạo silent buffer khi có AudioContext', () => {
  let resumed = false;
  let bufferCreated = false;

  class MockAudioContext {
    constructor() {
      this.state = 'suspended';
      this.sampleRate = 44100;
      this.destination = {};
    }
    async resume() {
      resumed = true;
      this.state = 'running';
    }
    createBuffer(c, l, r) {
      bufferCreated = true;
      return { c, l, r };
    }
    createBufferSource() {
      return {
        buffer: null,
        connect: () => {},
        start: () => {},
      };
    }
  }

  const engine = new AudioEngine({ AudioContextClass: MockAudioContext });
  engine.prewarm();
  assert.equal(resumed, true);
  assert.equal(bufferCreated, true);
});

test('play với text rỗng không gọi fetch', async () => {
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return { ok: true };
  };
  const engine = new AudioEngine();
  await engine.play('');
  await engine.play('   ');
  await engine.play('(n)'); // Chỉ chứa POS tag
  assert.equal(called, false);
});

test('audioBufferCache giới hạn bởi maxCacheSize và không phình RAM', () => {
  const engine = new AudioEngine({ maxCacheSize: 3 });
  assert.equal(engine.getState().bufferCacheSize, 0);

  engine.audioBufferCache.set('key1', { pcm: 1 });
  engine.audioBufferCache.set('key2', { pcm: 2 });
  engine.audioBufferCache.set('key3', { pcm: 3 });
  assert.equal(engine.getState().bufferCacheSize, 3);

  // Thêm key thứ 4 phải loại bỏ key1 cũ nhất
  engine.audioBufferCache.set('key4', { pcm: 4 });
  assert.equal(engine.getState().bufferCacheSize, 3);
  assert.equal(engine.audioBufferCache.has('key1'), false);
  assert.equal(engine.audioBufferCache.has('key4'), true);
});

test('stop unblock pending playback promise sạch sẽ không bị treo', async () => {
  const engine = new AudioEngine();
  let resolved = false;

  // Giả lập playback đang chờ
  const pendingPromise = new Promise((resolve) => {
    engine.currentPlaybackResolve = () => {
      resolved = true;
      resolve();
    };
  });

  engine.stop();
  await pendingPromise;
  assert.equal(resolved, true);
  assert.equal(engine.currentPlaybackResolve, null);
});

test('play tự động resume AudioContext khi bị suspended', async () => {
  let resumed = false;
  class MockSuspendedAudioCtx {
    constructor() {
      this.state = 'suspended';
    }
    async resume() {
      resumed = true;
      this.state = 'running';
    }
    createBufferSource() {
      return {
        buffer: null,
        connect: () => {},
        start: () => {},
        onended: null,
      };
    }
  }

  const engine = new AudioEngine({ AudioContextClass: MockSuspendedAudioCtx });
  engine.audioBufferCache.set(engine.getCacheKey('hello'), { dummy: true });

  const playPromise = engine.play('hello');
  // Giả lập onended kích hoạt
  setTimeout(() => {
    if (engine.currentPlaybackResolve) engine.currentPlaybackResolve();
  }, 10);
  await playPromise;

  assert.equal(resumed, true);
});

test('visibilitychange tự động resume AudioContext khi visible hoặc xử lý trạng thái interrupted trên iOS', async () => {
  let resumeCalls = 0;
  class MockInterruptedAudioCtx {
    constructor() {
      this.state = 'interrupted';
    }
    async resume() {
      resumeCalls++;
      this.state = 'running';
    }
  }

  const listeners = {};
  const mockDoc = {
    visibilityState: 'hidden',
    addEventListener: (evt, fn) => { listeners[evt] = fn; },
    removeEventListener: (evt, fn) => { delete listeners[evt]; },
  };

  const originalDoc = globalThis.document;
  globalThis.document = mockDoc;

  try {
    const engine = new AudioEngine({ AudioContextClass: MockInterruptedAudioCtx });
    engine.getOrCreateAudioContext();
    assert.equal(engine.audioCtx.state, 'interrupted');

    // Khi app còn đang hidden -> không gọi resume
    if (listeners['visibilitychange']) listeners['visibilitychange']();
    assert.equal(resumeCalls, 0);

    // Khi tab/app trở lại visible -> tự động gọi resume để hồi phục audio channel
    mockDoc.visibilityState = 'visible';
    if (listeners['visibilitychange']) listeners['visibilitychange']();
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(resumeCalls, 1);
    assert.equal(engine.audioCtx.state, 'running');
    assert.equal(engine.getState().needsResumeOnUserGesture, false);
  } finally {
    globalThis.document = originalDoc;
  }
});

test('visibilitychange đánh dấu needsResumeOnUserGesture = true nếu resume() bị chặn khi không có user gesture', async () => {
  class MockBlockedAudioCtx {
    constructor() {
      this.state = 'suspended';
    }
    async resume() {
      const err = new Error('Autoplay blocked without gesture');
      err.name = 'NotAllowedError';
      throw err;
    }
  }

  const listeners = {};
  const mockDoc = {
    visibilityState: 'visible',
    addEventListener: (evt, fn) => { listeners[evt] = fn; },
    removeEventListener: (evt, fn) => { delete listeners[evt]; },
  };

  const originalDoc = globalThis.document;
  globalThis.document = mockDoc;

  try {
    const engine = new AudioEngine({ AudioContextClass: MockBlockedAudioCtx });
    engine.getOrCreateAudioContext();

    if (listeners['visibilitychange']) listeners['visibilitychange']();
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(engine.getState().needsResumeOnUserGesture, true);
  } finally {
    globalThis.document = originalDoc;
  }
});

test('play() xử lý mượt mà NotAllowedError do autoplay policy mà không quăng unhandled rejection', async () => {
  const originalAudio = globalThis.Audio;
  class MockBlockedAudio {
    constructor(src) {
      this.src = src;
    }
    async play() {
      const err = new Error("play() failed because the user didn't interact with the document first.");
      err.name = 'NotAllowedError';
      throw err;
    }
    pause() {}
  }
  globalThis.Audio = MockBlockedAudio;

  try {
    const engine = new AudioEngine();
    const key = engine.getCacheKey('graceful');
    engine.blobCache.set(key, 'blob:http://localhost/mock-graceful');

    let errorThrown = null;
    try {
      await engine.play('graceful');
    } catch (err) {
      errorThrown = err;
    }

    assert.equal(errorThrown, null, 'play() phải bắt NotAllowedError và không quăng unhandled error');
    assert.equal(engine.getState().needsResumeOnUserGesture, true);
    assert.equal(engine.currentAudioElement, null);
  } finally {
    globalThis.Audio = originalAudio;
  }
});

test('play() xử lý an toàn khi AudioContext.resume() ném NotAllowedError', async () => {
  class MockNotAllowedAudioCtx {
    constructor() {
      this.state = 'suspended';
    }
    async resume() {
      const err = new Error('User gesture required');
      err.name = 'NotAllowedError';
      throw err;
    }
  }

  const engine = new AudioEngine({ AudioContextClass: MockNotAllowedAudioCtx });
  const key = engine.getCacheKey('test-word');
  engine.blobCache.set(key, 'blob:http://localhost/test-audio');
  engine.audioBufferCache.set(key, { dummy: true });
  let errorThrown = null;
  try {
    await engine.play('test-word');
  } catch (err) {
    errorThrown = err;
  }
  assert.equal(errorThrown, null, 'Không được quăng unhandled error khi resume bị NotAllowedError');
  assert.equal(engine.getState().needsResumeOnUserGesture, true);
});

test('AudioEngine.extractWords bóc tách được exampleText từ định nghĩa (definition)', () => {
  const engine = new AudioEngine();
  const card = {
    term: 'serendipity (n)',
    definition: 'Sự tình cờ may mắn | Ví dụ: Finding this book was pure serendipity.'
  };
  const words = engine.extractWords(card);
  assert.ok(words.includes('serendipity'), 'Phải trích xuất được cleanWord');
  assert.ok(
    words.some((w) => w.includes('Finding this book was pure serendipity')),
    'Phải trích xuất được câu ví dụ từ definition'
  );
});

test('AudioEngine.extractWords giữ trọn vẹn câu ví dụ nhiều dòng không bị cắt cụt', () => {
  const engine = new AudioEngine();
  const card = {
    term: 'persuade',
    example: 'He persuaded her to go.\nThey had a great time together.'
  };
  const words = engine.extractWords(card);
  assert.ok(
    words.some((w) => w.includes('He persuaded her to go.') && w.includes('They had a great time together.')),
    'Ví dụ nhiều dòng phải được ghép thành 1 câu đầy đủ'
  );
});

test('AudioEngine.extractWords với { headwordsOnly: true } chỉ trích xuất từ vựng, bỏ qua toàn bộ câu ví dụ', () => {
  const engine = new AudioEngine();
  const card = {
    term: 'serendipity (n)',
    definition: 'Sự tình cờ may mắn | Ví dụ: Finding this book was pure serendipity.',
    example: 'Another example sentence.'
  };
  const words = engine.extractWords(card, { headwordsOnly: true });
  assert.equal(words.length, 1);
  assert.equal(words[0], 'serendipity');
});

test('AudioEngine.setCards dọn sạch hàng đợi prefetch của kokoroClient để tránh Zombie Queue', async () => {
  const { kokoroClient } = await import('../src/services/kokoroClient.js');
  const engine = new AudioEngine();
  kokoroClient._prefetchQueue = [{ word: 'old_word', voice: 'bf_emma' }];
  engine.setCards([{ term: 'new_word' }]);
  assert.equal(kokoroClient._prefetchQueue.length, 0, 'Phải dọn sạch prefetch queue cũ khi setCards mới');
});

test('Priority Queue: Cửa sổ 3 thẻ ưu tiên nạp từng thẻ trọn vẹn (Từ 1 -> Ví dụ 1 -> Từ 2 -> Ví dụ 2 -> Từ 3 -> Ví dụ 3)', async () => {
  const { kokoroClient } = await import('../src/services/kokoroClient.js');
  kokoroClient.clearPrefetchQueue();
  kokoroClient.pausePrefetch();

  const originalStatus = kokoroClient.status;
  kokoroClient.status = 'ready';

  const originalGetItem = localStorage.getItem;
  localStorage.getItem = (k) => {
    if (k === 'quizlet_jenny_settings_v1') {
      return JSON.stringify({
        useLocalKokoroTTS: true,
        kokoroVoice: 'bf_emma',
        speechRate: '0%',
      });
    }
    return originalGetItem ? originalGetItem(k) : null;
  };

  try {
    const engine = new AudioEngine();
    const cards = [
      { term: 'cardOne (n)\nExample for card one.' },
      { term: 'cardTwo (v)', example: 'Example for card two.' },
      { term: 'cardThree (adj)', definition: 'Nghĩa | Ví dụ: Example for card three.' },
    ];

    await engine.prefetchCardsNow(cards);

    // Kiểm tra các item trong prefetch queue: Từ 1 -> Ví dụ 1 -> Từ 2 -> Ví dụ 2 -> Từ 3 -> Ví dụ 3
    const queuedWords = kokoroClient._prefetchQueue.map((item) => item.word);
    assert.deepEqual(queuedWords, [
      'cardOne',
      'Example for card one.',
      'cardTwo',
      'Example for card two.',
      'cardThree',
      'Example for card three.',
    ], 'Phải ưu tiên tải Từ -> Ví dụ của từng thẻ trước khi qua từ kế tiếp');

    assert.equal(kokoroClient._prefetchQueue[0].isHeadword, true);
    assert.equal(kokoroClient._prefetchQueue[0].urgency, 'high');
    assert.equal(kokoroClient._prefetchQueue[1].isHeadword, false);
    assert.equal(kokoroClient._prefetchQueue[1].urgency, 'high');
    assert.equal(kokoroClient._prefetchQueue[2].isHeadword, true);
    assert.equal(kokoroClient._prefetchQueue[2].urgency, 'medium');
    assert.equal(kokoroClient._prefetchQueue[3].isHeadword, false);
    assert.equal(kokoroClient._prefetchQueue[3].urgency, 'medium');
    assert.equal(kokoroClient._prefetchQueue[4].isHeadword, true);
    assert.equal(kokoroClient._prefetchQueue[4].urgency, 'low');
    assert.equal(kokoroClient._prefetchQueue[5].isHeadword, false);
    assert.equal(kokoroClient._prefetchQueue[5].urgency, 'low');
  } finally {
    localStorage.getItem = originalGetItem;
    kokoroClient.status = originalStatus;
    kokoroClient.clearPrefetchQueue();
    kokoroClient.resumePrefetch();
  }
});

test('Decoupled per-word instant emit: Khi 1 từ sinh xong, lập tức giải mã AudioBuffer và đưa vào audioBufferCache/blobCache', async () => {
  class MockAudioContext {
    constructor() {
      this.state = 'running';
      this.destination = {};
    }
    async decodeAudioData(ab) {
      return { decoded: true, byteLength: ab.byteLength };
    }
    createBufferSource() {
      return { buffer: null, connect: () => {}, start: () => {}, onended: null };
    }
  }

  const engine = new AudioEngine({ AudioContextClass: MockAudioContext });
  const mockBlob = new Blob(['mock-audio-pcm-data'], { type: 'audio/wav' });

  // Ingest 1 từ đơn lẻ
  const blobUrl = await engine.ingestAudioBlob('instantWord', 'bf_emma', mockBlob, true);
  const cacheKey = engine.getKokoroBufferKey('instantWord', 'bf_emma', 1.0, 'articulate');

  assert.ok(blobUrl, 'Phải tạo blob URL');
  assert.equal(engine.blobCache.has(cacheKey), true, 'Phải lưu vào blobCache');
  assert.equal(engine.audioBufferCache.has(cacheKey), true, 'Phải giải mã AudioBuffer ngay lập tức vào audioBufferCache');
  assert.equal(engine.audioBufferCache.get(cacheKey).decoded, true);
});

test('Preemption & In-flight Sharing: Bấm play từ đang nằm trong prefetch queue sẽ gỡ khỏi queue và ưu tiên gen trước', async () => {
  const { kokoroClient } = await import('../src/services/kokoroClient.js');
  kokoroClient.status = 'ready';
  kokoroClient.clearPrefetchQueue();

  const mockBlob = new Blob(['audio-data'], { type: 'audio/wav' });
  const generatedOrder = [];

  kokoroClient.worker = {
    postMessage(msg) {
      setTimeout(() => {
        generatedOrder.push(msg.text);
        const req = kokoroClient.pendingRequests.get(msg.id);
        if (req) {
          kokoroClient.pendingRequests.delete(msg.id);
          req.resolve(mockBlob);
        }
      }, 10);
    },
  };

  // Nạp 2 từ vào prefetch queue
  kokoroClient._prefetchQueue.push(
    { word: 'queuedFirst', voice: 'bf_emma', speed: '0%', cacheKey: kokoroClient._buildCacheKey('queuedFirst', 'bf_emma', '0%'), isHeadword: true },
    { word: 'queuedSecond', voice: 'bf_emma', speed: '0%', cacheKey: kokoroClient._buildCacheKey('queuedSecond', 'bf_emma', '0%'), isHeadword: true }
  );

  // Người dùng bấm play trực tiếp vào queuedSecond (đang chờ trong queue)
  const userPlayPromise = kokoroClient.synthesize('queuedSecond', 'bf_emma', '0%', false);

  // queuedSecond phải bị gỡ khỏi queue ngay lập tức (preemption)
  assert.equal(
    kokoroClient._prefetchQueue.some((item) => item.word === 'queuedSecond'),
    false,
    'queuedSecond phải bị gỡ khỏi prefetch queue khi người dùng gọi trực tiếp'
  );

  // Đồng thời nếu gọi lại lần nữa trong lúc đang chạy, phải trả về cùng Promise (in-flight sharing)
  const duplicateCallPromise = kokoroClient.synthesize('queuedSecond', 'bf_emma', '0%', false);
  assert.strictEqual(userPlayPromise, duplicateCallPromise, 'Phải dùng chung Promise đang chạy');

  await userPlayPromise;
  assert.equal(generatedOrder[0], 'queuedSecond');
});

test('prefetchRecentSets nạp đúng 2 từ chính đầu tiên của activeSet và top 2 bộ gần nhất', async () => {
  const engine = new AudioEngine();
  const prefetchCalls = [];
  engine.prefetchAudioBatch = async (words, opts) => {
    prefetchCalls.push({ words, opts });
  };

  const sets = [
    {
      id: 'set1',
      title: 'Active Deck',
      cards: [
        { term: 'actOne (n)\nAct one example.' },
        { term: 'actTwo (v)\nAct two example.' },
        { term: 'actThree (adj)' },
      ],
    },
    {
      id: 'set2',
      title: 'Recent Deck 1',
      cards: [
        { term: 'recOne (n)\nRec one example.' },
        { term: 'recTwo (v)' },
        { term: 'recThree (adj)' },
      ],
    },
    {
      id: 'set3',
      title: 'Recent Deck 2',
      cards: [
        { term: 'thirdOne (n)' },
        { term: 'thirdTwo (v)' },
      ],
    },
    {
      id: 'set4',
      title: 'Ignored Deck',
      cards: [{ term: 'ignored' }],
    },
  ];

  await engine.prefetchRecentSets(sets, 'set1', 2);

  assert.equal(prefetchCalls.length, 1);
  assert.deepEqual(prefetchCalls[0].words, [
    'actOne',
    'actTwo',
    'recOne',
    'recTwo',
    'thirdOne',
    'thirdTwo',
  ], 'Chỉ nạp tối đa 2 từ chính đầu tiên của activeSet và 2 bộ gần nhất');
  assert.equal(prefetchCalls[0].opts.headwordCount, 6);
});

test('Mobile audio priming: primeMobileAudio kích hoạt silent pulse và resume AudioContext', () => {
  let resumed = false;
  let bufferSourceStarted = false;

  class MockMobileAudioContext {
    constructor() {
      this.state = 'suspended';
      this.sampleRate = 44100;
      this.destination = {};
    }
    async resume() {
      resumed = true;
      this.state = 'running';
    }
    createBuffer() {
      return {};
    }
    createBufferSource() {
      return {
        buffer: null,
        connect: () => {},
        start: () => {
          bufferSourceStarted = true;
        },
      };
    }
  }

  const engine = new AudioEngine({ AudioContextClass: MockMobileAudioContext });
  engine.primeMobileAudio();

  assert.equal(resumed, true, 'AudioContext phải được resume khi prime');
  assert.equal(bufferSourceStarted, true, 'BufferSource rỗng phải được start để giữ user gesture token');
});

test('Kokoro TTS prefetch: ưu tiên 3 từ vựng trước, 3 câu ví dụ sau, và khi hoàn tất tự động nạp thẻ thứ 4', async () => {
  const engine = new AudioEngine();
  const mockCards = [
    { term: 'word1 (n)\nExample 1.' },
    { term: 'word2 (v)\nExample 2.' },
    { term: 'word3 (adj)\nExample 3.' },
    { term: 'word4 (adv)\nExample 4.' },
    { term: 'word5 (prep)\nExample 5.' },
  ];

  const prefetchCalls = [];
  const origPrefetchPriority = kokoroClient.prefetchWordsPriority;
  kokoroClient.prefetchWordsPriority = async (hw, ex, voice, rate) => {
    prefetchCalls.push({ hw, ex });
  };

  const origGetItem = globalThis.localStorage.getItem;
  globalThis.localStorage.getItem = (key) => {
    if (key === 'quizlet_jenny_settings_v1') {
      return JSON.stringify({ useLocalKokoroTTS: true, speechVoice: 'bf_emma' });
    }
    return origGetItem ? origGetItem(key) : null;
  };

  try {
    engine.cards = mockCards;
    engine.currentIndex = 0;
    engine.prefetchCurrentWindow();

    // Lần 1: Cửa sổ 3 thẻ đầu tiên (word1, word2, word3)
    assert.equal(prefetchCalls.length, 1);
    assert.deepEqual(prefetchCalls[0].hw, ['word1', 'word2', 'word3'], '3 từ vựng tiếp theo phải nạp trước');
    assert.deepEqual(prefetchCalls[0].ex, ['Example 1.', 'Example 2.', 'Example 3.'], '3 câu ví dụ phải nạp sau');
    assert.equal(engine.lookaheadIndex, 3, 'lookaheadIndex phải trỏ tới thẻ thứ 4');

    // Giả lập khi hàng đợi prefetch rỗng (drained)
    engine.handlePrefetchDrained();

    // Lần 2: Tự động gối đầu nạp thẻ thứ 4 (word4)
    assert.equal(prefetchCalls.length, 2);
    assert.deepEqual(prefetchCalls[1].hw, ['word4'], 'Thẻ thứ 4: từ vựng nạp trước');
    assert.deepEqual(prefetchCalls[1].ex, ['Example 4.'], 'Thẻ thứ 4: câu ví dụ nạp sau');
    assert.equal(engine.lookaheadIndex, 4, 'lookaheadIndex tăng lên thẻ thứ 5');
  } finally {
    kokoroClient.prefetchWordsPriority = origPrefetchPriority;
    globalThis.localStorage.getItem = origGetItem;
  }
});

test('Prefetch v2 Pha 2/Pha 3: phủ 2 thẻ đầu của mọi bộ kề (5000ms), rồi phần còn lại (10000ms)', async () => {
  const engine = new AudioEngine();
  const set16 = {
    id: 'set16',
    title: 'Bộ 16',
    cards: [
      { term: 's16_w1\nex1.' },
      { term: 's16_w2\nex2.' },
      { term: 's16_w3\nex3.' },
      { term: 's16_w4\nex4.' },
    ],
  };
  const set17 = {
    id: 'set17',
    title: 'Bộ 17',
    cards: [
      { term: 's17_w1\nex17_1.' },
      { term: 's17_w2\nex17_2.' },
      { term: 's17_w3\nex17_3.' },
      { term: 's17_w4\nex17_4.' },
    ],
  };
  const set18 = {
    id: 'set18',
    title: 'Bộ 18',
    cards: [
      { term: 's18_w1\nex18_1.' },
      { term: 's18_w2\nex18_2.' },
      { term: 's18_w3\nex18_3.' },
    ],
  };

  const cascadeCalls = [];
  const origPrefetchPriority = kokoroClient.prefetchWordsPriority;
  kokoroClient.prefetchWordsPriority = async (hw, ex, voice, rate, options) => {
    cascadeCalls.push({ hw, ex, options });
    return (hw?.length || 0) + (ex?.length || 0);
  };

  const origGetItem = globalThis.localStorage.getItem;
  globalThis.localStorage.getItem = (key) => {
    if (key === 'quizlet_jenny_settings_v1') {
      return JSON.stringify({ useLocalKokoroTTS: true, speechVoice: 'bf_emma' });
    }
    return origGetItem ? origGetItem(key) : null;
  };

  try {
    engine.setAllSets([set16, set17, set18], 'set16');
    engine.cards = set16.cards;
    engine.lookaheadIndex = 4; // Bộ 16 đã nạp 100% (4/4 thẻ)

    // 1. Pha 2: 2 thẻ đầu kèm ví dụ của Bộ 17 và Bộ 18, delayMs 5000, đóng băng thứ tự
    engine.handlePrefetchDrained();

    assert.equal(cascadeCalls.length, 1);
    assert.deepEqual(cascadeCalls[0].hw, ['s17_w1', 's17_w2', 's18_w1', 's18_w2'], 'Pha 2 phải nạp 2 từ chính đầu của Bộ 17 và Bộ 18');
    assert.deepEqual(cascadeCalls[0].ex, ['ex17_1.', 'ex17_2.', 'ex18_1.', 'ex18_2.'], 'Pha 2 phải nạp ví dụ của 2 thẻ đầu mỗi bộ');
    assert.equal(cascadeCalls[0].options?.urgency, 'low', 'Pha 2 phải dùng urgency: low để giữ mát thiết bị');
    assert.equal(cascadeCalls[0].options?.freezeOrder, true, 'Pha 2 phải đóng băng thứ tự (freezeOrder)');
    assert.ok(cascadeCalls[0].options?.cardPairs?.every((p) => p.delayMs === 5000), 'Mọi mục Pha 2 phải nghỉ 5000ms');

    // 2. Pha 3: phần còn lại của cả hai bộ trong 1 lượt, delayMs 10000
    engine.handlePrefetchDrained();

    assert.equal(cascadeCalls.length, 2);
    assert.deepEqual(cascadeCalls[1].hw, ['s17_w3', 's17_w4', 's18_w3'], 'Pha 3 phải nạp các thẻ còn lại từ thẻ 3 trở đi');
    assert.deepEqual(cascadeCalls[1].ex, ['ex17_3.', 'ex17_4.', 'ex18_3.'], 'Pha 3 phải nạp ví dụ của các thẻ còn lại');
    assert.ok(cascadeCalls[1].options?.cardPairs?.every((p) => p.delayMs === 10000), 'Mọi mục Pha 3 phải nghỉ 10000ms');

    // 3. Sau khi hết toàn bộ -> cascade kết thúc
    engine.handlePrefetchDrained();
    assert.equal(engine.getState().cascadePhase, 'done', 'Cascade phase phải chuyển sang done khi không còn thẻ nào');

    // 4. Khi người dùng chọn bộ mới (setCards) -> cascade được reset về idle
    engine.setCards(set17.cards);
    assert.equal(engine.getState().cascadePhase, 'idle', 'setCards phải reset cascadePhase về idle');
  } finally {
    kokoroClient.prefetchWordsPriority = origPrefetchPriority;
    globalThis.localStorage.getItem = origGetItem;
  }
});

test('Prefetch v2 Pha 1: delay theo khoảng cách dẫn trước — dưới 10 thẻ nghỉ 2000ms, từ 10 thẻ nghỉ 4000ms', async () => {
  const engine = new AudioEngine();
  const cards = Array.from({ length: 15 }, (_, i) => ({ term: `lead_w${i + 1}\nLead ex ${i + 1}.` }));

  const calls = [];
  const origPrefetchPriority = kokoroClient.prefetchWordsPriority;
  kokoroClient.prefetchWordsPriority = async (hw, ex, voice, rate, options) => {
    calls.push({ hw, ex, options });
    return (hw?.length || 0) + (ex?.length || 0);
  };

  const origGetItem = globalThis.localStorage.getItem;
  globalThis.localStorage.getItem = (key) => {
    if (key === 'quizlet_jenny_settings_v1') {
      return JSON.stringify({ useLocalKokoroTTS: true, speechVoice: 'bf_emma' });
    }
    return origGetItem ? origGetItem(key) : null;
  };

  try {
    engine.cards = cards;
    engine.currentIndex = 0;

    // Thẻ đích index 5: dẫn trước 5 thẻ -> 2000ms
    engine.lookaheadIndex = 5;
    await engine.handlePrefetchDrained();
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].hw, ['lead_w6']);
    assert.equal(calls[0].options?.delayMs, 2000, 'Dẫn trước dưới 10 thẻ phải nghỉ 2000ms');

    // Thẻ đích index 12: dẫn trước 12 thẻ -> 4000ms
    engine.lookaheadIndex = 12;
    await engine.handlePrefetchDrained();
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1].hw, ['lead_w13']);
    assert.equal(calls[1].options?.delayMs, 4000, 'Dẫn trước từ 10 thẻ trở lên phải nghỉ 4000ms');
  } finally {
    kokoroClient.prefetchWordsPriority = origPrefetchPriority;
    globalThis.localStorage.getItem = origGetItem;
  }
});

test('PlaybackToken & Abort: Lướt thẻ nhanh (Card 1 -> Card 2) tăng token và drop fetch cũ không phát đè', async () => {
  let playBufferCalls = [];
  class MockCtx {
    constructor() {
      this.state = 'running';
      this.destination = {};
    }
    resume() {
      return Promise.resolve();
    }
    addEventListener() {}
    removeEventListener() {}
    createBufferSource() {
      return {
        buffer: null,
        connect() {},
        start() {},
        onended: null,
      };
    }
    decodeAudioData(ab) {
      return Promise.resolve({ length: 100 });
    }
  }

  const engine = new AudioEngine({ AudioContextClass: MockCtx });
  engine._playFromBuffer = (key) => {
    playBufferCalls.push(key);
    return Promise.resolve();
  };

  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = (url, opts) => {
      return new Promise((resolve, reject) => {
        if (opts?.signal) {
          opts.signal.addEventListener('abort', () => {
            const err = new Error('The operation was aborted');
            err.name = 'AbortError';
            reject(err);
          });
        }
        setTimeout(() => {
          resolve({
            ok: true,
            arrayBuffer: () => Promise.resolve(new ArrayBuffer(10)),
          });
        }, 30);
      });
    };

    // Card 1 bắt đầu phát
    const p1 = engine.play('word1_slow');
    assert.equal(engine.playbackToken, 1);

    // Người dùng quẹt sang Card 2 sau 5ms (khi Card 1 còn đang fetch)
    const p2 = engine.play('word2_fast');
    assert.equal(engine.playbackToken, 2);

    await Promise.all([p1, p2]);

    // Card 1 phải bị drop, chỉ có Card 2 được phát
    assert.ok(playBufferCalls.some(k => k.includes('word2_fast')), 'Card 2 phải được phát');
    assert.ok(!playBufferCalls.some(k => k.includes('word1_slow')), 'Card 1 phải bị hủy, không được phát đè lên Card 2');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('teardownAudioContext clears audioBufferCache to eliminate dead buffers', () => {
  const engine = new AudioEngine();
  engine.audioBufferCache.set('test_key', { dummy: true });
  assert.equal(engine.audioBufferCache.size, 1);

  engine.teardownAudioContext();
  assert.equal(engine.audioBufferCache.size, 0, 'audioBufferCache must be empty after teardown');
});

test('kokoroClient.isWorkerBusy phản ánh đúng trạng thái bận của worker', () => {
  assert.equal(typeof kokoroClient.isWorkerBusy, 'function');
  kokoroClient._isPrefetching = true;
  assert.equal(kokoroClient.isWorkerBusy(), true);
  kokoroClient._isPrefetching = false;
  kokoroClient._isUserRequestActive = false;
  kokoroClient._prefetchQueue = [];
  assert.equal(kokoroClient.isWorkerBusy(), false);
});

test('_playFromBuffer tự động fallback HTML5 audio khi AudioBuffer lỗi từ chối và blobCache có sẵn', async () => {
  const engine = new AudioEngine();
  const cacheKey = 'test_fallback_key';
  engine.audioBufferCache.set(cacheKey, { corrupted: true });
  engine.blobCache.set(cacheKey, 'blob:http://localhost/test-audio');

  let html5Played = false;
  engine.fallbackHTML5Play = (url) => {
    html5Played = true;
    assert.equal(url, 'blob:http://localhost/test-audio');
    return Promise.resolve();
  };

  const mockCtx = {
    state: 'running',
    createBufferSource: () => {
      throw new Error('WebKit AudioBuffer belongs to a closed context');
    },
  };

  await engine._playFromBuffer(cacheKey, false, 1.0, mockCtx);
  assert.equal(html5Played, true, 'Phải chuyển sang fallbackHTML5Play thay vì im lặng nuốt lỗi');
});

test('handlePrefetchDrained tự động gối đầu quét tiếp các thẻ đã cache (enqueued === 0) cho tới khi hoàn tất 100% bộ từ', async () => {
  const engine = new AudioEngine();
  const mockCards = [
    { term: 'card0\nex0.' },
    { term: 'card1\nex1.' },
    { term: 'card2\nex2.' },
    { term: 'card3\nex3.' }, // Giả lập đã có trong cache (enqueued === 0)
    { term: 'card4\nex4.' }, // Giả lập chưa có trong cache (enqueued === 2)
  ];
  engine.cards = mockCards;
  engine.lookaheadIndex = 3;

  const prefetchCalls = [];
  const origPrefetchPriority = kokoroClient.prefetchWordsPriority;
  kokoroClient.prefetchWordsPriority = async (hw, ex) => {
    prefetchCalls.push({ hw, ex });
    // Thẻ 3 đã có trong cache -> trả về 0
    if (hw[0] === 'card3') return 0;
    // Thẻ 4 chưa có -> trả về 2
    return 2;
  };

  const origGetItem = globalThis.localStorage.getItem;
  globalThis.localStorage.getItem = (key) => {
    if (key === 'quizlet_jenny_settings_v1') {
      return JSON.stringify({ useLocalKokoroTTS: true, speechVoice: 'bf_emma' });
    }
    return origGetItem ? origGetItem(key) : null;
  };

  try {
    await engine.handlePrefetchDrained();
    // Phải gọi thẻ 3 (trả về 0) và tự động chạy tiếp sang thẻ 4 (trả về 2 rồi dừng)
    assert.equal(prefetchCalls.length, 2);
    assert.deepEqual(prefetchCalls[0].hw, ['card3']);
    assert.deepEqual(prefetchCalls[1].hw, ['card4']);
    assert.equal(engine.lookaheadIndex, 5);
  } finally {
    kokoroClient.prefetchWordsPriority = origPrefetchPriority;
    globalThis.localStorage.getItem = origGetItem;
  }
});






test('Prefetch v2 Pha 3: thẻ đến hạn (srs.dueDate) được gen trước, quá hạn lâu nhất trước', async () => {
  const engine = new AudioEngine();
  const mk = (id, terms) => ({ id, title: id, cards: terms });
  const setA = mk('setA', [
    { term: 'a_w1\nexA1.' }, { term: 'a_w2\nexA2.' },
    { term: 'a_w3\nexA3.', srs: { dueDate: '2020-01-02' } },
    { term: 'a_w4\nexA4.' },
  ]);
  const setB = mk('setB', [
    { term: 'b_w1\nexB1.' }, { term: 'b_w2\nexB2.' },
    { term: 'b_w3\nexB3.', srs: { dueDate: '2020-01-01' } },
  ]);
  const current = mk('setCur', [{ term: 'cur_w1\nexC1.' }]);

  const calls = [];
  const origPrefetchPriority = kokoroClient.prefetchWordsPriority;
  kokoroClient.prefetchWordsPriority = async (hw, ex, voice, rate, options) => {
    calls.push({ hw, ex, options });
    return (hw?.length || 0) + (ex?.length || 0);
  };
  const origGetItem = globalThis.localStorage.getItem;
  globalThis.localStorage.getItem = (key) => {
    if (key === 'quizlet_jenny_settings_v1') {
      return JSON.stringify({ useLocalKokoroTTS: true, speechVoice: 'bf_emma' });
    }
    return origGetItem ? origGetItem(key) : null;
  };
  try {
    engine.setAllSets([current, setA, setB], 'setCur');
    engine.cards = current.cards;
    engine.lookaheadIndex = 1;

    engine.handlePrefetchDrained(); // Pha 2
    assert.equal(calls.length, 1);
    engine.handlePrefetchDrained(); // Pha 3
    assert.equal(calls.length, 2);
    // Đến hạn trước theo dueDate tăng dần: b_w3 (01-01) -> a_w3 (01-02) -> còn lại a_w4
    assert.deepEqual(calls[1].hw, ['b_w3', 'a_w3', 'a_w4'], 'Pha 3 phải ưu tiên thẻ đến hạn, quá hạn lâu nhất trước');
  } finally {
    kokoroClient.prefetchWordsPriority = origPrefetchPriority;
    globalThis.localStorage.getItem = origGetItem;
  }
});

test('Mục 10: Prefetch Pha 3 giới hạn tối đa MAX_PHASE3_CARDS (30 thẻ) và ưu tiên nạp frozen items trước', async () => {
  const engine = new AudioEngine();
  const mk = (id, count) => ({
    id,
    title: id,
    cards: Array.from({ length: count }, (_, i) => ({ term: `${id}_word_${i}\nexample ${i}` })),
  });
  // Tạo bộ thẻ lớn với 50 thẻ (2 thẻ đầu cho Pha 2, 48 thẻ cho Pha 3)
  const bigSet = mk('bigSet', 50);
  const current = mk('cur', 1);

  const priorityCalls = [];
  const wordsCalls = [];
  const origPrefetchPriority = kokoroClient.prefetchWordsPriority;
  const origPrefetchWords = kokoroClient.prefetchWords;
  const origProcessQueue = kokoroClient._processPrefetchQueue;

  kokoroClient.prefetchWordsPriority = async (hw, ex, voice, rate, options) => {
    priorityCalls.push({ hw, ex, options });
    return (hw?.length || 0);
  };
  kokoroClient.prefetchWords = async (items, voice, rate, options) => {
    wordsCalls.push({ items, options });
    return items.length;
  };
  kokoroClient._processPrefetchQueue = async () => {};

  const origGetItem = globalThis.localStorage.getItem;
  globalThis.localStorage.getItem = (key) => {
    if (key === 'quizlet_jenny_settings_v1') {
      return JSON.stringify({ useLocalKokoroTTS: true, speechVoice: 'bf_emma' });
    }
    return origGetItem ? origGetItem(key) : null;
  };

  try {
    // 1. Giả lập hàng đợi bộ cũ đang có 2 từ chưa sinh
    kokoroClient._prefetchQueue = [
      { word: 'frozen_1', isHeadword: true },
      { word: 'frozen_2', isHeadword: false },
    ];
    // Chuyển sang bộ current -> setCards đóng băng 2 từ vào _frozenPrefetchItems
    engine.setCards(current.cards);
    assert.equal(engine._frozenPrefetchItems.length, 2);
    assert.equal(engine._frozenPrefetchItems[0].word, 'frozen_1');

    // Cài đặt thư viện gồm current và bigSet
    engine.setAllSets([current, bigSet], 'cur');
    engine.lookaheadIndex = 1;

    // Reset priorityCalls ghi nhận từ setCards (prefetchCurrentWindow)
    priorityCalls.length = 0;

    // Pha 2: nạp 2 thẻ đầu của bigSet
    await engine.startCrossDeckCascade();
    assert.equal(priorityCalls.length, 1);
    assert.equal(priorityCalls[0].hw.length, 2);

    // Pha 3: nạp frozen items trước (3a), sau đó nạp phần còn lại có capping (3b)
    await engine.startCrossDeckCascade();
    assert.equal(wordsCalls.length, 1, 'Pha 3a phải gọi prefetchWords cho frozen items');
    assert.deepEqual(wordsCalls[0].items.map((it) => it.word), ['frozen_1', 'frozen_2']);

    assert.equal(priorityCalls.length, 2, 'Pha 3b phải gọi prefetchWordsPriority cho các thẻ còn lại');
    // 48 thẻ còn lại bị cắt bởi MAX_PHASE3_CARDS = 30
    assert.equal(priorityCalls[1].options.cardPairs.length, 30, 'Pha 3b phải giới hạn tối đa 30 thẻ (MAX_PHASE3_CARDS)');
  } finally {
    kokoroClient.prefetchWordsPriority = origPrefetchPriority;
    kokoroClient.prefetchWords = origPrefetchWords;
    kokoroClient._processPrefetchQueue = origProcessQueue;
    globalThis.localStorage.getItem = origGetItem;
  }
});

test('playStaticAudio fetches static IPA clip directly and never calls /api/tts', async () => {
  const engine = new AudioEngine();
  const fetched = [];
  const origFetch = globalThis.fetch;
  const origPlayFromBuffer = engine._playFromBuffer;
  const origFallbackPlay = engine.fallbackHTML5Play;
  const origIngest = engine.ingestAudioBlob;
  let playedKey = null;

  globalThis.fetch = async (url) => {
    fetched.push(String(url));
    return {
      ok: true,
      status: 200,
      blob: async () => new Blob([new Uint8Array(64)], { type: 'audio/mpeg' }),
    };
  };
  engine.ingestAudioBlob = async (_t, _v, _b, _k, key) => {
    engine.blobCache.set(key, 'blob:mock-ipa');
    return 'blob:mock-ipa';
  };
  engine._playFromBuffer = async (key) => { playedKey = key; };
  engine.fallbackHTML5Play = async () => { playedKey = 'html5'; };

  try {
    await engine.playStaticAudio('/audio/ipa/mon-i-long.mp3', 'ipa_phoneme:mon-i-long');
    assert.deepEqual(fetched, ['/audio/ipa/mon-i-long.mp3']);
    assert.ok(playedKey === 'html5' || playedKey === 'ipa_phoneme:mon-i-long');
    assert.equal(fetched.some((u) => u.includes('/api/tts')), false);
  } finally {
    globalThis.fetch = origFetch;
    engine._playFromBuffer = origPlayFromBuffer;
    engine.fallbackHTML5Play = origFallbackPlay;
    engine.ingestAudioBlob = origIngest;
  }
});

test('playHumanWordOrKokoro plays free human MP3 on 200 and falls back WITHOUT forceAzure on 404', async () => {
  const engine = new AudioEngine();
  const fetched = [];
  const fallbackCalls = [];
  const origFetch = globalThis.fetch;
  const origPlay = engine.play.bind(engine);
  const origIngest = engine.ingestAudioBlob;
  const origFallbackPlay = engine.fallbackHTML5Play;

  globalThis.fetch = async (url, init) => {
    const s = String(url);
    fetched.push({ url: s, headers: init?.headers });
    if (s.includes('word=sheep')) {
      return {
        ok: true,
        status: 200,
        blob: async () => new Blob([new Uint8Array(128)], { type: 'audio/mpeg' }),
      };
    }
    return { ok: false, status: 404 };
  };
  const origGetToken = engine._getCurrentAuthToken;
  engine._getCurrentAuthToken = () => 'tok_user_123';
  engine.ingestAudioBlob = async (_t, _v, _b, _k, key) => {
    engine.blobCache.set(key, 'blob:mock-human');
    return 'blob:mock-human';
  };
  engine.fallbackHTML5Play = async () => {};
  engine.play = async (word, opts) => {
    fallbackCalls.push({ word, opts });
  };

  try {
    // 1. 200 OK -> serves human audio with Bearer token, never calls engine.play or /api/tts
    await engine.playHumanWordOrKokoro('sheep', { accent: 'uk', ipa: '/ʃiːp/' });
    assert.equal(fetched.length, 1);
    assert.match(fetched[0].url, /^\/api\/dict\/human-audio\?word=sheep&accent=uk$/);
    assert.equal(fetched[0].headers?.Authorization, 'Bearer tok_user_123');
    assert.equal(fallbackCalls.length, 0);

    // 2. 404 -> caches miss & falls back to engine.play with localOnly=true, NO forceAzure, forwarding ipa & UK voice
    await engine.playHumanWordOrKokoro('obscureword', { accent: 'uk', ipa: '/əbˈskjʊə/' });
    assert.equal(fetched.length, 2);
    assert.equal(fallbackCalls.length, 1);
    assert.equal(fallbackCalls[0].word, 'obscureword');
    assert.equal(fallbackCalls[0].opts.voice, 'en-GB-SoniaNeural');
    assert.equal(fallbackCalls[0].opts.ipa, '/əbˈskjʊə/');
    assert.equal(Boolean(fallbackCalls[0].opts.forceAzure), false);
    assert.equal(fallbackCalls[0].opts.localOnly, true);
    assert.equal(fallbackCalls[0].opts.skipHumanAudio, true);

    // 3. Second call for cached miss skips outbound fetch immediately
    await engine.playHumanWordOrKokoro('obscureword', { accent: 'uk', ipa: '/əbˈskjʊə/' });
    assert.equal(fetched.length, 2, 'Cached 404 miss must not re-fetch upstream');
    assert.equal(fallbackCalls.length, 2);
  } finally {
    globalThis.fetch = origFetch;
    engine._getCurrentAuthToken = origGetToken;
    engine.play = origPlay;
    engine.ingestAudioBlob = origIngest;
    engine.fallbackHTML5Play = origFallbackPlay;
  }
});

test('play with localOnly=true never calls /api/tts when Kokoro is unavailable', async () => {
  const engine = new AudioEngine();
  const { kokoroClient } = await import('../src/services/kokoroClient.js');
  const origStatus = kokoroClient.status;
  const origFetch = globalThis.fetch;
  let ttsCalled = false;

  kokoroClient.status = 'idle';
  globalThis.fetch = async (url) => {
    if (String(url).includes('/api/tts')) ttsCalled = true;
    return { ok: false, status: 500 };
  };

  try {
    await assert.rejects(
      () => engine.play('fallbacktest', { voice: 'en-GB-SoniaNeural', localOnly: true, skipHumanAudio: true }),
      /KOKORO_LOCAL_ONLY_UNAVAILABLE/
    );
    assert.equal(ttsCalled, false, 'localOnly=true must NEVER call /api/tts');
  } finally {
    kokoroClient.status = origStatus;
    globalThis.fetch = origFetch;
  }
});
