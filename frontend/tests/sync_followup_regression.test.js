import test from 'node:test';
import assert from 'node:assert/strict';

// Isolated mock environment
const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: (k) => storage.delete(k),
};
globalThis.document = { cookie: '' };
globalThis.location = { protocol: 'https:' };

const fetchCalls = [];
globalThis.fetch = async (url, opts = {}) => {
  fetchCalls.push({ url, opts, method: opts.method || 'GET' });
  return {
    ok: true,
    status: 200,
    headers: new Map(),
    json: async () => ({ success: true, sets: [], folders: [] }),
  };
};

const auth = await import('../src/services/auth.js');
const storageModule = await import('../src/services/storage.js');

test('Regr 1: Legacy tombstone migrates for the active owner and unions owner-scoped tombstones', async () => {
  storage.clear();
  fetchCalls.length = 0;

  // Set authenticated user B
  auth.setAuthSession('token-B', { id: 'user-B', username: 'userB' });

  // Simulate legacy global tombstone leftover from previous session
  storage.set('quizlet_deleted_set_ids_v1', JSON.stringify(['legacy-global-set']));

  // Add owner-scoped tombstone for user-B
  storageModule.addDeletedSetId('owned-set-deleted', 'user-B');

  // Prime baseline snapshot with both sets
  const initialFetch = await auth.fetchUserData();
  // Directly prepare sync with baseline having both sets
  // We sync with explicit option as well
  let sentBody = null;
  globalThis.fetch = async (url, opts = {}) => {
    fetchCalls.push({ url, opts, method: opts.method || 'GET' });
    if (url === '/api/sync/delta') {
      sentBody = JSON.parse(opts.body);
      return { ok: true, status: 200, json: async () => ({ success: true }) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        sets: [
          { id: 'legacy-global-set', title: 'Global', cards: [] },
          { id: 'owned-set-deleted', title: 'Owned', cards: [] },
          { id: 'caller-opt-deleted', title: 'Caller', cards: [] },
        ],
        folders: [],
      }),
    };
  };

  // Re-fetch to prime snapshot
  await auth.fetchUserData();

  // Now sync local state where all 3 are missing, passing caller-opt-deleted in options
  await auth.syncUserData([], [], { immediate: true, deletedSetIds: ['caller-opt-deleted'] });

  assert.ok(sentBody, 'Sync delta body should have been sent');
  // The one-time migration protects the active owner from resurrection after upgrade.
  assert.ok(
    sentBody.deleted_set_ids.includes('legacy-global-set'),
    'Legacy global tombstone must migrate to the active owner'
  );
  // Both owned-set-deleted (from user storage) and caller-opt-deleted (from options) MUST be in deleted_set_ids (union!)
  assert.ok(
    sentBody.deleted_set_ids.includes('owned-set-deleted'),
    'Owner-scoped tombstone must be included'
  );
  assert.ok(
    sentBody.deleted_set_ids.includes('caller-opt-deleted'),
    'Options tombstone must be unioned, not replacing stored'
  );
});

