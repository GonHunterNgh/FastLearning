import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runBatchFillExamples, CHUNK_SIZE, MAX_ITEMS_PER_REQUEST, APPLY_CHUNK_SIZE } from '../src/services/batchExampleRunner.js';

test('runBatchFillExamples returns immediately when no cards are missing examples', async () => {
  const cards = [
    { id: '1', term: 'apple', definition: 'quả táo', example: 'I like apple.' },
    { id: '2', term: 'banana', definition: 'quả chuối', example: 'Banana is yellow.' },
  ];

  const result = await runBatchFillExamples(cards);
  assert.equal(result.updatedCount, 0);
  assert.deepEqual(result.patchedCards, cards);
  assert.equal(result.failures.length, 0);
  assert.equal(result.undoSnapshot.length, 2);
});

test('frontend sends up to 50 items per request; the backend sub-chunks AI calls at 15', () => {
  // Backend tự chia 15 từ/lần gọi AI (BATCH_SUBCHUNK_SIZE) và tự retry trong
  // cùng request, nên frontend gửi gộp theo trần API 50 — bấm tạo đúng 1 lần.
  assert.equal(MAX_ITEMS_PER_REQUEST, 50);
  assert.equal(CHUNK_SIZE, MAX_ITEMS_PER_REQUEST);
});

// --- Regression: bug "thành công 0 từ" (31/10/2026) ---
// Chunk đầu chạm rate limit của AI (Groq tokens/phút): runner phải tự retry
// theo backoff/Retry-After thay vì trả 0 kết quả và bắt user canh giờ bấm lại.

function jsonResponse(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function successBody(cards) {
  return {
    success: true,
    results: cards.map((c) => ({
      id: String(c.id),
      example: `We use ${String(c.term).split(' ')[0]} in daily life.`,
      example_vi: 'Câu ví dụ mẫu.',
      ipa: '',
    })),
    failures: [],
  };
}

const FAST = { retryDelaysMs: [1, 1, 1], chunkDelayMs: 0 };

test('runner retries on 429 and eventually succeeds instead of reporting 0', async () => {
  const cards = [
    { id: '1', term: 'apple', definition: 'quả táo' },
    { id: '2', term: 'banana', definition: 'quả chuối' },
  ];
  let calls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    calls++;
    if (calls <= 2) return jsonResponse(429, { detail: 'rate limited' }, { 'Retry-After': '0' });
    return jsonResponse(200, successBody(cards));
  };
  try {
    const result = await runBatchFillExamples(cards, FAST);
    assert.equal(calls, 3);
    assert.equal(result.updatedCount, 2);
    assert.equal(result.failures.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('runner retries when backend returns 200 but every item is ai_generation_failed', async () => {
  const cards = [
    { id: '1', term: 'apple', definition: 'quả táo' },
    { id: '2', term: 'banana', definition: 'quả chuối' },
  ];
  let calls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) {
      return jsonResponse(200, {
        success: true,
        results: [],
        failures: cards.map((c) => ({ id: String(c.id), reason: 'ai_generation_failed', ipa: '' })),
      });
    }
    return jsonResponse(200, successBody(cards));
  };
  try {
    const result = await runBatchFillExamples(cards, FAST);
    assert.equal(calls, 2);
    assert.equal(result.updatedCount, 2);
    // Failures của lần thử hỏng không được dính vào kết quả cuối
    assert.equal(result.failures.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('runner batches cards in chunks of APPLY_CHUNK_SIZE (10 words/request) for realtime apply', async () => {
  const cards = Array.from({ length: 28 }, (_, i) => ({
    id: String(i + 1),
    term: `word${i + 1}`,
    definition: `nghĩa ${i + 1}`,
  }));
  let calls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, opts) => {
    calls++;
    const items = JSON.parse(opts.body).items;
    assert.ok(items.length <= APPLY_CHUNK_SIZE);
    return jsonResponse(200, successBody(items.map((it) => ({ id: it.id, term: it.term }))));
  };
  try {
    const result = await runBatchFillExamples(cards, FAST);
    assert.equal(calls, Math.ceil(28 / APPLY_CHUNK_SIZE));
    assert.equal(result.updatedCount, 28);
    assert.equal(result.failures.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('runner supports custom chunkSize up to MAX_ITEMS_PER_REQUEST (60 cards with chunkSize 50 -> 2 requests)', async () => {
  const cards = Array.from({ length: 60 }, (_, i) => ({
    id: String(i + 1),
    term: `word${i + 1}`,
    definition: `nghĩa ${i + 1}`,
  }));
  let calls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, opts) => {
    calls++;
    const items = JSON.parse(opts.body).items;
    return jsonResponse(200, successBody(items.map((it) => ({ id: it.id, term: it.term }))));
  };
  try {
    const result = await runBatchFillExamples(cards, { ...FAST, chunkSize: MAX_ITEMS_PER_REQUEST });
    assert.equal(calls, 2);
    assert.equal(result.updatedCount, 60);
    assert.equal(result.failures.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('runner records failures after retries are exhausted on persistent 429', async () => {
  const cards = [
    { id: '1', term: 'apple', definition: 'quả táo' },
    { id: '2', term: 'banana', definition: 'quả chuối' },
  ];
  let calls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    calls++;
    return jsonResponse(429, { detail: 'rate limited' }, { 'Retry-After': '0' });
  };
  try {
    const result = await runBatchFillExamples(cards, { retryDelaysMs: [1, 1], chunkDelayMs: 0 });
    assert.equal(calls, 3); // 1 lần đầu + 2 retry
    assert.equal(result.updatedCount, 0);
    assert.equal(result.failures.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('runner automatically recovers partial AI/validation failures in a small recovery pass', async () => {
  const cards = [
    { id: '1', term: 'apple', definition: 'quả táo' },
    { id: '2', term: 'banana', definition: 'quả chuối' },
    { id: '3', term: 'cherry', definition: 'quả anh đào' },
  ];
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, opts) => {
    const items = JSON.parse(opts.body).items;
    calls.push(items.map((it) => it.id));
    if (calls.length === 1) {
      // First pass succeeds for card 1, drops cards 2 & 3
      return jsonResponse(200, {
        success: true,
        results: [{ id: '1', example: 'I eat an apple daily.', example_vi: 'Tôi ăn táo mỗi ngày.', ipa: '' }],
        failures: [
          { id: '2', reason: 'ai_generation_failed', ipa: '' },
          { id: '3', reason: 'term_not_in_example', ipa: '' },
        ],
      });
    }
    // Recovery pass succeeds for cards 2 & 3
    return jsonResponse(200, successBody(items.map((it) => ({ id: it.id, term: it.term }))));
  };
  try {
    const result = await runBatchFillExamples(cards, FAST);
    assert.deepEqual(calls, [['1', '2', '3'], ['2', '3']]);
    assert.equal(result.updatedCount, 3);
    assert.equal(result.failures.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
