import test from 'node:test';
import assert from 'node:assert/strict';

// Setup Mock Storage
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};

const {
  createStudySessionCoordinator,
} = await import('../src/context/StudySessionContext.js');
const { saveSessionProgress } = await import('../src/services/storage.js');

const sampleSet = {
  id: 'set-study-1',
  title: 'Test Deck',
  cards: [
    { id: 'c1', term: 'cat', definition: 'mèo', srs: { interval: 1, repetitions: 0, easeFactor: 2.5 } },
    { id: 'c2', term: 'dog', definition: 'chó', srs: { interval: 1, repetitions: 0, easeFactor: 2.5 } },
  ],
};

test('StudySessionContext - Write-Through & Flush Suite', async (t) => {
  t.beforeEach(() => {
    store.clear();
  });

  await t.test('1. recordAnswer updates sessionStats and returns true', async () => {
    let updatedSets = null;
    const coordinator = createStudySessionCoordinator({
      currentSet: sampleSet,
      sets: [sampleSet],
      onUpdateSets: (s) => {
        updatedSets = s;
      },
    });

    assert.equal(coordinator.getCurrentSet().id, 'set-study-1');
    assert.equal(coordinator.getCurrentCard().id, 'c1');

    const result = await coordinator.recordAnswer(true, 'c1');
    assert.equal(result, true);

    const stats = coordinator.getSessionStats();
    assert.equal(stats.learnedCount, 1);
    assert.equal(stats.reviewedCount, 1);
    assert.equal(stats.forgottenCount, 0);

    // Record forgotten answer for c2
    await coordinator.recordAnswer(false, 'c2');
    const stats2 = coordinator.getSessionStats();
    assert.equal(stats2.learnedCount, 1);
    assert.equal(stats2.reviewedCount, 2);
    assert.equal(stats2.forgottenCount, 1);
  });

  await t.test('2. flushPendingSrs flushes pending saves and resolves true', async () => {
    const coordinator = createStudySessionCoordinator({
      currentSet: sampleSet,
    });

    const flushResult = await coordinator.flushPendingSrs(1000);
    assert.equal(flushResult, true);
  });

  await t.test('3. restoreSession loads saved session progress from storage', async () => {
    saveSessionProgress('set-study-1', {
      remainingCardIds: ['c2'],
      studiedCardIds: ['c1'],
    });

    const coordinator = createStudySessionCoordinator({
      currentSet: sampleSet,
    });

    const restored = coordinator.restoreSession('set-study-1', 'learn');
    assert.ok(restored !== null);
    assert.deepEqual(restored.studiedCardIds, ['c1']);
    assert.deepEqual(restored.remainingCardIds, ['c2']);
  });
});
