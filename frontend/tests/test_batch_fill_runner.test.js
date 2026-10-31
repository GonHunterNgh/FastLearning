import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runBatchFillExamples, CHUNK_SIZE } from '../src/services/batchExampleRunner.js';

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

test('CHUNK_SIZE is pinned at 15 for optimal Groq throughput and token safety', () => {
  assert.equal(CHUNK_SIZE, 15);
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

test('runner processes more than one chunk (16 cards -> 2 requests)', async () => {
  const cards = Array.from({ length: 16 }, (_, i) => ({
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
    const result = await runBatchFillExamples(cards, FAST);
    assert.equal(calls, 2);
    assert.equal(result.updatedCount, 16);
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