test('Regr 2: flushSyncUserData when nothing pending never manufactures empty payload and 409 preserves sets', async () => {
  storage.clear();
  fetchCalls.length = 0;
  auth.setAuthSession('token-1', { id: 'user-1', username: 'user1' });

  // Prime base snapshot with set-existing
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      sets: [{ id: 'set-existing', title: 'Original', cards: [{ id: 'c1', term: 'orig' }] }],
      folders: [],
    }),
  });
  await auth.fetchUserData();

  let deltaResolve = null;
  let remoteDataResolve = null;
  let deltaCount = 0;

  globalThis.fetch = async (url, opts = {}) => {
    fetchCalls.push({ url, opts, method: opts.method || 'GET' });
    if (url === '/api/sync/delta') {
      deltaCount++;
      if (deltaCount === 1) {
        return new Promise((res) => {
          deltaResolve = () => res({
            ok: false,
            status: 409,
            json: async () => ({ detail: 'Conflict' }),
          });
        });
      }
      return { ok: true, status: 200, json: async () => ({ success: true }) };
    }
    if (url === '/api/sync/data') {
      return new Promise((res) => {
        remoteDataResolve = () => res({
          ok: true,
          status: 200,
          json: async () => ({
            sets: [
              { id: 'set-existing', title: 'Original', cards: [{ id: 'c1', term: 'orig' }] },
              { id: 'set-remote', title: 'Remote Set', cards: [{ id: 'c2', term: 't2' }] },
            ],
            folders: [],
            setRevisions: { 'set-existing': 2, 'set-remote': 1 },
          }),
        });
      });
    }
    return { ok: true, status: 200, json: async () => ({ sets: [], folders: [] }) };
  };

  let mergedDetail = null;
  globalThis.window = {
    dispatchEvent: (evt) => {
      if (evt.type === 'sync:merged') {
        mergedDetail = evt.detail;
      }
    },
  };

  // User edits set-existing: local change has new card definition
  const syncPromise = auth.syncUserData(
    [{ id: 'set-existing', title: 'Local Edit', cards: [{ id: 'c1', term: 'local-edit' }] }],
    [],
    { immediate: true }
  );

  // Tab switch / pagehide triggers flushSyncUserData with nothing pending!
  // In the buggy code, this manufactures { sets: [], folders: [] }!
  const flushPromise = auth.flushSyncUserData({ isUnload: true });

  // Trigger 409 rejection on sync/delta
  deltaResolve();

  // Allow microtasks to run so 409 catch initiates /api/sync/data
  await new Promise((r) => setTimeout(r, 10));

  // Resolve /api/sync/data fetch
  remoteDataResolve();

  // Allow 409 retry to execute
  await new Promise((r) => setTimeout(r, 20));

  // In the buggy code:
  // base snapshot had set-existing.
  // flush manufactured ours = { sets: [], folders: [] }.
  // remote had set-existing.
  // base equals remote! So merge returned ours ({ sets: [] })!
  // Data was completely wiped!
  assert.ok(mergedDetail, 'sync:merged event must have fired');
  assert.ok(
    mergedDetail.sets && mergedDetail.sets.length > 0,
    `Merged sets must not be empty! Received: ${JSON.stringify(mergedDetail?.sets)}`
  );
  const existingSet = mergedDetail.sets.find((s) => s.id === 'set-existing');
  assert.ok(existingSet, 'set-existing must be present in merged sets');
  assert.equal(existingSet.cards[0].term, 'local-edit', 'Local edit must be preserved, not wiped by synthetic empty');
});

test('Regr 3: Retry budget belongs to payload identity, resets on new payload or owner switch, capped at 5', async () => {
  storage.clear();
  fetchCalls.length = 0;
  auth.setAuthSession('token-1', { id: 'user-1', username: 'user1' });

  // Enqueue initial payload
  auth.enqueueOfflineSync({
    sets: [{ id: 's1', title: 'S1', cards: [] }],
    folders: [],
    userId: 'user-1',
  });

  assert.equal(auth.getSyncRetryCount(), 0, 'Initial retry count should be 0');

  globalThis.fetch = async () => ({
    ok: false,
    status: 500,
    json: async () => ({ detail: 'Server Error' }),
  });

  // 5 failures should increment retry count 1..5 and keep retry scheduled
  for (let i = 1; i <= 5; i++) {
    await auth.processOfflineSyncQueue();
    assert.equal(auth.getSyncRetryCount(), i, `Attempt ${i} should have retry count ${i}`);
    assert.equal(auth.isSyncRetryScheduled(), true, `Attempt ${i} should have retry timer scheduled`);
  }

  // 6th failure should exceed MAX_QUEUE_RETRIES (5):
  // counter becomes 6, but isSyncRetryScheduled becomes FALSE (timer cleared, retries stopped)
  await auth.processOfflineSyncQueue();
  assert.equal(auth.getSyncRetryCount(), 6, 'Attempt 6 counter is 6');
  assert.equal(auth.isSyncRetryScheduled(), false, 'Attempt 6 must NOT have retry scheduled (exhausted)');

  // Queue data should still be retained
  assert.ok(auth.getOfflineSyncQueue(), 'Local offline queue must be retained after exhaustion');

  // Re-enqueuing the SAME payload must NOT reset the counter (prevent infinite retry loop)
  auth.enqueueOfflineSync({
    sets: [{ id: 's1', title: 'S1', cards: [] }],
    folders: [],
    userId: 'user-1',
  });
  assert.equal(auth.getSyncRetryCount(), 6, 'Re-enqueuing unchanged payload must retain retry count');

  // New payload enqueued (different content) -> resets counter to 0!
  auth.enqueueOfflineSync({
    sets: [{ id: 's2-new', title: 'New Set', cards: [] }],
    folders: [],
    userId: 'user-1',
  });
  assert.equal(auth.getSyncRetryCount(), 0, 'New payload must reset retry budget to 0');

  // Now process again: counter was reset, so attempt 1 schedules a retry!
  await auth.processOfflineSyncQueue();
  assert.equal(auth.getSyncRetryCount(), 1, 'Fresh budget attempt 1 count is 1');
  assert.equal(auth.isSyncRetryScheduled(), true, 'Fresh budget attempt 1 schedules retry');

  // Switching account resets counter and clears timer
  auth.setAuthSession('token-2', { id: 'user-2', username: 'user2' });
  assert.equal(auth.getSyncRetryCount(), 0, 'Account switch must reset retry count');
  assert.equal(auth.isSyncRetryScheduled(), false, 'Account switch must clear retry timer');
});

