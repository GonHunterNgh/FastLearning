import test from 'node:test';
import assert from 'node:assert/strict';

/**
 * Mock In-Memory IndexedDB implementation for Node.js test environment
 */
function createMockIndexedDB() {
  const databases = new Map();

  return {
    _databases: databases,
    open(name, version = 1) {
      let isUpgradeNeeded = false;
      let db = databases.get(name);

      if (!db) {
        db = {
          name,
          version,
          objectStoreNames: {
            _stores: new Set(),
            contains(storeName) {
              return this._stores.has(storeName);
            },
          },
          _storesMap: new Map(),
          createObjectStore(storeName, options = { keyPath: 'id' }) {
            this.objectStoreNames._stores.add(storeName);
            const storeData = {
              name: storeName,
              keyPath: options.keyPath || 'id',
              records: new Map(),
            };
            this._storesMap.set(storeName, storeData);
            return storeData;
          },
          transaction(storeNames, mode = 'readonly') {
            const requestedStores = Array.isArray(storeNames) ? storeNames : [storeNames];
            const tx = {
              mode,
              error: null,
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore(storeName) {
                const storeData = db._storesMap.get(storeName);
                if (!storeData) {
                  throw new Error(`NotFoundError: Object store ${storeName} not found`);
                }

                return {
                  name: storeName,
                  keyPath: storeData.keyPath,
                  get(key) {
                    const req = { result: undefined, error: null, onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      const record = storeData.records.get(key);
                      req.result = record ? structuredClone(record) : undefined;
                      if (typeof req.onsuccess === 'function') {
                        req.onsuccess({ target: req });
                      }
                    });
                    return req;
                  },
                  getAll() {
                    const req = { result: [], error: null, onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      req.result = Array.from(storeData.records.values()).map((r) => structuredClone(r));
                      if (typeof req.onsuccess === 'function') {
                        req.onsuccess({ target: req });
                      }
                    });
                    return req;
                  },
                  put(value) {
                    const req = { result: undefined, error: null, onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      const key = value[storeData.keyPath];
                      if (!key) {
                        req.error = new Error('DataError: No valid key');
                        if (typeof req.onerror === 'function') req.onerror({ target: req });
                        return;
                      }
                      storeData.records.set(key, structuredClone(value));
                      req.result = key;
                      if (typeof req.onsuccess === 'function') {
                        req.onsuccess({ target: req });
                      }
                    });
                    return req;
                  },
                  delete(key) {
                    const req = { result: undefined, error: null, onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      storeData.records.delete(key);
                      if (typeof req.onsuccess === 'function') {
                        req.onsuccess({ target: req });
                      }
                    });
                    return req;
                  },
                  clear() {
                    const req = { result: undefined, error: null, onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      storeData.records.clear();
                      if (typeof req.onsuccess === 'function') {
                        req.onsuccess({ target: req });
                      }
                    });
                    return req;
                  },
                };
              },
            };

            // Trigger transaction completion after microtasks finish
            setTimeout(() => {
              if (typeof tx.oncomplete === 'function') {
                tx.oncomplete({ target: tx });
              }
            }, 1);

            return tx;
          },
          close() {
            // Closed connection
          },
        };
        databases.set(name, db);
        isUpgradeNeeded = true;
      }

      const openReq = {
        result: db,
        error: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
        onblocked: null,
      };

      queueMicrotask(() => {
        if (isUpgradeNeeded && typeof openReq.onupgradeneeded === 'function') {
          openReq.onupgradeneeded({ target: { result: db } });
        }
        if (typeof openReq.onsuccess === 'function') {
          openReq.onsuccess({ target: openReq });
        }
      });

      return openReq;
    },
  };
}

/**
 * Mock BroadcastChannel for Node.js test environment
 */
class MockBroadcastChannel {
  static channels = new Map();

  constructor(name) {
    this.name = name;
    this.onmessage = null;
    if (!MockBroadcastChannel.channels.has(name)) {
      MockBroadcastChannel.channels.set(name, new Set());
    }
    MockBroadcastChannel.channels.get(name).add(this);
  }

  postMessage(message) {
    const peers = MockBroadcastChannel.channels.get(this.name);
    if (peers) {
      for (const peer of peers) {
        if (peer !== this && typeof peer.onmessage === 'function') {
          peer.onmessage({ data: message });
        }
      }
    }
  }

