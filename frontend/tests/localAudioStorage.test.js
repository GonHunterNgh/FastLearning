import test from 'node:test';
import assert from 'node:assert/strict';
import {
  openLocalAudioDb,
  hasLocalAudio,
  getLocalAudio,
  saveLocalAudio,
  evictLruIfNeeded,
  resetLocalAudioDbState,
  MAX_LOCAL_AUDIO_ITEMS,
  MAX_LOCAL_AUDIO_BYTES,
  AUDIO_CACHE_VERSION_KEY,
} from '../src/services/localAudioStorage.js';

function createFakeIdb({ failPutOnceWithQuota = false } = {}) {
  const stores = new Map();
  let openCalls = 0;
  let lastDb = null;
  const txModes = [];
  let quotaFailuresLeft = failPutOnceWithQuota ? 1 : 0;

  const makeDb = () => {
    const db = {
      onclose: null,
      onversionchange: null,
      closed: false,
      objectStoreNames: { contains: () => true },
      close() {
        this.closed = true;
      },
      transaction(_name, mode) {
        if (this.closed) {
          const err = new Error('The database connection is closing.');
          err.name = 'InvalidStateError';
          throw err;
        }
        txModes.push(mode);
        const tx = {
          oncomplete: null,
          onerror: null,
          onabort: null,
          error: null,
          objectStore() {
            return {
              count(key) {
                const req = {};
                queueMicrotask(() => {
                  req.result = key !== undefined ? (stores.has(key) ? 1 : 0) : stores.size;
                  req.onsuccess?.();
                });
                return req;
              },
              get(key) {
                const req = {};
                queueMicrotask(() => {
                  req.result = stores.get(key);
                  req.onsuccess?.();
                  tx.oncomplete?.();
                });
                return req;
              },
              put(record) {
                const req = {};
                queueMicrotask(() => {
                  if (quotaFailuresLeft > 0) {
                    quotaFailuresLeft--;
                    const qErr = new Error('Quota exceeded');
                    qErr.name = 'QuotaExceededError';
                    req.error = qErr;
                    tx.error = qErr;
                    req.onerror?.();
                    tx.onabort?.();
                    return;
                  }
                  stores.set(record.key, record);
                  req.onsuccess?.();
                  tx.oncomplete?.();
                });
                return req;
              },
              delete(key) {
                stores.delete(key);
              },
              clear() {
                const req = {};
                queueMicrotask(() => {
                  stores.clear();
                  req.onsuccess?.();
                  tx.oncomplete?.();
                });
                return req;
              },
              index() {
                return {
                  openCursor() {
                    const req = {};
                    const items = Array.from(stores.values()).sort(
                      (a, b) => (a.lastAccessedAt || 0) - (b.lastAccessedAt || 0)
                    );
                    let idx = 0;
                    const step = () => {
                      queueMicrotask(() => {
                        if (idx < items.length) {
                          const item = items[idx++];
                          req.result = {
                            primaryKey: item.key,
                            value: item,
                            continue: step,
                            delete: () => stores.delete(item.key),
                          };
                          req.onsuccess?.({ target: req });
                        } else {
                          req.result = null;
                          req.onsuccess?.({ target: req });
                          tx.oncomplete?.();
                        }
                      });
                    };
                    step();
                    return req;
                  },
                };
              },
            };
          },
        };
        return tx;
      },
    };
    lastDb = db;
    return db;
  };

  return {
    stores,
    txModes,
    getOpenCalls: () => openCalls,
    getLastDb: () => lastDb,
    indexedDB: {
      open() {
        openCalls++;
        const req = {};
        queueMicrotask(() => {
          req.result = makeDb();
          req.onsuccess?.();
        });
        return req;
      },
    },
  };
}

test('localAudioStorage: hasLocalAudio returns false safely when indexedDB is undefined or key is empty', async () => {
  resetLocalAudioDbState();
  assert.equal(typeof hasLocalAudio, 'function');
  const resNull = await hasLocalAudio(null);
  assert.equal(resNull, false);

  const resEmpty = await hasLocalAudio('');
  assert.equal(resEmpty, false);

  const resNonExistent = await hasLocalAudio('kokoro:bf_emma:hello');
  assert.equal(resNonExistent, false);
});