test('Regr 4: Token refresh preserves in-flight sync and generation', async () => {
  storage.clear();
  fetchCalls.length = 0;
  auth.setAuthSession('old-jwt-1', { id: 'user-1', username: 'user1' });

  let syncResolve = null;
  globalThis.fetch = async (url, opts = {}) => {
    fetchCalls.push({ url, opts, method: opts.method || 'GET' });
    if (url === '/api/sync/delta') {
      return new Promise((res) => {
        syncResolve = () => res({
          ok: true,
          status: 200,
          json: async () => ({ success: true }),
        });
      });
    }
    if (url === '/api/auth/refresh') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: 'new-refreshed-jwt-2' }),
      };
    }
    return { ok: true, status: 200, json: async () => ({ success: true }) };
  };

  // Start in-flight sync with old token
  const syncPromise = auth.syncUserData(
    [{ id: 'set-a', title: 'Set A', cards: [] }],
    [],
    { immediate: true }
  );

  // While sync is in flight, token is refreshed (same user)
  const refreshPromise = auth.refreshToken();
  await refreshPromise;
  assert.equal(auth.getAuthToken(), 'new-refreshed-jwt-2');

  // Now resolve the sync fetch
  syncResolve();
  const syncResult = await syncPromise;

  // The sync MUST succeed and NOT report accountChanged!
  assert.ok(syncResult, 'Sync result must exist');
  assert.equal(syncResult.accountChanged, undefined, 'Same-owner token refresh must NOT trigger accountChanged');
  assert.equal(syncResult.success, true, 'Sync must complete successfully');
});

test('Regr 5: Web cookie mirror removed and legacy cookie expired on login/logout', async () => {
  globalThis.location = { protocol: 'https:' };
  globalThis.document = { cookie: '' };

  // Login
  auth.setAuthSession('jwt-abc', { id: 'u1', username: 'learner' });
  // Must NOT mirror token into document.cookie
  assert.doesNotMatch(globalThis.document.cookie, /jwt-abc/, 'Token must never be mirrored into cookie');
  // Must have expired legacy cookie
  assert.match(globalThis.document.cookie, /quizfast_token_v1=;\s*path=\/;\s*max-age=0/, 'Must expire legacy cookie');
  assert.match(globalThis.document.cookie, /Secure/, 'Must use Secure flag on https');

  // Token refresh
  globalThis.document.cookie = '';
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ access_token: 'new-jwt-xyz' }),
  });
  await auth.refreshToken();
  assert.doesNotMatch(globalThis.document.cookie, /new-jwt-xyz/, 'refreshToken must not set cookie');

  // Logout
  globalThis.document.cookie = '';
  auth.clearAuthSession();
  assert.match(globalThis.document.cookie, /quizfast_token_v1=;\s*path=\/;\s*max-age=0/);
});
