import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
store.set('quizfast_token_v1', 'test-token');
store.set('quizfast_user_v1', JSON.stringify({ id: 'u1', username: 'learner' }));

const fetchCalls = [];
globalThis.fetch = async (url, options = {}) => {
  fetchCalls.push({ url, options });
  return { ok: true, status: 200, json: async () => ({ success: true }) };
};

const {
  syncUserData,
  fetchUserData,
  getOfflineSyncQueue,
  clearOfflineSyncQueue,
  processOfflineSyncQueue,
  refreshToken,
  getTokenRemainingDays,
  setAuthSession,
  clearAuthSession,
  flushSyncUserData,
} = await import('../src/services/auth.js');
const { addDeletedSetId, getDeletedSetIds, unmarkDeletedSetId } = await import('../src/services/storage.js');

const setA = {
  id: 'set-a',
  title: 'Bộ A',
  description: '',
  createdAt: '2026-10-02T00:00:00.000Z',
  cards: [{ id: 'c1', term: 'hello', definition: 'xin chào' }],
};
const setB = {
  id: 'set-b',
  title: 'Bộ B',
  description: '',
  createdAt: '2026-10-02T00:00:00.000Z',
  cards: [{ id: 'c2', term: 'world', definition: 'thế giới' }],
};
const changedA = { ...setA, cards: [...setA.cards, { id: 'c3', term: 'hi', definition: 'chào' }] };

test('TDD: lần sync đầu gửi toàn bộ set qua /api/sync/delta, không xóa gì', async () => {
  await syncUserData([setA, setB], [], { immediate: true });
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, '/api/sync/delta');
  const body = JSON.parse(fetchCalls[0].options.body);
  assert.deepEqual(body.sets.map((s) => s.id).sort(), ['set-a', 'set-b']);
  assert.deepEqual(body.deleted_set_ids, []);
  assert.ok(fetchCalls[0].options.headers.Authorization === 'Bearer test-token');
});

test('TDD: state không đổi -> KHÔNG gửi request thêm', async () => {
  await syncUserData([setA, setB], [], { immediate: true });
  assert.equal(fetchCalls.length, 1, 'Không được gửi payload thừa');
});

test('TDD: chỉ 1 set đổi -> payload chứa đúng set đó', async () => {
  await syncUserData([changedA, setB], [], { immediate: true });
  assert.equal(fetchCalls.length, 2);
  const body = JSON.parse(fetchCalls[1].options.body);
  assert.deepEqual(body.sets.map((s) => s.id), ['set-a']);
  assert.deepEqual(body.deleted_set_ids, []);
});

test('TDD: xóa 1 set -> payload mang deleted_set_ids, không gửi lại nội dung', async () => {
  store.set('quizlet_deleted_set_ids_v1', JSON.stringify(['foreign-global-set']));
  addDeletedSetId('set-b', 'u1');
  await syncUserData([changedA], [], { immediate: true });
  assert.equal(fetchCalls.length, 3);
  const body = JSON.parse(fetchCalls[2].options.body);
  assert.deepEqual(body.deleted_set_ids, ['set-b']);
  assert.deepEqual(body.sets, []);
});

test('B17: omitting a set without deletion intent does NOT delete it from cloud', async () => {
  store.delete('quizlet_deleted_set_ids_v1');
  store.delete('quizfast_deleted_sets_u_u1');
  const deltaCallsBefore = fetchCalls.filter((c) => c.url === '/api/sync/delta').length;
  await syncUserData([changedA], [], { immediate: true });
  const deltaCallsAfter = fetchCalls.filter((c) => c.url === '/api/sync/delta').length;
  assert.equal(deltaCallsAfter, deltaCallsBefore, 'Omitted set without tombstone must not emit deletion');
});

test('TDD: fetchUserData nạp snapshot -> sync kế tiếp với cùng data không gửi gì', async () => {
  globalThis.fetch = async (url, options = {}) => {
    fetchCalls.push({ url, options });
    return {
      ok: true,
      status: 200,
      json: async () => ({ sets: [changedA], folders: [] }),
    };
  };
  const data = await fetchUserData();
  assert.deepEqual(data.sets.map((s) => s.id), ['set-a']);

  const before = fetchCalls.filter((c) => c.url === '/api/sync/delta').length;
  await syncUserData([changedA], [], { immediate: true });
  const after = fetchCalls.filter((c) => c.url === '/api/sync/delta').length;
  assert.equal(after, before, 'Snapshot đã khớp state thì không delta nào phát sinh');
});

