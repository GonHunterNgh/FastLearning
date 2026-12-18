import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { StudySession, isCompositeVirtualSetId } from '../src/hooks/useStudySession.js';
import { mergeServerLemmaSrs } from '../src/services/libraryStore.js';
import {
  recordStudyActivity,
  getStreakInfo,
  hydrateStreakFromServer,
} from '../src/services/streakService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

function createMockLocalStorage() {
  const store = new Map();
  return {
    get length() { return store.size; },
    key(i) { return Array.from(store.keys())[i] ?? null; },
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(String(k), String(v)); },
    removeItem(k) { store.delete(k); },
    clear() { store.clear(); },
  };
}

test('PR #61 Fix 1: __micro_sprint__ and __weak_words__ use composite (originSetId, id) keys without clobbering duplicate IDs', () => {
  const origLS = globalThis.localStorage;
  globalThis.localStorage = createMockLocalStorage();
  try {
    assert.equal(isCompositeVirtualSetId('__global_due__'), true);
    assert.equal(isCompositeVirtualSetId('__micro_sprint__'), true);
    assert.equal(isCompositeVirtualSetId('__weak_words__'), true);
    assert.equal(isCompositeVirtualSetId('personal-set-1'), false);

    for (const virtualId of ['__micro_sprint__', '__weak_words__']) {
      const cardA = {
        id: '1',
        term: 'alpha',
        definition: 'nghia A',
        originSetId: 'set-A',
        setId: 'set-A',
        srs: { stage: 1, state: 'learning', dueDate: '2026-10-01', lapseCount: 2 },
      };
      const cardB = {
        id: '1',
        term: 'beta',
        definition: 'nghia B',
        originSetId: 'set-B',
        setId: 'set-B',
        srs: { stage: 1, state: 'learning', dueDate: '2026-10-01', lapseCount: 3 },
      };
      let latestSets = [
        { id: 'set-A', title: 'Set A', cards: [cardA] },
        { id: 'set-B', title: 'Set B', cards: [cardB] },
      ];

      const session = new StudySession({
        setId: virtualId,
        cards: [cardA, cardB],
        sets: latestSets,
        scope: 'all',
        todayStr: '2026-10-10',
        onUpdateSets: (next) => { latestSets = next; },
      });

      assert.notEqual(session.cardKey(cardA), session.cardKey(cardB));
      assert.equal(session.activeQueue.length, 2);
      assert.equal(session.activeQueue[0].term, 'alpha');
      assert.equal(session.activeQueue[1].term, 'beta');

      // syncWithCards must keep both distinct cards rather than overwriting A with B
      session.syncWithCards([cardA, cardB], latestSets);
      assert.equal(session.activeQueue.length, 2);
      assert.equal(session.activeQueue[0].term, 'alpha');
      assert.equal(session.activeQueue[1].term, 'beta');

      // Rating cardA updates ONLY set-A, leaving set-B untouched
      session.recordAnswer(true);
      assert.equal(latestSets[0].cards[0].srs.stage, 2);
      assert.equal(latestSets[1].cards[0].srs.stage, 1);
      assert.equal(session.activeQueue.length, 1);
      assert.equal(session.activeQueue[0].term, 'beta');

      // Undo restores set-A cleanly and puts cardA back in queue
      session.undoLastAnswer();
      assert.equal(latestSets[0].cards[0].srs.stage, 1);
      assert.equal(session.activeQueue.length, 2);
      assert.equal(session.activeQueue[0].term, 'alpha');
    }
  } finally {
    globalThis.localStorage = origLS;
  }
});

test('PR #61 Fix 3: mergeServerLemmaSrs preserves local lapseCount & lastFailedDate across sync', () => {
  // Pre-PR60 server omits lapseCount & lastFailedDate -> keep local values
  const mergedLegacy = mergeServerLemmaSrs(
    { stage: 1, state: 'learning', dueDate: '2026-10-12' },
    { stage: 0, state: 'learning', dueDate: '2026-10-10', lapseCount: 3, lastFailedDate: '2026-10-09' }
  );
  assert.equal(mergedLegacy.lapseCount, 3);
  assert.equal(mergedLegacy.lastFailedDate, '2026-10-09');
  assert.equal(mergedLegacy.stage, 1);

  // Server provides authoritative lapseCount -> prefer server lapseCount while preserving lastFailedDate
  const mergedModern = mergeServerLemmaSrs(
    { stage: 2, state: 'learning', dueDate: '2026-10-14', lapseCount: 4 },
    { stage: 1, state: 'learning', dueDate: '2026-10-12', lapseCount: 3, lastFailedDate: '2026-10-09' }
  );
  assert.equal(mergedModern.lapseCount, 4);
  assert.equal(mergedModern.lastFailedDate, '2026-10-09');
});

