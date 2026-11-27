import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';

function createStorageStub() {
  const store = new Map();
  return {
    getItem(key) {
      return store.has(String(key)) ? store.get(String(key)) : null;
    },
    setItem(key, val) {
      store.set(String(key), String(val));
    },
    removeItem(key) {
      store.delete(String(key));
    },
    clear() {
      store.clear();
    },
  };
}

function createTargetEnv() {
  const winListeners = new Map();
  const docListeners = new Map();

  const add = (map, type, fn) => {
    if (!map.has(type)) map.set(type, new Set());
    map.get(type).add(fn);
  };
  const remove = (map, type, fn) => {
    map.get(type)?.delete(fn);
  };

  const localStorage = createStorageStub();
  const sessionStorage = createStorageStub();

  const windowObj = {
    location: { href: 'http://localhost/', pathname: '/', search: '', hash: '' },
    localStorage,
    sessionStorage,
    addEventListener(type, fn) { add(winListeners, type, fn); },
    removeEventListener(type, fn) { remove(winListeners, type, fn); },
    dispatchEvent(evt) {
      for (const fn of [...(winListeners.get(evt.type) || [])]) fn(evt);
      return true;
    },
  };

  const documentObj = {
    visibilityState: 'visible',
    body: { style: {} },
    querySelector: () => null,
    addEventListener(type, fn) { add(docListeners, type, fn); },
    removeEventListener(type, fn) { remove(docListeners, type, fn); },
    dispatchEvent(evt) {
      for (const fn of [...(docListeners.get(evt.type) || [])]) fn(evt);
      return true;
    },
  };

  globalThis.window = windowObj;
  globalThis.document = documentObj;
  globalThis.localStorage = localStorage;
  globalThis.sessionStorage = sessionStorage;

  return {
    winListeners,
    docListeners,
    localStorage,
    sessionStorage,
    windowObj,
    documentObj,
  };
}

const env = createTargetEnv();
if (typeof globalThis.fetch !== 'function') {
  globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
}

const [
  modPending,
  modFolder,
  modDaily,
  modShortcuts,
  modCardCrud,
  modBgImport,
] = await Promise.all([
  import('../src/hooks/usePendingApproval.js'),
  import('../src/hooks/useFolderActions.js'),
  import('../src/hooks/useDailyQuotaPlan.js'),
  import('../src/hooks/useGlobalShortcuts.js'),
  import('../src/hooks/useCardCrudActions.js'),
  import('../src/hooks/useBackgroundImportQueue.js'),
]);

function depsEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (!Object.is(a[i], b[i])) return false;
  }
  return true;
}

function mountHook(useHook, initialProps) {
  const internals = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;
  const hooks = [];
  let cursor = 0;
  let currentProps = initialProps;
  let currentResult;
  const pendingEffects = [];

  const dispatcher = {
    useState(init) {
      const idx = cursor++;
      if (!(idx in hooks)) {
        hooks[idx] = { value: typeof init === 'function' ? init() : init };
      }
      const slot = hooks[idx];
      const setState = (next) => {
        slot.value = typeof next === 'function' ? next(slot.value) : next;
      };
      return [slot.value, setState];
    },
    useRef(init) {
      const idx = cursor++;
      if (!(idx in hooks)) hooks[idx] = { current: init };
      return hooks[idx];
    },
    useMemo(factory, deps) {
      const idx = cursor++;
      const prev = hooks[idx];
      if (!prev || !depsEqual(prev.deps, deps)) {
        hooks[idx] = { value: factory(), deps };
      }
      return hooks[idx].value;
    },
    useCallback(fn, deps) {
      return dispatcher.useMemo(() => fn, deps);
    },
    useEffect(create, deps) {
      const idx = cursor++;
      const prev = hooks[idx];
      if (!prev || !deps || !depsEqual(prev.deps, deps)) {
        pendingEffects.push({ idx, create, deps, prevCleanup: prev?.cleanup });
        hooks[idx] = { deps, cleanup: prev?.cleanup };
      }
    },
  };

  function runRender(nextProps = currentProps) {
    currentProps = nextProps;
    cursor = 0;
    const prevDispatcher = internals.ReactCurrentDispatcher.current;
    internals.ReactCurrentDispatcher.current = dispatcher;
    try {
      currentResult = useHook(currentProps);
    } finally {
      internals.ReactCurrentDispatcher.current = prevDispatcher;
    }
    while (pendingEffects.length > 0) {
      const eff = pendingEffects.shift();
      if (typeof eff.prevCleanup === 'function') eff.prevCleanup();
      const cleanup = eff.create();
      hooks[eff.idx] = { deps: eff.deps, cleanup };
    }
    return currentResult;
  }

  runRender(initialProps);

  return {
    get result() { return currentResult; },
    rerender(nextProps) { return runRender(nextProps); },
    unmount() {
      for (const slot of hooks) {
        if (slot && typeof slot.cleanup === 'function') {
          slot.cleanup();
          slot.cleanup = undefined;
        }
      }
    },
  };
}