test('TDD: sync fail -> KHÔNG commit snapshot -> lần sau gửi lại đúng set dirty, ok:true mới commit', async () => {
  const deltaCalls = () => fetchCalls.filter((c) => c.url === '/api/sync/delta');
  const lastBody = () => JSON.parse(deltaCalls()[deltaCalls().length - 1].options.body);
  const changedA2 = { ...changedA, cards: [...changedA.cards, { id: 'c4', term: 'hey', definition: 'ê' }] };

  // Server từ chối: ok:false -> snapshot không được commit
  globalThis.fetch = async (url, options = {}) => {
    fetchCalls.push({ url, options });
    return { ok: false, status: 500, json: async () => ({ detail: 'server down' }) };
  };

  const beforeFail = deltaCalls().length;
  await syncUserData([changedA2], [], { immediate: true });
  assert.equal(deltaCalls().length, beforeFail + 1, 'Lần sync fail vẫn phải gửi delta');
  assert.deepEqual(lastBody().sets.map((s) => s.id), ['set-a'], 'set-a dirty so với snapshot changedA');

  // Snapshot chưa commit -> lần sync sau vẫn coi set-a là dirty và gửi lại
  await syncUserData([changedA2], [], { immediate: true });
  assert.equal(deltaCalls().length, beforeFail + 2, 'Fail thì lần sau PHẢI gửi lại (không được bỏ qua)');
  assert.deepEqual(lastBody().sets.map((s) => s.id), ['set-a'], 'Resend vẫn phải chứa đúng set-a dirty');

  // Server ok -> lần này mới commit snapshot
  globalThis.fetch = async (url, options = {}) => {
    fetchCalls.push({ url, options });
    return { ok: true, status: 200, json: async () => ({ success: true }) };
  };
  await syncUserData([changedA2], [], { immediate: true });
  assert.deepEqual(lastBody().sets.map((s) => s.id), ['set-a'], 'Commit vẫn đi qua delta chứa set-a');

  const beforeClean = deltaCalls().length;
  await syncUserData([changedA2], [], { immediate: true });
  assert.equal(deltaCalls().length, beforeClean, 'ok:true đã commit -> state giữ nguyên không delta nào');
});

test('TDD: payload lớn (> 5 sets) được chunk thành từng đợt 5 sets và không có keepalive vô điều kiện', async () => {
  const recordedCalls = [];
  globalThis.fetch = async (url, options = {}) => {
    recordedCalls.push({ url, options });
    return { ok: true, status: 200, json: async () => ({ success: true }) };
  };

  const twelveSets = Array.from({ length: 12 }, (_, i) => ({
    id: `set-bulk-${i}`,
    title: `Bộ bulk ${i}`,
    description: '',
    createdAt: '2026-10-17T00:00:00.000Z',
    cards: [{ id: `card-${i}`, term: `term-${i}`, definition: `def-${i}` }],
  }));

  await syncUserData(twelveSets, [{ id: 'f-1', name: 'Folder 1', setIds: ['set-bulk-0'] }], { immediate: true });

  assert.equal(recordedCalls.length, 3, '12 bộ được chia thành 3 đợt (5 + 5 + 2)');

  const chunk1 = JSON.parse(recordedCalls[0].options.body);
  assert.equal(chunk1.sets.length, 5);
  assert.equal(chunk1.folders.length, 0, 'Các đợt đầu không gửi folders');
  assert.equal(recordedCalls[0].options.keepalive, undefined, 'Đồng bộ thường TUYỆT ĐỐI không bật keepalive');

  const chunk2 = JSON.parse(recordedCalls[1].options.body);
  assert.equal(chunk2.sets.length, 5);
  assert.equal(chunk2.folders.length, 0);

  const chunk3 = JSON.parse(recordedCalls[2].options.body);
  assert.equal(chunk3.sets.length, 2);
  assert.equal(chunk3.folders.length, 1, 'Đợt cuối cùng mới gửi kèm folders');
});

