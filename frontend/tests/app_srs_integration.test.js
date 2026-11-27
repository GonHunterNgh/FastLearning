import test from 'node:test';
import assert from 'node:assert/strict';
import { readModuleGraph, readOwnedSource } from './helpers/readSource.js';

const source = readOwnedSource('src/App.jsx');
const folderHookSource = readOwnedSource('src/hooks/useFolderActions.js');
assert.ok(
  readModuleGraph('src/App.jsx').orderedPaths.some((p) => p.endsWith('/useFolderActions.js')),
  'App.jsx must wire useFolderActions'
);
const storage = new Map();
globalThis.BroadcastChannel = undefined;
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
  get length() { return storage.size; },
  key: (index) => [...storage.keys()][index] ?? null,
};
Object.defineProperty(globalThis.navigator, 'locks', { configurable: true, value: {
  request: (() => {
    let tail = Promise.resolve();
    return (_name, callback) => {
      const pending = tail.then(callback);
      tail = pending.catch(() => {});
      return pending;
    };
  })(),
} });
const adapter = await import('../src/services/storageAdapter.js');
test.beforeEach(() => {
  storage.clear();
  adapter.resetAdapterState();
  storage.set('quizfast_sets_u_alice', JSON.stringify([{ id: 'set', cards: [{ id: 'card', srs: { level: 0 } }] }]));
});
function callback(name, scope, src = source) {
  const start = src.indexOf(`  const ${name} = `);
  const end = src.indexOf('\n  };', start);
  const hookEnd = src.indexOf('\n  }, [', start);
  const declaration = src.slice(start, hookEnd < end || end < 0 ? src.indexOf(';', hookEnd) + 1 : end + 5);
  return Function(...Object.keys(scope), `${declaration}; return ${name};`)(...Object.values(scope));
}
function harness(write = adapter.updateCardSRSAsync, read = adapter.getSetsAsync) {
  const sets = [{ id: 'set', cards: [{ id: 'card', srs: { level: 0 } }] }];
  const state = { ui: sets, sync: [], errors: [], transitions: [] };
  const scope = {
    useCallback: (fn) => fn,
    currentUserRef: { current: { id: 'alice' } },
    setsRef: { current: sets }, foldersRef: { current: [] },
    pendingStudyWritesRef: { current: new Set() },
    failedStudyWritesRef: { current: new Map() },
    studyWriteConflict: null,
    setStudyWriteConflict: (value) => { state.conflict = typeof value === 'function' ? value(state.conflict) : value; },
    setSets: (value) => { state.ui = value; },
    updateCardSRSAsync: write,
    getSetsAsync: read,
    getPendingSetJournals: adapter.getPendingSetJournals,
    scheduleSaveSetsAsync: (...args) => { state.scheduled = args; return adapter.scheduleSaveSetsAsync(...args); },
    syncUserData: (value) => state.sync.push(value),
    toast: (message) => state.errors.push(message),
    setStreakData: () => {}, getStreakData: () => ({}),
    historyAdapter: { navigateToLibrary: () => state.transitions.push('library') },
    setShowLibrary: () => {}, scrollToTop: () => {},
  };
  scope.syncPersistedSets = callback('syncPersistedSets', scope);
  scope.updateSets = callback('updateSets', scope);
  scope.waitForStudyWrites = callback('waitForStudyWrites', scope);
  return { scope, state, answer: callback('handleUpdateSetsFromLearn', scope), back: callback('handleOpenFolders', scope, folderHookSource) };
}
const changed = (sets, level) => sets.map((set) => ({ ...set, cards: set.cards.map((card) => ({ ...card, srs: { level } })) }));

const journals = () => [...storage.entries()].filter(([key]) => key.startsWith('quizfast_pending_sets_'));

