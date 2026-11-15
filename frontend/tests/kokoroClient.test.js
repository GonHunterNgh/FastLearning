import test from 'node:test';
import assert from 'node:assert/strict';
import {
  kokoroClient,
  KokoroClient,
  KOKORO_VOICES,
  DEFAULT_KOKORO_VOICE,
} from '../src/services/kokoroClient.js';

test('kokoroClient: defines curated voices and default voice', () => {
  assert.equal(DEFAULT_KOKORO_VOICE, 'af_bella');
  assert.ok(Array.isArray(KOKORO_VOICES));
  assert.equal(KOKORO_VOICES.length, 2);

  const voiceIds = KOKORO_VOICES.map((v) => v.id);
  assert.ok(voiceIds.includes('af_bella'));
  assert.ok(voiceIds.includes('bf_emma'));
});

test('kokoroClient: initial state is idle and handles subscriber', () => {
  let receivedState = null;
  const unsub = kokoroClient.subscribe((state) => {
    receivedState = state;
  });

  assert.ok(receivedState);
  assert.equal(receivedState.status, 'idle');
  unsub();
});

test('kokoroClient: prefetchWords handles empty array gracefully without error', async () => {
  await kokoroClient.prefetchWords([]);
  await kokoroClient.prefetchWords(null);
  assert.equal(kokoroClient.status, 'idle');
});

for (const blocked of [false, true]) {
  test(`kokoroClient: unavailable worker (${blocked ? 'spawn blocked' : 'missing API'}) never loads model on main thread`, { timeout: 2000 }, async (t) => {
    const client = new KokoroClient();
    t.mock.method(client, 'isSupported', () => true);
    const originalWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
    Object.defineProperty(globalThis, 'Worker', { configurable: true, value: blocked
      ? class { constructor() { throw new Error('Blocked by CSP'); } } : undefined });
    t.after(() => {
      if (originalWorker) Object.defineProperty(globalThis, 'Worker', originalWorker);
      else delete globalThis.Worker;
    });
    const fallback = t.mock.method(client, '_getInThreadInstance', async () => ({}));
    const requests = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected model download'); });
    const states = [];
    client.subscribe(state => states.push(state.status));
    const results = await Promise.allSettled([client.loadModel(), client.loadModel()]);
    assert.deepEqual(results.map(result => result.status), ['rejected', 'rejected']);
    assert.equal(client.status, 'error');
    assert.equal(states.at(-1), 'error');
    assert.equal(fallback.mock.callCount(), 0);
    assert.equal(requests.mock.callCount(), 0);
  });
}

test('kokoroClient: lost ready worker cannot trigger main-thread synthesis', async (t) => {
  const client = new KokoroClient();
  client.status = 'ready';
  const fallback = t.mock.method(client, '_getInThreadInstance', async () => ({ generate: async () => ({ toBlob: () => new Blob(['fallback']) }) }));
  await assert.rejects(client.synthesize('lost ready worker'), /KOKORO_WORKER_UNAVAILABLE/);
  assert.equal(await client.synthesize('lost prefetch worker', undefined, undefined, true), null);
  assert.equal(fallback.mock.callCount(), 0);
});

test('kokoroClient: unsupported environment settles concurrent loads without leaving loading state', async (t) => {
  const client = new KokoroClient();
  t.mock.method(client, 'isSupported', () => false);
  const results = await Promise.allSettled([client.loadModel(), client.loadModel()]);
  assert.deepEqual(results.map(result => result.status), ['rejected', 'rejected']);
  assert.equal(client.status, 'error');
  assert.equal(client.subscribers.size, 0);
});

test('kokoroClient: rateToKokoroSpeed converts percentage rate strings to numeric speed multipliers', async () => {
  const { rateToKokoroSpeed, KOKORO_MODEL_SIZE_MB } = await import('../src/services/kokoroClient.js');
  assert.equal(KOKORO_MODEL_SIZE_MB, 290);
  assert.equal(rateToKokoroSpeed('0%'), 1.0);
  assert.equal(rateToKokoroSpeed('-15%'), 0.85);
  assert.equal(rateToKokoroSpeed('-25%'), 0.75);
  assert.equal(rateToKokoroSpeed('+10%'), 1.1);
  assert.equal(rateToKokoroSpeed(1.2), 1.2);
});