test('TDD: Offline Sync Queue lưu trữ payload khi mạng lỗi 500 và tự động sync lại khi processOfflineSyncQueue', async () => {
  clearOfflineSyncQueue();
  const failingSet = {
    id: 'set-offline-1',
    title: 'Offline Set',
    description: '',
    createdAt: '2026-10-20T00:00:00.000Z',
    cards: [{ id: 'c-off-1', term: 'apple', definition: 'táo' }],
  };

  // Giả lập server lỗi 500
  globalThis.fetch = async (url, options = {}) => {
    return { ok: false, status: 500, json: async () => ({ detail: 'internal error' }) };
  };

  await syncUserData([failingSet], [], { immediate: true });
  const queued = getOfflineSyncQueue();
  assert.ok(queued, 'Payload phải được lưu vào offline queue');
  assert.equal(queued.sets.length, 1);
  assert.equal(queued.sets[0].id, 'set-offline-1');

  // Giả lập server hồi phục 200
  let synced = false;
  globalThis.fetch = async (url, options = {}) => {
    synced = true;
    return { ok: true, status: 200, json: async () => ({ success: true }) };
  };

  await processOfflineSyncQueue();
  assert.ok(synced, 'processOfflineSyncQueue phải gọi fetch sync lên server');
  assert.equal(getOfflineSyncQueue(), null, 'Sau khi sync thành công, queue phải được dọn sạch');
});

test('TDD: Circuit breaker kích hoạt khi 401 hoặc 403, không lưu vào offline queue', async () => {
  clearOfflineSyncQueue();
  const authFailingSet = {
    id: 'set-auth-fail',
    title: 'Auth Fail Set',
    description: '',
    createdAt: '2026-10-20T00:00:00.000Z',
    cards: [{ id: 'c-af-1', term: 'cat', definition: 'mèo' }],
  };

  // Giả lập 401 Unauthorized
  globalThis.fetch = async (url, options = {}) => {
    return { ok: false, status: 401, json: async () => ({ detail: 'token expired' }) };
  };

  await syncUserData([authFailingSet], [], { immediate: true });
  assert.equal(getOfflineSyncQueue(), null, 'Circuit breaker: 401 tuyệt đối không lưu vào offline queue');

  // Giả lập 403 Forbidden
  globalThis.fetch = async (url, options = {}) => {
    return { ok: false, status: 403, json: async () => ({ detail: 'pending approval' }) };
  };

  await syncUserData([authFailingSet], [], { immediate: true });
  assert.equal(getOfflineSyncQueue(), null, 'Circuit breaker: 403 tuyệt đối không lưu vào offline queue');
});

test('TDD: getTokenRemainingDays tính toán đúng số ngày còn lại của token', () => {
  const futureExp = Math.floor(Date.now() / 1000) + 85 * 86400; // 85 ngày nữa
  const payload = Buffer.from(JSON.stringify({ sub: '1', exp: futureExp })).toString('base64');
  const dummyJwt = `header.${payload}.sig`;
  store.set('quizfast_token_v1', dummyJwt);

  const days = getTokenRemainingDays();
  assert.ok(days >= 84 && days <= 86, `Số ngày còn lại phải xấp xỉ 85 (thực tế: ${days})`);
});

test('TDD: refreshToken gọi /api/auth/refresh và cập nhật token mới vào localStorage', async () => {
  const newSecretToken = 'refreshed-new-token-90-days';
  globalThis.fetch = async (url, options = {}) => {
    if (url === '/api/auth/refresh') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: newSecretToken, token_type: 'bearer' }),
      };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };

  const resToken = await refreshToken();
  assert.equal(resToken, newSecretToken);
  assert.equal(store.get('quizfast_token_v1'), newSecretToken, 'Phải cập nhật token mới vào localStorage');
});

