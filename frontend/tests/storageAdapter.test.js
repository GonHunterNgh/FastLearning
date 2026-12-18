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

  await t.test('19. Compact delta journal omits unchanged sets and retains full cards of modified set in LS fallback mode', async () => {
    const library = Array.from({ length: 20 }, (_, i) => ({
      id: `set-${i + 1}`,
      title: `Deck ${i + 1}`,
      cards: [
        { id: `c-${i + 1}-1`, term: `term ${i + 1}-1`, definition: `def ${i + 1}-1`, srs: { level: 0 } },
        { id: `c-${i + 1}-2`, term: `term ${i + 1}-2`, definition: `def ${i + 1}-2`, srs: { level: 0 } },
        { id: `c-${i + 1}-3`, term: `term ${i + 1}-3`, definition: `def ${i + 1}-3`, srs: { level: 0 } },
      ],
    }));

    // Seed initial library cleanly, then clear journals to simulate baseline synced state
    mockStorage.setItem('quizfast_sets_u_u_delta', JSON.stringify(library));
    await getSetsAsync('u_delta');

    // Edit 1 card in 1 set via updateCardSRSAsync in LS fallback mode
    await updateCardSRSAsync(library, 'set-7', 'c-7-2', { level: 3 }, 'u_delta');
    const journals = getPendingSetJournals('u_delta');
    assert.equal(journals.length, 1);
    const { baseSets, nextSets } = journals[0].operation;
    assert.deepEqual(baseSets.map((s) => s.id), ['set-7']);
    assert.deepEqual(nextSets.map((s) => s.id), ['set-7']);
    assert.deepEqual(baseSets[0].cards.map((c) => c.id), ['c-7-1', 'c-7-2', 'c-7-3']);
    assert.deepEqual(nextSets[0].cards.map((c) => c.id), ['c-7-1', 'c-7-2', 'c-7-3']);
    assert.equal(baseSets[0].cards.find((c) => c.id === 'c-7-2').srs.level, 0);
    assert.equal(nextSets[0].cards.find((c) => c.id === 'c-7-2').srs.level, 3);

    // Coalescing scheduleSaveSetsAsync also keeps journal delta at set level
    const renamed = library.map((s) => (s.id === 'set-12' ? { ...s, title: 'Renamed 12' } : s));
    const schedPromise = storageAdapter.scheduleSaveSetsAsync(renamed, 5, 'u_delta', library);
    const preFlushJournals = getPendingSetJournals('u_delta');
    const schedOp = preFlushJournals.find((e) => e.operation.fallback !== true)?.operation;
    assert.ok(schedOp, 'Scheduled operation journal must exist before timer fires');
    assert.deepEqual(schedOp.baseSets.map((s) => s.id), ['set-12']);
    assert.deepEqual(schedOp.nextSets.map((s) => s.id), ['set-12']);
    assert.deepEqual(schedOp.baseSets[0].cards.map((c) => c.id), ['c-12-1', 'c-12-2', 'c-12-3']);
    assert.deepEqual(schedOp.nextSets[0].cards.map((c) => c.id), ['c-12-1', 'c-12-2', 'c-12-3']);
    await schedPromise;
  });

  await t.test('20. Sequential LS fallback edits compose set deltas without pulling in untouched sets', async () => {
    const baseLibrary = [
      {
        id: 'set-1',
        title: 'Set One',
        cards: [
          { id: 'c1', term: 'one', definition: '1', srs: { level: 0 } },
          { id: 'c3', term: 'three', definition: '3', srs: { level: 0 } },
          { id: 'c4', term: 'four', definition: '4', srs: { level: 0 } },
        ],
      },
      {
        id: 'set-2',
        title: 'Set Two',
        cards: [{ id: 'c2', term: 'two', definition: '2', srs: { level: 0 } }],
      },
      {
        id: 'set-3',
        title: 'Set Three',
        cards: [{ id: 'c5', term: 'five', definition: '5', srs: { level: 0 } }],
      },
    ];

    mockStorage.setItem('quizfast_sets_u_seq', JSON.stringify(baseLibrary));
    const s0 = await getSetsAsync('seq');

    // Edit 1: Set 1 c1
    await updateCardSRSAsync(s0, 'set-1', 'c1', { level: 1 }, 'seq');
    // Edit 2: Set 2 c2
    const s1 = await getSetsAsync('seq');
    await updateCardSRSAsync(s1, 'set-2', 'c2', { level: 2 }, 'seq');
    // Edit 3: Set 1 c3
    const s2 = await getSetsAsync('seq');
    await updateCardSRSAsync(s2, 'set-1', 'c3', { level: 4 }, 'seq');
    // Edit 4: Set 1 c1 again
    const s3 = await getSetsAsync('seq');
    await updateCardSRSAsync(s3, 'set-1', 'c1', { level: 5 }, 'seq');

    const journals = getPendingSetJournals('seq');
    assert.equal(journals.length, 1);
    const { baseSets, nextSets } = journals[0].operation;
    assert.deepEqual(baseSets.map((s) => s.id).sort(), ['set-1', 'set-2']);
    assert.deepEqual(nextSets.map((s) => s.id).sort(), ['set-1', 'set-2']);

    const b1 = baseSets.find((s) => s.id === 'set-1');
    const n1 = nextSets.find((s) => s.id === 'set-1');
    assert.deepEqual(b1.cards.map((c) => c.id), ['c1', 'c3', 'c4']);
    assert.deepEqual(n1.cards.map((c) => c.id), ['c1', 'c3', 'c4']);
    assert.equal(b1.cards.find((c) => c.id === 'c1').srs.level, 0);
    assert.equal(n1.cards.find((c) => c.id === 'c1').srs.level, 5);
    assert.equal(n1.cards.find((c) => c.id === 'c3').srs.level, 4);

    // Simulate concurrent edit on Set 3 & Set 1 c4 in durable snapshot before resolve
    const concurrent = structuredClone(baseLibrary);
    concurrent[0].cards.find((c) => c.id === 'c4').definition = 'concurrent-c4';
    concurrent[2].title = 'Concurrent Set Three';
    mockStorage.setItem('quizfast_sets_u_seq', JSON.stringify(concurrent));

    const rebased = await resolvePendingSetJournalsAsync('seq');
    const r1 = rebased.find((s) => s.id === 'set-1');
    const r2 = rebased.find((s) => s.id === 'set-2');
    const r3 = rebased.find((s) => s.id === 'set-3');
    assert.equal(r1.cards.find((c) => c.id === 'c1').srs.level, 5);
    assert.equal(r1.cards.find((c) => c.id === 'c3').srs.level, 4);
    assert.equal(r1.cards.find((c) => c.id === 'c4').definition, 'concurrent-c4');
    assert.equal(r2.cards.find((c) => c.id === 'c2').srs.level, 2);
    assert.equal(r3.title, 'Concurrent Set Three');
  });

  await t.test('21. Delta journal preserves full set on add/delete and composes add->edit and edit->delete accurately', async () => {
    const initial = [
      {
        id: 'set-a',
        title: 'Set A',
        cards: [
          { id: 'a1', term: 'a1', definition: 'da1', srs: { level: 0 } },
          { id: 'a2', term: 'a2', definition: 'da2', srs: { level: 0 } },
        ],
      },
      {
        id: 'set-keep',
        title: 'Set Keep',
        cards: [{ id: 'k1', term: 'k1', definition: 'dk1' }],
      },
    ];
    mockStorage.setItem('quizfast_sets_u_edge', JSON.stringify(initial));
    await getSetsAsync('edge');

    // 1. Add set-new with 2 cards, then modify only card n1 -> fallback must keep ALL cards of set-new!
    const withNew = [
      ...initial,
      {
        id: 'set-new',
        title: 'New Set',
        cards: [
          { id: 'n1', term: 'n1', definition: 'dn1', srs: { level: 0 } },
          { id: 'n2', term: 'n2', definition: 'dn2', srs: { level: 0 } },
        ],
      },
    ];
    await saveSetsAsync(withNew, 'edge', initial);
    await updateCardSRSAsync(withNew, 'set-new', 'n1', { level: 2 }, 'edge');

    // 2. Edit card a1 of set-a, then delete set-a -> fallback baseSets must retain full pre-edit set-a (both a1 level 0 & a2)!
    const currentAfterNew = await getSetsAsync('edge');
    await updateCardSRSAsync(currentAfterNew, 'set-a', 'a1', { level: 3 }, 'edge');
    await deleteSetAsync('set-a', 'edge');

    const journals = getPendingSetJournals('edge');
    assert.equal(journals.length, 1);
    const { baseSets, nextSets } = journals[0].operation;

    // set-keep must remain completely absent from the delta
    assert.equal(baseSets.some((s) => s.id === 'set-keep'), false);
    assert.equal(nextSets.some((s) => s.id === 'set-keep'), false);

    // set-a: deleted after edit -> absent from nextSets, FULL original set-a in baseSets (a1 level 0 + a2)
    assert.equal(nextSets.some((s) => s.id === 'set-a'), false);
    const baseSetA = baseSets.find((s) => s.id === 'set-a');
    assert.ok(baseSetA);
    assert.equal(baseSetA.cards.length, 2);
    assert.equal(baseSetA.cards.find((c) => c.id === 'a1').srs.level, 0);
    assert.equal(baseSetA.cards.find((c) => c.id === 'a2').term, 'a2');

    // set-new: added then edited -> absent from baseSets, FULL set-new in nextSets (n1 level 2 + n2)
    assert.equal(baseSets.some((s) => s.id === 'set-new'), false);
    const nextSetNew = nextSets.find((s) => s.id === 'set-new');
    assert.ok(nextSetNew);
    assert.equal(nextSetNew.cards.length, 2);
    assert.equal(nextSetNew.cards.find((c) => c.id === 'n1').srs.level, 2);
    assert.equal(nextSetNew.cards.find((c) => c.id === 'n2').term, 'n2');
  });

  await t.test('22. resolvePendingSetJournalsAsync restores all cards when editing/renaming a set concurrently deleted (!now)', async () => {
    const threeCardSet = {
      id: 'set-3c',
      title: 'Original Title',
      cards: [
        { id: 'c1', term: 'one', definition: '1', srs: { level: 0 } },
        { id: 'c2', term: 'two', definition: '2', srs: { level: 0 } },
        { id: 'c3', term: 'three', definition: '3', srs: { level: 0 } },
      ],
    };

    // Case 1: Edit 1 card offline while durable snapshot deleted the set
    mockStorage.setItem('quizfast_sets_u_res1', JSON.stringify([threeCardSet]));
    const s0 = await getSetsAsync('res1');
    await updateCardSRSAsync(s0, 'set-3c', 'c1', { level: 4 }, 'res1');
    mockStorage.setItem('quizfast_sets_u_res1', JSON.stringify([]));
    const restoredCardEdit = await resolvePendingSetJournalsAsync('res1');
    assert.equal(restoredCardEdit.length, 1);
    assert.deepEqual(restoredCardEdit[0].cards.map((c) => c.id), ['c1', 'c2', 'c3']);
    assert.equal(restoredCardEdit[0].cards.find((c) => c.id === 'c1').srs.level, 4);

    // Case 2: Rename set offline while durable snapshot deleted the set
    mockStorage.setItem('quizfast_sets_u_res2', JSON.stringify([threeCardSet]));
    const r0 = await getSetsAsync('res2');
    await saveSetsAsync([{ ...r0[0], title: 'Renamed Offline' }], 'res2', r0);
    mockStorage.setItem('quizfast_sets_u_res2', JSON.stringify([]));
    const restoredRename = await resolvePendingSetJournalsAsync('res2');
    assert.equal(restoredRename.length, 1);
    assert.equal(restoredRename[0].title, 'Renamed Offline');
    assert.deepEqual(restoredRename[0].cards.map((c) => c.id), ['c1', 'c2', 'c3']);
  });

  await t.test('23. Sequential delete non-last card then delete set resolves without false STORAGE_CONFLICT', async () => {
    const setDel = {
      id: 'set-del',
      title: 'To Delete',
      cards: [
        { id: 'c1', term: 'one', definition: '1' },
        { id: 'c2', term: 'two', definition: '2' },
        { id: 'c3', term: 'three', definition: '3' },
      ],
    };
    const setConflict = {
      id: 'set-conflict',
      title: 'Conflict Host',
      cards: [{ id: 'k1', term: 'orig', definition: 'orig', srs: { level: 0 } }],
    };
    const initial = [setDel, setConflict];
    mockStorage.setItem('quizfast_sets_u_delseq', JSON.stringify(initial));
    const s0 = await getSetsAsync('delseq');

    // Step 1: Delete non-last card c2 from set-del
    const withoutC2 = s0.map((s) => (
      s.id === 'set-del' ? { ...s, cards: s.cards.filter((c) => c.id !== 'c2') } : s
    ));
    await saveSetsAsync(withoutC2, 'delseq', s0);

    // Step 2: Delete set-del
    await deleteSetAsync('set-del', 'delseq');

    // Step 3: Add an unrelated conflict journal on set-conflict and update durable snapshot
    const durable = [
      structuredClone(setDel),
      { ...setConflict, title: 'Remote Title', cards: [{ id: 'k1', term: 'remote', definition: 'orig', srs: { level: 0 } }] },
    ];
    mockStorage.setItem('quizfast_sets_u_delseq', JSON.stringify(durable));
    mockStorage.setItem('quizfast_pending_sets_delseq:conflict-other', JSON.stringify({
      uid: 'delseq',
      baseSets: [structuredClone(setConflict)],
      nextSets: [{ ...setConflict, cards: [{ id: 'k1', term: 'local', definition: 'orig', srs: { level: 1 } }] }],
      conflict: true,
    }));

    const resolved = await resolvePendingSetJournalsAsync('delseq');
    assert.equal(resolved.some((s) => s.id === 'set-del'), false, 'set-del must stay deleted without false STORAGE_CONFLICT');
    const resolvedConflict = resolved.find((s) => s.id === 'set-conflict');
    assert.ok(resolvedConflict);
    assert.equal(resolvedConflict.title, 'Remote Title');
    assert.equal(resolvedConflict.cards[0].term, 'local');
    assert.equal(resolvedConflict.cards[0].srs.level, 1);
  });

  await t.test('24. saveSetsAsync preserves scheduled.key on STORAGE_CONFLICT and composes baseSets when building on uncommitted scheduled write', async () => {
    const s0 = [{ id: 'set-c', title: 'V0', cards: [{ id: 'c1', term: 'a', definition: '1' }] }];
    mockStorage.setItem('quizfast_sets_u_u_sched', JSON.stringify(s0));
    await getSetsAsync('u_sched');

    // Schedule S0 -> S1 (not flushed yet)
    const s1 = [{ id: 'set-c', title: 'V1', cards: [{ id: 'c1', term: 'a', definition: '1' }] }];
    const pSched = storageAdapter.scheduleSaveSetsAsync(s1, 60_000, 'u_sched', s0);
    const beforeJournals = getPendingSetJournals('u_sched');
    assert.equal(beforeJournals.length, 1);
    const scheduledKey = beforeJournals[0].key;

    // Simulate concurrent modification in storage that conflicts with explicit stale baseSets
    const remote = [{ id: 'set-c', title: 'Remote Conflict', cards: [{ id: 'c1', term: 'a', definition: '1' }] }];
    mockStorage.setItem('quizfast_sets_u_u_sched', JSON.stringify(remote));
    const s2 = [{ id: 'set-c', title: 'V2', cards: [{ id: 'c1', term: 'a', definition: '1' }] }];

    await assert.rejects(
      saveSetsAsync(s2, 'u_sched', s0),
      { code: 'STORAGE_CONFLICT' }
    );
    await assert.rejects(pSched, { code: 'STORAGE_CONFLICT' });
    assert.ok(
      mockStorage.getItem(scheduledKey) !== null,
      'scheduled.key must NOT be deleted before persistOperation commits (prevents data loss on STORAGE_CONFLICT)'
    );

    // Clean state: schedule S0 -> S1, then saveSetsAsync(S2, uid, S1) composes cleanly against S0!
    mockStorage.clear();
    resetAdapterState();
    mockStorage.setItem('quizfast_sets_u_u_comp', JSON.stringify(s0));
    await getSetsAsync('u_comp');
    const pSched2 = storageAdapter.scheduleSaveSetsAsync(s1, 60_000, 'u_comp', s0);
    await saveSetsAsync(s2, 'u_comp', s1);
    await pSched2;
    const finalSets = await getSetsAsync('u_comp');
    assert.equal(finalSets[0].title, 'V2');
  });

  await t.test('25. createJournal falls back safely when crypto.randomUUID is unavailable (non-HTTPS LAN / older Safari) and flushScheduledWritesAsync flushes on pagehide', async () => {
    const origCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: { getRandomValues: (arr) => arr.fill(0xab) },
    });
    try {
      const s0 = [{ id: 'set-http', title: 'HTTP LAN', cards: [] }];
      const s1 = [{ id: 'set-http', title: 'HTTP LAN Saved', cards: [] }];
      mockStorage.setItem('quizfast_sets_u_u_http', JSON.stringify(s0));
      await getSetsAsync('u_http');

      const pending = storageAdapter.scheduleSaveSetsAsync(s1, 60_000, 'u_http', s0);
      await storageAdapter.flushScheduledWritesAsync();
      await pending;

      const persisted = JSON.parse(mockStorage.getItem('quizfast_sets_u_u_http'));
      assert.equal(persisted[0].title, 'HTTP LAN Saved');
    } finally {
      if (origCrypto) Object.defineProperty(globalThis, 'crypto', origCrypto);
    }
  });

  await t.test('26. saveSetsAsync does not drop revert or conflict when another tab already replayed scheduled journal', async () => {
    const s0 = [{ id: 'set-xt', title: 'V0', cards: [{ id: 'c1', term: 'a', definition: '1' }] }];
    const s1 = [{ id: 'set-xt', title: 'V1', cards: [{ id: 'c1', term: 'a', definition: '1' }] }];
    const s2 = [{ id: 'set-xt', title: 'V2', cards: [{ id: 'c1', term: 'a', definition: '1' }] }];

    // Scenario A: Tab A schedules V0 -> V1, Tab B replays journal into durable store, Tab A reverts V1 -> V0
    mockStorage.clear();
    resetAdapterState();
    mockStorage.setItem('quizfast_sets_u_u_xt1', JSON.stringify(s0));
    await getSetsAsync('u_xt1');
    const p1 = storageAdapter.scheduleSaveSetsAsync(s1, 60_000, 'u_xt1', s0);
    // Simulate Tab B replaying journal into durable storage (removing scheduled.key without clearing Tab A's RAM map)
    const afterTabB = await getSetsAsync('u_xt1');
    assert.equal(afterTabB[0].title, 'V1');
    // Tab A now saves revert V0 with base V1 -> must NOT collapse to compactSetDelta(V0, V0)!
    await saveSetsAsync(s0, 'u_xt1', s1);
    await p1;
    const afterRevert = await getSetsAsync('u_xt1');
    assert.equal(afterRevert[0].title, 'V0', 'Revert V1 -> V0 after cross-tab replay must persist V0');

    // Scenario B: Tab A schedules V0 -> V1, Tab B replays, Tab A edits V1 -> V2 -> must NOT throw false STORAGE_CONFLICT
    mockStorage.clear();
    resetAdapterState();
    mockStorage.setItem('quizfast_sets_u_u_xt2', JSON.stringify(s0));
    await getSetsAsync('u_xt2');
    const p2 = storageAdapter.scheduleSaveSetsAsync(s1, 60_000, 'u_xt2', s0);
    await getSetsAsync('u_xt2');
    await saveSetsAsync(s2, 'u_xt2', s1);
    await p2;
    const afterForward = await getSetsAsync('u_xt2');
    assert.equal(afterForward[0].title, 'V2', 'Forward edit V1 -> V2 after cross-tab replay must persist V2');
  });
});
