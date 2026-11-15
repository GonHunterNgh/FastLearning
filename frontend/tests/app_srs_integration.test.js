import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
const adapter = await import('../src/services/storageAdapter.js');
function callback(name, scope) {
  const start = source.indexOf(`  const ${name} = `);
  const end = source.indexOf('\n  };', start);
  const hookEnd = source.indexOf('\n  }, [', start);
  const declaration = source.slice(start, hookEnd < end || end < 0 ? source.indexOf(';', hookEnd) + 1 : end + 5);
  return Function(...Object.keys(scope), `${declaration}; return ${name};`)(...Object.values(scope));
}
function harness(write = adapter.updateCardSRSAsync) {
  const sets = [{ id: 'set', cards: [{ id: 'card', srs: { level: 0 } }] }];
  const state = { ui: sets, sync: [], errors: [], transitions: [] };
  const scope = {
    useCallback: (fn) => fn,
    currentUserRef: { current: { id: 'alice' } },
    setsRef: { current: sets }, foldersRef: { current: [] },
    pendingStudyWritesRef: { current: new Set() },
    setSets: (value) => { state.ui = value; },
    updateCardSRSAsync: write,
    scheduleSaveSetsAsync: (...args) => { state.scheduled = args; },
    syncUserData: (value) => state.sync.push(value),
    toast: (message) => state.errors.push(message),
    setStreakData: () => {}, getStreakData: () => ({}),
    historyAdapter: { navigateToLibrary: () => state.transitions.push('library') },
    setShowLibrary: () => {}, scrollToTop: () => {},
  };
  scope.updateSets = callback('updateSets', scope);
  scope.waitForStudyWrites = callback('waitForStudyWrites', scope);
  return { scope, state, answer: callback('handleUpdateSetsFromLearn', scope), back: callback('handleOpenFolders', scope) };
}
const changed = (sets, level) => sets.map((set) => ({ ...set, cards: set.cards.map((card) => ({ ...card, srs: { level } })) }));

test('real App callback writes owner backup before immediate Back; late receipt cannot replace RAM', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const h = harness(async (...args) => { const receipt = await adapter.updateCardSRSAsync(...args); await gate; return receipt; });
  const next = changed(h.state.ui, 1);
  h.answer(next);
  assert.equal(h.state.ui, next);
  assert.equal(JSON.parse(storage.get('quizfast_sets_u_alice'))[0].cards[0].srs.level, 1);
  assert.equal(storage.has('quizfast_sets_u_bob'), false);
  const back = h.back();
  assert.deepEqual(h.state.transitions, []);
  const newest = changed(next, 2);
  h.answer(newest);
  release();
  await back;
  assert.equal(h.state.ui, newest);
  assert.equal(h.state.sync.at(-1), newest);
  assert.deepEqual(h.state.transitions, ['library']);
  assert.equal((await adapter.getSetsAsync('alice'))[0].cards[0].srs.level, 2);
});

test('account switch while saving cancels navigation and cloud sync', async () => {
  let release;
  const h = harness(() => new Promise((resolve) => { release = resolve; }));
  h.answer(changed(h.state.ui, 1));
  const back = h.back();
  h.scope.currentUserRef.current = { id: 'bob' };
  release([]);
  await back;
  assert.deepEqual(h.state.sync, []);
  assert.deepEqual(h.state.transitions, []);
});

test('both-store failure preserves RAM, reports failure, blocks waiting navigation', async () => {
  const h = harness(async () => { throw new Error('both stores failed'); });
  const next = changed(h.state.ui, 1);
  h.answer(next);
  await h.back();
  assert.equal(h.state.ui, next);
  assert.equal(h.state.errors.length, 1);
  assert.deepEqual(h.state.sync, []);
  assert.deepEqual(h.state.transitions, []);
});

test('non-SRS callback keeps owner-scoped adapter debounce', () => {
  const h = harness();
  const next = h.state.ui.map((set) => ({ ...set, title: 'renamed' }));
  h.answer(next);
  assert.deepEqual(h.state.scheduled, [next, 500, 'alice']);
});