test('409 refresh merges remote import with local edit and sends matching revision', async () => {
  store.set('quizfast_token_v1','merge-test');
  store.set('quizfast_user_v1', JSON.stringify({ id: 'u1', username: 'learner' }));
  const base={sets:[{id:'merge',title:'S',cards:[{id:'a',term:'A'}]}],folders:[],setRevisions:{merge:'v1'},folderRevisions:{}};
  const remote={...base,sets:[{id:'merge',title:'S',cards:[{id:'a',term:'A'},{id:'b',term:'B'}]}],setRevisions:{merge:'v2'}};
  let getCount=0;const writes=[];
  globalThis.fetch=async(url,options={})=>{
    if(url==='/api/sync/data')return {ok:true,status:200,json:async()=>getCount++===0?base:remote};
    if(url==='/api/sync/delta') {
      writes.push(JSON.parse(options.body));
      return writes.length===1 ? {ok:false,status:409,json:async()=>({detail:'conflict'})} : {ok:true,status:200,json:async()=>({success:true,setRevisions:{merge:'v3'},folderRevisions:{}})};
    }
    return {ok:true,status:200,json:async()=>({})};
  };
  await fetchUserData();
  const result=await syncUserData([{id:'merge',title:'S',cards:[{id:'a',term:'edited'}]}],[],{immediate:true});
  assert.equal(result.success,true);assert.equal(writes.length,2);
  assert.equal(writes[0].expectedSetRevisions.merge,'v1');
  assert.equal(writes[1].expectedSetRevisions.merge,'v2');
  assert.deepEqual(writes[1].sets[0].cards,[{id:'a',term:'edited'},{id:'b',term:'B'}]);
});

test('TDD: fetchUserData gắn cờ isNetworkError khi mất mạng và gắn status khi lỗi HTTP', async () => {
  // 1. Giả lập mất mạng (TypeError)
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  await assert.rejects(
    async () => {
      await fetchUserData();
    },
    (err) => {
      assert.equal(err.isNetworkError, true, 'Lỗi mạng phải có cờ isNetworkError = true');
      return true;
    }
  );

  // 2. Giả lập HTTP 401
  globalThis.fetch = async () => {
    return { ok: false, status: 401, json: async () => ({ detail: 'Token expired' }) };
  };
  await assert.rejects(
    async () => {
      await fetchUserData();
    },
    (err) => {
      assert.equal(err.status, 401, 'Lỗi HTTP phải đính kèm mã status 401');
      return true;
    }
  );
});

// ---- B17 / B20 / B28 / B31 Regression Test Suite ----

test('B20: legacy ownerless offline sync queue is cleared without sending to server', async () => {
  clearOfflineSyncQueue();
  store.set('quizfast_token_v1', 'test-token');
  store.set('quizfast_user_v1', JSON.stringify({ id: 101, username: 'user101' }));
  store.set(
    'quizfast_offline_sync_queue_v1',
    JSON.stringify({
      sets: [{ id: 'legacy-set', title: 'Legacy', cards: [] }],
      folders: [],
      // no userId or null
    })
  );
  let calledUrl = null;
  globalThis.fetch = async (url) => {
    calledUrl = url;
    return { ok: true, status: 200, json: async () => ({ success: true }) };
  };
  await processOfflineSyncQueue();
  assert.equal(calledUrl, null, 'Legacy ownerless queue must not send to server');
  assert.equal(getOfflineSyncQueue(), null, 'Legacy ownerless queue must be cleared');
});

test('B20: offline queue belonging to user A is never sent under user B session', async () => {
  clearOfflineSyncQueue();
  store.set('quizfast_token_v1', 'token-b');
  store.set('quizfast_user_v1', JSON.stringify({ id: 202, username: 'userB' }));
  store.set(
    'quizfast_offline_sync_queue_v1',
    JSON.stringify({
      sets: [{ id: 'set-of-a', title: 'A Set', cards: [] }],
      folders: [],
      userId: 101, // user A
      baseSnapshot: { sets: {}, folders: {} },
    })
  );
  let calledUrl = null;
  globalThis.fetch = async (url) => {
    calledUrl = url;
    return { ok: true, status: 200, json: async () => ({ success: true }) };
  };
  await processOfflineSyncQueue();
  assert.equal(calledUrl, null, 'User B must not upload user A queued data');
});

test('B20: switching user clears queue and transient state without wiping local study data', () => {
  store.set('quizfast_user_v1', JSON.stringify({ id: 101, username: 'userA' }));
  store.set('quizlet_jenny_sets_v1', JSON.stringify([{ id: 'local-set-1' }]));
  store.set(
    'quizfast_offline_sync_queue_v1',
    JSON.stringify({ sets: [{ id: 's1' }], folders: [], userId: 101 })
  );

  setAuthSession('token-user-b', { id: 202, username: 'userB' });

  assert.ok(store.get('quizlet_jenny_sets_v1'), 'Local study data must be preserved on user switch');
  assert.equal(getOfflineSyncQueue(), null, 'Sync queue must be cleared on user switch');
});

