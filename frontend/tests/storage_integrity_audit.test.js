import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.BroadcastChannel = undefined;

// Set global window for browser-mode checks (e.g. useLocalKokoroTTS)
Object.defineProperty(globalThis, 'window', {
  value: globalThis,
  configurable: true,
  writable: true,
});

// In-memory mock localStorage
function createMockLocalStorage() {
  const store = new Map();
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
    get length() {
      return store.size;
    },
    key(index) {
      const keys = Array.from(store.keys());
      return keys[index] || null;
    },
  };
}

const mockStorage = createMockLocalStorage();
Object.defineProperty(globalThis.navigator, 'locks', { configurable: true, writable: true, value: {
  request: (() => { let tail = Promise.resolve(); return (name, fn) => {
    const result = tail.then(() => fn({ name })); tail = result.catch(() => {}); return result;
  }; })(),
} });
Object.defineProperty(globalThis, 'localStorage', {
  value: mockStorage,
  configurable: true,
  writable: true,
});

// Setup minimal IndexedDB mock for IDB tests
function createMockIDBDatabase() {
  const stores = {
    sets: new Map(),
    folders: new Map(),
    user_sets: new Map(),
    user_folders: new Map(),
    metadata: new Map(),
  };
  const recordKey = (name, value) => name === 'metadata'
    ? value.key
    : JSON.stringify([String(value.user_id || 'guest'), String(value.id)]);
  const lookupKey = (key) => Array.isArray(key) ? JSON.stringify(key.map(String)) : key;

  return {
    objectStoreNames: {
      contains(name) {
        return Boolean(stores[name]);
      },
    },
    createObjectStore(name) {
      if (!stores[name]) stores[name] = new Map();
      return stores[name];
    },
    transaction(storeNames, mode) {
      let aborted = false;
      let pending = 0;
      let completionTimer;
      const schedule = (operation) => {
        pending++;
        clearTimeout(completionTimer);
        queueMicrotask(() => {
          if (!aborted) operation();
          pending--;
          if (pending === 0 && !aborted) {
            completionTimer = setTimeout(() => tx.oncomplete?.(), 0);
          }
        });
      };

      const tx = {
        mode,
        get error() {
          return null;
        },
        abort() {
          aborted = true;
          if (typeof tx.onabort === 'function') tx.onabort();
        },
        objectStore(name) {
          const map = stores[name];
          return {
            get(key) {
              const req = { result: null, error: null };
              schedule(() => {
                if (aborted) return;
                const record = map.get(lookupKey(key));
                req.result = record ? structuredClone(record) : undefined;
                if (typeof req.onsuccess === 'function') req.onsuccess();
              });
              return req;
            },
            getAll() {
              const req = { result: null, error: null };
              schedule(() => {
                if (aborted) return;
                req.result = Array.from(map.values()).map((v) => JSON.parse(JSON.stringify(v)));
                if (typeof req.onsuccess === 'function') req.onsuccess();
              });
              return req;
            },
            put(val) {
              const req = { result: null, error: null };
              schedule(() => {
                if (aborted) return;
                const k = recordKey(name, val);
                map.set(k, JSON.parse(JSON.stringify(val)));
                req.result = k;
                if (typeof req.onsuccess === 'function') req.onsuccess();
              });
              return req;
            },
            delete(key) {
              const req = { result: null, error: null };
              schedule(() => {
                if (aborted) return;
                map.delete(lookupKey(key));
                if (typeof req.onsuccess === 'function') req.onsuccess();
              });
              return req;
            },
            clear() {
              schedule(() => map.clear());
            },
          };
        },
      };
      return tx;
    },
    close() {},
  };
}

let activeMockDb = createMockIDBDatabase();

function defaultMockOpen(name, version) {
  const req = { result: null, error: null };
  setTimeout(() => {
    req.result = activeMockDb;
    if (typeof req.onsuccess === 'function') req.onsuccess();
  }, 2);
  return req;
}

const mockIDBFactory = {
  open: defaultMockOpen,
};

Object.defineProperty(globalThis, 'indexedDB', {
  value: mockIDBFactory,
  configurable: true,
  writable: true,
});

const {
  getSets,
  saveSets,
  getFolders,
  saveFolders,
  clearUserData,
  getDeletedSetIds,
  addDeletedSetId,
  getDeletedFolderIds,
  addDeletedFolderId,
  getAppSettings,
  saveAppSettings,
  sanitizeSetsData,
  deterministicSetId,
  safeSetItem,
  flushPendingSets,
  DEFAULT_GUEST_SETS,
} = await import('../src/services/storage.js');