test('all 6 extracted hooks import cleanly in Node ESM without JSX or CSS loaders', () => {
  assert.equal(typeof modPending.usePendingApproval, 'function');
  assert.equal(typeof modFolder.useFolderActions, 'function');
  assert.equal(typeof modDaily.useDailyQuotaPlan, 'function');
  assert.equal(typeof modShortcuts.useGlobalShortcuts, 'function');
  assert.equal(typeof modCardCrud.useCardCrudActions, 'function');
  assert.equal(typeof modBgImport.useBackgroundImportQueue, 'function');
});

test('useGlobalShortcuts handles Alt+I/Alt+N, skips inputs/modals/minigames, and cleans up listener', () => {
  env.winListeners.clear();
  let importCount = 0;
  let createCount = 0;
  let modalOpen = false;

  const props = {
    hasOpenModal: () => modalOpen,
    activeSet: { id: 's1' },
    showLibrary: true,
    activeMode: 'flashcards',
    handleOpenImport: () => { importCount += 1; },
    handleOpenCreateSet: () => { createCount += 1; },
  };

  const mounted = mountHook(modShortcuts.useGlobalShortcuts, props);
  assert.equal(env.winListeners.get('keydown')?.size, 1);

  let prevented = false;
  env.windowObj.dispatchEvent({
    type: 'keydown',
    altKey: true,
    ctrlKey: false,
    metaKey: false,
    code: 'KeyI',
    key: 'i',
    target: { tagName: 'DIV', isContentEditable: false },
    preventDefault: () => { prevented = true; },
  });
  assert.equal(importCount, 1);
  assert.equal(prevented, true);

  env.windowObj.dispatchEvent({
    type: 'keydown',
    altKey: true,
    ctrlKey: false,
    metaKey: false,
    code: 'KeyN',
    key: 'n',
    target: { tagName: 'DIV', isContentEditable: false },
    preventDefault: () => {},
  });
  assert.equal(createCount, 1);

  // Skip inside INPUT
  env.windowObj.dispatchEvent({
    type: 'keydown',
    altKey: true,
    ctrlKey: false,
    metaKey: false,
    code: 'KeyI',
    key: 'i',
    target: { tagName: 'INPUT', isContentEditable: false },
    preventDefault: () => {},
  });
  assert.equal(importCount, 1);

  // Skip when modal open
  modalOpen = true;
  env.windowObj.dispatchEvent({
    type: 'keydown',
    altKey: true,
    ctrlKey: false,
    metaKey: false,
    code: 'KeyN',
    key: 'n',
    target: { tagName: 'DIV', isContentEditable: false },
    preventDefault: () => {},
  });
  assert.equal(createCount, 1);

  // Skip during active mini-game
  modalOpen = false;
  mounted.rerender({ ...props, showLibrary: false, activeMode: 'match' });
  env.windowObj.dispatchEvent({
    type: 'keydown',
    altKey: true,
    ctrlKey: false,
    metaKey: false,
    code: 'KeyI',
    key: 'i',
    target: { tagName: 'DIV', isContentEditable: false },
    preventDefault: () => {},
  });
  assert.equal(importCount, 1);

  mounted.unmount();
  assert.equal(env.winListeners.get('keydown')?.size || 0, 0);
});