test('B28: single-flight admission enforces max fetch-inflight=1 across concurrent immediate and flush', async () => {
  store.set('quizfast_token_v1', 'test-token');
  store.set('quizfast_user_v1', JSON.stringify({ id: 101, username: 'userA' }));
  let inFlight = 0;
  let maxInFlight = 0;
  globalThis.fetch = async (url, opts = {}) => {
    inFlight++;
    if (inFlight > maxInFlight) maxInFlight = inFlight;
    await new Promise((r) => setTimeout(r, 15));
    inFlight--;
    return { ok: true, status: 200, json: async () => ({ success: true }) };
  };

  const p1 = syncUserData([{ id: 's1', title: '1', cards: [] }], [], { immediate: true });
  const p2 = flushSyncUserData();
  const p3 = syncUserData([{ id: 's2', title: '2', cards: [] }], [], { immediate: true });
  await Promise.all([p1, p2, p3]);

  assert.equal(maxInFlight, 1, `Max fetch in-flight must never exceed 1 (actual: ${maxInFlight})`);
});

test('B28: options restoredFolderIds survive pending across sync calls', async () => {
  store.set('quizfast_token_v1', 'test-token');
  store.set('quizfast_user_v1', JSON.stringify({ id: 101, username: 'userA' }));
  const payloads = [];
  globalThis.fetch = async (url, opts = {}) => {
    if (opts.body) payloads.push(JSON.parse(opts.body));
    await new Promise((r) => setTimeout(r, 10));
    return { ok: true, status: 200, json: async () => ({ success: true }) };
  };

  const p1 = syncUserData([{ id: 's1', title: '1', cards: [] }], [], {
    immediate: true,
    restoredFolderIds: ['f-1'],
  });
  syncUserData([{ id: 's1', title: '1-updated', cards: [] }], [], {
    restoredFolderIds: ['f-2'],
  });
  await p1;
  await flushSyncUserData();

  const allRestored = payloads.flatMap((p) => p.restored_folder_ids || []);
  assert.ok(allRestored.includes('f-1'), 'f-1 must be present in sync payloads');
  assert.ok(allRestored.includes('f-2'), 'f-2 must be preserved across pending calls');
});

test('B31: terminal 4xx errors (400, 404, 413, 422) are non-retry and do not enqueue', async () => {
  store.set('quizfast_token_v1', 'test-token');
  store.set('quizfast_user_v1', JSON.stringify({ id: 101, username: 'userA' }));

  for (const status of [400, 404, 413, 422]) {
    clearOfflineSyncQueue();
    globalThis.fetch = async () => ({
      ok: false,
      status,
      json: async () => ({ detail: `Error ${status}` }),
    });

    const res = await syncUserData([{ id: `bad-${status}`, title: 'Bad', cards: [] }], [], {
      immediate: true,
    });
    assert.equal(getOfflineSyncQueue(), null, `HTTP ${status} must not be enqueued to offline queue`);
    assert.equal(res?.terminal, true, `HTTP ${status} must be classified as terminal`);
  }
});

test('B31: a no-op successful sync clears stale queued payload and returns success', async () => {
  clearOfflineSyncQueue();
  store.set('quizfast_token_v1', 'test-token');
  store.set('quizfast_user_v1', JSON.stringify({ id: 101, username: 'userA' }));
  store.set(
    'quizfast_offline_sync_queue_v1',
    JSON.stringify({
      sets: [{ id: 's1', title: '1', cards: [] }],
      folders: [],
      userId: 101,
      baseSnapshot: { sets: { s1: '{"cards":[],"id":"s1","title":"1"}' }, folders: {} },
    })
  );

  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    return { ok: true, status: 200, json: async () => ({}) };
  };

  const res = await processOfflineSyncQueue();
  assert.equal(fetchCalled, false, 'No-op sync must not fetch');
  assert.equal(res?.success, true, 'No-op sync must return success');
  assert.equal(getOfflineSyncQueue(), null, 'Stale offline queue must be cleared');
});

