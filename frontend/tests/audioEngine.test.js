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

const { AudioEngine } = await import('../src/services/audioEngine.js');

test('AudioEngine khởi tạo với giọng mặc định và cache LRU 60 phần tử', () => {
  const engine = new AudioEngine();
  const state = engine.getState();
  assert.equal(state.activeVoice, 'us-female');
  assert.equal(state.activeEmotion, 'articulate');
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

test('prefetchCardsNow gửi đúng request tới /api/tts/prefetch với voice & emotion', async (t) => {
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
  assert.equal(prefetchReq.body.voice, 'us-female');
  assert.equal(prefetchReq.body.emotion, 'articulate');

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
  engine.onVoiceChanged('uk-female');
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

  engine.audioBufferCache.set('key4', { pcm: 4 });
  assert.equal(engine.getState().bufferCacheSize, 3);
  assert.equal(engine.audioBufferCache.has('key1'), false);
  assert.equal(engine.audioBufferCache.has('key4'), true);
});

test('stop unblock pending playback promise sạch sẽ không bị treo', async () => {
  const engine = new AudioEngine();
  let resolved = false;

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

    if (listeners['visibilitychange']) listeners['visibilitychange']();
    assert.equal(resumeCalls, 0);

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

test('playHumanWordOrTTS plays free human MP3 on 200 and falls back to Studio TTS on 404', async () => {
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
    await engine.playHumanWordOrTTS('sheep', { accent: 'uk', ipa: '/ʃiːp/' });
    assert.equal(fetched.length, 1);
    assert.match(fetched[0].url, /^\/api\/dict\/human-audio\?word=sheep&accent=uk$/);
    assert.equal(fetched[0].headers?.Authorization, 'Bearer tok_user_123');
    assert.equal(fallbackCalls.length, 0);

    // 2. 404 -> caches miss & falls back to engine.play with uk-female Studio voice
    await engine.playHumanWordOrTTS('obscureword', { accent: 'uk', ipa: '/əbˈskjʊə/' });
    assert.equal(fetched.length, 2);
    assert.equal(fallbackCalls.length, 1);
    assert.equal(fallbackCalls[0].word, 'obscureword');
    assert.equal(fallbackCalls[0].opts.voice, 'uk-female');
    assert.equal(fallbackCalls[0].opts.ipa, '/əbˈskjʊə/');
    assert.equal(fallbackCalls[0].opts.skipHumanAudio, true);

    // 3. Second call for cached miss skips outbound fetch immediately
    await engine.playHumanWordOrTTS('obscureword', { accent: 'uk', ipa: '/əbˈskjʊə/' });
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

test('AudioEngine._parsePlaybackSpeed & client playbackRate apply to Kokoro and Human audio', async () => {
  const engine = new AudioEngine();
  assert.equal(engine._parsePlaybackSpeed('-20%'), 0.8);
  assert.equal(engine._parsePlaybackSpeed('-10%'), 0.9);
  assert.equal(engine._parsePlaybackSpeed('0%'), 1.0);
  assert.equal(engine._parsePlaybackSpeed('+20%'), 1.2);
  assert.equal(engine._parsePlaybackSpeed('1.5'), 1.5);
  assert.equal(engine._parsePlaybackSpeed('+500%'), 2.0);
  assert.equal(engine._parsePlaybackSpeed('-90%'), 0.5);

  const playedSpeeds = [];
  const origAudio = globalThis.Audio;
  const origFallback = engine.fallbackHTML5Play;
  globalThis.Audio = class MockAudio {};
  engine.fallbackHTML5Play = async (_url, speed) => {
    playedSpeeds.push(speed);
  };

  try {
    const key = engine.getCacheKey('hello', 'us-female', '+20%', '', 'articulate');
    engine.blobCache.set(key, 'blob:mock-kokoro');
    await engine._playInternal('hello', { voice: 'us-female', rate: '+20%', emotion: 'articulate' });
    assert.deepEqual(playedSpeeds, [1.2]);
  } finally {
    globalThis.Audio = origAudio;
    engine.fallbackHTML5Play = origFallback;
  }
});

test('AudioEngine._playInternal infers human-audio accent from resolved voice settings', async () => {
  const engine = new AudioEngine();
  const humanCalls = [];
  const origPlayHuman = engine.playHumanWordOrTTS;
  engine.playHumanWordOrTTS = async (word, opts) => {
    humanCalls.push({ word, opts });
  };
  try {
    await engine._playInternal('schedule', { preferHumanWord: true, voice: 'uk-female' });
    await engine._playInternal('schedule', { preferHumanWord: true, voice: 'us-female' });
    assert.equal(humanCalls.length, 2);
    assert.equal(humanCalls[0].opts.accent, 'uk');
    assert.equal(humanCalls[0].opts.voice, 'uk-female');
    assert.equal(humanCalls[1].opts.accent, 'us');
    assert.equal(humanCalls[1].opts.voice, 'us-female');
  } finally {
    engine.playHumanWordOrTTS = origPlayHuman;
  }
});