test('kokoroClient: has 1000ms thermal throttle delay by default and supports pausePrefetch / resumePrefetch', () => {
  const client = new KokoroClient();
  assert.equal(client._throttleDelayMs, 1000, 'Mặc định nghỉ 1000ms giữa các câu prefetch để hạ nhiệt CPU');
  assert.equal(client._isPrefetchPaused, false);

  client.pausePrefetch();
  assert.equal(client._isPrefetchPaused, true);

  client.resumePrefetch();
  assert.equal(client._isPrefetchPaused, false);
});

test('kokoroClient: deduplicates in-flight synthesis requests for the same text and voice', async () => {
  const client = new KokoroClient();
  client.status = 'ready';

  const mockBlob = new Blob(['sample-audio-data'], { type: 'audio/wav' });
  const postMessages = [];

  // Mock Web Worker
  client.worker = {
    postMessage(msg) {
      postMessages.push(msg);
      // Giả lập worker xử lý bất đồng bộ
      setTimeout(() => {
        const req = client.pendingRequests.get(msg.id);
        if (req) {
          client.pendingRequests.delete(msg.id);
          req.resolve(mockBlob);
        }
      }, 20);
    },
  };

  const p1 = client.synthesize('serendipity', 'bf_emma', '0%');
  const p2 = client.synthesize('serendipity', 'bf_emma', '0%');

  // Cả 2 lần gọi đồng thời phải trả về cùng một Promise instance
  assert.strictEqual(p1, p2, 'Các cuộc gọi đồng thời cho cùng một từ phải dùng chung Promise');

  const cacheKey = client._buildCacheKey('serendipity', 'bf_emma', '0%');
  assert.ok(client.inFlightPromises.has(cacheKey), 'inFlightPromises phải giữ cacheKey khi đang xử lý');

  const [res1, res2] = await Promise.all([p1, p2]);
  assert.strictEqual(res1, mockBlob);
  assert.strictEqual(res2, mockBlob);

  // Chỉ được gửi 1 postMessage duy nhất tới worker dù có 2 cuộc gọi đồng thời
  assert.equal(postMessages.length, 1, 'Chỉ gửi duy nhất 1 yêu cầu tới Web Worker');

  // Sau khi hoàn thành, cacheKey phải bị xóa khỏi inFlightPromises
  assert.equal(client.inFlightPromises.has(cacheKey), false, 'inFlightPromises phải dọn sạch sau khi hoàn tất');
});

test('kokoroClient: user synthesis pauses prefetch queue and takes priority', async () => {
  const client = new KokoroClient();
  client.status = 'ready';
  client._throttleDelayMs = 10;
  client._priorityYieldDelayMs = 20;

  const mockBlob = new Blob(['audio'], { type: 'audio/wav' });
  const executedOrder = [];

  client.worker = {
    postMessage(msg) {
      setTimeout(() => {
        executedOrder.push(msg.text);
        const req = client.pendingRequests.get(msg.id);
        if (req) {
          client.pendingRequests.delete(msg.id);
          req.resolve(mockBlob);
        }
      }, 40);
    },
  };

  // 1. Thao tác click trực tiếp của người dùng
  const userPromise = client.synthesize('userClickedWord', 'bf_emma', '0%');
  assert.equal(client._isUserRequestActive, true, '_isUserRequestActive phải là true khi user gọi');

  // 2. Cho vào hàng đợi prefetch ngầm
  client._prefetchQueue.push({
    word: 'prefetchWord',
    voice: 'bf_emma',
    speed: 1.0,
    cacheKey: 'kokoro:bf_emma:prefetchWord',
  });

  const prefetchPromise = client._processPrefetchQueue();

  const userRes = await userPromise;
  assert.ok(userRes);
  assert.equal(client._isUserRequestActive, false, '_isUserRequestActive phải trả về false sau khi user request xong');

  await prefetchPromise;
  assert.deepEqual(executedOrder, ['userClickedWord', 'prefetchWord'], 'User click phải chạy trước prefetch');
});