test('localAudioStorage: exports capped MAX_LOCAL_AUDIO_ITEMS (600) and MAX_LOCAL_AUDIO_BYTES (~50MB)', () => {
  assert.equal(MAX_LOCAL_AUDIO_ITEMS, 600);
  assert.equal(MAX_LOCAL_AUDIO_BYTES, 50 * 1024 * 1024);
});

test('localAudioStorage: awaits version check before returning DB, resets dead handle onclose/onversionchange, uses readonly reads, and retries QuotaExceededError', async () => {
  const origIdb = globalThis.indexedDB;
  const origLs = globalThis.localStorage;
  const lsStore = new Map();
  globalThis.localStorage = {
    getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
    setItem: (k, v) => lsStore.set(k, String(v)),
    removeItem: (k) => lsStore.delete(k),
  };

  try {
    resetLocalAudioDbState();
    const fake = createFakeIdb({ failPutOnceWithQuota: true });
    // Pre-populate stale pre-v2 entry that must be cleared BEFORE openLocalAudioDb resolves
    fake.stores.set('stale-v1-key', {
      key: 'stale-v1-key',
      audioBlob: new Blob(['old']),
      size: 3,
      lastAccessedAt: 1,
    });
    globalThis.indexedDB = fake.indexedDB;

    const db1 = await openLocalAudioDb();
    assert.ok(db1);
    assert.equal(fake.stores.has('stale-v1-key'), false, 'Version check must finish clearing stale entries before openLocalAudioDb resolves');
    assert.equal(lsStore.get(AUDIO_CACHE_VERSION_KEY), '2');

    // Simulate iOS Safari closing IDB handle in background -> dbPromise must reset and reopen
    assert.equal(typeof db1.onclose, 'function');
    assert.equal(typeof db1.onversionchange, 'function');
    db1.onclose();
    const db2 = await openLocalAudioDb();
    assert.notStrictEqual(db2, db1, 'Must reopen fresh DB handle after onclose');
    assert.equal(fake.getOpenCalls(), 2);

    // Seed two old items, then save with first put throwing QuotaExceededError -> evict + retry succeeds
    fake.stores.set('old-1', { key: 'old-1', audioBlob: new Blob(['a'.repeat(100)]), size: 100, lastAccessedAt: 10 });
    fake.stores.set('old-2', { key: 'old-2', audioBlob: new Blob(['b'.repeat(100)]), size: 100, lastAccessedAt: 20 });

    const saved = await saveLocalAudio('fresh-key', 'bf_emma', 'fresh', new Blob(['hello-wav']));
    assert.equal(saved, true, 'saveLocalAudio must evict and retry on QuotaExceededError');
    assert.equal(fake.stores.has('fresh-key'), true);
    assert.equal(fake.stores.has('old-1'), false, 'Oldest entry must be evicted on QuotaExceededError');

    // getLocalAudio must use readonly transaction
    fake.txModes.length = 0;
    const blob = await getLocalAudio('fresh-key');
    assert.ok(blob);
    assert.equal(fake.txModes[0], 'readonly', 'getLocalAudio must open readonly transaction');

    // Byte budget eviction test
    fake.stores.clear();
    fake.stores.set('k1', { key: 'k1', audioBlob: new Blob(['x']), size: 30, lastAccessedAt: 1 });
    fake.stores.set('k2', { key: 'k2', audioBlob: new Blob(['x']), size: 30, lastAccessedAt: 2 });
    fake.stores.set('k3', { key: 'k3', audioBlob: new Blob(['x']), size: 30, lastAccessedAt: 3 });
    const evicted = await evictLruIfNeeded(600, 50);
    assert.equal(evicted, 2, 'Must evict oldest entries until totalBytes <= maxBytes');
    assert.equal(fake.stores.has('k3'), true);
    assert.equal(fake.stores.has('k1'), false);
  } finally {
    resetLocalAudioDbState();
    if (origIdb === undefined) delete globalThis.indexedDB;
    else globalThis.indexedDB = origIdb;
    if (origLs === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = origLs;
  }
});
