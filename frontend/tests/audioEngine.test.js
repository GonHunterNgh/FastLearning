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

test('prefetchCardsNow gửi đúng request tới /api/tts/prefetch', async () => {
  const fetchCalls = [];
  globalThis.fetch = async (url, opts = {}) => {
    fetchCalls.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
    return { ok: true, json: async () => ({ status: 'ok' }) };
  };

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

test('onCardChange trượt cửa sổ 10 từ và thoát trial mode sau 2 thẻ', async () => {
  const fetchCalls = [];
  globalThis.fetch = async (url, opts = {}) => {
    fetchCalls.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
    return { ok: true, json: async () => ({ status: 'ok' }) };
  };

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


