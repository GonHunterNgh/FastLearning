import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';

const store = new Map();
globalThis.localStorage = {
  getItem: key => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: key => store.delete(key),
  clear: () => store.clear(),
};
const { StudySession, useStudySession } = await import('../src/hooks/useStudySession.js');
const { saveSessionProgress, getSessionProgress } = await import('../src/services/storage.js');
const { getTodayDateString, addDays } = await import('../src/services/srsEngine.js');
const today = getTodayDateString();
const deck = (id, count) => ({ id, cards: Array.from({ length: count }, (_, i) => ({ id: `${id}-${String(i).padStart(2, '0')}`, term: 'word' })) });
const session = (set, sets = [set], extra = {}) => new StudySession({ set, sets, todayStr: today, initialScope: 'due', ...extra });

test('account-wide allocation: two sets share twenty; global keeps origin mapping', () => {
  const sets = [deck('a', 15), deck('b', 15)];
  assert.equal(session(sets[0], sets).totalCards, 10);
  assert.equal(session(sets[1], sets).totalCards, 10);
  const global = session({ id: '__global_due__', cards: sets.flatMap(s => s.cards) }, sets);
  assert.equal(global.totalCards, 20);
  assert.equal(global.activeQueue[15].originSetId, 'b');
  global.recordAnswer(true);
  assert.equal(global.sets[0].cards[0].srs.firstStudiedDate, today);
  assert.equal(global.sets[1].cards[0].srs, undefined);
});

test('twenty introductions cannot refill on sync, return, or F5; undo restores SRS', () => {
  const set = deck('twenty', 30);
  const s = session(set);
  for (let i = 0; i < 20; i++) s.recordAnswer(true);
  assert.equal(s.isFinished, true);
  assert.equal(s.allCards[0].srs.firstStudiedDate, today);
  s.syncWithCards(s.sets[0].cards);
  assert.equal(s.isFinished, true);
  assert.equal(session(s.sets[0], s.sets).totalCards, 0);
  s.resetSession();
  assert.equal(s.totalCards, 0);
  const undo = session(deck('undo', 2), undefined, { dailyNewLimit: 1 });
  undo.recordAnswer(true);
  undo.undoLastAnswer();
  assert.equal(undo.allCards[0].srs.firstStudiedDate, undefined);
  assert.equal(undo.sets[0].cards[0].srs.firstStudiedDate, undefined);
});

test('unknown stays in queue through cap reconciliation and restore', () => {
  const s = session(deck('unknown', 3), undefined, { dailyNewLimit: 1 });
  s.recordAnswer(false);
  s.syncWithCards(s.sets[0].cards);
  assert.equal(s.activeQueue.length, 1);
  assert.equal(s.currentCard.srs.firstStudiedDate, today);
  const restored = session(s.sets[0], s.sets, { dailyNewLimit: 0 });
  assert.equal(restored.currentCard.id, 'unknown-00');
  restored.recordAnswer(true);
  assert.equal(restored.isFinished, false);
  restored.recordAnswer(true);
  assert.equal(restored.isFinished, true);
});

test('zero limit includes reviews, never falls back to all; free study unlimited', () => {
  const set = deck('zero', 30);
  assert.equal(session(set, undefined, { dailyNewLimit: 0 }).totalCards, 0);
  assert.equal(session(set, undefined, { dailyNewLimit: 0, initialScope: 'all' }).totalCards, 30);
  set.cards[0].srs = { stage: 2, lastReviewedDate: addDays(today, -5), dueDate: today };
  assert.equal(session(set, undefined, { dailyNewLimit: 0 }).totalCards, 1);
});

test('oversized persisted due queue is capped; yesterday due is discarded; free restore remains', () => {
  const set = deck('restore', 30);
  saveSessionProgress(set.id, { remainingCardIds: set.cards.map(c => c.id), scope: 'due', date: today });
  assert.equal(session(set).activeQueue.length, 20);
  saveSessionProgress(set.id, { remainingCardIds: ['restore-25'], scope: 'due', date: addDays(today, -1) });
  assert.equal(session(set).currentCard.id, 'restore-00');
  saveSessionProgress(set.id, { remainingCardIds: ['restore-25'], scope: 'all', date: addDays(today, -1) });
  assert.equal(session(set, undefined, { initialScope: 'all' }).currentCard.id, 'restore-25');
});

test('owner identity isolates persisted sessions', () => {
  const set = deck('owner', 3);
  const a = session(set, undefined, { userId: 'a', initialScope: 'all' });
  a.recordAnswer(true);
  assert.equal(session(set, undefined, { userId: 'a', initialScope: 'all' }).currentCard.id, 'owner-01');
  assert.equal(session(set, undefined, { userId: 'b', initialScope: 'all' }).currentCard.id, 'owner-00');
});

test('owner-scoped progress migration restores a legacy in-progress set once', () => {
  localStorage.clear();
  const set = deck('legacy-owner', 3);
  saveSessionProgress(set.id, {
    remainingCardIds: ['legacy-owner-01', 'legacy-owner-02'],
    studiedCardIds: ['legacy-owner-00'],
    scope: 'all',
  });
  const restored = new StudySession({ set, sets: [set], userId: 'owner-a', todayStr: today, initialScope: 'all' });
  assert.equal(restored.currentCard.id, 'legacy-owner-01');
  assert.ok(getSessionProgress(JSON.stringify(['owner-a', set.id])));
  assert.equal(getSessionProgress(set.id), null);
});

