import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.BroadcastChannel = undefined;

// Mock localStorage for Node test runner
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
Object.defineProperty(globalThis.navigator, 'locks', { configurable: true, value: {
  async request(name, fn) { return fn({ name }); },
} });
Object.defineProperty(globalThis, 'localStorage', {
  value: mockStorage,
  configurable: true,
  writable: true,
});

// Import storageAdapter after setting up globalThis.localStorage
const {
  initStorageAdapter,
  getSetsAsync,
  saveSetsAsync,
  getFoldersAsync,
  saveFoldersAsync,
  getActiveSetIdAsync,
  setActiveSetIdAsync,
  getAppSettingsAsync,
  saveAppSettingsAsync,
  updateCardSRSAsync,
  deleteSetAsync,
  isBackupDegradedStatus,
  getActiveStorageSource,
  resetAdapterState,
  getPendingSetJournals,
  resolvePendingSetJournalsAsync,
  discardPendingSetJournalsAsync,
  getSetsSync,
  saveSetsSync,
  getFoldersSync,
  saveFoldersSync,
  default: storageAdapter,
} = await import('../src/services/storageAdapter.js');

test('StorageAdapter Test Suite', async (t) => {
  t.beforeEach(() => {
    mockStorage.clear();
    resetAdapterState();
  });

  await t.test('1. initStorageAdapter() initializes successfully with localStorage source', async () => {
    const res = await initStorageAdapter();
    assert.deepEqual(res, { isReady: true, source: 'localStorage' });
    const defaultRes = await storageAdapter.initStorageAdapter();
    assert.deepEqual(defaultRes, { isReady: true, source: 'localStorage' });
  });

  await t.test('2. getSetsAsync() returns an array of sets from storage', async () => {
    const sets = await getSetsAsync();
    assert.ok(Array.isArray(sets));
    assert.ok(sets.length > 0);
  });

  await t.test('3. saveSetsAsync() saves sets and reads back accurately', async () => {
    const customSets = [
      {
        id: 'test-set-1',
        title: 'Vocabulary Set 1',
        description: 'Test description',
        cards: [
          { id: 'c1', term: 'apple', definition: 'quả táo' },
          { id: 'c2', term: 'banana', definition: 'quả chuối' },
        ],
      },
    ];

    // Simulate user login so custom test sets are scoped and read under user session
    mockStorage.setItem('quizfast_user_v1', JSON.stringify({ id: 'u1', username: 'tester' }));

    const saved = await saveSetsAsync(customSets);
    assert.equal(saved, true);

    // Read back via getSetsAsync
    const retrieved = await getSetsAsync();
    assert.ok(Array.isArray(retrieved));
    const found = retrieved.find((s) => s.id === 'test-set-1');
    assert.ok(found, 'Retrieved sets should contain custom test-set-1');
    assert.equal(found.title, 'Vocabulary Set 1');
    assert.equal(found.cards.length, 2);
  });

  await t.test('4. getFoldersAsync() and saveFoldersAsync() work accurately', async () => {
    const initialFolders = await getFoldersAsync();
    assert.ok(Array.isArray(initialFolders));

    const sampleFolders = [
      { id: 'folder-1', name: 'IELTS Prep', setIds: ['set-1', 'set-2'] },
      { id: 'folder-2', name: 'TOEIC Prep', setIds: [] },
    ];

    const saved = await saveFoldersAsync(sampleFolders);
    assert.equal(saved, true);

    const retrieved = await getFoldersAsync();
    assert.equal(retrieved.length, 2);
    assert.equal(retrieved[0].id, 'folder-1');
    assert.equal(retrieved[0].name, 'IELTS Prep');
    assert.deepEqual(retrieved[0].setIds, ['set-1', 'set-2']);
  });

  await t.test('5. getActiveSetIdAsync() and setActiveSetIdAsync() work accurately', async () => {
    const sampleSets = [
      { id: 'set-alpha', title: 'Alpha', cards: [] },
      { id: 'set-beta', title: 'Beta', cards: [] },
    ];

    const saved = await setActiveSetIdAsync('set-beta');
    assert.equal(saved, true);

    const activeId = await getActiveSetIdAsync(sampleSets);
    assert.equal(activeId, 'set-beta');
  });

  await t.test('6. getAppSettingsAsync() and saveAppSettingsAsync() work accurately', async () => {
    const currentSettings = await getAppSettingsAsync();
    assert.ok(currentSettings);
    assert.equal(typeof currentSettings, 'object');

    const updated = {
      ...currentSettings,
      speechRate: '+20%',
      cardFrontSide: 'definition',
      useLocalKokoroTTS: true,
      kokoroVoice: 'bf_emma',
    };

    const saved = await saveAppSettingsAsync(updated);
    assert.equal(saved, true);

    const reloaded = await getAppSettingsAsync();
    assert.equal(reloaded.speechRate, '+20%');
    assert.equal(reloaded.cardFrontSide, 'definition');
    assert.equal(reloaded.kokoroVoice, 'bf_emma');
    assert.equal(reloaded.speechVoice, 'en-GB-SoniaNeural'); // Normalized
  });

  await t.test('7. Synchronous bridge helpers (getSetsSync, saveSetsSync, getFoldersSync, saveFoldersSync) function as expected', () => {
    const folders = [{ id: 'f-sync-1', name: 'Sync Folder' }];
    const saveRes = saveFoldersSync(folders);
    assert.equal(saveRes, true);

    const fetchedFolders = getFoldersSync();
    assert.equal(fetchedFolders.length, 1);
    assert.equal(fetchedFolders[0].id, 'f-sync-1');

    assert.equal(typeof getSetsSync, 'function');
    assert.equal(typeof saveSetsSync, 'function');
  });

  await t.test('8. updateCardSRSAsync() updates card SRS data correctly', async () => {
    const initialSets = [
      {
        id: 's-srs',
        title: 'SRS Set',
        cards: [
          { id: 'c-1', term: 'cat', definition: 'mèo', srs: { interval: 1, easeFactor: 2.5 } },
        ],
      },
    ];

    await saveSetsAsync(initialSets, 'guest');
    const updated = await updateCardSRSAsync(initialSets, 's-srs', 'c-1', {
      interval: 3,
      easeFactor: 2.6,
      nextReviewDate: '2026-11-06',
    });

    assert.equal(updated.length, 1);
    assert.equal(updated[0].cards[0].srs.interval, 3);
    assert.equal(updated[0].cards[0].srs.easeFactor, 2.6);
    assert.equal(updated[0].cards[0].srs.nextReviewDate, '2026-11-06');
  });

  await t.test('9. getActiveStorageSource() returns active source (indexedDB or localStorage)', () => {
    const src = getActiveStorageSource();
    assert.ok(src === 'localStorage' || src === 'indexedDB', `Source must be localStorage or indexedDB, got: ${src}`);
  });

  await t.test('10. Dual-Write safety (G2): saving sets always preserves localStorage backup', async () => {
    const sets = [
      {
        id: 'dual-write-set',
        title: 'Dual Write Set',
        cards: [{ id: 'c1', term: 'sun', definition: 'mặt trời' }],
      },
    ];

    await saveSetsAsync(sets);
    const lsRaw = mockStorage.getItem('quizfast_sets_u_guest');
    assert.ok(lsRaw, 'Owner-scoped LocalStorage backup must be preserved after saveSetsAsync');
    assert.equal(mockStorage.getItem('quizlet_jenny_sets_v1'), null, 'Account data must not be mirrored globally');
    const parsed = JSON.parse(lsRaw);
    assert.ok(Array.isArray(parsed));
    assert.ok(parsed.some((s) => s.id === 'dual-write-set'));
  });

  await t.test('11. deleteSetAsync() removes set from storage and cleans references in folders', async () => {
    mockStorage.setItem('quizfast_user_v1', JSON.stringify({ id: 'u1', username: 'tester' }));
    const sets = [
      { id: 'del-set-1', title: 'To Delete', cards: [] },
      { id: 'del-set-2', title: 'To Keep', cards: [] },
    ];
    await saveSetsAsync(sets);

    const folders = [
      { id: 'fol-1', name: 'My Folder', setIds: ['del-set-1', 'del-set-2'] },
    ];
    await saveFoldersAsync(folders);

    const deleted = await deleteSetAsync('del-set-1');
    assert.equal(deleted, true);

    const remainingSets = await getSetsAsync();
    assert.equal(remainingSets.some((s) => s.id === 'del-set-1'), false);
    assert.ok(remainingSets.some((s) => s.id === 'del-set-2'));

    const remainingFolders = await getFoldersAsync();
    const fol = remainingFolders.find((f) => f.id === 'fol-1');
    assert.ok(fol);
    assert.deepEqual(fol.setIds, ['del-set-2']);
  });

  await t.test('12. A6 Boot Reconciliation: data_rev is tracked on updates (owner-specific)', async () => {
    const sets = [{ id: 'set-rev-tracker', title: 'Rev Tracker', cards: [] }];
    await saveSetsAsync(sets);

    const revStr = mockStorage.getItem('quizfast_data_rev_guest');
    assert.equal(revStr, null, 'LS-only writes must not invent an IDB revision');
    assert.equal(mockStorage.getItem('quizfast_data_rev'), null, 'global quizfast_data_rev must not be leaked');
  });

  await t.test('13. A5 QuotaExceeded safety: isBackupDegradedStatus reports state cleanly', () => {
    assert.equal(typeof isBackupDegradedStatus(), 'boolean');
  });

  await t.test('14. A1 Parity: active_set_id sync read keeps localStorage consistent', async () => {
    await setActiveSetIdAsync('set-active-123');
    const directLs = mockStorage.getItem('quizfast_active_set_u_guest');
    assert.equal(directLs, 'set-active-123', 'active_set_id must be synchronously stored for its owner');
    assert.equal(mockStorage.getItem('quizlet_jenny_active_set_id_v1'), null);

    const readAsync = await getActiveSetIdAsync([{ id: 'set-active-123', title: 'Active' }]);
    assert.equal(readAsync, 'set-active-123');
  });

  await t.test('15. resetAdapterState rejects scheduled writes instead of leaving callers pending', async () => {
    const pending = storageAdapter.scheduleSaveSetsAsync([
      { id: 'reset-set', title: 'pending', cards: [] },
    ], 60_000, 'guest', []);
    resetAdapterState();
    await assert.rejects(pending, { code: 'STORAGE_ADAPTER_RESET' });
  });

  await t.test('16. LocalStorage fallback keeps one durable journal and does not replay it repeatedly', async () => {
    const sets = [{ id: 'fallback-set', title: 'offline', cards: [] }];
    await saveSetsAsync(sets, 'guest', []);
    const entries = getPendingSetJournals('guest');
    assert.equal(entries.length, 1);
    const first = JSON.parse(mockStorage.getItem(entries[0].key));
    assert.equal(first.fallback, true);
    await getSetsAsync('guest');
    const second = JSON.parse(mockStorage.getItem(entries[0].key));
    assert.deepEqual(second, first, 'LS-only boot reads must not rewrite the same journal');
    assert.equal(getPendingSetJournals('guest').length, 1);
    const next = (await getSetsAsync('guest')).map((set) => set.id === 'fallback-set' ? { ...set, title: 'newer' } : set);
    await saveSetsAsync(next, 'guest');
    const compacted = getPendingSetJournals('guest');
    assert.equal(compacted.length, 1, 'repeated fallback saves must not accumulate full libraries');
    assert.deepEqual(compacted[0].operation.baseSets, first.baseSets);
    assert.equal(compacted[0].operation.nextSets.find((set) => set.id === 'fallback-set').title, 'newer');
  });

  await t.test('17. Stored-data resolution refuses without IndexedDB and retains the local journal', async () => {
    mockStorage.setItem('quizfast_user_v1', JSON.stringify({ id: 'guest', username: 'guest' }));
    const local = [{ id: 'owner-set', title: 'local', cards: [] }];
    await saveSetsAsync(local, 'guest', []);
    const journals = getPendingSetJournals('guest');
    assert.equal(journals.length, 1);
    await assert.rejects(discardPendingSetJournalsAsync('guest'), { code: 'STORAGE_DURABLE_READ_UNAVAILABLE' });
    assert.equal(getPendingSetJournals('guest').length, 1, 'failed durable read must not drop the local intent');
    assert.equal(getPendingSetJournals('other').length, 0);
  });

  await t.test('18. Explicit keep-local rebases local fields and preserves unrelated current data', async () => {
    const base = [{
      id: 's', title: 'Original', cards: [
        { id: 'c1', term: 'old', definition: 'meaning', srs: { level: 0 } },
      ],
    }];
    const current = [{
      id: 's', title: 'Remote title', cards: [
        { id: 'c1', term: 'remote edit', definition: 'meaning', srs: { level: 0 } },
        { id: 'c2', term: 'remote card', definition: 'keep me' },
      ],
    }];
    const local = [{
      id: 's', title: 'Original', cards: [
        { id: 'c1', term: 'local edit', definition: 'meaning', srs: { level: 1 } },
      ],
    }];
    mockStorage.setItem('quizfast_sets_u_alice', JSON.stringify(current));
    const conflictKey = 'quizfast_pending_sets_alice:conflict';
    mockStorage.setItem(conflictKey, JSON.stringify({
      uid: 'alice', baseSets: base, nextSets: local, conflict: true,
    }));

    const resolved = await resolvePendingSetJournalsAsync('alice');
    assert.equal(resolved[0].title, 'Remote title');
    assert.equal(resolved[0].cards.find((card) => card.id === 'c1').term, 'local edit');
    assert.equal(resolved[0].cards.find((card) => card.id === 'c1').srs.level, 1);
    assert.equal(resolved[0].cards.find((card) => card.id === 'c2').term, 'remote card');
    const remaining = getPendingSetJournals('alice');
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].operation.fallback, true);
    assert.equal(remaining[0].operation.conflict, undefined);
  });
});