test('usePendingApproval registers focus listener only while pending without currentUser and cleans up on unmount', () => {
  env.winListeners.clear();
  env.sessionStorage.clear();
  env.sessionStorage.setItem('quizfast_pending_user', JSON.stringify({ username: 'pending_u' }));

  const currentUserRef = { current: null };
  const mounted = mountHook(modPending.usePendingApproval, {
    currentUser: null,
    currentUserRef,
  });
  assert.equal(env.winListeners.get('focus')?.size, 1);

  // Stops focus polling once currentUser becomes truthy
  currentUserRef.current = { id: 42, username: 'pending_u' };
  mounted.rerender({ currentUser: { id: 42, username: 'pending_u' }, currentUserRef });
  assert.equal(env.winListeners.get('focus')?.size || 0, 0);

  // Re-attaches when logged out again and cleans up cleanly on unmount
  currentUserRef.current = null;
  mounted.rerender({ currentUser: null, currentUserRef });
  assert.equal(env.winListeners.get('focus')?.size, 1);

  mounted.unmount();
  assert.equal(env.winListeners.get('focus')?.size || 0, 0);
});

test('useDailyQuotaPlan tracks owner limit changes and clears timer and listeners on unmount', () => {
  env.winListeners.clear();
  env.docListeners.clear();
  env.localStorage.clear();
  env.localStorage.setItem('quizfast_daily_new_limit__1', '12');
  env.localStorage.setItem('quizfast_daily_new_limit__2', '7');

  const activeTimeouts = new Set();
  const clearedTimeouts = [];
  let nextTimeoutId = 100;
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const origFetch = globalThis.fetch;

  globalThis.setTimeout = () => {
    const id = nextTimeoutId++;
    activeTimeouts.add(id);
    return id;
  };
  globalThis.clearTimeout = (id) => {
    if (id !== undefined) {
      clearedTimeouts.push(id);
      activeTimeouts.delete(id);
    }
  };
  globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({}) });

  try {
    const mounted = mountHook(modDaily.useDailyQuotaPlan, {
      currentUser: { id: 1 },
      sets: [],
      simulatedDate: '2026-11-27',
    });

    assert.equal(mounted.result.dailyNewLimit, 12);
    assert.equal(env.docListeners.get('visibilitychange')?.size, 1);
    assert.equal(env.winListeners.get('study:preferences')?.size, 1);
    assert.equal(env.winListeners.get('storage')?.size, 1);
    assert.equal(activeTimeouts.size, 1);

    mounted.rerender({
      currentUser: { id: 2 },
      sets: [],
      simulatedDate: '2026-11-27',
    });
    assert.equal(mounted.result.dailyNewLimit, 7);

    mounted.unmount();
    assert.equal(activeTimeouts.size, 0);
    assert.ok(clearedTimeouts.length >= 1);
    assert.equal(env.docListeners.get('visibilitychange')?.size || 0, 0);
    assert.equal(env.winListeners.get('study:preferences')?.size || 0, 0);
    assert.equal(env.winListeners.get('storage')?.size || 0, 0);
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
    globalThis.fetch = origFetch;
  }
});

test('useBackgroundImportQueue clears polling interval on unmount and aborts batch controller on cancel', () => {
  const activeIntervals = new Set();
  const clearedIntervals = [];
  let nextIntervalId = 500;
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;

  globalThis.setInterval = () => {
    const id = nextIntervalId++;
    activeIntervals.add(id);
    return id;
  };
  globalThis.clearInterval = (id) => {
    if (id !== undefined) {
      clearedIntervals.push(id);
      activeIntervals.delete(id);
    }
  };

  try {
    let batchState = { isBatch: true, status: 'processing' };
    let aborted = false;
    const batchAbortControllerRef = {
      current: { abort() { aborted = true; } },
    };

    const mounted = mountHook(modBgImport.useBackgroundImportQueue, {
      activeImportJob: { job_id: 'job-99', status: 'queued' },
      setActiveImportJob: () => {},
      setActiveBatchJob: (val) => { batchState = val; },
      batchAbortControllerRef,
      setsRef: { current: [] },
      foldersRef: { current: [] },
      setSets: () => {},
      setFolders: () => {},
      setActiveId: () => {},
      setActiveFolderId: () => {},
      currentUserRef: { current: null },
      setIsDailyGreetingOpen: () => {},
      setActiveMode: () => {},
      setShowLibrary: () => {},
      handleImportSet: () => {},
      handleSelectSet: () => {},
      greetingDismissedKey: (id) => `k_${id}`,
    });

    assert.equal(activeIntervals.size, 1);

    mounted.result.handleCancelBatchImport();
    assert.equal(aborted, true);
    assert.equal(batchState, null);

    mounted.unmount();
    assert.equal(activeIntervals.size, 0);
    assert.ok(clearedIntervals.length >= 1);
  } finally {
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
  }
});