test('kokoroClient: pausePrefetch stops prefetch execution and resumePrefetch restarts it', async () => {
  const client = new KokoroClient();
  client.status = 'ready';
  client._throttleDelayMs = 5;

  const mockBlob = new Blob(['audio'], { type: 'audio/wav' });
  const processed = [];

  client.worker = {
    postMessage(msg) {
      processed.push(msg.text);
      const req = client.pendingRequests.get(msg.id);
      if (req) {
        client.pendingRequests.delete(msg.id);
        req.resolve(mockBlob);
      }
    },
  };

  client.pausePrefetch();

  client._prefetchQueue.push(
    { word: 'word1', voice: 'bf_emma', speed: 1.0, cacheKey: 'kokoro:bf_emma:word1' },
    { word: 'word2', voice: 'bf_emma', speed: 1.0, cacheKey: 'kokoro:bf_emma:word2' }
  );

  await client._processPrefetchQueue();
  assert.equal(processed.length, 0, 'Không xử lý tác vụ nào khi prefetch đang tạm dừng');
  assert.equal(client._prefetchQueue.length, 2, 'Các item vẫn còn nguyên trong hàng đợi');

  client.resumePrefetch();

  while (client._prefetchQueue.length > 0 || client._isPrefetching) {
    await new Promise((r) => setTimeout(r, 10));
  }

  assert.equal(processed.length, 2, 'Cả 2 từ phải được xử lý sau khi resume');
  assert.deepEqual(processed, ['word1', 'word2']);
});

test('kokoroClient: _buildCacheKey produces key distinguishing speeds and emotions', () => {
  const client = new KokoroClient();
  const k1 = client._buildCacheKey('Hello', 'bf_emma', 1.0);
  const k2 = client._buildCacheKey('Hello', 'bf_emma', 0.8);
  const k3 = client._buildCacheKey('Hello', 'bf_emma', 1.2);
  assert.equal(k1, 'kokoro:bf_emma:1:articulate:hello');
  assert.equal(k2, 'kokoro:bf_emma:0.8:articulate:hello');
  assert.equal(k3, 'kokoro:bf_emma:1.2:articulate:hello');
  assert.notEqual(k1, k2);
  assert.notEqual(k2, k3);
});

test('kokoroClient: clearPrefetchQueue empties the prefetch queue immediately', () => {
  const client = new KokoroClient();
  client._prefetchQueue.push({ word: 'abandon', voice: 'bf_emma', cacheKey: 'kokoro:bf_emma:abandon' });
  client._prefetchQueue.push({ word: 'ability', voice: 'bf_emma', cacheKey: 'kokoro:bf_emma:ability' });
  assert.equal(client._prefetchQueue.length, 2);

  client.clearPrefetchQueue();
  assert.equal(client._prefetchQueue.length, 0, 'clearPrefetchQueue must empty queue');
});

test('kokoroClient: deleteModelCache unloads, resets status, clears confirmation and deletes matching caches', async () => {
  const client = new KokoroClient();
  client.status = 'ready';
  client.progress = { progress: 100 };
  client.setModelDownloadConfirmed(true);

  let unloadCalled = false;
  client.unload = () => { unloadCalled = true; };

  const deletedCaches = [];
  globalThis.caches = {
    keys: async () => ['transformers-cache', 'kokoro-voices', 'other-app-cache'],
    delete: async (name) => {
      deletedCaches.push(name);
      return true;
    },
  };

  try {
    const result = await client.deleteModelCache();
    assert.equal(unloadCalled, true, 'deleteModelCache must invoke unload');
    assert.equal(client.status, 'idle', 'status must be reset to idle');
    assert.equal(client.progress, null, 'progress must be reset to null');
    assert.equal(client.hasConfirmedModelDownload(), false, 'must clear confirmed flag');
    assert.deepEqual(deletedCaches, ['transformers-cache', 'kokoro-voices'], 'only matching caches deleted');
    assert.equal(result, true);
  } finally {
    delete globalThis.caches;
  }
});

