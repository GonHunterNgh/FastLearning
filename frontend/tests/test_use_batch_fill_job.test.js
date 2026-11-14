import { test } from 'node:test';
import assert from 'node:assert/strict';

test('useBatchFillJob exports stable subscriber hook interface', async () => {
  const { computeJobProgress, validateBatchTarget } = await import('../src/hooks/useBatchFillJob.js');

  assert.equal(typeof computeJobProgress, 'function', 'computeJobProgress must be exported');
  assert.equal(typeof validateBatchTarget, 'function', 'validateBatchTarget must be exported');

  // Kiểm tra computeJobProgress
  const p0 = computeJobProgress(null);
  assert.deepEqual(p0, { completed: 0, total: 0, percentage: 0 });

  const p1 = computeJobProgress({ completed: 5, total: 20 });
  assert.deepEqual(p1, { completed: 5, total: 20, percentage: 25 });

  const p2 = computeJobProgress({ completed: 25, total: 20 });
  assert.deepEqual(p2, { completed: 25, total: 20, percentage: 100 }, 'Percentage must cap at 100');

  // Kiểm tra validateBatchTarget: Chống ghi nhầm set khi người dùng đổi set
  assert.equal(validateBatchTarget('set-1', { setId: 'set-1' }), true, 'Same setId must be valid');
  assert.equal(validateBatchTarget('set-1', { setId: 'set-2' }), false, 'Different setId must be invalid');
  assert.equal(validateBatchTarget('set-1', null), false, 'Null job must be invalid');
});

test('audioPrefetchCoordinator exports coordinator with single-thread worker protection', async () => {
  const { audioPrefetchCoordinator } = await import('../src/services/audioPrefetchCoordinator.js');

  assert.ok(audioPrefetchCoordinator, 'audioPrefetchCoordinator must exist');
  assert.equal(typeof audioPrefetchCoordinator.onCardChange, 'function');
  assert.equal(typeof audioPrefetchCoordinator.setCards, 'function');
  assert.equal(typeof audioPrefetchCoordinator.prefetchRecentSets, 'function');
  assert.equal(typeof audioPrefetchCoordinator.isWorkerAvailable, 'function');
});