test('PR #61 Fix 5: hydrateStreakFromServer preserves pending freeze after 1 missed day (1 and 2 freezes)', () => {
  const origLS = globalThis.localStorage;
  globalThis.localStorage = createMockLocalStorage();
  try {
    // Build a 7-day streak (Oct 1..Oct 7) -> streak=7, freezesAvailable=1
    for (let day = 1; day <= 7; day++) {
      recordStudyActivity(5, 'u_freeze', `2026-10-0${day}`);
    }
    const day7 = getStreakInfo('u_freeze', '2026-10-07');
    assert.equal(day7.currentStreak, 7);
    assert.equal(day7.freezesAvailable, 1);

    // Miss Oct 8. On Oct 9, server overview returns old lastStudyDate (Oct 7) & currentStreak=0
    const hydrated = hydrateStreakFromServer(
      { currentStreak: 0, longestStreak: 7, heatmap: [{ date: '2026-10-07', count: 5 }] },
      'u_freeze',
      '2026-10-09'
    );
    assert.equal(hydrated.currentStreak, 7, 'Pending freeze must keep streak 7 after hydration');
    assert.equal(hydrated.freezeUsedToday, true);
    assert.equal(hydrated.freezesAvailable, 0);

    // Calling getStreakInfo again on Oct 9 must NOT drop streak to 0!
    const infoAgain = getStreakInfo('u_freeze', '2026-10-09');
    assert.equal(infoAgain.currentStreak, 7);
    assert.equal(infoAgain.freezeUsedToday, true);

    // Studying on Oct 9 consumes the 1 freeze and advances streak 7 -> 8
    recordStudyActivity(3, 'u_freeze', '2026-10-09');
    const afterStudy = getStreakInfo('u_freeze', '2026-10-09');
    assert.equal(afterStudy.currentStreak, 8);
    assert.equal(afterStudy.freezesAvailable, 0);

    // Also verify 2 freezes are not double-spent on repeated hydration
    globalThis.localStorage.clear();
    for (let day = 1; day <= 14; day++) {
      const dd = String(day).padStart(2, '0');
      recordStudyActivity(5, 'u_freeze2', `2026-10-${dd}`);
    }
    assert.equal(getStreakInfo('u_freeze2', '2026-10-14').freezesAvailable, 2);
    // Miss Oct 15; hydrate twice on Oct 16
    hydrateStreakFromServer({ currentStreak: 0, longestStreak: 14, heatmap: [] }, 'u_freeze2', '2026-10-16');
    const h2 = hydrateStreakFromServer({ currentStreak: 0, longestStreak: 14, heatmap: [] }, 'u_freeze2', '2026-10-16');
    assert.equal(h2.currentStreak, 14);
    assert.equal(h2.freezesAvailable, 1, 'Only 1 freeze should be pending consumption, leaving 1 remaining');
    recordStudyActivity(2, 'u_freeze2', '2026-10-16');
    const after2 = getStreakInfo('u_freeze2', '2026-10-16');
    assert.equal(after2.currentStreak, 15);
    assert.equal(after2.freezesAvailable, 1);
  } finally {
    globalThis.localStorage = origLS;
  }
});

test('PR #61 Fix 2 & Fix 6: CRUD originSetId routing guards and no !important in 14-command-palette CSS', () => {
  const css = fs.readFileSync(
    path.join(REPO_ROOT, 'frontend/src/styles/14-command-palette-and-header-pills.css'),
    'utf8'
  );
  assert.equal(css.includes('!important'), false, '14-command-palette-and-header-pills.css must not introduce !important');

  const crudSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'frontend/src/hooks/useCardCrudActions.js'),
    'utf8'
  );
  assert.ok(crudSrc.includes('__micro_sprint__') && crudSrc.includes('__weak_words__'));
  assert.ok(crudSrc.includes('isLibraryOwnedCard'));

  const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/App.jsx'), 'utf8');
  assert.ok(appSrc.includes('activeSet: effectiveStudySet'));
});