  close() {
    const peers = MockBroadcastChannel.channels.get(this.name);
    if (peers) {
      peers.delete(this);
    }
  }
}

// Setup Global Browser Mocks
const mockIdb = createMockIndexedDB();
globalThis.indexedDB = mockIdb;
globalThis.BroadcastChannel = MockBroadcastChannel;

Object.defineProperty(globalThis.navigator, 'locks', {
  value: {
    async request(name, callback) {
      return await callback({ name, mode: 'exclusive' });
    },
  },
  configurable: true,
  writable: true,
});

// Import indexedDbStore after mock setup
const {
  DB_NAME,
  DB_VERSION,
  SETS_STORE,
  FOLDERS_STORE,
  METADATA_STORE,
  BROADCAST_CHANNEL_NAME,
  openDatabase,
  closeDatabase,
  resetDatabaseState,
  isIndexedDBSupported,
  isIndexedDBAvailable,
  getAllSets,
  getSetById,
  putSet,
  putAllSets,
  deleteSet,
  getAllFolders,
  putAllFolders,
  getMetadata,
  setMetadata,
  deleteMetadata,
  clearStore,
  withStorageLock,
  broadcastStorageEvent,
  getBroadcastChannel,
  default: indexedDbStore,
} = await import('../src/services/indexedDbStore.js');