test('sync of later cards and another deck quota consumption cannot bypass cap', () => {
  const sets = [deck('other', 1), deck('sync', 4)];
  const s = session(sets[1], sets, { dailyNewLimit: 2 });
  assert.equal(s.activeQueue.length, 1);
  s.syncWithCards([...sets[1].cards, { id: 'sync-99' }]);
  assert.equal(s.activeQueue.length, 1);
  s.sets = [deck('earlier', 3), ...s.sets];
  s.syncWithCards(s.allCards);
  assert.equal(s.activeQueue.length, 0);
  s.dailyNewLimit = 5;
  s.syncWithCards(s.allCards);
  assert.equal(s.activeQueue.length, 2);
});

test('React session identity resets for owner/date and keeps quota on option updates', () => {
  const internals = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;
  const previous = internals.ReactCurrentDispatcher.current;
  const slots = [];
  let index = 0;
  internals.ReactCurrentDispatcher.current = {
    useRef(value) { const i = index++; return slots[i] ||= { current: value }; },
    useState(value) { const i = index++; slots[i] ??= value; return [slots[i], () => {}]; },
    useEffect() {},
    useMemo(fn) { return fn(); },
  };
  const set = deck('react', 4);
  const render = extra => { index = 0; return useStudySession({ set, sets: [set], todayStr: today, initialScope: 'due', dailyNewLimit: 1, userId: 'a', ...extra }); };
  try {
    const first = render();
    first.recordAnswer(false);
    assert.equal(render().totalCards, 1);
    assert.equal(render({ userId: 'b' }).sessionStats.reviewedCount, 0);
    const next = render({ userId: 'b', todayStr: addDays(today, 1) });
    assert.equal(next.currentCard.srs.dueDate, addDays(today, 1));
  } finally {
    internals.ReactCurrentDispatcher.current = previous;
  }
});

test('global duplicate card IDs persist, restore, update and undo by origin', () => {
  const sets = ['duplicate-a', 'duplicate-b'].map(id => ({ id, cards: [{ id: 'same', term: id }] }));
  const global = { id: '__global_due__', cards: [] };
  const s = session(global, sets, { userId: 'duplicate-owner' });
  s.recordAnswer(false);
  s.recordAnswer(true);
  assert.equal(s.allCards[0].srs.stage, 0);
  assert.equal(s.allCards[1].srs.stage, 1);
  const restored = session(global, s.sets, { userId: 'duplicate-owner' });
  assert.equal(restored.activeQueue.length, 1);
  assert.equal(restored.currentCard.originSetId, 'duplicate-a');
  restored.syncWithCards([]);
  restored.recordAnswer(true);
  assert.equal(restored.isFinished, false);
  restored.recordAnswer(true);
  assert.equal(restored.isFinished, true);
  restored.undoLastAnswer();
  assert.equal(restored.sets[0].cards[0].srs.stage, 0);
  assert.equal(restored.sets[1].cards[0].srs.stage, 1);
});

test('partial introduction never refills consumed slots, even when unknown', () => {
  const s = session(deck('partial', 30));
  s.recordAnswer(false);
  s.syncWithCards(s.sets[0].cards);
  assert.equal(s.activeQueue.length, 20);
  assert.equal(s.activeQueue.some(c => c.id === 'partial-20'), false);
  s.recordAnswer(true);
  s.syncWithCards(s.sets[0].cards);
  assert.equal(s.activeQueue.length, 19);
  assert.equal(s.activeQueue.some(c => c.id === 'partial-20'), false);
});

test('global weak replay keeps its origin through sync, restore and newly synced duplicate IDs', () => {
  const sets = ['weak-a', 'weak-b'].map(id => ({ id, cards: [{ id: 'same', term: id }] }));
  const global = { id: '__global_due__', cards: [] };
  const s = session(global, sets, { userId: 'weak-owner' });
  s.recordAnswer(false);
  s.recordAnswer(true);
  s.recordAnswer(true);
  s.recordAnswer(true);
  s.setStudyScope('weak');
  const live = () => s.sets.flatMap(set => set.cards.map(card => ({ ...card, originSetId: set.id })));
  s.syncWithCards(live());
  assert.deepEqual(s.activeQueue.map(card => card.originSetId), ['weak-a']);

  // A third set with the same raw ID must stay outside the chosen weak scope.
  s.sets = [...s.sets, { id: 'weak-c', cards: [{ id: 'same', term: 'new sync' }] }];
  s.syncWithCards(live());
  assert.deepEqual(s.activeQueue.map(card => card.originSetId), ['weak-a']);
  s.recordAnswer(false);
  const restored = session(global, s.sets, { userId: 'weak-owner', initialScope: 'weak' });
  restored.resetSession({ preserveWeak: true });
  assert.deepEqual(restored.activeQueue.map(card => card.originSetId), ['weak-a']);
});