test('useCardCrudActions.handleDeleteSet reads latest setsRef/foldersRef after confirmDialog to prevent data loss', async () => {
  env.localStorage.clear();
  const initialSets = [{ id: 'a', title: 'Set A', cards: [] }];
  const initialFolders = [{ id: 'f1', name: 'Folder 1', setIds: ['a'] }];
  const setsRef = { current: initialSets };
  const foldersRef = { current: initialFolders };

  let releaseConfirm;
  let updatedSetsArg = null;
  let setFoldersArg = null;

  const mounted = mountHook(modCardCrud.useCardCrudActions, {
    activeSet: initialSets[0],
    sets: initialSets,
    setsRef,
    folders: initialFolders,
    foldersRef,
    activeSetId: 'a',
    setActiveId: () => {},
    setActiveFolderId: () => {},
    updateSets: async (next) => {
      setsRef.current = next;
      updatedSetsArg = next;
      return true;
    },
    updateFolders: () => {},
    setFolders: (next) => {
      setFoldersArg = next;
    },
    currentUser: null,
    confirmDialog: () => new Promise((resolve) => {
      releaseConfirm = resolve;
    }),
  });

  const deletePromise = mounted.result.handleDeleteSet('a');
  assert.equal(typeof releaseConfirm, 'function');

  // Simulate concurrent background import adding set 'b' while delete dialog is open
  setsRef.current = [...initialSets, { id: 'b', title: 'Set B', cards: [] }];
  foldersRef.current = [{ id: 'f1', name: 'Folder 1', setIds: ['a', 'b'] }];

  releaseConfirm(true);
  const ok = await deletePromise;

  assert.equal(ok, true);
  assert.deepEqual(
    updatedSetsArg.map((s) => s.id),
    ['b'],
    'handleDeleteSet must preserve concurrently added set b from setsRef.current',
  );
  assert.deepEqual(setFoldersArg[0].setIds, ['b']);
  assert.deepEqual(foldersRef.current[0].setIds, ['b']);
});

test('useCardCrudActions.handleDeleteSet reads latest foldersRef/setsRef after awaiting updateSets', async () => {
  env.localStorage.clear();
  const initialSets = [{ id: 'a', title: 'Set A', cards: [] }];
  const initialFolders = [{ id: 'f1', name: 'Folder 1', setIds: ['a'] }];
  const setsRef = { current: initialSets };
  const foldersRef = { current: initialFolders };

  let releaseUpdateSets;
  let savedFoldersArg = null;

  const mounted = mountHook(modCardCrud.useCardCrudActions, {
    activeSet: initialSets[0],
    sets: initialSets,
    setsRef,
    folders: initialFolders,
    foldersRef,
    activeSetId: 'a',
    setActiveId: () => {},
    setActiveFolderId: () => {},
    updateSets: () => new Promise((resolve) => {
      releaseUpdateSets = resolve;
    }),
    updateFolders: () => {},
    setFolders: (next) => {
      savedFoldersArg = next;
    },
    currentUser: null,
    confirmDialog: async () => true,
  });

  const deletePromise = mounted.result.handleDeleteSet('a');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(typeof releaseUpdateSets, 'function');

  // Simulate concurrent background import while updateSets is awaiting persistence
  setsRef.current = [{ id: 'b', title: 'Set B', cards: [] }];
  foldersRef.current = [
    { id: 'f1', name: 'Folder 1', setIds: ['a', 'b'] },
    { id: 'f2', name: 'Concurrent Folder', setIds: ['b'] },
  ];

  releaseUpdateSets(true);
  const ok = await deletePromise;

  assert.equal(ok, true);
  assert.equal(savedFoldersArg.length, 2, 'concurrent folder f2 must not disappear');
  assert.deepEqual(savedFoldersArg[0].setIds, ['b'], 'concurrently assigned set b must remain in f1');
  assert.deepEqual(foldersRef.current[1].setIds, ['b']);
});