test('Ticket 03: late refreshToken from user A does not overwrite user B session or revive logged-out token (same-tab and cross-tab)', async () => {
  setAuthSession('token-A-initial', { id: 101, username: 'userA' });

  let resolveRefreshA;
  globalThis.fetch = async (url, options = {}) => {
    if (url === '/api/auth/refresh') {
      return new Promise((resolve) => {
        resolveRefreshA = resolve;
      });
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };

  // 1. User A starts refresh; while in flight, User B logs in
  const refreshPromiseA = refreshToken();
  setAuthSession('token-B-active', { id: 202, username: 'userB' });

  resolveRefreshA({
    ok: true,
    status: 200,
    json: async () => ({ access_token: 'token-A-refreshed-late' }),
  });

  const resultA = await refreshPromiseA;
  assert.equal(resultA, null, 'Late refresh for user A must resolve to null after switch to user B');
  assert.equal(store.get('quizfast_token_v1'), 'token-B-active', 'User B token must not be overwritten by late A refresh');

  // 2. Cross-tab change in localStorage without setAuthSession call also blocks late refresh write
  let resolveRefreshB;
  globalThis.fetch = async () =>
    new Promise((resolve) => {
      resolveRefreshB = resolve;
    });

  const refreshPromiseB = refreshToken();
  // Simulate another tab switching localStorage to User C
  store.set('quizfast_token_v1', 'token-C-from-other-tab');
  store.set('quizfast_user_v1', JSON.stringify({ id: 303, username: 'userC' }));

  resolveRefreshB({
    ok: true,
    status: 200,
    json: async () => ({ access_token: 'token-B-refreshed-late' }),
  });

  const resultB = await refreshPromiseB;
  assert.equal(resultB, null, 'Cross-tab account switch must reject stale refresh');
  assert.equal(store.get('quizfast_token_v1'), 'token-C-from-other-tab');

  // 3. Logout during refresh does not revive token
  setAuthSession('token-D-active', { id: 404, username: 'userD' });
  let resolveRefreshD;
  globalThis.fetch = async () =>
    new Promise((resolve) => {
      resolveRefreshD = resolve;
    });
  const refreshPromiseD = refreshToken();
  clearAuthSession();
  resolveRefreshD({
    ok: true,
    status: 200,
    json: async () => ({ access_token: 'token-D-zombie' }),
  });
  assert.equal(await refreshPromiseD, null);
  assert.equal(store.get('quizfast_token_v1'), undefined, 'Logged out session must stay logged out');

  // 4. Same-session refresh succeeds normally
  setAuthSession('token-E-initial', { id: 505, username: 'userE' });
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ access_token: 'token-E-rotated' }),
  });
  const resultE = await refreshToken();
  assert.equal(resultE, 'token-E-rotated');
  assert.equal(store.get('quizfast_token_v1'), 'token-E-rotated');
});