test('IndexedDbStore Test Suite (Phase 2)', async (t) => {
  t.beforeEach(async () => {
    await closeDatabase();
    resetDatabaseState();
    mockIdb._databases.clear();
  });

  await t.test('1. Environment check and store constants', () => {
    assert.equal(isIndexedDBSupported(), true);
    assert.equal(isIndexedDBAvailable(), true);
    assert.equal(DB_NAME, 'quizfast_user_data_v2');
    assert.equal(DB_VERSION, 1);
    assert.equal(SETS_STORE, 'sets');
    assert.equal(FOLDERS_STORE, 'folders');
    assert.equal(METADATA_STORE, 'metadata');
    assert.equal(BROADCAST_CHANNEL_NAME, 'quizfast_storage_sync');
  });

  await t.test('2. openDatabase() creates expected stores and satisfies C1 (NO app_settings in IDB)', async () => {
    const db = await openDatabase();
    assert.ok(db, 'db should open successfully');
    assert.equal(db.name, 'quizfast_user_data_v2');
    assert.ok(db.objectStoreNames.contains('sets'), 'Should contain "sets" store');
    assert.ok(db.objectStoreNames.contains('folders'), 'Should contain "folders" store');
    assert.ok(db.objectStoreNames.contains('metadata'), 'Should contain "metadata" store');

    // MUSE C1 RULE CHECK: app_settings MUST NOT exist in IndexedDB
    assert.equal(
      db.objectStoreNames.contains('app_settings'),
      false,
      'app_settings store MUST NOT exist in IndexedDB (C1 requirement)'
    );
  });

  await t.test('3. Sets CRUD operations: putSet, getSetById, getAllSets, deleteSet', async () => {
    const sampleSet1 = {
      id: 'set-101',
      title: 'IELTS Vocabulary Band 7',
      description: 'Crucial academic words',
      cards: [
        { id: 'c1', term: 'resilient', definition: 'kiên cường', srsLevel: 2, nextReview: 1730000000 },
        { id: 'c2', term: 'ubiquitous', definition: 'phổ biến khắp nơi', srsLevel: 1, nextReview: 1730000000 },
      ],
      createdAt: 1729000000,
      updatedAt: 1729500000,
    };

    const sampleSet2 = {
      id: 'set-102',
      title: 'TOEIC Common Verbs',
      cards: [{ id: 'c3', term: 'collaborate', definition: 'hợp tác' }],
    };

    // Test putSet
    const putOk1 = await putSet(sampleSet1);
    const putOk2 = await putSet(sampleSet2);
    assert.equal(putOk1, true);
    assert.equal(putOk2, true);

    // Test getSetById
    const fetched1 = await getSetById('set-101');
    assert.ok(fetched1, 'set-101 should be found');
    assert.equal(fetched1.title, 'IELTS Vocabulary Band 7');
    assert.equal(fetched1.cards.length, 2);
    assert.equal(fetched1.cards[0].term, 'resilient');
    assert.equal(fetched1.cards[0].srsLevel, 2);

    // Test getAllSets
    const allSets = await getAllSets();
    assert.equal(allSets.length, 2);
    assert.ok(allSets.some((s) => s.id === 'set-101'));
    assert.ok(allSets.some((s) => s.id === 'set-102'));

    // Test deleteSet
    const delOk = await deleteSet('set-102');
    assert.equal(delOk, true);

    const checkDeleted = await getSetById('set-102');
    assert.equal(checkDeleted, null);

    const remainingSets = await getAllSets();
    assert.equal(remainingSets.length, 1);
    assert.equal(remainingSets[0].id, 'set-101');
  });

  await t.test('4. Structured Clone preservation: objects and arrays remain rich objects without stringify', async () => {
    const richSet = {
      id: 'set-structured',
      title: 'Deep Nested Data',
      meta: {
        author: 'Nguyen Thoai',
        tags: ['academic', 'ielts', 'v2'],
        config: { autoAudio: true, shuffle: false },
      },
      cards: [
        {
          id: 'card-1',
          term: 'ephemeral',
          definition: 'phù du, chóng tàn',
          history: [100, 200, 300],
        },
      ],
    };

    await putSet(richSet);
    const retrieved = await getSetById('set-structured');

    assert.ok(retrieved);
    assert.equal(typeof retrieved.meta, 'object');
    assert.ok(Array.isArray(retrieved.meta.tags));
    assert.deepEqual(retrieved.meta.tags, ['academic', 'ielts', 'v2']);
    assert.equal(retrieved.meta.config.autoAudio, true);
    assert.deepEqual(retrieved.cards[0].history, [100, 200, 300]);
  });

  await t.test('5. Bulk sets: putAllSets() and clearFirst option', async () => {
    const bulkSets = [
      { id: 'b1', title: 'Batch 1' },
      { id: 'b2', title: 'Batch 2' },
      { id: 'b3', title: 'Batch 3' },
    ];

    const bulkOk = await putAllSets(bulkSets);
    assert.equal(bulkOk, true);

    let all = await getAllSets();
    assert.equal(all.length, 3);

    // putAllSets with clearFirst = true replaces existing
    const newSets = [{ id: 'b4', title: 'Batch 4 Solo' }];
    await putAllSets(newSets, { clearFirst: true });

    all = await getAllSets();
    assert.equal(all.length, 1);
    assert.equal(all[0].id, 'b4');
  });

  await t.test('6. Folders CRUD: putAllFolders() and getAllFolders()', async () => {
    const folders = [
      { id: 'folder-demo', name: 'Thư mục Mẫu', setIds: ['set-101'], createdAt: 1729000000 },
      { id: 'folder-ielts', name: 'Luyện thi IELTS', setIds: ['set-102'], createdAt: 1729100000 },
    ];

    const saved = await putAllFolders(folders);
    assert.equal(saved, true);

    const retrievedFolders = await getAllFolders();
    assert.equal(retrievedFolders.length, 2);
    const demo = retrievedFolders.find((f) => f.id === 'folder-demo');
    assert.ok(demo);
    assert.equal(demo.name, 'Thư mục Mẫu');
    assert.deepEqual(demo.setIds, ['set-101']);
  });

  await t.test('7. Metadata CRUD: setMetadata(), getMetadata(), deleteMetadata()', async () => {
    // string
    await setMetadata('migration_status', 'completed_v2');
    assert.equal(await getMetadata('migration_status'), 'completed_v2');

    // number
    await setMetadata('checksum', 458921);
    assert.equal(await getMetadata('checksum'), 458921);

    // boolean
    await setMetadata('is_first_launch', false);
    assert.equal(await getMetadata('is_first_launch'), false);

    // object
    const metaObj = { version: '2.0.0', lastSyncTime: 1730005000 };
    await setMetadata('sync_info', metaObj);
    assert.deepEqual(await getMetadata('sync_info'), metaObj);

    // deleteMetadata
    const delOk = await deleteMetadata('checksum');
    assert.equal(delOk, true);
    assert.equal(await getMetadata('checksum'), null);
  });

  await t.test('8. withStorageLock() works with navigator.locks and fallbacks gracefully', async () => {
    let executed = false;
    const result = await withStorageLock('quizfast_test_lock', async (lock) => {
      executed = true;
      assert.ok(lock);
      assert.equal(lock.name, 'quizfast_test_lock');
      return 'lock_completed';
    });

    assert.equal(executed, true);
    assert.equal(result, 'lock_completed');

    // Test fallback when navigator.locks is undefined
    const savedLocks = globalThis.navigator.locks;
    try {
      Object.defineProperty(globalThis.navigator, 'locks', {
        value: undefined,
        configurable: true,
        writable: true,
      });
      let fallbackRan = false;
      const fallbackRes = await withStorageLock('no_lock', async (lock) => {
        fallbackRan = true;
        assert.equal(lock, null);
        return 'fallback_value';
      });
      assert.equal(fallbackRan, true);
      assert.equal(fallbackRes, 'fallback_value');
    } finally {
      Object.defineProperty(globalThis.navigator, 'locks', {
        value: savedLocks,
        configurable: true,
        writable: true,
      });
    }
  });

  await t.test('9. broadcastStorageEvent() sends cross-tab notifications via BroadcastChannel', async () => {
    const receiver = new MockBroadcastChannel('quizfast_storage_sync');
    let receivedMessage = null;

    receiver.onmessage = (event) => {
      receivedMessage = event.data;
    };

    const sent = broadcastStorageEvent('SET_UPDATED', { setId: 'set-101' });
    assert.equal(sent, true);
    assert.ok(receivedMessage, 'Receiver should receive broadcast message');
    assert.equal(receivedMessage.type, 'SET_UPDATED');
    assert.deepEqual(receivedMessage.payload, { setId: 'set-101' });
    assert.ok(typeof receivedMessage.timestamp === 'number');

    receiver.close();

    // Fallback when BroadcastChannel is undefined
    const originalBC = globalThis.BroadcastChannel;
    try {
      globalThis.BroadcastChannel = undefined;
      resetDatabaseState();
      const resWithoutBC = broadcastStorageEvent('TEST', {});
      assert.equal(resWithoutBC, false);
    } finally {
      globalThis.BroadcastChannel = originalBC;
      resetDatabaseState();
    }
  });

  await t.test('10. Safari Private / Quota Fallback (C4): safe try/catch returns fallback defaults on error', async () => {
    const originalIdb = globalThis.indexedDB;
    try {
      // Simulate Safari Private mode throwing SecurityError when opening IDB
      globalThis.indexedDB = {
        open() {
          throw new Error('SecurityError: The operation is insecure in Safari Private Mode.');
        },
      };

      await closeDatabase();
      resetDatabaseState();

      // All methods should safely return fallback values without crashing
      const sets = await getAllSets();
      assert.deepEqual(sets, []);

      const set = await getSetById('any-id');
      assert.equal(set, null);

      const putOk = await putSet({ id: 's1' });
      assert.equal(putOk, false);

      const putAllOk = await putAllSets([{ id: 's1' }]);
      assert.equal(putAllOk, false);

      const delOk = await deleteSet('s1');
      assert.equal(delOk, false);

      const folders = await getAllFolders();
      assert.deepEqual(folders, []);

      const putFoldersOk = await putAllFolders([{ id: 'f1' }]);
      assert.equal(putFoldersOk, false);

      const meta = await getMetadata('some-key');
      assert.equal(meta, null);

      const setMetaOk = await setMetadata('k', 'v');
      assert.equal(setMetaOk, false);

      assert.equal(isIndexedDBAvailable(), false);
    } finally {
      globalThis.indexedDB = originalIdb;
      await closeDatabase();
      resetDatabaseState();
    }
  });

  await t.test('11. clearStore() clears all data in designated store', async () => {
    await putSet({ id: 'set-clear-1', title: 'Set 1' });
    await putSet({ id: 'set-clear-2', title: 'Set 2' });

    let all = await getAllSets();
    assert.equal(all.length, 2);

    const cleared = await clearStore('sets');
    assert.equal(cleared, true);

    all = await getAllSets();
    assert.equal(all.length, 0);
  });
});