test('kokoroClient: hasConfirmedModelDownload auto-migrates legacy confirmation keys from previous mobile versions', () => {
  const client = new KokoroClient();
  const mockStorage = new Map();
  globalThis.localStorage = {
    getItem: (k) => mockStorage.get(k) ?? null,
    setItem: (k, v) => mockStorage.set(k, String(v)),
    removeItem: (k) => mockStorage.delete(k),
  };

  try {
    // Scenario 1: No keys present
    assert.equal(client.hasConfirmedModelDownload(), false);

    // Scenario 2: User had confirmed on older mobile version (quizfast_kokoro_80mb_confirmed_v1)
    mockStorage.set('quizfast_kokoro_80mb_confirmed_v1', 'true');
    assert.equal(client.hasConfirmedModelDownload(), true, 'Phải nhận diện key cũ v1');
    assert.equal(mockStorage.get('quizfast_kokoro_q4_confirmed_v2'), 'true', 'Phải tự động migrate sang v2');

    // Scenario 3: setModelDownloadConfirmed(false) clears all keys
    client.setModelDownloadConfirmed(false);
    assert.equal(client.hasConfirmedModelDownload(), false);
    assert.equal(mockStorage.has('quizfast_kokoro_80mb_confirmed_v1'), false);
    assert.equal(mockStorage.has('quizfast_kokoro_q4_confirmed_v2'), false);
  } finally {
    delete globalThis.localStorage;
  }
});

test('kokoroClient: addDrainListener fires when prefetch queue becomes empty', () => {
  const client = new KokoroClient();
  let drainedFired = false;
  const unsub = client.addDrainListener(() => {
    drainedFired = true;
  });

  client._emitQueueDrained();
  assert.equal(drainedFired, true);

  drainedFired = false;
  unsub();
  client._emitQueueDrained();
  assert.equal(drainedFired, false, 'Unsubscribe must remove listener');
});

test('kokoroClient: urgency priority queue orders high > medium > low headwords > examples', async () => {
  const client = new KokoroClient();
  client.status = 'ready';
  client.pausePrefetch();

  // Thêm ví dụ low trước
  client._prefetchQueue.push({
    word: 'example1',
    voice: 'bf_emma',
    speed: 1.0,
    cacheKey: 'kokoro:bf_emma:example1',
    isHeadword: false,
    urgency: 'low',
  });

  // Giả lập push các từ với urgency khác nhau
  const words = [
    { word: 'word_high', urgency: 'high' },
    { word: 'word_med', urgency: 'medium' },
    { word: 'word_low', urgency: 'low' },
  ];

  await client.prefetchWords(words, 'bf_emma', '0%', { isHeadword: true });

  const queueWords = client._prefetchQueue.map((item) => item.word);
  assert.deepEqual(
    queueWords,
    ['word_high', 'word_med', 'word_low', 'example1'],
    'Hàng đợi phải được sắp xếp theo độ khẩn cấp: high > medium > low > example'
  );
});