const {
  initStorageAdapter,
  getSetsAsync,
  saveSetsAsync,
  scheduleSaveSetsAsync,
  getFoldersAsync,
  saveFoldersAsync,
  updateCardSRSAsync,
  resetAdapterState,
  getActiveStorageSource,
  getPendingSetJournals,
} = await import('../src/services/storageAdapter.js');

const {
  openDatabase,
  closeDatabase,
  resetDatabaseState,
  computeSetsChecksum,
  getAllSets,
  getAllFolders,
  putSet,
  putSetWithRev,
  getSetById,
  withStorageLock,
} = await import('../src/services/indexedDbStore.js');

test('Storage Integrity & Account Isolation Audit Test Suite', async (suite) => {
  suite.beforeEach(async () => {
    mockStorage.clear();
    resetAdapterState();
    resetDatabaseState();
    activeMockDb = createMockIDBDatabase();
    mockIDBFactory.open = defaultMockOpen;
  });

  // --------------------------------------------------------------------------
  // B24: Deterministic Missing ID Normalization & Preservation
  // --------------------------------------------------------------------------
  await suite.test('B24: Deterministic missing ID normalization preserves study content and stays idempotent', () => {
    const rawSetsWithoutIds = [
      {
        title: 'Biology Deck',
        cards: [
          { term: 'mitochondria', definition: 'powerhouse' },
          { term: 'nucleus', definition: 'brain' },
        ],
      },
      {
        title: 'Chemistry Deck',
        cards: [{ term: 'H2O', definition: 'water' }],
      },
    ];

    // Sanitize must not drop sets with missing IDs; it repairs them deterministically
    const { sanitized, hasModifications } = sanitizeSetsData(rawSetsWithoutIds);
    assert.equal(sanitized.length, 2, 'Sets missing IDs must NOT be dropped');
    assert.equal(hasModifications, true);
    assert.ok(sanitized[0].id.startsWith('set_repaired_'));
    assert.ok(sanitized[1].id.startsWith('set_repaired_'));

    // Idempotency: running again with the repaired set keeps the same ID
    const firstRepairedId = sanitized[0].id;
    const { sanitized: secondPass } = sanitizeSetsData(sanitized);
    assert.equal(secondPass[0].id, firstRepairedId, 'Deterministic ID must not regenerate or change');

    // Deterministic ID generator check
    const id1 = deterministicSetId(rawSetsWithoutIds[0], 0);
    const id2 = deterministicSetId(rawSetsWithoutIds[0], 0);
    assert.equal(id1, id2, 'deterministicSetId must produce identical IDs for identical content');
  });

  // --------------------------------------------------------------------------
  // B25: Empty IDB is Authoritative; Failure does not wipe LocalStorage
  // --------------------------------------------------------------------------
  await suite.test('B25: Authoritative empty IDB returns empty and does not fall back to LS; IDB failure preserves LS', async () => {
    // 1. Initialize adapter in indexedDB mode for user u1
    await initStorageAdapter('u1');
    assert.equal(getActiveStorageSource(), 'indexedDB');

    // When IDB has empty sets for u1 and read succeeds, empty is authoritative
    const res = await getSetsAsync('u1');
    assert.deepEqual(res, [], 'Empty IDB must be authoritative when read succeeds');

    // Same for folders
    const folderRes = await getFoldersAsync('u1');
    assert.deepEqual(folderRes, [], 'Empty folders in IDB must be authoritative');

    // 2. Safe error wrapper: throwOnError option enables explicit failure detection
    const safeSets = await getAllSets('u1', { throwOnError: false });
    assert.deepEqual(safeSets, [], 'Default call returns [] on error without crashing');

    // 3. Test failure path does not wipe LS
    // Setup LS data
    const oldLsSets = [{ id: 'old-1', title: 'Old LS Deck', cards: [] }];
    saveSets(oldLsSets, 'u1');

    // If IDB throws on read, getSetsAsync falls back to LS rather than wiping data
    activeMockDb.transaction = () => {
      throw new Error('Simulated IDB transaction crash');
    };
    const fallbackSets = await getSetsAsync('u1');
    assert.deepEqual(fallbackSets, oldLsSets, 'Failed IDB read must fallback to LS and NOT wipe data');
  });

  // --------------------------------------------------------------------------
  // B26: Optimistic concurrency revision check & updateCardSRSAsync conflict patch
  // --------------------------------------------------------------------------
  await suite.test('B26: putSetWithRev rejects incomingRev=0 for versioned sets & updateCardSRSAsync rereads fresh set on conflict', async () => {
    await initStorageAdapter('u1');

    const initialSet = {
      id: 'set-concurrency',
      title: 'Concurrency Deck',
      cards: [
        { id: 'c1', term: 'alpha', definition: 'a', srs: { stage: 1 } },
        { id: 'c2', term: 'beta', definition: 'b', srs: { stage: 1 } },
      ],
    };

    // First write creates versioned set with _rev = 1
    const firstPut = await putSetWithRev(initialSet, 'u1');
    assert.equal(firstPut, true);

    const stored1 = await getSetById('set-concurrency', 'u1');
    assert.equal(stored1._rev, 1);

    // Stale write with incomingRev = 0 must be rejected on existing versioned set
    const staleZeroRev = { ...initialSet, _rev: 0, title: 'Corrupted' };
    const zeroPut = await putSetWithRev(staleZeroRev, 'u1');
    assert.equal(zeroPut, false, 'incomingRev=0 must be rejected for versioned set');

    // Stale write with incomingRev < currentRev must be rejected
    // Bump stored rev to 2
    await putSetWithRev({ ...initialSet, _rev: 1, cards: initialSet.cards.map(c =>
      c.id === 'c2' ? { ...c, definition: 'fresh concurrent definition', srs: { stage: 6 } } : c
    ) }, 'u1');
    const stored2 = await getSetById('set-concurrency', 'u1');
    assert.equal(stored2._rev, 2);

    const staleOneRev = { ...initialSet, _rev: 1 };
    const stalePut = await putSetWithRev(staleOneRev, 'u1');
    assert.equal(stalePut, false, 'Stale revision must be rejected');

    const otherUserPut = await putSetWithRev({ ...initialSet, _rev: 2, title: 'User 2 Deck' }, 'u2');
    assert.equal(otherUserPut, true, 'Different owners may store the same public set ID');
    assert.equal((await getSetById(initialSet.id, 'u1')).title, 'Concurrency Deck');
    assert.equal((await getSetById(initialSet.id, 'u2')).title, 'User 2 Deck');

    // updateCardSRSAsync conflict resolution:
    // Writer 1 has an older in-memory copy (_rev: 1), but IDB is already at _rev: 2 (updated c2)
    const writer1Sets = [{ ...initialSet, _rev: 1 }];
    await getSetsAsync('u1');
    const patched = await updateCardSRSAsync(writer1Sets, 'set-concurrency', 'c1', { stage: 3 }, 'u1', { stage: 1 });

    assert.equal(patched.length, 1);
    const patchedCard1 = patched[0].cards.find((c) => c.id === 'c1');
    assert.equal(patchedCard1.srs.stage, 3, 'Intended card SRS patch must be applied');

    // Verify stored set in IDB has the patch and bumped revision
    const afterConflictSet = await getSetById('set-concurrency', 'u1');
    assert.equal(afterConflictSet.cards.find((c) => c.id === 'c1').srs.stage, 3);
    assert.ok(afterConflictSet._rev >= 3);
    assert.equal(afterConflictSet.cards[1].definition, 'fresh concurrent definition');
    assert.equal(afterConflictSet.cards[1].srs.stage, 6);
    assert.deepEqual(patched[0], afterConflictSet, 'Return the persisted revision and metadata');
  });

  const srsDeck = () => [{ id: 'srs-durable', title: 'Durable', cards: [
    { id: 'c1', term: 'one', definition: 'one', srs: { stage: 1 } },
    { id: 'c2', term: 'two', definition: 'two', srs: { stage: 1 } },
  ] }];

  await suite.test('atomic adapter: stale bulk preserves SRS and same-field conflicts retain owner journal', async () => {
    await initStorageAdapter('u1');
    await saveSetsAsync(srsDeck(), 'u1', []);
    const base = await getSetsAsync('u1');
    await updateCardSRSAsync(base, base[0].id, 'c1', { stage: 4 }, 'u1', { stage: 1 });
    const edited = structuredClone(base);
    edited[0].cards[1].definition = 'edited';
    await saveSetsAsync(edited, 'u1', base);
    assert.equal((await getSetsAsync('u1'))[0].cards[0].srs.stage, 4);
    await assert.rejects(updateCardSRSAsync(base, base[0].id, 'c1', { stage: 7 }, 'u1', { stage: 1 }), { code: 'STORAGE_CONFLICT' });
    resetAdapterState();
    await initStorageAdapter('u1');
    assert.equal((await getSetsAsync('u1'))[0].cards[0].srs.stage, 4);
    assert.deepEqual(await getSetsAsync('u2'), []);
  });

  await suite.test('atomic adapter: journal precedes await, survives reload, no lock cannot claim LS success', async () => {
    const locks = navigator.locks;
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
    const factory = globalThis.indexedDB;
    globalThis.indexedDB = undefined;
    try {
      saveSets(srsDeck(), 'u1');
      const base = getSets('u1'), next = structuredClone(base);
      next[0].cards[0].srs = { stage: 4 };
      const pending = saveSetsAsync(next, 'u1', base);
      assert.equal(getSets('u1')[0].cards[0].srs.stage, 1);
      assert.ok(Array.from({ length: mockStorage.length }, (_, i) => mockStorage.key(i)).some(k => k.startsWith('quizfast_pending_sets_u1:')));
      await assert.rejects(pending, /lock/i);
      resetAdapterState();
      Object.defineProperty(navigator, 'locks', { configurable: true, value: locks });
      assert.equal((await getSetsAsync('u1'))[0].cards[0].srs.stage, 4);
    } finally {
      globalThis.indexedDB = factory;
      Object.defineProperty(navigator, 'locks', { configurable: true, value: locks });
    }
  });

  await suite.test('atomic adapter: overlapping scheduled edits settle and late bulk backup preserves newer SRS', async () => {
    await initStorageAdapter('u1');
    await saveSetsAsync(srsDeck(), 'u1', []);
    const base = await getSetsAsync('u1');
    const a = structuredClone(base), b = structuredClone(base);
    a[0].cards[0].srs = { stage: 5 };
    b[0].cards[1].definition = 'second edit';
    assert.deepEqual(await Promise.all([
      scheduleSaveSetsAsync(a, 5, 'u1', base),
      scheduleSaveSetsAsync(b, 5, 'u1', base),
    ]), [true, true]);
    const saved = getSets('u1');
    assert.equal(saved[0].cards[0].srs.stage, 5);
    assert.equal(saved[0].cards[1].definition, 'second edit');
    assert.equal(Array.from({ length: mockStorage.length }, (_, i) => mockStorage.key(i))
      .filter(key => key.startsWith('quizfast_pending_sets_')).length, 0);
  });

  await suite.test('atomic adapter: boot never replaces newer IDB content using higher LS revision', async () => {
    await putSetWithRev({ ...srsDeck()[0], title: 'new IDB' }, 'u1');
    saveSets(srsDeck(), 'u1');
    mockStorage.setItem('quizfast_data_rev_u1', '999');
    await initStorageAdapter('u1');
    assert.equal((await getSetsAsync('u1'))[0].title, 'new IDB');
  });

  await suite.test('SRS: LS-only promise completes with exact card durable and no pending backup', async () => {
    const sets = srsDeck();
    saveSets(sets, 'u1');
    const scheduled = scheduleSaveSetsAsync(sets, 60_000, 'u1', []);
    const pending = updateCardSRSAsync(sets, sets[0].id, 'c1', { stage: 4 }, 'u1');
    const immediate = JSON.parse(mockStorage.getItem('quizfast_sets_u_u1'));
    await Promise.all([scheduled, pending]);
    flushPendingSets();
    assert.equal(immediate[0].cards[0].srs.stage, 1);
    assert.deepEqual(getSets('u1')[0].cards[1], sets[0].cards[1]);
    assert.equal(getSets('u1')[0].cards[0].srs.stage, 4);
  });

  await suite.test('SRS: supersedes pending adapter and LS writes', async () => {
    await initStorageAdapter('u1');
    const sets = srsDeck();
    await putSetWithRev(sets[0], 'u1');
    await getSetsAsync('u1');
    await scheduleSaveSetsAsync(sets, 30, 'u1');
    await updateCardSRSAsync(sets, sets[0].id, 'c1', { stage: 4 }, 'u1');
    await new Promise(resolve => setTimeout(resolve, 80));
    flushPendingSets();
    assert.equal((await getSetById(sets[0].id, 'u1')).cards[0].srs.stage, 4);
    assert.equal(getSets('u1')[0].cards[0].srs.stage, 4);
  });

  await suite.test('SRS: pending owner A write preserves B and concurrent LS edits/new cards/newer answer', async () => {
    await initStorageAdapter('u1');
    const sets = srsDeck();
    await putSetWithRev(sets[0], 'u1');
    await getSetsAsync('u1');
    saveSets(sets, 'u1');
    saveSets([{ id: 'b', title: 'B', cards: [] }], 'u2');
    mockStorage.setItem('quizfast_user_v1', JSON.stringify({ id: 'u1' }));
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const previousLocks = globalThis.navigator.locks;
    Object.defineProperty(globalThis.navigator, 'locks', { configurable: true, value: {
      async request(name, callback) { await gate; return callback({ name }); },
    } });
    try {
      const pending = updateCardSRSAsync(sets, sets[0].id, 'c1', { stage: 4 });
      const immediate = JSON.parse(mockStorage.getItem('quizfast_sets_u_u1'));
      mockStorage.setItem('quizfast_user_v1', JSON.stringify({ id: 'u2' }));
      const fresh = structuredClone(sets);
      fresh[0].cards[0].srs = { stage: 7 };
      fresh[0].cards[1].definition = 'concurrent edit';
      fresh[0].cards.push({ id: 'c3', term: 'three', definition: 'new' });
      saveSets(fresh, 'u1');
      release();
      await pending;
      flushPendingSets();
      assert.equal(immediate[0].cards[0].srs.stage, 1, 'Only journal precedes first await');
      assert.equal(getSets('u1')[0].cards[0].srs.stage, 4);
      assert.deepEqual(getSets('u2'), [{ id: 'b', title: 'B', cards: [] }]);
      assert.equal((await getSetById(sets[0].id, 'u1')).cards[0].srs.stage, 4);
    } finally {
      release();
      Object.defineProperty(globalThis.navigator, 'locks', { configurable: true, value: previousLocks });
    }
  });

  await suite.test('SRS: rejects when neither store can save', async () => {
    const original = mockStorage.setItem;
    mockStorage.setItem = () => { throw new Error('storage denied'); };
    try {
      await assert.rejects(updateCardSRSAsync(srsDeck(), 'srs-durable', 'c1', { stage: 4 }, 'u1'), /persist|save/i);
    } finally {
      mockStorage.setItem = original;
      flushPendingSets();
    }
  });

  await suite.test('SRS: IDB failure retains synchronous durable LS success', async () => {
    await initStorageAdapter('u1');
    await saveSetsAsync(srsDeck(), 'u1', []);
    activeMockDb.transaction = () => { throw new Error('IDB unavailable'); };
    const result = await updateCardSRSAsync(srsDeck(), 'srs-durable', 'c1', { stage: 4 }, 'u1');
    assert.equal(result[0].cards[0].srs.stage, 4);
    assert.equal(getSets('u1')[0].cards[0].srs.stage, 4);
  });

  await suite.test('SRS: IDB success remains successful when LS backup fails', async () => {
    await initStorageAdapter('u1');
    await saveSetsAsync(srsDeck(), 'u1', []);
    const original = mockStorage.setItem;
    mockStorage.setItem = () => { throw new Error('storage denied'); };
    try {
      const result = await updateCardSRSAsync(srsDeck(), 'srs-durable', 'c1', { stage: 4 }, 'u1');
      assert.deepEqual(result[0], await getSetById('srs-durable', 'u1'));
      assert.equal(result[0]._rev, 2);
    } finally {
      mockStorage.setItem = original;
    }
  });

  // --------------------------------------------------------------------------
  // B30: getAppSettings normalizes voiceId & migrates legacy settings
  // --------------------------------------------------------------------------
  await suite.test('B30: getAppSettings preserves legacy US/UK voice selection and defaults to us-female', () => {
    // Legacy user who had en-GB-SoniaNeural forced by old defaults + af_bella (US) must stay us-female
    mockStorage.setItem(
      'quizlet_jenny_settings_v1',
      JSON.stringify({ speechVoice: 'en-GB-SoniaNeural', legacyVoice: 'af_bella' })
    );
    assert.equal(getAppSettings().voiceId, 'us-female', 'Legacy af_bella + en-GB-SoniaNeural must migrate to us-female');

    // Legacy user who explicitly chose bf_emma (UK) must stay uk-female
    mockStorage.setItem(
      'quizlet_jenny_settings_v1',
      JSON.stringify({ speechVoice: 'en-GB-SoniaNeural', legacyVoice: 'bf_emma' })
    );
    assert.equal(getAppSettings().voiceId, 'uk-female', 'Legacy bf_emma must migrate to uk-female');

    // Legacy user with only forced en-GB-SoniaNeural defaults to us-female (US-first)
    mockStorage.setItem(
      'quizlet_jenny_settings_v1',
      JSON.stringify({ speechVoice: 'en-GB-SoniaNeural' })
    );
    assert.equal(getAppSettings().voiceId, 'us-female', 'Legacy default speechVoice without UK voice must default to us-female');

    mockStorage.setItem(
      'quizlet_jenny_settings_v1',
      JSON.stringify({ voiceId: 'af_bella' })
    );
    assert.equal(getAppSettings().voiceId, 'us-female', 'Legacy af_bella should normalize to us-female');
  });

  await suite.test('guest deletion retains undeleted decks and persists the filtered library', () => {
    saveSets([{ id: 'removed', title: 'Removed', cards: [] }, { id: 'kept', title: 'Kept', cards: [] }], 'guest');
    addDeletedSetId('removed', 'guest');
    assert.deepEqual(getSets('guest').map(set => set.id), ['kept']);
    assert.deepEqual(JSON.parse(mockStorage.getItem('quizfast_sets_u_guest')).map(set => set.id), ['kept']);
  });

  // --------------------------------------------------------------------------
  // B35: Deep Checksum includes canonical study content
  // --------------------------------------------------------------------------
  await suite.test('B35: computeSetsChecksum includes canonical study content (term, definition, examples, SRS)', () => {
    const setA = [
      {
        id: 's1',
        title: 'Vocabulary',
        description: 'Set description',
        cards: [
          {
            id: 'c1',
            term: 'apple',
            definition: 'quả táo',
            examples: ['an apple a day'],
            srs: { stage: 2, interval: 4 },
          },
        ],
      },
    ];

    // Same counts, same id, same rev, but different definition
    const setB = [
      {
        id: 's1',
        title: 'Vocabulary',
        description: 'Set description',
        cards: [
          {
            id: 'c1',
            term: 'apple',
            definition: 'trái bom (khác nghĩa)',
            examples: ['an apple a day'],
            srs: { stage: 2, interval: 4 },
          },
        ],
      },
    ];

    const checksumA = computeSetsChecksum(setA, []);
    const checksumB = computeSetsChecksum(setB, []);

    assert.equal(checksumA.cardCount, checksumB.cardCount);
    assert.equal(checksumA.setCount, checksumB.setCount);
    assert.notEqual(checksumA.hash, checksumB.hash, 'Different definition must produce different hash');

    // Metadata like user_id and updatedAt must be excluded from hash
    const setWithMeta = [
      {
        ...setA[0],
        user_id: 'u123',
        updatedAt: 999999999,
      },
    ];
    const checksumMeta = computeSetsChecksum(setWithMeta, []);
    assert.equal(checksumA.hash, checksumMeta.hash, 'Storage metadata must not alter study content hash');
  });

  // --------------------------------------------------------------------------
  // B37: openDatabase blocked timeout and late onsuccess closure
  // --------------------------------------------------------------------------
  await suite.test('B37: openDatabase blocked event settles with bounded fallback and late onsuccess closes connection', async () => {
    let lateDbClosed = false;
    let lateOnSuccessCb = null;

    mockIDBFactory.open = () => {
      const req = {};
      setTimeout(() => {
        if (typeof req.onblocked === 'function') req.onblocked();
      }, 5);

      lateOnSuccessCb = () => {
        const fakeDb = {
          close() {
            lateDbClosed = true;
          },
        };
        req.result = fakeDb;
        if (typeof req.onsuccess === 'function') req.onsuccess();
      };
      return req;
    };

    const origSetTimeout = globalThis.setTimeout;
    const dbPromise = openDatabase();

    await new Promise((r) => origSetTimeout(r, 2100));

    const dbResult = await dbPromise;
    assert.equal(dbResult, null, 'Blocked openDatabase must resolve null on timeout fallback');

    // Trigger late onsuccess after timeout settled
    if (lateOnSuccessCb) {
      lateOnSuccessCb();
    }
    assert.equal(lateDbClosed, true, 'Late onsuccess after timeout must immediately close connection');
  });

  // --------------------------------------------------------------------------
  // B38: Guest partition preserves custom sets, SRS, and valid empty
  // --------------------------------------------------------------------------
  await suite.test('B38: Guest partition preserves custom sets and SRS; valid empty remains empty', () => {
    // 1. First time launch (truly absent data, raw === null) -> seeds DEFAULT_GUEST_SETS
    const initialGuestSets = getSets('guest');
    assert.equal(initialGuestSets.length, DEFAULT_GUEST_SETS.length);

    // 2. Guest adds a custom set and reviews cards
    const customGuestSet = {
      id: 'guest-custom-deck',
      title: 'My Custom Deck',
      cards: [{ id: 'gc1', term: 'custom', definition: 'tùy chỉnh', srs: { stage: 3 } }],
    };
    saveSets([...initialGuestSets, customGuestSet], 'guest');

    const loadedGuestSets = getSets('guest');
    const foundCustom = loadedGuestSets.find((s) => s.id === 'guest-custom-deck');
    assert.ok(foundCustom, 'Custom guest deck must NOT be filtered out');
    assert.equal(foundCustom.cards[0].srs.stage, 3, 'Custom guest card SRS must be preserved');

    // 3. Valid empty remains empty: if guest deletes all sets
    saveSets([], 'guest');
    const emptyGuestSets = getSets('guest');
    assert.deepEqual(emptyGuestSets, [], 'Valid empty guest sets must remain empty and not reseed');
  });

  // --------------------------------------------------------------------------
  // B47: saveSetsAsync cancels pending scheduled write of same owner
  // --------------------------------------------------------------------------
  await suite.test('B47: saveSetsAsync supersedes pending scheduleSaveSetsAsync for the same owner', async () => {
    await initStorageAdapter('u1');
    assert.equal(getActiveStorageSource(), 'indexedDB');

    const staleSets = [{ id: 'stale-1', title: 'Stale Scheduled', cards: [] }];
    const freshSets = [{ id: 'fresh-1', title: 'Fresh Immediate', cards: [] }];

    // Schedule save with 100ms delay
    await scheduleSaveSetsAsync(staleSets, 100, 'u1');

    // Immediately call saveSetsAsync with fresh data
    await saveSetsAsync(freshSets, 'u1');

    // Wait for the scheduled timer duration to elapse
    await new Promise((r) => setTimeout(r, 150));

    // IDB should contain freshSets, not the superseded staleSets!
    const resultSets = await getSetsAsync('u1');
    assert.equal(resultSets.length, 1);
    assert.equal(resultSets[0].id, 'fresh-1', 'Stale debounce must NOT overwrite fresh save');
  });

  // --------------------------------------------------------------------------
  // B51: Tombstone isolation & clearUserData
  // --------------------------------------------------------------------------
  await suite.test('B51: Deleted set tombstones are strictly owner-scoped and cleaned on clearUserData', () => {
    // User 1 deletes a set
    addDeletedSetId('deleted-set-u1', 'u1');
    assert.deepEqual(getDeletedSetIds('u1'), ['deleted-set-u1']);

    // User 2 or guest must NOT inherit User 1 tombstones!
    assert.deepEqual(getDeletedSetIds('u2'), []);
    assert.deepEqual(getDeletedSetIds('guest'), []);
    assert.equal(mockStorage.getItem('quizlet_deleted_set_ids_v1'), null, 'Must not write to global tombstones');

    // clearUserData cleans own tombstones
    clearUserData('u1');
    assert.deepEqual(getDeletedSetIds('u1'), [], 'clearUserData must clean own tombstones');
  });

  // --------------------------------------------------------------------------
  // B53: withStorageLock error handling (no rerun on callback exception)
  // --------------------------------------------------------------------------
  await suite.test('B53: withStorageLock does not rerun callback if callback itself throws inside Web Lock', async () => {
    let callCount = 0;

    // Mock navigator.locks
    const mockLocks = {
      async request(name, fn) {
        return await fn({ name });
      },
    };
    const savedLocks = globalThis.navigator?.locks;
    Object.defineProperty(globalThis.navigator, 'locks', {
      value: mockLocks,
      configurable: true,
      writable: true,
    });

    try {
      await assert.rejects(
        async () => {
          await withStorageLock('test_exception_lock', async () => {
            callCount++;
            throw new Error('Callback business logic failure');
          });
        },
        /Callback business logic failure/
      );

      assert.equal(callCount, 1, 'Callback must execute exactly ONCE and not be rerun by catch block');
    } finally {
      Object.defineProperty(globalThis.navigator, 'locks', {
        value: savedLocks,
        configurable: true,
        writable: true,
      });
    }
  });

  // --------------------------------------------------------------------------
  // B55: Quota recovery Level 2 checks per-user prefixes
  // --------------------------------------------------------------------------
  await suite.test('B55: safeSetItem Level 2 quota escalation prunes session progress for per-user keys', () => {
    mockStorage.setItem('quizfast_session_progress_v1', JSON.stringify({ activeCard: 5 }));

    // Simulate quota error on attempts when session progress is present
    const origSetItem = mockStorage.setItem.bind(mockStorage);
    mockStorage.setItem = (key, val) => {
      if (key === 'quizfast_sets_u_u1' && mockStorage.getItem('quizfast_session_progress_v1') !== null) {
        const err = new Error('Quota exceeded');
        err.name = 'QuotaExceededError';
        err.code = 22;
        throw err;
      }
      return origSetItem(key, val);
    };

    const saved = safeSetItem('quizfast_sets_u_u1', [{ id: 'set-u1', title: 'U1 Data' }]);
    assert.equal(saved, true, 'Save must succeed for partitioned key');
    assert.equal(mockStorage.getItem('quizfast_session_progress_v1'), null, 'Session progress must be purged');
  });

  // --------------------------------------------------------------------------
  // B56: Revision data is strictly owner-specific
  // --------------------------------------------------------------------------
  await suite.test('B56: Revision tracking is strictly owner-specific and never touches global revision', async () => {
    // User A saves sets
    await saveSetsAsync([{ id: 'set-a', title: 'A' }], 'user_a');
    const revA = mockStorage.getItem('quizfast_data_rev_user_a');
    assert.ok(revA);
    assert.equal(mockStorage.getItem('quizfast_data_rev'), null, 'Global rev must NOT be written');

    // Guest saves sets
    await saveSetsAsync([{ id: 'set-g', title: 'G' }], 'guest');
    const revGuest = mockStorage.getItem('quizfast_data_rev_guest');
    assert.ok(revGuest);
    assert.equal(mockStorage.getItem('quizfast_data_rev'), null, 'Global rev must NOT be written');
  });

  await suite.test('Compact delta fallback replays multi-set sequential edits cleanly when IDB recovers alongside concurrent edits', async () => {
    const initial = [
      {
        id: 'set-1',
        title: 'Set 1',
        cards: [
          { id: 'c1', term: 't1', definition: 'd1', srs: { level: 0 } },
          { id: 'c3', term: 't3', definition: 'd3', srs: { level: 0 } },
          { id: 'c4', term: 't4', definition: 'd4', srs: { level: 0 } },
        ],
      },
      {
        id: 'set-2',
        title: 'Set 2',
        cards: [{ id: 'c2', term: 't2', definition: 'd2', srs: { level: 0 } }],
      },
      {
        id: 'set-3',
        title: 'Set 3',
        cards: [{ id: 'c5', term: 't5', definition: 'd5', srs: { level: 0 } }],
      },
    ];

    await initStorageAdapter('u1');
    await saveSetsAsync(initial, 'u1', []);
    assert.equal(getPendingSetJournals('u1').length, 0);

    // Go offline (simulate IDB failure)
    const originalTx = activeMockDb.transaction.bind(activeMockDb);
    activeMockDb.transaction = () => { throw new Error('IDB temporarily unavailable'); };

    const s0 = await getSetsAsync('u1');
    await updateCardSRSAsync(s0, 'set-1', 'c1', { level: 1 }, 'u1');
    const s1 = await getSetsAsync('u1');
    await updateCardSRSAsync(s1, 'set-2', 'c2', { level: 2 }, 'u1');
    const s2 = await getSetsAsync('u1');
    await updateCardSRSAsync(s2, 'set-1', 'c3', { level: 3 }, 'u1');

    // Verify journal is compacted at the set level to only set-1 and set-2 (preserving full cards)
    const fallbackJournals = getPendingSetJournals('u1');
    assert.equal(fallbackJournals.length, 1);
    assert.deepEqual(fallbackJournals[0].operation.baseSets.map((s) => s.id).sort(), ['set-1', 'set-2']);
    assert.deepEqual(fallbackJournals[0].operation.nextSets.map((s) => s.id).sort(), ['set-1', 'set-2']);
    assert.deepEqual(
      fallbackJournals[0].operation.baseSets.find((s) => s.id === 'set-1').cards.map((c) => c.id),
      ['c1', 'c3', 'c4'],
    );

    // Restore IDB and apply concurrent edits from another tab on Set 3 and Set 1 c4
    activeMockDb.transaction = originalTx;
    const set1Idb = await getSetById('set-1', 'u1');
    const set3Idb = await getSetById('set-3', 'u1');
    await putSetWithRev({
      ...set1Idb,
      cards: set1Idb.cards.map((c) => (c.id === 'c4' ? { ...c, definition: 'idb-concurrent-c4' } : c)),
    }, 'u1');
    await putSetWithRev({ ...set3Idb, title: 'IDB Concurrent Set 3' }, 'u1');

    // Re-init adapter (or getSetsAsync after reload) triggers replayPending
    resetAdapterState();
    await initStorageAdapter('u1');
    const recovered = await getSetsAsync('u1');
    assert.equal(getPendingSetJournals('u1').length, 0, 'All fallback journals must be cleared after IDB replay');

    const r1 = recovered.find((s) => s.id === 'set-1');
    const r2 = recovered.find((s) => s.id === 'set-2');
    const r3 = recovered.find((s) => s.id === 'set-3');
    assert.equal(r1.cards.find((c) => c.id === 'c1').srs.level, 1);
    assert.equal(r1.cards.find((c) => c.id === 'c3').srs.level, 3);
    assert.equal(r1.cards.find((c) => c.id === 'c4').definition, 'idb-concurrent-c4');
    assert.equal(r2.cards.find((c) => c.id === 'c2').srs.level, 2);
    assert.equal(r3.title, 'IDB Concurrent Set 3');
  });
});