test('real App callback journals before immediate Back; late receipt cannot replace newer RAM', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const h = harness(async (...args) => { const receipt = await adapter.updateCardSRSAsync(...args); await gate; return receipt; });
  const next = changed(h.state.ui, 1);
  h.answer(next);
  assert.equal(h.state.ui, next);
  assert.equal(JSON.parse(storage.get('quizfast_sets_u_alice'))[0].cards[0].srs.level, 0, 'canonical backup waits for commit');
  assert.equal(journals().length, 1, 'reload-recoverable journal exists before first await');
  const intent = JSON.parse(journals()[0][1]);
  assert.equal(intent.uid, 'alice');
  assert.equal(intent.baseSets[0].cards[0].srs.level, 0);
  assert.equal(intent.nextSets[0].cards[0].srs.level, 1);
  assert.equal(storage.has('quizfast_sets_u_bob'), false);
  const back = h.back();
  assert.deepEqual(h.state.transitions, []);
  const newest = changed(next, 2);
  h.answer(newest);
  release();
  await back;
  assert.equal(h.state.ui, newest);
  assert.deepEqual(h.state.sync.at(-1), newest);
  assert.deepEqual(h.state.transitions, ['library']);
  assert.equal((await adapter.getSetsAsync('alice'))[0].cards[0].srs.level, 2);
  const pending = journals().map(([, raw]) => JSON.parse(raw));
  assert.equal(pending.length, 1, 'successful fallback receipts are compacted');
  assert.ok(pending.every((operation) => operation.fallback === true), 'local receipts remain journaled for later IndexedDB replay');
});

test('boot keeps an LS fallback journal until IndexedDB is available', async () => {
  const h = harness();
  h.answer(changed(h.state.ui, 1));
  const interruptedStorage = new Map(storage);
  await h.scope.waitForStudyWrites();
  storage.clear();
  for (const [key, value] of interruptedStorage) storage.set(key, value);
  adapter.resetAdapterState();
  assert.equal((await adapter.getSetsAsync('alice'))[0].cards[0].srs.level, 1);
  assert.equal(storage.has('quizfast_sets_u_bob'), false);
  assert.equal(journals().length, 1);
  assert.equal(JSON.parse(journals()[0][1]).fallback, true);
});

