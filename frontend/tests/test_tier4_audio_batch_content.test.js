import test from 'node:test';
import assert from 'node:assert/strict';
import { ALL_TEST_SETS } from '../src/services/defaultSetsData.js';
const IGGY_PR9_VERIFY_SET = ALL_TEST_SETS.find((s) => s.id === 'set-iggy-pr9-verify');
import { runBatchFillExamples, MAX_ITEMS_PER_REQUEST, APPLY_CHUNK_SIZE } from '../src/services/batchExampleRunner.js';

test('B11: Batch Fill on 28 terms deck processes all items with 0 missing words', async () => {
  assert.equal(MAX_ITEMS_PER_REQUEST, 50, 'Max items per request is 50');
  const deck28 = Array.from({ length: 28 }, (_, i) => ({
    id: `c-28-${i + 1}`,
    term: `term_${i + 1}`,
    definition: `nghĩa_${i + 1}`,
  }));

  let requestCount = 0;
  let totalRequestedItems = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    requestCount++;
    const payload = JSON.parse(options.body);
    totalRequestedItems += payload.items.length;
    return new Response(
      JSON.stringify({
        success: true,
        results: payload.items.map((it) => ({
          id: it.id,
          example: `This is a complete sentence for ${it.term}.`,
          example_vi: `Đây là câu ví dụ hoàn chỉnh cho ${it.term}.`,
        })),
        failures: [],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  try {
    const result = await runBatchFillExamples(deck28);
    assert.equal(requestCount, Math.ceil(28 / APPLY_CHUNK_SIZE), `28 words batched in realtime chunks of ${APPLY_CHUNK_SIZE}`);
    assert.equal(totalRequestedItems, 28, 'All 28 items must be requested across chunks');
    assert.equal(result.updatedCount, 28, 'All 28 items must be successfully updated');
    assert.equal(result.failures.length, 0, 'There must be 0 failures');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('B12: Test deck "Iggy PR9 verify" has complete sentences for apple, cat, and book', () => {
  assert.ok(IGGY_PR9_VERIFY_SET, 'IGGY_PR9_VERIFY_SET must be defined');
  assert.equal(IGGY_PR9_VERIFY_SET.cards.length, 3, 'Must contain 3 cards');

  const cardMap = new Map(IGGY_PR9_VERIFY_SET.cards.map((c) => [c.term.split(' ')[0], c]));

  // 1. apple
  const appleCard = cardMap.get('apple');
  assert.ok(appleCard, 'Must contain card for apple');
  assert.ok(appleCard.example && appleCard.example.trim().length > 10, 'apple must have a full example sentence');
  assert.ok(appleCard.example_vi && appleCard.example_vi.trim().length > 5, 'apple must have a Vietnamese translation');

  // 2. cat
  const catCard = cardMap.get('cat');
  assert.ok(catCard, 'Must contain card for cat');
  assert.ok(catCard.example && catCard.example.trim().length > 10, 'cat must have a full example sentence');
  assert.ok(catCard.example_vi && catCard.example_vi.trim().length > 5, 'cat must have a Vietnamese translation');

  // 3. book
  const bookCard = cardMap.get('book');
  assert.ok(bookCard, 'Must contain card for book');
  assert.notEqual(bookCard.example.trim(), 'old book', 'book must NOT be just the incomplete fragment "old book"');
  assert.ok(bookCard.example.includes('book'), 'book example must contain the term book');
  assert.ok(bookCard.example && bookCard.example.trim().length > 20, 'book must have a full sentence');
  assert.ok(bookCard.example_vi && bookCard.example_vi.trim().length > 5, 'book must have a Vietnamese translation');
});
