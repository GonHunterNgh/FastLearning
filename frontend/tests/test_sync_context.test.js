import test from 'node:test';
import assert from 'node:assert/strict';

// Setup Mock Storage
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};

// Setup Mock Fetch
let fetchCalls = [];
globalThis.fetch = async (url, options = {}) => {
  fetchCalls.push({ url, options });
  return {
    ok: true,
    status: 200,
    json: async () => ({ success: true, sets: [], folders: [] }),
  };
};

const {
  createSyncCoordinator,
} = await import('../src/context/SyncContext.js');

const {
  getOfflineSyncQueue,
  enqueueOfflineSync,
} = await import('../src/services/auth.js');

test('SyncContext - Invariant HydrationGate & Queue Isolation Suite', async (t) => {
  t.beforeEach(() => {
    store.clear();
    store.set('quizfast_token_v1', 'valid-mock-token');
    store.set('quizfast_user_v1', JSON.stringify({ id: 101, username: 'testuser' }));
    fetchCalls = [];
  });

  await t.test('1. HydrationGate: Reject syncUserData when isHydrated is false', async () => {
    const coordinator = createSyncCoordinator({
      initialUser: { id: 101, username: 'testuser' },
      initialHydrated: false,
    });

    assert.equal(coordinator.isHydrated(), false);
    assert.equal(coordinator.getCurrentUser().id, 101);

    // Attempt sync while unhydrated -> must return false
    const result = await coordinator.syncUserData([], []);
    assert.equal(result, false, 'syncUserData must return false when isHydrated is false');
    assert.equal(fetchCalls.length, 0, 'No fetch must be dispatched when unhydrated');
  });

  await t.test('2. Chaos Case 1: logout clears offline sync queue so it never leaks', async () => {
    enqueueOfflineSync({ sets: [{ id: 's1' }], folders: [] });
    assert.ok(getOfflineSyncQueue() !== null, 'Queue should have item before logout');

    const coordinator = createSyncCoordinator({
      initialUser: { id: 101, username: 'testuser' },
      initialHydrated: true,
    });

    assert.ok(coordinator.getPendingQueueCount() > 0);
    await coordinator.logout({ redirect: false });

    assert.equal(getOfflineSyncQueue(), null, 'offline queue must be cleared on logout');
    assert.equal(coordinator.getPendingQueueCount(), 0);
    assert.equal(coordinator.getCurrentUser(), null);
  });

  await t.test('3. Chaos Case 2: 401 error triggers onAuthExpired callback and sets status error', async () => {
    let expiredCalled = false;
    globalThis.fetch = async () => {
      return {
        ok: false,
        status: 401,
        json: async () => ({ message: 'Token expired' }),
      };
    };

    const coordinator = createSyncCoordinator({
      initialUser: { id: 101, username: 'testuser' },
      initialHydrated: true,
      onAuthExpired: () => {
        expiredCalled = true;
      },
    });

    try {
      await coordinator.fetchUserData('expired-token');
    } catch (e) {
      assert.equal(e.status, 401);
    }

    assert.equal(expiredCalled, true, 'onAuthExpired must be called on 401');
    assert.equal(coordinator.getSyncStatus(), 'error');
  });

  await t.test('4. Successful sync when hydrated transitions status syncing -> idle', async () => {
    globalThis.fetch = async (url, options = {}) => {
      fetchCalls.push({ url, options });
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, timestamp: Date.now() }),
      };
    };

    const coordinator = createSyncCoordinator({
      initialUser: { id: 101, username: 'testuser' },
      initialHydrated: true,
    });

    const newDeck = [{ id: 'user-deck-1', title: 'New Test Deck', cards: [] }];
    await coordinator.syncUserData(newDeck, [], { immediate: true });

    assert.equal(coordinator.getSyncStatus(), 'idle');
    assert.ok(fetchCalls.length >= 1, 'Sync request must be dispatched');
    assert.equal(fetchCalls[0].url, '/api/sync/delta');
  });
});