test('App passes previous SRS so a stale tab cannot overwrite a concurrent same-card review', async () => {
  const h = harness();
  storage.set('quizfast_sets_u_alice', JSON.stringify(changed(h.state.ui, 9)));
  h.answer(changed(h.state.ui, 1));
  await h.back();
  assert.equal(JSON.parse(storage.get('quizfast_sets_u_alice'))[0].cards[0].srs.level, 9);
  assert.equal(h.state.errors.length, 1);
  assert.deepEqual(h.state.sync, []);
  assert.deepEqual(h.state.transitions, []);
  assert.equal(journals().length, 1, 'conflicting review remains recoverable');
  await h.back();
  assert.deepEqual(h.state.transitions, [], 'later Back must retry, then remain blocked by the same conflict');
  assert.deepEqual(h.state.sync, []);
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

test('non-SRS callback passes the pre-mutation snapshot and waits for commit before sync', async () => {
  const h = harness();
  const previous = h.state.ui;
  const next = h.state.ui.map((set) => ({ ...set, title: 'renamed' }));
  h.answer(next);
  assert.deepEqual(h.state.scheduled, [next, 500, 'alice', previous]);
  assert.deepEqual(h.state.sync, []);
  assert.equal(journals().length, 1);
  await h.scope.waitForStudyWrites();
  assert.equal((await adapter.getSetsAsync('alice'))[0].title, 'renamed');
  assert.deepEqual(h.state.sync, [next]);
});

test('App has no direct canonical set writer or undefined legacy batch scheduler', () => {
  assert.doesNotMatch(source, /\bsaveSets\s*\(/);
  assert.doesNotMatch(source, /\bscheduleSaveSets\s*\(/);
  assert.doesNotMatch(source, /existingSet\.title\s*=/, 'batch renames must preserve the immutable base');
});

test('non-SRS stale edit preserves concurrent storage and reports failure without cloud sync', async () => {
  const h = harness();
  storage.set('quizfast_sets_u_alice', JSON.stringify(h.state.ui.map(set => ({ ...set, title: 'other tab' }))));
  h.answer(h.state.ui.map(set => ({ ...set, title: 'stale rename' })));
  await h.back();
  assert.equal(JSON.parse(storage.get('quizfast_sets_u_alice'))[0].title, 'other tab');
  assert.deepEqual(h.state.sync, []);
  assert.deepEqual(h.state.transitions, []);
  assert.equal(h.state.errors.length, 1);
  assert.equal(journals().length, 1);
  await h.back();
  assert.deepEqual(h.state.transitions, [], 'non-SRS conflict also stays blocked on retry');
});

test('later Back stays blocked after a failed write until explicit resolution', async () => {
  let attempts = 0;
  const h = harness((...args) => {
    if (++attempts === 1) return Promise.reject(new Error('temporarily unavailable'));
    return adapter.updateCardSRSAsync(...args);
  });
  h.answer(changed(h.state.ui, 1));
  await h.back();
  assert.deepEqual(h.state.transitions, []);
  assert.equal(h.scope.failedStudyWritesRef.current.has('alice'), true);
  await h.back();
  assert.equal(attempts, 1, 'Back must not retry or discard the retained local intent');
  assert.deepEqual(h.state.transitions, []);
  assert.equal(h.scope.failedStudyWritesRef.current.has('alice'), true);
});

test('startup conflict journal is surfaced and explicit actions are present in App', () => {
  assert.match(source, /getPendingSetJournals\(ownerId\)/);
  assert.match(source, /resolvePendingSetJournalsAsync\(ownerId\)/);
  assert.match(source, /Bỏ bản local, dùng bản đã lưu/);
  assert.match(source, /Giữ local, ghi đè chỗ xung đột/);
});

test('numeric account IDs resolve conflicts and a late stored read cannot replace another account', async () => {
  const h = harness();
  const owner = { id: 17 };
  h.scope.currentUserRef.current = owner;
  h.scope.studyWriteConflict = { ownerId: '17', code: 'STORAGE_CONFLICT' };
  h.scope.studyWriteResolving = false;
  h.scope.setStudyWriteResolving = () => {};
  let release;
  let requestedOwner;
  h.scope.discardPendingSetJournalsAsync = (id) => {
    requestedOwner = id;
    return new Promise((resolve) => { release = resolve; });
  };
  h.scope.resolvePendingSetJournalsAsync = adapter.resolvePendingSetJournalsAsync;
  const resolving = callback('resolveStudyWriteConflict', h.scope)('use-stored');
  assert.equal(requestedOwner, '17');
  h.scope.currentUserRef.current = { id: 18 };
  const nextAccount = [{ id: 'next-account', cards: [] }];
  h.scope.setsRef.current = nextAccount;
  h.scope.setSets(nextAccount);
  release([{ id: 'old-account', cards: [] }]);
  await resolving;
  assert.equal(h.state.ui, nextAccount);
  assert.equal(h.scope.setsRef.current, nextAccount);
  assert.deepEqual(h.state.sync, []);
});

test('cloud sync uses committed merged fields instead of stale optimistic RAM', async () => {
  const h = harness();
  storage.set('quizfast_sets_u_alice', JSON.stringify(h.state.ui.map(set => ({ ...set, title: 'other tab title' }))));
  h.answer(changed(h.state.ui, 1));
  await h.scope.waitForStudyWrites();
  assert.equal(h.state.ui[0].title, undefined, 'persistence receipt does not replace optimistic RAM');
  assert.equal(h.state.sync.at(-1)[0].title, 'other tab title', 'remote fields survive subsequent cloud sync');
  assert.equal(h.state.sync.at(-1)[0].cards[0].srs.level, 1);
});

test('late committed read cannot sync after switching account or updating RAM', async () => {
  for (const switchOwner of [true, false]) {
    let release;
    const h = harness(adapter.updateCardSRSAsync, () => new Promise(resolve => { release = resolve; }));
    const pending = h.scope.syncPersistedSets(h.scope.currentUserRef.current);
    if (switchOwner) h.scope.currentUserRef.current = { id: 'bob' };
    else h.scope.setsRef.current = changed(h.state.ui, 2);
    release(changed(h.state.ui, 1));
    await pending;
    assert.deepEqual(h.state.sync, []);
  }
});

function appEffect(marker) {
  const start = source.indexOf(marker);
  const dependencyStart = source.indexOf('\n  }, [', start);
  const end = source.indexOf(']);', dependencyStart) + 3;
  assert.ok(start >= 0 && dependencyStart > start && end > dependencyStart);
  return source.slice(start, end);
}

const hydrationEffect = appEffect('  // Hydration Gate:');
const cloudEffect = appEffect('  // Load user data and pending users count');
const flush = () => new Promise(resolve => setImmediate(resolve));
function bootHarness(init = async () => {}) {
  const cloudSets = [{ id: 'cloud-set', cards: [{ id: 'card', term: 'word' }] }];
  const state = { sets: [], authOwner: 'alice', ready: null, bootstrapCalls: 0, initOwners: [], readOwners: [] };
  const scope = {
    currentUser: { id: 'alice', role: 'user' }, isHydrated: false, hydratedOwnerId: null,
    sets: [], setsRef: { current: [] }, foldersRef: { current: [] }, useEffect: fn => fn(),
    getCurrentUser: () => ({ id: state.authOwner }),
    initStorageAdapter: async owner => { state.initOwners.push(owner); await init(); },
    getSetsAsync: async owner => { state.readOwners.push(owner); return cloudSets; },
    getFoldersAsync: async () => [], getAppSettingsAsync: async () => ({}),
    setIsHydrated: value => { scope.isHydrated = value; },
    setHydratedOwnerId: value => { scope.hydratedOwnerId = value; },
    setSets: value => { state.sets = value; scope.setsRef.current = value; },
    setFolders: () => {}, setAppSettings: () => {}, kokoroClient: null,
    setLibraryReadyUserId: value => { state.ready = value; },
    bootstrapLibrary: async () => { state.bootstrapCalls++; },
    fetchUserData: async () => ({ sets: cloudSets, folders: [] }),
    getSets: () => cloudSets, getFolders: () => [], getDeletedSetIds: () => [], getDeletedFolderIds: () => [],
    processOfflineSyncQueue: async () => null, addDeletedFolderId: () => {},
    DEFAULT_GUEST_SETS: [], ALL_TEST_SETS: [],
    sanitizeSetsData: sets => ({ sanitized: sets, hasModifications: false }),
    migrateAndEnsureFolders: () => [], saveSetsAsync: async () => true, saveFolders: () => {},
    syncUserData: () => {}, toast: () => {}, handleLogout: () => {}, console: { warn: () => {} },
  };
  const run = effect => Function(...Object.keys(scope), effect)(...Object.values(scope));
  return { state, scope, run };
}

test('cloud initialization waits for owner hydration and publishes ready only after committed UI install', async () => {
  let hydrate, commit;
  const h = bootHarness(() => new Promise(resolve => { hydrate = resolve; }));
  const commitGate = new Promise(resolve => { commit = resolve; });
  h.scope.saveSetsAsync = () => commitGate;
  h.run(hydrationEffect);
  h.run(cloudEffect);
  assert.equal(h.state.bootstrapCalls, 0, 'must not race LS→IDB migration');
  hydrate();
  await flush();
  assert.equal(h.scope.hydratedOwnerId, 'alice');
  assert.deepEqual(h.state.initOwners, ['alice']);
  assert.deepEqual(h.state.readOwners, ['alice']);
  h.scope.hydratedOwnerId = 'bob';
  h.run(cloudEffect);
  assert.equal(h.state.bootstrapCalls, 0, 'a stale true hydration flag from another owner is insufficient');
  h.scope.hydratedOwnerId = 'alice';
  h.run(cloudEffect);
  await flush();
  assert.equal(h.state.bootstrapCalls, 1);
  assert.equal(h.state.ready, null, 'open_set/extension launch must wait for persisted install');
  commit(true);
  await flush();
  assert.equal(h.state.sets.length, 1);
  assert.equal(h.state.ready, 'alice');
});

test('late old-owner hydration cannot install data or open the next account cloud gate', async () => {
  let hydrate;
  const h = bootHarness(() => new Promise(resolve => { hydrate = resolve; }));
  h.run(hydrationEffect);
  h.state.authOwner = 'bob';
  h.scope.currentUser = { id: 'bob', role: 'user' };
  hydrate();
  await flush();
  assert.deepEqual(h.state.sets, []);
  assert.equal(h.scope.hydratedOwnerId, null);
  h.run(cloudEffect);
  assert.equal(h.state.bootstrapCalls, 0);
});

test('failed hydration leaves cloud gate closed instead of committing against an uninitialized store', async () => {
  const h = bootHarness(async () => { throw new Error('storage unavailable'); });
  h.run(hydrationEffect);
  await flush();
  assert.equal(h.scope.isHydrated, true, 'RAM fallback may render');
  assert.equal(h.scope.hydratedOwnerId, null, 'failed storage init must not claim durable readiness');
  h.run(cloudEffect);
  assert.equal(h.state.bootstrapCalls, 0);
});
