import test from 'node:test';
import assert from 'node:assert/strict';

// Helper to construct a mock localStorage with quota control
function createMockLocalStorage() {
  const store = new Map();
  let quotaErrorTrigger = null; // function (key, value, store) => boolean

  const storage = {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      if (quotaErrorTrigger && quotaErrorTrigger(key, value, store)) {
        const err = new Error('The quota has been exceeded.');
        err.name = 'QuotaExceededError';
        err.code = 22;
        throw err;
      }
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
    // Test helper to inspect store directly
    _store: store,
    _setQuotaTrigger(fn) {
      quotaErrorTrigger = fn;
    },
  };

  return storage;
}

// Ensure mock localStorage exists globally
const mockStorage = createMockLocalStorage();
Object.defineProperty(globalThis, 'localStorage', {
  value: mockStorage,
  configurable: true,
  writable: true,
});

const {
  safeSetItem,
  saveSets,
  saveFolders,
  isQuotaExceededError,
  purgeAuxiliaryCaches,
  AUXILIARY_CACHE_KEYS,
  getSets,
} = await import('../src/services/storage.js');
const { subscribeToToasts, dismissToast } = await import('../src/services/toast.js');

test('1. Successful save when quota is normal', () => {
  mockStorage.clear();
  mockStorage._setQuotaTrigger(null);

  const testKey = 'test_normal_key';
  const testVal = { hello: 'world', count: 42 };

  const success = safeSetItem(testKey, testVal);
  assert.strictEqual(success, true, 'safeSetItem must return true on success');
  assert.strictEqual(mockStorage.getItem(testKey), JSON.stringify(testVal));

  // Test string directly
  const strSuccess = safeSetItem('test_str', 'plain string');
  assert.strictEqual(strSuccess, true);
  assert.strictEqual(mockStorage.getItem('test_str'), 'plain string');

  // Test saveSets and saveFolders under normal conditions
  const sampleSets = [{ id: 's1', title: 'Set 1', cards: [] }];
  assert.strictEqual(saveSets(sampleSets), true);
  assert.strictEqual(mockStorage.getItem('quizfast_sets_u_guest'), JSON.stringify(sampleSets));

  const sampleFolders = [{ id: 'f1', name: 'Folder 1', setIds: ['s1'] }];
  assert.strictEqual(saveFolders(sampleFolders), true);
  assert.strictEqual(mockStorage.getItem('quizfast_folders_u_guest'), JSON.stringify(sampleFolders));
});

test('2. isQuotaExceededError correctly detects all browser quota exceptions', () => {
  // DOMException QuotaExceededError (Chrome / Safari / Edge)
  const errChrome = new Error('Quota exceeded');
  errChrome.name = 'QuotaExceededError';
  errChrome.code = 22;
  assert.strictEqual(isQuotaExceededError(errChrome), true);

  // Firefox NS_ERROR_DOM_QUOTA_REACHED
  const errFirefox = new Error('Persistent storage maximum size reached');
  errFirefox.name = 'NS_ERROR_DOM_QUOTA_REACHED';
  errFirefox.code = 1014;
  assert.strictEqual(isQuotaExceededError(errFirefox), true);

  // Old Safari number code
  const errOldSafari = new Error('QuotaExceeded');
  errOldSafari.number = -2147024882;
  assert.strictEqual(isQuotaExceededError(errOldSafari), true);

  // Generic message containing "quota"
  const errMessage = new Error('The quota has been exceeded for this origin');
  assert.strictEqual(isQuotaExceededError(errMessage), true);

  // Normal / other errors must NOT be classified as quota error
  const errTypeError = new TypeError('Cannot read properties of undefined');
  assert.strictEqual(isQuotaExceededError(errTypeError), false);
  assert.strictEqual(isQuotaExceededError(null), false);
  assert.strictEqual(isQuotaExceededError(undefined), false);
});

