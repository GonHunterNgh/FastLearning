import test from 'node:test';
import assert from 'node:assert/strict';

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
Object.defineProperty(globalThis, 'localStorage', {
  value: mockStorage,
  configurable: true,
  writable: true,
});

const {
  getSets,
  saveSets,
  getFolders,
  saveFolders,
  getActiveSetId,
  setActiveSetId,
  getCurrentUser,
  setCurrentUser,
  DEFAULT_GUEST_SETS,
} = await import('../src/services/storage.js');

test('User Storage Partitioning Test Suite', async (t) => {
  t.beforeEach(() => {
    mockStorage.clear();
  });

  await t.test('1. Guest session uses guest partition and does not leak into logged in users', () => {
    // Guest initial sets
    const guestSets = getSets();
    assert.deepEqual(guestSets, DEFAULT_GUEST_SETS);

    // Now User A (id: 101) logs in on same device
    mockStorage.setItem('quizfast_user_v1', JSON.stringify({ id: 101, username: 'usera' }));
    // User A has 0 sets initially, does NOT inherit guest sets!
    const userASets = getSets();
    assert.deepEqual(userASets, [], 'New user must get an empty array, NOT guest sets');
  });

  await t.test('2. Two users on same device have isolated decks and folders', () => {
    // User A logs in
    mockStorage.setItem('quizfast_user_v1', JSON.stringify({ id: 101, username: 'usera' }));
    const setsA = [
      { id: 'deck-a-1', title: 'User A Deck 1', cards: [] },
      { id: 'deck-a-2', title: 'User A Deck 2', cards: [] },
    ];
    const foldersA = [{ id: 'folder-a-1', name: 'Folder A', setIds: ['deck-a-1'] }];

    saveSets(setsA);
    saveFolders(foldersA);
    setActiveSetId('deck-a-1');

    assert.equal(getSets().length, 2);
    assert.equal(getFolders().length, 1);
    assert.equal(getActiveSetId(setsA), 'deck-a-1');

    // User A logs out, User B (id: 202) registers & logs in on same device
    mockStorage.setItem('quizfast_user_v1', JSON.stringify({ id: 202, username: 'userb' }));

    // User B must NOT see User A decks or folders!
    const setsB = getSets();
    const foldersB = getFolders();
    assert.deepEqual(setsB, [], 'User B must not see User A decks');
    assert.deepEqual(foldersB, [], 'User B must not see User A folders');

    // User B saves their own deck
    const myDeckB = [{ id: 'deck-b-1', title: 'User B Deck', cards: [] }];
    saveSets(myDeckB);
    assert.equal(getSets().length, 1);
    assert.equal(getSets()[0].title, 'User B Deck');

    // Switch back to User A
    mockStorage.setItem('quizfast_user_v1', JSON.stringify({ id: 101, username: 'usera' }));
    const restoredSetsA = getSets();
    assert.equal(restoredSetsA.length, 2);
    assert.equal(restoredSetsA[0].id, 'deck-a-1');
    assert.equal(restoredSetsA[1].id, 'deck-a-2');
  });

  await t.test('3. Admin user no longer has ALL_TEST_SETS auto-injected', () => {
    mockStorage.setItem('quizfast_user_v1', JSON.stringify({ id: 999, username: 'admin', role: 'admin' }));
    const adminSets = getSets();
    assert.deepEqual(adminSets, [], 'Admin account must start clean without 20+ test sets auto-injected');
  });
});