test('Ticket 13: fetchUserData isolates flights per account session and late finally of A never drops flight of B', async () => {
  setAuthSession('token-user-A', { id: 101, username: 'userA' });

  const pendingFetches = [];
  globalThis.fetch = async (url, options = {}) => {
    if (url === '/api/sync/data') {
      return new Promise((resolve, reject) => {
        pendingFetches.push({ auth: options.headers?.Authorization, resolve, reject });
      });
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };

  // 1. User A calls fetchUserData twice -> coalesced into 1 in-flight request
  const pA1 = fetchUserData();
  const pA2 = fetchUserData();
  assert.equal(pA1, pA2, 'Same session must share single-flight promise');
  assert.equal(pendingFetches.length, 1);
  assert.equal(pendingFetches[0].auth, 'Bearer token-user-A');

  // 2. While A is still in flight, User B logs in and calls fetchUserData twice
  setAuthSession('token-user-B', { id: 202, username: 'userB' });
  const pB1 = fetchUserData();
  const pB2 = fetchUserData();
  assert.notEqual(pA1, pB1, 'User B must get its own separate flight');
  assert.equal(pB1, pB2, 'User B concurrent callers must share User B flight');
  assert.equal(pendingFetches.length, 2);
  assert.equal(pendingFetches[1].auth, 'Bearer token-user-B');

  // 3. A resolves late FIRST -> must return null and its finally() must NOT delete B in-flight slot
  pendingFetches[0].resolve({
    ok: true,
    status: 200,
    headers: { get: () => '"etag-A"' },
    json: async () => ({ sets: [{ id: 'set-of-A', title: 'A Set', cards: [] }], folders: [] }),
  });
  const dataA = await pA1;
  assert.equal(dataA, null, 'Stale flight A must resolve to null after switch to B');

  // Another caller for B while B is still pending must STILL get pB1 (not a 3rd request!)
  const pB3 = fetchUserData();
  assert.equal(pB3, pB1, 'Late finally of A must not evict active flight of B');
  assert.equal(pendingFetches.length, 2);

  // 4. B resolves -> receives B data cleanly
  pendingFetches[1].resolve({
    ok: true,
    status: 200,
    headers: { get: () => '"etag-B"' },
    json: async () => ({ sets: [{ id: 'set-of-B', title: 'B Set', cards: [] }], folders: [] }),
  });
  const dataB = await pB1;
  assert.deepEqual(dataB?.sets?.map((s) => s.id), ['set-of-B']);
});

test('clearAuthSession clears pending offline sync queue so queue never leaks across users', () => {
  localStorage.setItem('quizfast_token_v1', 'valid-mock-token');
  localStorage.setItem('quizfast_user_v1', JSON.stringify({ id: 101, username: 'testuser' }));
  localStorage.setItem('quizfast_offline_sync_queue_v1', JSON.stringify({ userId: '101', sets: [], folders: [] }));
  assert.ok(getOfflineSyncQueue() !== null);

  clearAuthSession();
  assert.equal(getOfflineSyncQueue(), null, 'clearAuthSession must wipe offline sync queue');
});

test('restoredSetIds: sent in matching chunk, offline queue persists it, and skipped_tombstoned_set_ids blocks snapshot commit', async () => {
  clearOfflineSyncQueue();
  setAuthSession('tok-restore', { id: 303, username: 'restoreUser' });

  // Verify unmarkDeletedSetId mirrors unmarkDeletedFolderId
  addDeletedSetId('s-1', 303);
  assert.ok(getDeletedSetIds(303).includes('s-1'));
  unmarkDeletedSetId('s-1', 303);
  assert.ok(!getDeletedSetIds(303).includes('s-1'));

  const makeSet = (id) => ({ id, title: `Title ${id}`, cards: [] });
  const sevenSets = ['s-1', 's-2', 's-3', 's-4', 's-5', 's-6', 's-7'].map(makeSet);

  // 1. Offline failure queues restoredSetIds in syncOptions
  globalThis.fetch = async () => {
    throw new Error('offline');
  };
  const failRes = await syncUserData(sevenSets, [], { immediate: true, restoredSetIds: ['s-1', 's-7'] });
  assert.equal(failRes?.success, false);
  const queued = getOfflineSyncQueue();
  assert.deepEqual(queued?.syncOptions?.restoredSetIds?.sort(), ['s-1', 's-7']);

  // 2. Replay chunks (>5 sets): s-1 sent in chunk 0, s-7 sent in chunk 1; simulate s-7 rejected by tombstone
  const sentChunks = [];
  globalThis.fetch = async (url, opts = {}) => {
    if (url === '/api/sync/delta') {
      const body = JSON.parse(opts.body);
      sentChunks.push(body);
      const ids = body.sets.map((s) => s.id);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          skipped_tombstoned_set_ids: ids.includes('s-7') ? ['s-7'] : [],
        }),
      };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };

  const replayRes = await processOfflineSyncQueue();
  assert.equal(replayRes?.success, true);
  assert.equal(sentChunks.length, 2);
  assert.deepEqual(sentChunks[0].restored_set_ids, ['s-1']);
  assert.deepEqual(sentChunks[1].restored_set_ids, ['s-7']);

  // 3. Subsequent sync WITHOUT s-7 changes would skip s-1 (committed), whereas explicit restore for s-7 still re-sends it because snapshot excluded s-7
  sentChunks.length = 0;
  const retryRes = await syncUserData(sevenSets, [], { immediate: true, restoredSetIds: ['s-7'] });
  assert.equal(retryRes?.success, true);
  assert.equal(sentChunks.length, 1);
  assert.deepEqual(sentChunks[0].sets.map((s) => s.id), ['s-7']);
  assert.deepEqual(sentChunks[0].restored_set_ids, ['s-7']);

  // 4. Durable persisted restore intent survives reload/peek until server accepts (absent from skipped_tombstoned_set_ids)
  syncUserData.recordRestoreIntent(303, { restoredSetIds: ['s-10', 's-11'] });
  syncUserData.recordRestoreIntent(303, { deletedSetIds: ['s-10'] });
  assert.deepEqual(syncUserData.peekRestoreIntent(303), { restoredSetIds: ['s-11'] });
  assert.deepEqual(JSON.parse(store.get('quizfast_pending_restored_sets__303')), ['s-11']);

  // Stale payload sync without s-11 must NOT prune s-11 restore intent
  await syncUserData([{ id: 's-1', title: 'S1', cards: [] }], [], { immediate: true });
  assert.deepEqual(syncUserData.peekRestoreIntent(303), { restoredSetIds: ['s-11'] });
  assert.deepEqual(JSON.parse(store.get('quizfast_pending_restored_sets__303')), ['s-11']);

  // Server skips s-11 -> persisted intent stays in localStorage
  globalThis.fetch = async (url, opts = {}) => {
    if (url === '/api/sync/delta') {
      return { ok: true, status: 200, json: async () => ({ success: true, skipped_tombstoned_set_ids: ['s-11'] }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  await syncUserData([{ id: 's-11', title: 'S11', cards: [] }], [], { immediate: true });
  assert.deepEqual(syncUserData.peekRestoreIntent(303), { restoredSetIds: ['s-11'] });

  // Server accepts s-11 (not in skipped_tombstoned_set_ids) -> persisted intent cleared!
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ success: true, skipped_tombstoned_set_ids: [] }) });
  await syncUserData([{ id: 's-11', title: 'S11', cards: [] }], [], { immediate: true });
  assert.equal(syncUserData.peekRestoreIntent(303), undefined);
  assert.equal(store.get('quizfast_pending_restored_sets__303'), undefined);

  // Per-owner isolation: recording for 404 never wipes 303; clearAuthSession wipes active owner's key
  syncUserData.recordRestoreIntent(303, { restoredSetIds: ['s-12'] });
  syncUserData.recordRestoreIntent(404, { restoredSetIds: ['s-13'] });
  assert.deepEqual(syncUserData.peekRestoreIntent(303), { restoredSetIds: ['s-12'] });
  assert.deepEqual(syncUserData.peekRestoreIntent(404), { restoredSetIds: ['s-13'] });
  setAuthSession('tok-303', { id: 303, username: 'u303' });
  clearAuthSession();
  assert.equal(store.get('quizfast_pending_restored_sets__303'), undefined);
  assert.deepEqual(syncUserData.peekRestoreIntent(404), { restoredSetIds: ['s-13'] });
});