test('useCardCrudActions.handleDeleteSet re-persists when targetSet reappears in setsRef during await updateSets', async () => {
  env.localStorage.clear();
  const initialSets = [{ id: 'a', title: 'Set A', cards: [] }];
  const initialFolders = [{ id: 'f1', name: 'Folder 1', setIds: ['a'] }];
  const setsRef = { current: initialSets };
  const foldersRef = { current: initialFolders };

  let releaseFirstUpdate;
  let savedFoldersArg = null;
  const updateCalls = [];

  const mounted = mountHook(modCardCrud.useCardCrudActions, {
    activeSet: initialSets[0],
    sets: initialSets,
    setsRef,
    folders: initialFolders,
    foldersRef,
    activeSetId: 'a',
    setActiveId: () => {},
    setActiveFolderId: () => {},
    updateSets: (next) => {
      updateCalls.push(next.map((s) => s.id));
      setsRef.current = next;
      if (updateCalls.length === 1) {
        return new Promise((resolve) => {
          releaseFirstUpdate = resolve;
        });
      }
      return Promise.resolve(true);
    },
    updateFolders: () => {},
    setFolders: (next) => {
      savedFoldersArg = next;
    },
    currentUser: null,
    confirmDialog: async () => true,
  });

  const deletePromise = mounted.result.handleDeleteSet('a');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(typeof releaseFirstUpdate, 'function');

  // Concurrent sync re-introduces 'a' alongside new set 'b' while awaiting persistence
  setsRef.current = [
    { id: 'a', title: 'Set A', cards: [] },
    { id: 'b', title: 'Set B', cards: [] },
  ];
  foldersRef.current = [{ id: 'f1', name: 'Folder 1', setIds: ['a', 'b'] }];

  releaseFirstUpdate(true);
  const ok = await deletePromise;

  assert.equal(ok, true);
  assert.deepEqual(updateCalls, [[], ['b']]);
  assert.deepEqual(setsRef.current.map((s) => s.id), ['b']);
  assert.deepEqual(savedFoldersArg[0].setIds, ['b']);
  assert.deepEqual(foldersRef.current[0].setIds, ['b']);
});

test('useCardCrudActions.handleDeleteSet aborts cleanly without mutating folders if targetSet keeps reappearing', async () => {
  env.localStorage.clear();
  const initialSets = [{ id: 'a', title: 'Set A', cards: [] }];
  const initialFolders = [{ id: 'f1', name: 'Folder 1', setIds: ['a'] }];
  const setsRef = { current: initialSets };
  const foldersRef = { current: initialFolders };

  let updateCalls = 0;
  let setFoldersCalls = 0;

  const mounted = mountHook(modCardCrud.useCardCrudActions, {
    activeSet: initialSets[0],
    sets: initialSets,
    setsRef,
    folders: initialFolders,
    foldersRef,
    activeSetId: 'a',
    setActiveId: () => {},
    setActiveFolderId: () => {},
    updateSets: async () => {
      updateCalls += 1;
      // Simulate external sync constantly re-inserting targetSet 'a'
      setsRef.current = [{ id: 'a', title: 'Set A', cards: [] }];
      return true;
    },
    updateFolders: () => {},
    setFolders: () => {
      setFoldersCalls += 1;
    },
    currentUser: null,
    confirmDialog: async () => true,
  });

  const ok = await mounted.result.handleDeleteSet('a');

  assert.equal(ok, false);
  assert.equal(updateCalls, 3);
  assert.equal(setFoldersCalls, 0);
  assert.deepEqual(foldersRef.current[0].setIds, ['a']);
});