test('kokoroClient: adaptive throttling executes high urgency with 0ms delay', async () => {
  const client = new KokoroClient();
  client.status = 'ready';
  client._throttleDelayMs = 500; // Delay mặc định lớn

  const mockBlob = new Blob(['audio'], { type: 'audio/wav' });
  const processedTimestamps = [];

  client.worker = {
    postMessage(msg) {
      processedTimestamps.push({ text: msg.text, time: Date.now() });
      const req = client.pendingRequests.get(msg.id);
      if (req) {
        client.pendingRequests.delete(msg.id);
        req.resolve(mockBlob);
      }
    },
  };

  client._prefetchQueue.push(
    { word: 'card1_next', voice: 'bf_emma', speed: 1.0, cacheKey: 'kokoro:bf_emma:card1_next', urgency: 'high', isHeadword: true },
    { word: 'card2_next', voice: 'bf_emma', speed: 1.0, cacheKey: 'kokoro:bf_emma:card2_next', urgency: 'high', isHeadword: true }
  );

  const start = Date.now();
  await client._processPrefetchQueue();
  const totalDuration = Date.now() - start;

  assert.equal(processedTimestamps.length, 2);
  assert.equal(processedTimestamps[0].text, 'card1_next');
  assert.equal(processedTimestamps[1].text, 'card2_next');
  // High urgency has 0ms delay, so both should finish almost immediately (< 80ms)
  assert.ok(totalDuration < 150, `Thời gian xử lý high urgency (${totalDuration}ms) phải < 150ms vì throttleDelay = 0ms`);
});

test('kokoroClient: positional urgency ensures the first uncached word gets high urgency (0ms delay)', async () => {
  const client = new KokoroClient();
  client.status = 'ready';
  client.pausePrefetch();

  // prefetch 3 words
  await client.prefetchWords(['word_a', 'word_b', 'word_c'], 'bf_emma', '0%', { isHeadword: true });

  assert.equal(client._prefetchQueue.length, 3);
  assert.equal(client._prefetchQueue[0].word, 'word_a');
  assert.equal(client._prefetchQueue[0].urgency, 'high', 'Từ chưa cache đầu tiên phải có urgency high');
  assert.equal(client._prefetchQueue[1].word, 'word_b');
  assert.equal(client._prefetchQueue[1].urgency, 'medium', 'Từ kế tiếp phải có urgency medium');
  assert.equal(client._prefetchQueue[2].word, 'word_c');
  assert.equal(client._prefetchQueue[2].urgency, 'low', 'Từ thứ 3+ phải có urgency low');
});



test('kokoroClient: freezeOrder giữ nguyên thứ tự planner, không sắp xếp lại theo urgency', async () => {
  const client = new KokoroClient();
  client.pausePrefetch();
  await client.prefetchWords(
    [
      { word: 'planned_first_low', urgency: 'low' },
      { word: 'planned_second_high', urgency: 'high' },
    ],
    'bf_emma',
    '0%',
    { freezeOrder: true }
  );
  const queueWords = client._prefetchQueue.map((item) => item.word);
  assert.deepEqual(queueWords, ['planned_first_low', 'planned_second_high'], 'freezeOrder phải giữ đúng thứ tự đã lập, high không được nhảy lên trước');
  client.clearPrefetchQueue();
});

test('kokoroClient: item có delayMs riêng được lưu vào queue để dùng thay throttle urgency', async () => {
  const client = new KokoroClient();
  client.pausePrefetch();
  await client.prefetchWords(
    [{ word: 'phase2_word', urgency: 'low', delayMs: 5000 }],
    'bf_emma',
    '0%',
    { freezeOrder: true }
  );
  assert.equal(client._prefetchQueue.length, 1);
  assert.equal(client._prefetchQueue[0].delayMs, 5000, 'delayMs của planner phải được giữ trên queue item');
  client.clearPrefetchQueue();
});

test('kokoroClient: skips in-thread prefetch and returns null if worker is not available to protect UI smoothness', async () => {
  const client = new KokoroClient();
  client.status = 'ready';
  client.worker = null;
  // Giả lập môi trường không có worker, gọi synthesize với isPrefetch = true
  const result = await client.synthesize('test_word', 'bf_emma', '0%', true);
  assert.equal(result, null, 'Prefetch không được kích hoạt in-thread fallback nếu worker không tồn tại');
});