test('3. Auto-purging auxiliary keys when QuotaExceededError is thrown, followed by successful save on retry', () => {
  mockStorage.clear();

  // Populate critical user data that must NOT be purged
  mockStorage.setItem('quizfast_user_v1', JSON.stringify({ id: 'u1', username: 'learner' }));
  mockStorage.setItem('quizfast_token_v1', 'secret_jwt_token_123');

  // Populate auxiliary caches that should be purged
  mockStorage.setItem('quizfast_search_cache', JSON.stringify({ q: 'apple', result: ['apple'] }));
  mockStorage.setItem('quizfast_ai_cache', JSON.stringify({ prompt: 'test', reply: 'ok' }));
  mockStorage.setItem('quizfast_ai_memo', JSON.stringify({ memoKey: 'cat' }));
  mockStorage.setItem('quizfast_recent_searches', JSON.stringify(['apple', 'banana']));
  mockStorage.setItem('quizlet_recent_learned_cards_v1', JSON.stringify([{ id: 'c1' }]));
  mockStorage.setItem('quizfast_search_history_temp', 'search_data');

  // Configure quota trigger: throw QuotaExceededError if any auxiliary cache keys still exist
  mockStorage._setQuotaTrigger((key, val, store) => {
    const hasAuxiliaryData =
      store.has('quizfast_search_cache') ||
      store.has('quizfast_ai_cache') ||
      store.has('quizfast_ai_memo') ||
      store.has('quizfast_recent_searches');
    return hasAuxiliaryData;
  });

  const newSets = [{ id: 's99', title: 'Critical Vocabulary', cards: [{ id: 'c99', term: 'vital' }] }];

  // Call saveSets - should hit QuotaExceededError, purge auxiliary caches, retry, and succeed!
  const saveResult = saveSets(newSets);

  assert.strictEqual(saveResult, true, 'saveSets must succeed on retry after purging caches');

  // Verify auxiliary keys were purged
  assert.strictEqual(mockStorage.getItem('quizfast_search_cache'), null, 'quizfast_search_cache must be purged');
  assert.strictEqual(mockStorage.getItem('quizfast_ai_cache'), null, 'quizfast_ai_cache must be purged');
  assert.strictEqual(mockStorage.getItem('quizfast_ai_memo'), null, 'quizfast_ai_memo must be purged');
  assert.strictEqual(mockStorage.getItem('quizfast_recent_searches'), null, 'quizfast_recent_searches must be purged');

  // Verify critical user data remains intact
  assert.ok(mockStorage.getItem('quizfast_user_v1'), 'quizfast_user_v1 must NEVER be purged');
  assert.strictEqual(mockStorage.getItem('quizfast_token_v1'), 'secret_jwt_token_123', 'token must remain intact');

  // Verify new sets data was saved
  assert.strictEqual(mockStorage.getItem('quizfast_sets_u_u1'), JSON.stringify(newSets));
});

test('4. Graceful handling (no crash) and Toast dispatch when quota is completely full', () => {
  mockStorage.clear();

  // Configure quota trigger: always throw QuotaExceededError regardless of purge
  mockStorage._setQuotaTrigger(() => true);

  // Subscribe to toasts to verify warning notification
  const receivedToasts = [];
  const unsubscribe = subscribeToToasts((items) => {
    receivedToasts.length = 0;
    receivedToasts.push(...items);
  });

  const hugeSets = [{ id: 'huge_1', title: 'Huge Data', cards: [] }];

  // Must not throw an unhandled exception or crash the process!
  let didThrow = false;
  let result = null;
  try {
    result = saveSets(hugeSets);
  } catch (err) {
    didThrow = true;
  }

  assert.strictEqual(didThrow, false, 'saveSets must NOT throw unhandled error when quota is full');
  assert.strictEqual(result, false, 'saveSets must return false when quota is completely full');

  // Same check for saveFolders
  let foldersDidThrow = false;
  let foldersResult = null;
  try {
    foldersResult = saveFolders([{ id: 'f_huge' }]);
  } catch (err) {
    foldersDidThrow = true;
  }
  assert.strictEqual(foldersDidThrow, false, 'saveFolders must NOT throw unhandled error');
  assert.strictEqual(foldersResult, false, 'saveFolders must return false when quota is full');

  // Verify Toast warning was emitted with storage quota exceeded message
  assert.ok(receivedToasts.length > 0, 'Must have received a toast notification');
  const quotaToast = receivedToasts.find((t) => t.key === 'storage_quota_exceeded' || /bộ nhớ/i.test(t.message));
  assert.ok(quotaToast, 'Must have emitted storage_quota_exceeded toast warning');
  assert.strictEqual(quotaToast.type, 'error');

  // Clean up toasts
  unsubscribe();
  receivedToasts.forEach((t) => dismissToast(t.id));
});

test('5. safeSetItem handles edge cases (undefined localStorage, non-serializable objects)', () => {
  mockStorage._setQuotaTrigger(null);

  // Non-serializable circular object
  const circular = {};
  circular.self = circular;

  const result = safeSetItem('circular_key', circular);
  assert.strictEqual(result, false, 'Circular object should safely fail without throwing unhandled error');
});

test('6. getActiveSetId sanitizes against phantom set IDs not in current sets', async () => {
  const { getActiveSetId, setActiveSetId } = await import('../src/services/storage.js');
  const availableSets = [
    { id: 'set-real-1', title: 'Set Real 1', cards: [] },
    { id: 'set-real-2', title: 'Set Real 2', cards: [] },
  ];

  // Set phantom ID
  setActiveSetId('set-phantom-deleted');
  const resolved = getActiveSetId(availableSets);
  assert.strictEqual(resolved, 'set-real-1', 'Phantom set id must fallback to first available set');

  // Set valid ID
  setActiveSetId('set-real-2');
  const resolvedValid = getActiveSetId(availableSets);
  assert.strictEqual(resolvedValid, 'set-real-2', 'Valid set id must be preserved');
});
