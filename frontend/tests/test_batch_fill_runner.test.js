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