test('409 conflict recovery preserves persisted localStorage restore intent after reload on optionless sync', async () => {
  setAuthSession('tok-409', { id: 'audit-409', username: 'u409' });
  store.set('quizfast_pending_restored_sets__audit-409', JSON.stringify(['s-restore']));

  const restoredSet = { id: 's-restore', title: 'Restored set', cards: [] };
  const deltaBodies = [];
  let dataFetches = 0;

  globalThis.fetch = async (url, opts = {}) => {
    if (url === '/api/sync/data') {
      dataFetches += 1;
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () =>
          dataFetches === 1
            ? { sets: [restoredSet], folders: [], setRevisions: { 's-restore': 'rev-1' } }
            : { sets: [], folders: [], setRevisions: {} },
      };
    }
    if (url === '/api/sync/delta') {
      deltaBodies.push(JSON.parse(opts.body));
      if (deltaBodies.length === 1) {
        return { ok: false, status: 409 };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, skipped_tombstoned_set_ids: [] }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };

  await fetchUserData();
  const result = await syncUserData([restoredSet], [], { immediate: true });

  assert.equal(deltaBodies.length, 2);
  assert.deepEqual(deltaBodies[0].restored_set_ids, ['s-restore']);
  assert.deepEqual(deltaBodies[1].sets.map((s) => s.id), ['s-restore']);
  assert.deepEqual(deltaBodies[1].restored_set_ids, ['s-restore']);
  assert.equal(result.success, true);
  assert.deepEqual(result.payload.sets.map((s) => s.id), ['s-restore']);
  assert.equal(syncUserData.peekRestoreIntent('audit-409'), undefined);
});