test('kokoroClient: emotion definitions and formatTextForKokoro behaviors', async () => {
  const {
    KOKORO_EMOTIONS,
    DEFAULT_KOKORO_EMOTION,
    formatTextForKokoro,
    rateToKokoroSpeed,
  } = await import('../src/services/kokoroClient.js');

  assert.equal(DEFAULT_KOKORO_EMOTION, 'articulate');
  assert.equal(KOKORO_EMOTIONS.length, 3);
  const emotionIds = KOKORO_EMOTIONS.map((e) => e.id);
  assert.deepEqual(emotionIds, ['articulate', 'energetic', 'natural']);

  // Punctuation prosody test
  assert.equal(formatTextForKokoro('resilience', 'articulate'), 'resilience.');
  assert.equal(formatTextForKokoro('resilience', 'natural'), 'resilience.');
  assert.equal(formatTextForKokoro('resilience', 'energetic'), 'resilience!');
  assert.equal(formatTextForKokoro('extraordinary.', 'energetic'), 'extraordinary!');
  assert.equal(formatTextForKokoro('How are you?', 'energetic'), 'How are you?');

  // Speed multiplier test
  assert.equal(rateToKokoroSpeed('0%', 'energetic'), 1.05);
  assert.equal(rateToKokoroSpeed('0%', 'articulate'), 0.92);
  assert.equal(rateToKokoroSpeed('0%', 'natural'), 1.0);

  // Cache key separation test
  const client = new KokoroClient();
  const kArticulate = client._buildCacheKey('resilience', 'af_bella', 'articulate');
  const kEnergetic = client._buildCacheKey('resilience', 'af_bella', 'energetic');
  assert.equal(kArticulate, 'kokoro:af_bella:0.92:articulate:resilience');
  assert.equal(kEnergetic, 'kokoro:af_bella:1.05:energetic:resilience');
  assert.notEqual(kArticulate, kEnergetic);
});

test('kokoroClient: dropLowPriorityPrefetch removes only low urgency items from prefetch queue', () => {
  const client = new KokoroClient();
  client._prefetchQueue = [
    { text: 'apple', urgency: 'high' },
    { text: 'banana', urgency: 'low' },
    { text: 'cherry', urgency: 'medium' },
    { text: 'date', urgency: 'low' },
  ];

  const droppedCount = client.dropLowPriorityPrefetch();
  assert.equal(droppedCount, 2);
  assert.equal(client._prefetchQueue.length, 2);
  assert.deepEqual(client._prefetchQueue.map(item => item.text), ['apple', 'cherry']);

  // Calling again when no low-urgency items exist
  assert.equal(client.dropLowPriorityPrefetch(), 0);

  // Calling on empty or non-array queue
  client._prefetchQueue = [];
  assert.equal(client.dropLowPriorityPrefetch(), 0);
  client._prefetchQueue = null;
  assert.equal(client.dropLowPriorityPrefetch(), 0);
});

test('kokoroClient: hasInFlightRequest checks if synthesis is currently underway', () => {
  const client = new KokoroClient();

  // Empty string or whitespace returns false
  assert.equal(client.hasInFlightRequest(''), false);
  assert.equal(client.hasInFlightRequest('   '), false);
  assert.equal(client.hasInFlightRequest(null), false);

  // Key not in flight
  assert.equal(client.hasInFlightRequest('resilience', 'af_bella', '0%', 'natural'), false);

  // Simulate an in-flight promise
  const cacheKey = client._buildCacheKey('resilience', 'af_bella', 1.0, 'natural');
  client.inFlightPromises.set(cacheKey, Promise.resolve(new Blob(['test'], { type: 'audio/wav' })));

  assert.equal(client.hasInFlightRequest('resilience', 'af_bella', '0%', 'natural'), true);
  // Different voice (bf_emma) or text returns false
  assert.equal(client.hasInFlightRequest('resilience', 'bf_emma', '0%', 'natural'), false);
  assert.equal(client.hasInFlightRequest('other', 'af_bella', '0%', 'natural'), false);

  client.inFlightPromises.clear();
  assert.equal(client.hasInFlightRequest('resilience', 'af_bella', '0%', 'natural'), false);
});

