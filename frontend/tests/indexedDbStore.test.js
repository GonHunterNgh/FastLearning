import test from 'node:test';
import assert from 'node:assert/strict';

function serializeMockKey(key, keyPath) {
  if (Array.isArray(keyPath)) {
    if (Array.isArray(key)) return JSON.stringify(key.map(String));
    if (key && typeof key === 'object') {
      return JSON.stringify(keyPath.map((k) => (key[k] !== undefined && key[k] !== null ? String(key[k]) : 'guest')));
    }
  } else if (key && typeof key === 'object') {
    return String(key[keyPath]);
  }
  return typeof key === 'object' && key !== null ? JSON.stringify(key) : String(key);
}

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
              createIndex() { return {}; },
            };
            this._storesMap.set(storeName, storeData);
            return storeData;
          },
          transaction(storeNames, mode = 'readonly') {
            const requestedStores = Array.isArray(storeNames) ? storeNames : [storeNames];
            const tx = {
              mode,
              error: null,
              aborted: false,
              oncomplete: null,
              onerror: null,
              onabort: null,
              abort() {
                this.aborted = true;
                if (typeof this.onabort === 'function') {
                  this.onabort({ target: this });
                }
              },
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
                      const k = serializeMockKey(key, storeData.keyPath);
                      const record = storeData.records.get(k);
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
                      const k = serializeMockKey(value, storeData.keyPath);
                      if (!k) {
                        req.error = new Error('DataError: No valid key');
                        if (typeof req.onerror === 'function') req.onerror({ target: req });
                        return;
                      }
                      storeData.records.set(k, structuredClone(value));
                      req.result = k;
                      if (typeof req.onsuccess === 'function') {
                        req.onsuccess({ target: req });
                      }
                    });
                    return req;
                  },
                  delete(key) {
                    const req = { result: undefined, error: null, onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      const k = serializeMockKey(key, storeData.keyPath);
                      storeData.records.delete(k);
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
                  openCursor() {
                    const req = { result: null, error: null, onsuccess: null, onerror: null };
                    const entries = Array.from(storeData.records.entries());
                    let idx = 0;
                    function step() {
                      if (idx < entries.length) {
                        const [curKey, curVal] = entries[idx];
                        req.result = {
                          key: curKey,
                          value: structuredClone(curVal),
                          continue() {
                            idx++;
                            queueMicrotask(step);
                          },
                        };
                      } else {
                        req.result = null;
                      }
                      if (typeof req.onsuccess === 'function') {
                        req.onsuccess({ target: req });
                      }
                    }
                    queueMicrotask(step);
                    return req;
                  },
                  index(name) {
                    return {
                      get(lookupVal) {
                        const req = { result: undefined, error: null, onsuccess: null, onerror: null };
                        queueMicrotask(() => {
                          const found = Array.from(storeData.records.values()).find((r) => r && r[name] === lookupVal);
                          req.result = found ? structuredClone(found) : undefined;
                          if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
                        });
                        return req;
                      },
                    };
                  },
                };
              },
            };

            // Trigger transaction completion after microtasks finish
            setTimeout(() => {
              if (!tx.aborted && typeof tx.oncomplete === 'function') {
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
          openReq.onupgradeneeded({
            target: {
              result: db,
              transaction: db.transaction(Array.from(db.objectStoreNames._stores), 'versionchange'),
            },
          });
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
  commitSetChanges,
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
  detectStorageMode,
  getStorageMode,
  setStorageMode,
  fnv1a32,
  computeSetsChecksum,
  atomicDeleteSet,
  putSetWithRev,
  acquireSyncLeader,
  onStorageInvalidation,
  TAB_ID,
  BC_FALLBACK_KEY,
  default: indexedDbStore,
} = await import('../src/services/indexedDbStore.js');

// Transactional harness for the new primitive: serialized transactions, staged
// writes, rollback, and an explicit completion boundary after request success.
function atomicHarness(db) {
  const original = db.transaction;
  const queue = [];
  const control = { hold: false, fail: null, finish: null, transactions: [] };
  db.transaction = (names, mode) => {
    assert.deepEqual(names, [SETS_STORE, METADATA_STORE]);
    assert.equal(mode, 'readwrite');
    const requests = [];
    let staged;
    const tx = { error: null, aborted: false,
      abort() {
        if (tx.aborted) return;
        tx.aborted = true;
        queueMicrotask(() => { tx.onabort?.(); release(); });
      },
      objectStore(name) {
        const request = (operation) => {
          const req = {};
          requests.push(() => {
            req.result = operation(staged.get(name));
            req.onsuccess?.();
          });
          return req;
        };
        const key = (value) => serializeMockKey(value, db._storesMap.get(name).keyPath);
        return {
          getAll: () => request((rows) => structuredClone([...rows.values()])),
          get: (id) => request((rows) => structuredClone(rows.get(key(id)))),
          put: (row) => request((rows) => rows.set(key(row), structuredClone(row))),
          delete: (id) => request((rows) => rows.delete(key(id))),
        };
      },
    };
    function release() { queue.shift(); if (queue[0]) queueMicrotask(queue[0]); }
    function run() {
      staged = new Map(names.map((name) => [name, structuredClone(db._storesMap.get(name).records)]));
      while (requests.length && !tx.aborted) requests.shift()();
      if (tx.aborted) return;
      control.finish = () => {
        if (control.fail) { tx.error = control.fail; tx.abort(); return; }
        for (const [name, rows] of staged) db._storesMap.get(name).records = rows;
        tx.oncomplete?.();
        release();
      };
      if (!control.hold) control.finish();
    }
    control.transactions.push(tx);
    queue.push(run);
    if (queue.length === 1) queueMicrotask(run);
    return tx;
  };
  control.restore = () => { db.transaction = original; };
  return control;
}

test('commitSetChanges atomic three-way transactions', async (t) => {
  const seed = { id: 's', title: 'base', cards: [
    { id: 'a', term: 'A', definition: 'alpha', srs: { level: 1 } },
    { id: 'b', term: 'B' },
  ], _rev: 4 };
  let db, harness;
  const rows = () => [...db._storesMap.get(SETS_STORE).records.values()];
  const revision = () => db._storesMap.get(METADATA_STORE).records.get('data_rev_u')?.value;
  t.beforeEach(async () => {
    resetDatabaseState(); mockIdb._databases.clear();
    db = await openDatabase();
    await putAllSets([seed], { userId: 'u' });
    await putAllSets([seed], { userId: 'other' });
    await setMetadata('data_rev_u', 10);
    harness = atomicHarness(db);
  });
  t.afterEach(() => harness.restore());
  const edit = (fn) => { const next = structuredClone(seed); fn(next); return [next]; };

  await t.test('stale bulk preserves SRS, concurrent additions and other owner; revisions use current', async () => {
    const first = edit((s) => { s.cards[0].srs.level = 2; });
    first.push({ id: 'new', cards: [] });
    const a = await commitSetChanges([seed], first, 'u');
    const b = await commitSetChanges([seed], edit((s) => { s.title = 'edited'; s._rev = 999999; }), 'u');
    assert.equal(a.revision, 11); assert.equal(b.revision, 12);
    assert.equal(b.sets.length, 2);
    assert.equal(b.sets[0].cards[0].srs.level, 2);
    assert.equal(b.sets[0]._rev, 6);
    assert.equal(rows().find((s) => s.user_id === 'other').title, 'base');
  });
  await t.test('simultaneous different-card edits merge without a lease', async () => {
    const [a, b] = await Promise.all([
      commitSetChanges([seed], edit((s) => { s.cards[0].term = 'AA'; }), 'u'),
      commitSetChanges([seed], edit((s) => { s.cards[1].term = 'BB'; }), 'u'),
    ]);
    assert.equal(a.status, 'saved'); assert.equal(b.status, 'saved');
    assert.deepEqual(b.sets[0].cards.map((c) => c.term), ['AA', 'BB']);
  });
  await t.test('same card different fields merge; same field conflicts atomically', async () => {
    await commitSetChanges([seed], edit((s) => { s.cards[0].term = 'AA'; }), 'u');
    const merged = await commitSetChanges([seed], edit((s) => { s.cards[0].definition = 'new'; }), 'u');
    assert.equal(merged.sets[0].cards[0].term, 'AA');
    const before = structuredClone(rows());
    const next = edit((s) => { s.cards[0].term = 'conflict'; });
    next.unshift({ id: 'must-not-write', cards: [] });
    const result = await commitSetChanges([seed], next, 'u');
    assert.equal(result.status, 'conflict'); assert.deepEqual(rows(), before);
    assert.equal(result.sets.length, 1); assert.equal(revision(), 12);
  });
  await t.test('SRS is atomic even when nested subfields differ', async () => {
    await commitSetChanges([seed], edit((s) => { s.cards[0].srs.level = 2; }), 'u');
    assert.equal((await commitSetChanges([seed], edit((s) => { s.cards[0].srs.due = 5; }), 'u')).status, 'conflict');
  });
  await t.test('set deletion rejects concurrent edits and cannot resurrect missing sets', async () => {
    await commitSetChanges([seed], edit((s) => { s.title = 'new'; }), 'u');
    assert.equal((await commitSetChanges([seed], [], 'u')).status, 'conflict');
    const current = rows().filter((s) => s.user_id === 'u');
    assert.equal((await commitSetChanges(current, [], 'u')).sets.length, 0);
    assert.equal((await commitSetChanges([seed], edit((s) => { s.title = 'resurrect'; }), 'u')).status, 'conflict');
    assert.equal(rows().length, 1);
  });
  await t.test('set addition cannot overwrite differing existing ID', async () => {
    assert.equal((await commitSetChanges([], edit((s) => { s.title = 'collision'; }), 'u')).status, 'conflict');
    assert.equal(revision(), 10);
  });
  await t.test('card additions survive stale edits; deletion rejects edits and resurrection', async () => {
    await commitSetChanges([seed], edit((s) => { s.cards.push({ id: 'c', term: 'C' }); }), 'u');
    const deleted = await commitSetChanges([seed], edit((s) => { s.cards.shift(); }), 'u');
    assert.deepEqual(deleted.sets[0].cards.map((c) => c.id), ['b', 'c']);
    assert.equal((await commitSetChanges([seed], edit((s) => { s.cards[0].term = 'back'; }), 'u')).status, 'conflict');
    const base = deleted.sets;
    const changed = structuredClone(base); changed[0].cards[0].term = 'changed';
    await commitSetChanges(base, changed, 'u');
    const remove = structuredClone(base); remove[0].cards.shift();
    assert.equal((await commitSetChanges(base, remove, 'u')).status, 'conflict');
    const collide = edit((s) => { s.cards.push({ id: 'c', term: 'wrong' }); });
    assert.equal((await commitSetChanges([seed], collide, 'u')).status, 'conflict');
  });
  await t.test('identical edits and metadata-only edits are no-ops; scalar removal merges', async () => {
    const next = edit((s) => { delete s.title; });
    const first = await commitSetChanges([seed], next, 'u');
    const second = await commitSetChanges([seed], next, 'u');
    assert.equal(second.revision, first.revision);
    assert.equal('title' in second.sets[0], false);
    const noop = structuredClone(second.sets); noop[0]._rev = 999; noop[0].user_id = 'other';
    assert.equal((await commitSetChanges(second.sets, noop, 'u')).revision, first.revision);
  });
  await t.test('request success does not resolve before complete; late failure rolls back both stores', async () => {
    harness.hold = true;
    let settled = false;
    const pending = commitSetChanges([seed], edit((s) => { s.title = 'pending'; }), 'u');
    pending.then(() => { settled = true; }, () => { settled = true; });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(settled, false); assert.equal(revision(), 10);
    harness.fail = new Error('disk failure'); harness.finish();
    await assert.rejects(pending, /disk failure/);
    assert.equal(rows().find((s) => s.user_id === 'u').title, 'base');
    assert.equal(revision(), 10);
  });
  await t.test('unavailable storage rejects instead of reporting conflict', async () => {
    resetDatabaseState(); setStorageMode('memory');
    await assert.rejects(commitSetChanges([seed], [], 'u'), /unavailable/i);
  });
  await t.test('successful completion publishes rows and metadata together and captures input', async () => {
    harness.hold = true;
    const next = edit((s) => { s.title = 'captured'; });
    let settled = false;
    const pending = commitSetChanges([seed], next, 'u');
    next[0].title = 'mutated';
    pending.then(() => { settled = true; });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(settled, false);
    assert.equal(rows().find((s) => s.user_id === 'u').title, 'base');
    harness.finish();
    const result = await pending;
    assert.equal(result.sets[0].title, 'captured');
    assert.equal(result.revision, 11); assert.equal(revision(), 11);
    assert.deepEqual(result.sets, rows().filter((s) => s.user_id === 'u'));
  });
  await t.test('scalar conflict and stale future revision cannot replace a current edit', async () => {
    await commitSetChanges([seed], edit((s) => { s.title = 'current'; }), 'u');
    const result = await commitSetChanges([seed], edit((s) => { s.title = 'stale'; s._rev = 1e9; }), 'u');
    assert.equal(result.status, 'conflict'); assert.equal(result.sets[0].title, 'current');
    assert.equal(revision(), 11);
  });
  await t.test('stale unchanged rows stay deleted while an independent set is added', async () => {
    await commitSetChanges([seed], [], 'u');
    const result = await commitSetChanges([seed], [seed, { id: 'fresh', cards: [] }], 'u');
    assert.deepEqual(result.sets.map((s) => s.id), ['fresh']);
    assert.equal(result.sets[0]._rev, 1);
  });
  await t.test('synchronous write failure aborts already staged set mutations', async () => {
    const transaction = db.transaction;
    db.transaction = (...args) => {
      const tx = transaction(...args), objectStore = tx.objectStore;
      tx.objectStore = (name) => {
        const store = objectStore(name);
        if (name === METADATA_STORE) store.put = () => { throw new Error('metadata write failed'); };
        return store;
      };
      return tx;
    };
    await assert.rejects(commitSetChanges([seed], edit((s) => { s.title = 'bad'; }), 'u'), /metadata write failed/);
    assert.equal(rows().find((s) => s.user_id === 'u').title, 'base');
    assert.equal(revision(), 10);
  });
});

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
    assert.equal(DB_VERSION, 2);
    assert.equal(SETS_STORE, 'user_sets');
    assert.equal(FOLDERS_STORE, 'user_folders');
    assert.equal(METADATA_STORE, 'metadata');
    assert.equal(BROADCAST_CHANNEL_NAME, 'quizfast_storage_sync');
  });

  await t.test('2. openDatabase() creates expected stores and satisfies C1 (NO app_settings in IDB)', async () => {
    const db = await openDatabase();
    assert.ok(db, 'db should open successfully');
    assert.equal(db.name, 'quizfast_user_data_v2');
    assert.ok(db.objectStoreNames.contains('user_sets'), 'Should contain "user_sets" store');
    assert.ok(db.objectStoreNames.contains('user_folders'), 'Should contain "user_folders" store');
    assert.ok(db.objectStoreNames.contains('sets'), 'Should contain legacy "sets" store');
    assert.ok(db.objectStoreNames.contains('folders'), 'Should contain legacy "folders" store');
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
        assert.equal(lock.mode, 'idb-lease');
        assert.equal(lock.name, 'no_lock');
        assert.ok(lock.nonce);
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

    const cleared = await clearStore(SETS_STORE);
    assert.equal(cleared, true);

    all = await getAllSets();
    assert.equal(all.length, 0);
  });

  await t.test('12. A1 Rule: setMetadata("app_settings", ...) is rejected to ensure settings stay in LocalStorage', async () => {
    const res = await setMetadata('app_settings', { voice: 'test' });
    assert.equal(res, false, 'Writing app_settings to IDB metadata must be blocked');

    const meta = await getMetadata('app_settings');
    assert.equal(meta, null);
  });

  await t.test('13. A2 Web Locks & Sync Leader: acquireSyncLeader serializes sync operations', async () => {
    let leaderRan = false;
    const result = await acquireSyncLeader(async (lock) => {
      assert.ok(lock, 'Leader lock should be provided');
      leaderRan = true;
      return 'sync-complete';
    });

    assert.equal(leaderRan, true);
    assert.equal(result, 'sync-complete');
  });

  await t.test('14. A2 Optimistic Concurrency: putSetWithRev tracks revision and aborts on stale incoming rev', async () => {
    const set = {
      id: 'set-rev-test',
      title: 'Rev Test Set',
      cards: [{ id: 'c1', term: 'word', definition: 'từ' }],
    };

    // First write: rev should become 1
    const ok1 = await putSetWithRev(set);
    assert.equal(ok1, true);

    const saved1 = await getSetById('set-rev-test');
    assert.equal(saved1._rev, 1);

    // Second write with rev 1: rev should advance to 2
    const ok2 = await putSetWithRev(saved1);
    assert.equal(ok2, true);

    const saved2 = await getSetById('set-rev-test');
    assert.equal(saved2._rev, 2);

    // Stale write with incoming _rev = 1 when DB is already at _rev = 2: should be rejected
    const staleSet = { ...saved1, _rev: 1, title: 'Stale Edit' };
    const okStale = await putSetWithRev(staleSet);
    assert.equal(okStale, false, 'Stale revision must be rejected');

    const untouched = await getSetById('set-rev-test');
    assert.equal(untouched._rev, 2);
    assert.equal(untouched.title, 'Rev Test Set');
  });

  await t.test('15. A2 & A7 Invalidation Events: broadcastStorageEvent dispatches with originTabId and fallback key', async () => {
    let receivedPayload = null;
    const unsubscribe = onStorageInvalidation((msg) => {
      receivedPayload = msg;
    });

    const sent = broadcastStorageEvent('SET_UPDATED', { setId: 'set-broadcast-1', rev: 5 });
    assert.equal(sent, true);

    // Check LocalStorage fallback key (Safari < 15.4)
    if (typeof localStorage !== 'undefined') {
      const fallbackRaw = localStorage.getItem(BC_FALLBACK_KEY);
      assert.ok(fallbackRaw, 'Fallback key must be written to LocalStorage');
      const parsed = JSON.parse(fallbackRaw);
      assert.equal(parsed.v, 1);
      assert.equal(parsed.type, 'SET_UPDATED');
      assert.equal(parsed.setId, 'set-broadcast-1');
      assert.equal(parsed.rev, 5);
      assert.equal(parsed.originTabId, TAB_ID);
    }

    unsubscribe();
  });

  await t.test('16. A3 Write-Probe: detectStorageMode returns "idb" when stores are healthy', async () => {
    resetDatabaseState();
    const mode = await detectStorageMode();
    assert.equal(mode, 'idb');
    assert.equal(getStorageMode(), 'idb');
  });

  await t.test('17. A4 Deep Checksum: computeSetsChecksum verifies counts, SRS, referential integrity & FNV-1a hash', () => {
    const sets = [
      {
        id: 's1',
        cards: [
          { id: 'c1', term: 't1', definition: 'd1', srs: { stage: 2 } },
          { id: 'c2', term: 't2', definition: 'd2' },
        ],
      },
      {
        id: 's2',
        cards: [{ id: 'c3', term: 't3', definition: 'd3', lastReviewedDate: '2026-11-05' }],
      },
    ];

    const validFolders = [
      { id: 'f1', name: 'Folder 1', setIds: ['s1'] },
      { id: 'f2', name: 'Folder 2', setIds: ['s1', 's2'] },
    ];

    const checksumValid = computeSetsChecksum(sets, validFolders);
    assert.equal(checksumValid.setCount, 2);
    assert.equal(checksumValid.cardCount, 3);
    assert.equal(checksumValid.srsCardCount, 2);
    assert.equal(checksumValid.folderCount, 2);
    assert.equal(checksumValid.referentialIntegrity, true);
    assert.equal(typeof checksumValid.hash, 'string');
    assert.equal(checksumValid.hash.length, 8);

    // Broken referential integrity test (folder points to non-existent set s3)
    const brokenFolders = [{ id: 'f3', name: 'Broken', setIds: ['s1', 's999'] }];
    const checksumBroken = computeSetsChecksum(sets, brokenFolders);
    assert.equal(checksumBroken.referentialIntegrity, false);
  });

  await t.test('18. A5 Atomic Cross-Store Delete: atomicDeleteSet removes set, purges setIds from folders, clears active_set_id', async () => {
    // Setup initial data in all 3 stores
    await putSet({ id: 'set-victim', title: 'Victim Set', cards: [] });
    await putSet({ id: 'set-keeper', title: 'Keeper Set', cards: [] });
    await putAllFolders([
      { id: 'fold-1', name: 'Mixed Folder', setIds: ['set-victim', 'set-keeper'] },
      { id: 'fold-2', name: 'Victim Only', setIds: ['set-victim'] },
    ]);
    await setMetadata('active_set_id', 'set-victim');

    // Execute atomic cross-store delete
    const delOk = await atomicDeleteSet('set-victim');
    assert.equal(delOk, true);

    // 1. Set store check
    const victim = await getSetById('set-victim');
    assert.equal(victim, null);
    const keeper = await getSetById('set-keeper');
    assert.ok(keeper);

    // 2. Folders store check
    const folders = await getAllFolders();
    const f1 = folders.find((f) => f.id === 'fold-1');
    const f2 = folders.find((f) => f.id === 'fold-2');
    assert.deepEqual(f1.setIds, ['set-keeper']);
    assert.deepEqual(f2.setIds, []);

    // 3. Metadata store check
    const active = await getMetadata('active_set_id');
    assert.equal(active, null, 'active_set_id pointing to victim set must be cleared');
  });
});
