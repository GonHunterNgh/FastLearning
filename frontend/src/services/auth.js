import { buildSyncDelta, snapshotFromCloudData, mergeCloudChanges } from './syncDiff.js';
import { toast } from './toast.js';
import { clearUserData, getDeletedSetIds, getDeletedFolderIds } from './storage.js';
import { DEMO_SET_IDS } from './defaultSetsData.js';

const TOKEN_KEY = 'quizfast_token_v1';
const USER_KEY = 'quizfast_user_v1';
const OFFLINE_SYNC_QUEUE_KEY = 'quizfast_offline_sync_queue_v1';
const PENDING_RESTORE_KEY_PREFIX = 'quizfast_pending_restored_sets__';
const SYNC_ETAG_KEY = 'quizfast_sync_etag_v1';

let currentSessionGeneration = 0;

export function getOfflineSyncQueue() {
  if (typeof localStorage === 'undefined') return null;
  const raw = localStorage.getItem(OFFLINE_SYNC_QUEUE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

const toCleanIdList = (val) =>
  Array.isArray(val) ? [...new Set(val.map((x) => (x != null ? String(x).trim() : '')).filter(Boolean))] : [];

function extractSyncOptions(options = {}) {
  return {
    restoredSetIds: toCleanIdList(options?.restoredSetIds ?? options?.restored_set_ids),
    restoredFolderIds: toCleanIdList(options?.restoredFolderIds ?? options?.restored_folder_ids),
    deletedSetIds: toCleanIdList(options?.deletedSetIds ?? options?.deleted_set_ids),
    deletedFolderIds: toCleanIdList(options?.deletedFolderIds ?? options?.deleted_folder_ids),
  };
}

function getPendingRestoreStorageKey(ownerId) {
  return `${PENDING_RESTORE_KEY_PREFIX}${String(ownerId ?? 'guest')}`;
}

function readPersistedRestoreIds(ownerId) {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(getPendingRestoreStorageKey(ownerId));
    return raw ? toCleanIdList(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

function writePersistedRestoreIds(ownerId, ids) {
  if (typeof localStorage === 'undefined') return;
  try {
    const key = getPendingRestoreStorageKey(ownerId);
    const clean = toCleanIdList(ids);
    if (clean.length > 0) localStorage.setItem(key, JSON.stringify(clean));
    else localStorage.removeItem(key);
  } catch {}
}

function prunePersistedRestoreIds(ownerId, idsToRemove) {
  const oid = String(ownerId ?? 'guest');
  const removeSet = new Set(toCleanIdList(idsToRemove));
  if (removeSet.size === 0) return;
  const mem = pendingRestoreIntentByOwner.get(oid);
  if (mem) {
    removeSet.forEach((id) => mem.delete(id));
    if (mem.size === 0) pendingRestoreIntentByOwner.delete(oid);
  }
  const remaining = readPersistedRestoreIds(oid).filter((id) => !removeSet.has(id));
  writePersistedRestoreIds(oid, remaining);
}

function getPayloadSignature(payload) {
  if (!payload) return null;
  try {
    const uid = payload.userId ? String(payload.userId) : '';
    const setsSummary = (payload.sets || [])
      .map((s) => (s && s.id ? `${s.id}:${s.updatedAt || ''}:${(s.cards || []).length}` : ''))
      .sort()
      .join('|');
    const foldersSummary = (payload.folders || [])
      .map((f) => (f && f.id ? `${f.id}:${(f.setIds || []).join(',')}` : ''))
      .sort()
      .join('|');
    const opts = extractSyncOptions(payload._syncOptions || payload.syncOptions || {});
    const optsSummary = [
      opts.restoredSetIds.slice().sort().join(','),
      opts.restoredFolderIds.slice().sort().join(','),
      opts.deletedSetIds.slice().sort().join(','),
      opts.deletedFolderIds.slice().sort().join(','),
    ].join(';');
    return `${uid}#${setsSummary}#${foldersSummary}#${optsSummary}`;
  } catch {
    return null;
  }
}

let syncRetryCount = 0;
let syncRetryTimer = null;
let lastEnqueuedSignature = null;
const MAX_QUEUE_RETRIES = 5;

export function enqueueOfflineSync(payload) {
  if (typeof localStorage === 'undefined' || !payload) return;
  const currentUser = getCurrentUser();
  const currentUserId = currentUser?.id ? String(currentUser.id) : null;
  const ownerId = payload.userId ? String(payload.userId) : currentUserId;
  // Strict match immutable owner: payload must have a valid real owner (no fabricated fallback)
  if (!ownerId) return;
  if (currentUserId && String(ownerId) !== currentUserId) return;

  const queueOwner = String(ownerId);
  const signature = getPayloadSignature({ ...payload, userId: queueOwner });
  if (signature && signature !== lastEnqueuedSignature) {
    // New user action / different payload resets the retry counter
    syncRetryCount = 0;
    lastEnqueuedSignature = signature;
  }

  try {
    const syncOptions = extractSyncOptions(payload._syncOptions || payload.syncOptions || {});
    const queueData = {
      sets: payload.sets || [],
      folders: payload.folders || [],
      timestamp: Date.now(),
      userId: queueOwner,
      baseSnapshot: syncSnapshot,
      revisions: syncRevisions,
      syncOptions,
    };
    localStorage.setItem(OFFLINE_SYNC_QUEUE_KEY, JSON.stringify(queueData));
  } catch (e) {
    console.warn('Failed to enqueue offline sync:', e);
  }
}

export function clearOfflineSyncQueue() {
  if (typeof localStorage === 'undefined') return;
  localStorage.removeItem(OFFLINE_SYNC_QUEUE_KEY);
}

export async function processOfflineSyncQueue() {
  const queued = getOfflineSyncQueue();
  if (!queued) return;
  const token = getAuthToken();
  if (!token) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  const currentUser = getCurrentUser();
  const currentUserId = currentUser?.id ? String(currentUser.id) : null;
  // Strict match immutable owner for every queued/pending payload,
  // old missing owner quarantined/cleared WITHOUT sending
  if (!queued.userId) {
    clearOfflineSyncQueue();
    return;
  }
  if (!currentUserId || String(queued.userId) !== currentUserId) {
    return;
  }

  if (syncConflict) return;
  if (queued.baseSnapshot) {
    syncSnapshot = queued.baseSnapshot;
    syncRevisions = queued.revisions || { setRevisions: {}, folderRevisions: {} };
  } else {
    syncConflict = true;
    toast('Có dữ liệu chờ đồng bộ từ phiên bản cũ. Dữ liệu trên máy được giữ lại; cần đối chiếu trước khi gửi.', { type: 'error', key: 'sync' });
    return { success: false, conflict: true };
  }

  const result = await executeCloudSync(
    { sets: queued.sets, folders: queued.folders, userId: queued.userId },
    extractSyncOptions(queued.syncOptions || {})
  );
  if (result?.conflict) return result;
  if (result && result.success) {
    clearOfflineSyncQueue();
    syncRetryCount = 0;
    lastEnqueuedSignature = null;
    if (syncRetryTimer) {
      clearTimeout(syncRetryTimer);
      syncRetryTimer = null;
    }
  } else if (result && result.terminal) {
    clearOfflineSyncQueue();
    syncRetryCount = 0;
    lastEnqueuedSignature = null;
    if (syncRetryTimer) {
      clearTimeout(syncRetryTimer);
      syncRetryTimer = null;
    }
  } else {
    syncRetryCount++;
    if (syncRetryCount <= MAX_QUEUE_RETRIES) {
      const delay = Math.min(1000 * Math.pow(2, syncRetryCount - 1), 30000);
      if (syncRetryTimer) clearTimeout(syncRetryTimer);
      syncRetryTimer = setTimeout(() => {
        syncRetryTimer = null;
        processOfflineSyncQueue();
      }, delay);
      if (typeof syncRetryTimer?.unref === 'function') syncRetryTimer.unref();
    } else {
      if (syncRetryTimer) {
        clearTimeout(syncRetryTimer);
        syncRetryTimer = null;
      }
      // Report exhausted state with manual retry action while retaining local data
      toast('Đồng bộ tự động tạm dừng sau nhiều lần thử không thành công. Dữ liệu trên máy vẫn an toàn.', {
        type: 'error',
        key: 'sync_retry_exhausted',
        duration: 12000,
        action: {
          label: 'Thử lại ngay',
          onClick: () => {
            syncRetryCount = 0;
            processOfflineSyncQueue();
          },
        },
      });
    }
  }
  return result;
}

export function getSyncRetryCount() {
  return syncRetryCount;
}

export function isSyncRetryScheduled() {
  return Boolean(syncRetryTimer);
}

export function getAuthToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function getCurrentUser() {
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function expireLegacyAuthCookie() {
  try {
    if (typeof document === 'undefined') return;
    const secure = typeof location !== 'undefined' && location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `quizfast_token_v1=; path=/; max-age=0; SameSite=Lax${secure}`;
  } catch (_) {}
}

export function setAuthSession(token, user) {
  const previousUser = getCurrentUser();
  const previousToken = getAuthToken();
  const isDifferentUser =
    (previousUser && user && String(previousUser.id) !== String(user.id)) ||
    (!previousUser && user) ||
    (previousUser && !user) ||
    (token && previousToken && token !== previousToken);

  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  }
  if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
  expireLegacyAuthCookie();

  if (isDifferentUser) {
    currentSessionGeneration++;
    // Switching user clears only sync queue/transient state, not study data
    clearOfflineSyncQueue();
    syncRetryCount = 0;
    lastEnqueuedSignature = null;
    if (syncDebounceTimer) {
      clearTimeout(syncDebounceTimer);
      syncDebounceTimer = null;
    }
    if (syncRetryTimer) {
      clearTimeout(syncRetryTimer);
      syncRetryTimer = null;
    }
    syncSnapshot = snapshotFromCloudData(null);
    syncRevisions = { setRevisions: {}, folderRevisions: {} };
    syncConflict = false;
    pendingSyncPayload = null;
    pendingSyncOptions = {};
    pendingRestoreIntentByOwner.clear();
    lastFailedPayload = null;
  }
}

export function clearAuthSession() {
  currentSessionGeneration++;
  const user = getCurrentUser();
  if (user?.id) {
    clearUserData(user.id);
    if (typeof localStorage !== 'undefined') {
      try { localStorage.removeItem(getPendingRestoreStorageKey(user.id)); } catch {}
    }
  }
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  expireLegacyAuthCookie();
  localStorage.removeItem(SYNC_ETAG_KEY);
  localStorage.removeItem('quizlet_jenny_sets_v1');
  localStorage.removeItem('quizlet_folders_v1');
  localStorage.removeItem('quizlet_jenny_active_set_id_v1');
  clearOfflineSyncQueue();
  syncRetryCount = 0;
  lastEnqueuedSignature = null;
  if (syncDebounceTimer) {
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = null;
  }
  if (syncRetryTimer) {
    clearTimeout(syncRetryTimer);
    syncRetryTimer = null;
  }
  syncSnapshot = snapshotFromCloudData(null);
  syncRevisions = {setRevisions:{},folderRevisions:{}};
  syncConflict = false;
  pendingSyncPayload = null;
  pendingSyncOptions = {};
  pendingRestoreIntentByOwner.clear();
  lastFailedPayload = null;
}

export async function logout() {
  const token = getAuthToken();
  if (token) {
    const res = await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.detail || 'Đăng xuất thất bại');
    }
  }
}

export async function deleteCurrentAccount() {
  const token = getAuthToken();
  if (!token) throw new Error('Chưa đăng nhập');

  const user = getCurrentUser();

  const res = await fetch('/api/auth/me', {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Confirm-Delete': 'DELETE_MY_ACCOUNT',
    },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || 'Không thể xóa tài khoản');
  }

  if (user?.id) {
    clearUserData(user.id);
  }
  clearAuthSession();
  return data;
}

export async function fetchAllUsers() {
  const token = getAuthToken();
  if (!token) throw new Error('Chưa đăng nhập');

  const res = await fetch('/api/admin/users', {
    headers: { Authorization: `Bearer ${token}` },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || 'Không thể tải danh sách người dùng');
  }

  return data.users || [];
}

export async function approveUser(userId) {
  const token = getAuthToken();
  if (!token) throw new Error('Chưa đăng nhập');

  const res = await fetch(`/api/admin/users/${userId}/approve`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || 'Lỗi khi phê duyệt người dùng');
  }

  return data;
}

export async function revokeUser(userId) {
  const token = getAuthToken();
  if (!token) throw new Error('Chưa đăng nhập');

  const res = await fetch(`/api/admin/users/${userId}/revoke`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || 'Lỗi khi thu hồi quyền người dùng');
  }

  return data;
}

export async function toggleUserRole(userId) {
  const token = getAuthToken();
  if (!token) throw new Error('Chưa đăng nhập');

  const res = await fetch(`/api/admin/users/${userId}/toggle-role`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || 'Lỗi khi đổi quyền người dùng');
  }

  return data;
}

export async function deleteUser(userId) {
  const token = getAuthToken();
  if (!token) throw new Error('Chưa đăng nhập');

  const res = await fetch(`/api/admin/users/${userId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || 'Lỗi khi xóa người dùng');
  }

  return data;
}

let pendingSyncPayload = null;
let pendingSyncOptions = {};
const pendingRestoreIntentByOwner = new Map();
let syncDebounceTimer = null;
let isSyncInProgress = false;
let pendingWaiters = [];

// Ảnh chụp trạng thái đã xác nhận với server (id -> canonicalJson) — nguồn duy nhất
// để tính dirty sets + deleted_*_ids tại THỜI ĐIỂM GỬI.
let syncSnapshot = snapshotFromCloudData(null);
let syncRevisions = { setRevisions: {}, folderRevisions: {} };
let syncConflict = false;
// Payload của lần sync thất bại gần nhất — chỉ phục vụ nút "Thử lại" trên toast,
// KHÔNG gán vào pendingSyncPayload (finally đang resend → sẽ thành vòng retry vô hạn).
let lastFailedPayload = null;

function commitSyncRevisions(data, sets, folders, deletedSets = [], deletedFolders = []) {
  for (const [items, removed, field] of [[sets, deletedSets, 'setRevisions'], [folders, deletedFolders, 'folderRevisions']]) {
    for (const item of items) {
      if (data[field]?.[item.id]) syncRevisions[field][item.id] = data[field][item.id];
    }
    for (const id of removed) delete syncRevisions[field][id];
  }
}

function coalesceOptions(options) {
  if (!options) return;
  const incoming = extractSyncOptions(options);
  const delSetSet = new Set(incoming.deletedSetIds);
  const delFolderSet = new Set(incoming.deletedFolderIds);

  if (incoming.restoredSetIds.length) {
    const validRestored = incoming.restoredSetIds.filter((id) => !delSetSet.has(id));
    pendingSyncOptions.restoredSetIds = [
      ...new Set([...(pendingSyncOptions.restoredSetIds || []), ...validRestored]),
    ];
    if (pendingSyncOptions.deletedSetIds?.length) {
      const rSet = new Set(validRestored);
      pendingSyncOptions.deletedSetIds = pendingSyncOptions.deletedSetIds.filter((id) => !rSet.has(id));
    }
  }
  if (incoming.restoredFolderIds.length) {
    const validRestored = incoming.restoredFolderIds.filter((id) => !delFolderSet.has(id));
    pendingSyncOptions.restoredFolderIds = [
      ...new Set([...(pendingSyncOptions.restoredFolderIds || []), ...validRestored]),
    ];
    if (pendingSyncOptions.deletedFolderIds?.length) {
      const rFolder = new Set(validRestored);
      pendingSyncOptions.deletedFolderIds = pendingSyncOptions.deletedFolderIds.filter((id) => !rFolder.has(id));
    }
  }
  if (options.isUnload) {
    pendingSyncOptions.isUnload = true;
  }
  if (options.mergedRetry) {
    pendingSyncOptions.mergedRetry = true;
  }
  if (incoming.deletedSetIds.length) {
    pendingSyncOptions.deletedSetIds = [
      ...new Set([...(pendingSyncOptions.deletedSetIds || []), ...incoming.deletedSetIds]),
    ];
    if (pendingSyncOptions.restoredSetIds?.length) {
      pendingSyncOptions.restoredSetIds = pendingSyncOptions.restoredSetIds.filter((id) => !delSetSet.has(id));
    }
  }
  if (incoming.deletedFolderIds.length) {
    pendingSyncOptions.deletedFolderIds = [
      ...new Set([...(pendingSyncOptions.deletedFolderIds || []), ...incoming.deletedFolderIds]),
    ];
    if (pendingSyncOptions.restoredFolderIds?.length) {
      pendingSyncOptions.restoredFolderIds = pendingSyncOptions.restoredFolderIds.filter((id) => !delFolderSet.has(id));
    }
  }
}

async function doExecuteSingleSync(payload, options = {}) {
  const token = getAuthToken();
  if (!token || !payload) return;
  const syncOptsSnapshot = extractSyncOptions(options);
  const payloadWithOpts = { ...payload, _syncOptions: syncOptsSnapshot };
  if (syncConflict) {
    enqueueOfflineSync(payloadWithOpts);
    return { success: false, conflict: true };
  }

  const currentUser = getCurrentUser();
  const currentUserId = currentUser?.id ? String(currentUser.id) : null;
  const payloadOwnerId = payload.userId ? String(payload.userId) : currentUserId;
  if (!currentUserId || !payloadOwnerId || payloadOwnerId !== currentUserId) {
    return { success: false, accountChanged: true };
  }

  const requestOwnerId = currentUserId;
  const requestGen = currentSessionGeneration;
  let httpStatus = 0;

  const isAccountChanged = () => {
    if (currentSessionGeneration !== requestGen) return true;
    if (!getAuthToken()) return true;
    const nowUser = getCurrentUser()?.id ? String(getCurrentUser().id) : null;
    if (!nowUser || nowUser !== requestOwnerId) {
      return true;
    }
    return false;
  };

  try {
    const systemDemoSetIds = new Set(['set-demo']);
    const setsForSync = (payload.sets || []).filter((s) => s && s.id && !systemDemoSetIds.has(s.id));
    const foldersForSync = (payload.folders || [])
      .filter((f) => f && f.id)
      .map((f) => ({
        ...f,
        setIds: (f.setIds || []).filter((id) => !systemDemoSetIds.has(id)),
      }));

    // Item 1: Merge owner-scoped tombstones with explicit options (union), normalize IDs.
    // Legacy global tombstone reads removed entirely, NO compatibility shim.
    const storedSetTombstones = getDeletedSetIds(requestOwnerId) || [];
    const optionSetTombstones = syncOptsSnapshot.deletedSetIds;
    const explicitSetDeletions = [...new Set([...storedSetTombstones, ...optionSetTombstones])]
      .map((id) => (id !== null && id !== undefined ? String(id).trim() : ''))
      .filter(Boolean);

    const storedFolderTombstones = getDeletedFolderIds(requestOwnerId) || [];
    const optionFolderTombstones = syncOptsSnapshot.deletedFolderIds;
    const explicitFolderDeletions = [...new Set([...storedFolderTombstones, ...optionFolderTombstones])]
      .map((id) => (id !== null && id !== undefined ? String(id).trim() : ''))
      .filter(Boolean);

    const optionDeletedSetSet = new Set(optionSetTombstones);
    const optionDeletedFolderSet = new Set(optionFolderTombstones);
    if (explicitSetDeletions.length > 0) {
      prunePersistedRestoreIds(requestOwnerId, explicitSetDeletions);
    }
    const persistedRestoreIds = readPersistedRestoreIds(requestOwnerId);
    const presentSetIds = new Set(setsForSync.map((s) => String(s.id)));
    const restoredSetIds = [...new Set([...syncOptsSnapshot.restoredSetIds, ...persistedRestoreIds])]
      .filter((id) => !optionDeletedSetSet.has(id) && presentSetIds.has(id));
    const restoredFolderIds = syncOptsSnapshot.restoredFolderIds.filter((id) => !optionDeletedFolderSet.has(id));

    const delta = buildSyncDelta(syncSnapshot, setsForSync, foldersForSync, {
      deletedSetIds: explicitSetDeletions,
      deletedFolderIds: explicitFolderDeletions,
      restoredSetIds,
      restoredFolderIds,
    });

    // State không đổi so với server -> đừng gửi request thừa
    if (!delta.changed && restoredFolderIds.length === 0 && restoredSetIds.length === 0) {
      // A no-op successful sync must clear stale queued payload and not requeue forever
      clearOfflineSyncQueue();
      lastFailedPayload = null;
      return { success: true, noop: true, payload };
    }

    const CHUNK_SIZE = 5;
    const setsToSync = delta.sets;
    const totalSets = setsToSync.length;

    if (totalSets <= CHUNK_SIZE) {
      const chunkSetIdSet = new Set(delta.sets.map((s) => String(s.id)));
      const chunkRestoredSetIds = restoredSetIds.filter((id) => chunkSetIdSet.has(id));
      const bodyStr = JSON.stringify({
        sets: delta.sets,
        folders: delta.folders,
        deleted_set_ids: delta.deleted_set_ids,
        deleted_folder_ids: delta.deleted_folder_ids,
        restored_set_ids: chunkRestoredSetIds,
        restored_folder_ids: restoredFolderIds,
        expectedSetRevisions: syncRevisions.setRevisions,
        expectedFolderRevisions: syncRevisions.folderRevisions,
      });

      const useKeepalive = Boolean(options?.isUnload && bodyStr.length < 60000);
      const res = await fetch('/api/sync/delta', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        ...(useKeepalive ? { keepalive: true } : {}),
        body: bodyStr,
      });

      if (isAccountChanged()) {
        return { success: false, accountChanged: true };
      }

      httpStatus = res.status;
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (isAccountChanged()) {
          return { success: false, accountChanged: true };
        }
        const skippedSetIds = new Set(toCleanIdList(data?.skipped_tombstoned_set_ids));
        for (const sid of skippedSetIds) delete delta.snapshot.sets[sid];
        const committedSets = delta.sets.filter((s) => !skippedSetIds.has(String(s.id)));
        const acceptedRestoredIds = chunkRestoredSetIds.filter((id) => !skippedSetIds.has(id));
        prunePersistedRestoreIds(requestOwnerId, [...acceptedRestoredIds, ...delta.deleted_set_ids]);
        syncSnapshot = delta.snapshot;
        commitSyncRevisions(data, committedSets, delta.folders, delta.deleted_set_ids, delta.deleted_folder_ids);
      } else {
        console.warn('Cloud sync rejected:', res.status);
        throw new Error(`HTTP ${res.status}`);
      }
    } else {
      for (let i = 0; i < totalSets; i += CHUNK_SIZE) {
        const chunkSets = setsToSync.slice(i, i + CHUNK_SIZE);
        const isLastChunk = i + CHUNK_SIZE >= totalSets;
        const chunkSetIdSet = new Set(chunkSets.map((s) => String(s.id)));
        const chunkRestoredSetIds = restoredSetIds.filter((id) => chunkSetIdSet.has(id));
        const bodyStr = JSON.stringify({
          sets: chunkSets,
          folders: isLastChunk ? delta.folders : [],
          deleted_set_ids: isLastChunk ? delta.deleted_set_ids : [],
          deleted_folder_ids: isLastChunk ? delta.deleted_folder_ids : [],
          restored_set_ids: chunkRestoredSetIds,
          restored_folder_ids: isLastChunk ? restoredFolderIds : [],
          expectedSetRevisions: syncRevisions.setRevisions,
          expectedFolderRevisions: syncRevisions.folderRevisions,
        });

        const res = await fetch('/api/sync/delta', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: bodyStr,
        });

        if (isAccountChanged()) {
          return { success: false, accountChanged: true };
        }

        httpStatus = res.status;
        if (!res.ok) {
          console.warn('Cloud sync chunk rejected:', res.status);
          throw new Error(`HTTP ${res.status}`);
        }

        const saved = await res.json().catch(() => ({}));
        if (isAccountChanged()) {
          return { success: false, accountChanged: true };
        }

        const skippedSetIds = new Set(toCleanIdList(saved?.skipped_tombstoned_set_ids));
        const committedChunkSets = chunkSets.filter((s) => !skippedSetIds.has(String(s.id)));
        const acceptedChunkRestored = chunkRestoredSetIds.filter((id) => !skippedSetIds.has(id));
        prunePersistedRestoreIds(
          requestOwnerId,
          isLastChunk ? [...acceptedChunkRestored, ...delta.deleted_set_ids] : acceptedChunkRestored
        );
        commitSyncRevisions(
          saved,
          committedChunkSets,
          isLastChunk ? delta.folders : [],
          isLastChunk ? delta.deleted_set_ids : [],
          isLastChunk ? delta.deleted_folder_ids : []
        );

        for (const s of committedChunkSets) {
          if (s && s.id && delta.snapshot.sets[s.id]) {
            syncSnapshot.sets[s.id] = delta.snapshot.sets[s.id];
          }
        }
        if (isLastChunk) {
          syncSnapshot.folders = delta.snapshot.folders;
          for (const id of delta.deleted_set_ids) delete syncSnapshot.sets[id];
          for (const id of delta.deleted_folder_ids) delete syncSnapshot.folders[id];
        }
      }
    }

    lastFailedPayload = null;
    clearOfflineSyncQueue();
    return { success: true, payload };
  } catch (err) {
    console.warn('Cloud sync background error:', err);
    if (isAccountChanged()) {
      return { success: false, accountChanged: true };
    }

    if (httpStatus === 409 && !options.mergedRetry) {
      try {
        const response = await fetch('/api/sync/data', { headers: { Authorization: `Bearer ${token}` } });
        if (!response.ok) throw err;
        const remote = await response.json();
        if (isAccountChanged()) {
          return { success: false, accountChanged: true };
        }
        // Item 2: Merge 409 uses freshest real pendingpayload or actual inflightpayload.
        // Never overwrite App state with synthetic empty.
        const hasRealPending =
          pendingSyncPayload &&
          ((pendingSyncPayload.sets && pendingSyncPayload.sets.length > 0) ||
            (pendingSyncPayload.folders && pendingSyncPayload.folders.length > 0) ||
            (!payload.sets?.length && !payload.folders?.length));
        const pendingOpts = extractSyncOptions(pendingSyncOptions);
        const mergedDeletedSetIds = [...new Set([...syncOptsSnapshot.deletedSetIds, ...pendingOpts.deletedSetIds])];
        const mergedDeletedSetIdSet = new Set(mergedDeletedSetIds);
        const persistedRestoreIdsAt409 = readPersistedRestoreIds(requestOwnerId);
        const mergedRestoredSetIds = [...new Set([
          ...syncOptsSnapshot.restoredSetIds,
          ...pendingOpts.restoredSetIds,
          ...persistedRestoreIdsAt409,
        ])].filter((id) => !mergedDeletedSetIdSet.has(id));
        const mergedRestoredFolderIds = [...new Set([...syncOptsSnapshot.restoredFolderIds, ...pendingOpts.restoredFolderIds])];
        const localToMerge = hasRealPending ? pendingSyncPayload : payload;
        const merged = mergeCloudChanges(syncSnapshot, localToMerge, remote, {
          restoredSetIds: mergedRestoredSetIds,
          restoredFolderIds: mergedRestoredFolderIds,
        });
        syncSnapshot = snapshotFromCloudData(remote);
        syncRevisions = {
          setRevisions: remote.setRevisions || {},
          folderRevisions: remote.folderRevisions || {},
        };
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('sync:merged', {
              detail: {
                ...merged,
                userId: requestOwnerId,
                generation: requestGen,
              },
            })
          );
        }
        const retryOptions = {
          ...options,
          ...pendingSyncOptions,
          restoredSetIds: mergedRestoredSetIds,
          restoredFolderIds: mergedRestoredFolderIds,
          deletedSetIds: mergedDeletedSetIds,
          deletedFolderIds: [...new Set([...syncOptsSnapshot.deletedFolderIds, ...pendingOpts.deletedFolderIds])],
          mergedRetry: true,
        };
        return await doExecuteSingleSync(
          { ...merged, userId: requestOwnerId },
          retryOptions
        );
      } catch (mergeError) {
        if (isAccountChanged()) {
          return { success: false, accountChanged: true };
        }
        syncConflict = true;
        enqueueOfflineSync(payloadWithOpts);
        lastFailedPayload = payloadWithOpts;
        toast(mergeError.message || 'Có chỉnh sửa xung đột. Dữ liệu trên máy được giữ lại.', {
          type: 'error',
          key: 'sync',
          duration: 12000,
        });
        return { success: false, conflict: true };
      }
    }

    lastFailedPayload = payloadWithOpts;

    const isTerminal4xx =
      httpStatus === 400 || httpStatus === 404 || httpStatus === 413 || httpStatus === 422;
    const isAuthError = httpStatus === 401 || httpStatus === 403;

    if (isAuthError) {
      clearOfflineSyncQueue();
      if (httpStatus === 401) {
        clearAuthSession();
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('auth:expired'));
        }
      }
    } else if (isTerminal4xx) {
      clearOfflineSyncQueue();
    } else {
      enqueueOfflineSync(payloadWithOpts);
    }

    const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
    let syncMsg = '';
    if (httpStatus === 401) {
      syncMsg = 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
    } else if (httpStatus === 403) {
      syncMsg = 'Tài khoản đang chờ Quản trị viên duyệt — đồng bộ sẽ tự chạy sau khi được duyệt.';
    } else if (httpStatus === 413) {
      syncMsg = 'Dung lượng dữ liệu đồng bộ vượt quá giới hạn.';
    } else if (httpStatus === 400 || httpStatus === 422) {
      syncMsg = 'Dữ liệu không hợp lệ, không thể đồng bộ lên máy chủ.';
    } else if (httpStatus === 404) {
      syncMsg = 'Không tìm thấy dịch vụ đồng bộ đám mây.';
    } else if (isOffline) {
      syncMsg = 'Bạn đang ngoại tuyến hoặc mất kết nối mạng. Dữ liệu trên máy vẫn an toàn.';
    } else {
      syncMsg = `Đồng bộ đám mây thất bại${httpStatus ? ` (mã ${httpStatus})` : ''} — dữ liệu vẫn còn an toàn trên máy này.`;
    }

    toast(syncMsg, {
      type: 'error',
      key: 'sync',
      duration: 8000,
      action: {
        label: 'Thử lại',
        onClick: () => {
          const p = lastFailedPayload;
          lastFailedPayload = null;
          if (p) executeCloudSync(p, p._syncOptions || {});
        },
      },
    });

    return {
      success: false,
      status: httpStatus,
      terminal: isTerminal4xx,
      authError: isAuthError,
      error: err,
    };
  }
}

let activeInFlightSyncPromise = null;

async function executeCloudSync(payload, options = {}) {
  const token = getAuthToken();
  if (!token) return;
  const currentUser = getCurrentUser();
  const currentUserId = currentUser?.id ? String(currentUser.id) : null;
  const payloadOwnerId = payload?.userId ? String(payload.userId) : currentUserId;
  if (!currentUserId || !payloadOwnerId || payloadOwnerId !== currentUserId) {
    return { success: false, accountChanged: true };
  }

  const requestPayload = payload ? { ...payload, userId: currentUserId } : null;

  // If another sync is ALREADY in-flight:
  // Do NOT start another concurrent fetch! Coalesce payload and queue waiter.
  if (isSyncInProgress) {
    if (requestPayload) {
      pendingSyncPayload = requestPayload;
    }
    coalesceOptions(options);
    return new Promise((resolve) => {
      pendingWaiters.push(resolve);
    });
  }

  isSyncInProgress = true;
  const syncPromise = (async () => {
    let result = null;
    try {
      result = await doExecuteSingleSync(requestPayload, options);
    } finally {
      isSyncInProgress = false;
      activeInFlightSyncPromise = null;
      // Check if another payload arrived while this sync was in flight
      if (pendingSyncPayload && !syncConflict) {
        const nextPayload = pendingSyncPayload;
        const nextOpts = { ...pendingSyncOptions };
        const waiters = pendingWaiters;
        pendingSyncPayload = null;
        pendingSyncOptions = {};
        pendingWaiters = [];

        // Serially drain the next queued payload
        executeCloudSync(nextPayload, nextOpts)
          .then((drainResult) => {
            waiters.forEach((w) => {
              try { w(drainResult); } catch {}
            });
          })
          .catch((err) => {
            waiters.forEach((w) => {
              try { w({ success: false, error: err }); } catch {}
            });
          });
      } else {
        const waiters = pendingWaiters;
        pendingWaiters = [];
        waiters.forEach((w) => {
          try { w(result); } catch {}
        });
      }
    }
    return result;
  })();

  activeInFlightSyncPromise = syncPromise;
  return await syncPromise;
}

export function syncUserData(sets, folders, options = {}) {
  const currentUser = getCurrentUser();
  const currentUserId = currentUser?.id ? String(currentUser.id) : null;
  if (!currentUserId) {
    return;
  }
  const payload = { sets, folders, userId: currentUserId };

  if (options.immediate) {
    if (syncDebounceTimer) {
      clearTimeout(syncDebounceTimer);
      syncDebounceTimer = null;
    }
    return executeCloudSync(payload, options);
  }

  if (syncDebounceTimer) {
    clearTimeout(syncDebounceTimer);
  }

  pendingSyncPayload = payload;
  coalesceOptions(options);

  syncDebounceTimer = setTimeout(() => {
    syncDebounceTimer = null;
    if (pendingSyncPayload) {
      const toSend = pendingSyncPayload;
      const opts = { ...pendingSyncOptions };
      pendingSyncPayload = null;
      pendingSyncOptions = {};
      executeCloudSync(toSend, opts);
    }
  }, 800);
}

syncUserData.recordRestoreIntent = (ownerId, options = {}) => {
  const oid = String(ownerId ?? 'guest');
  const { restoredSetIds, deletedSetIds } = extractSyncOptions(options);
  if (!restoredSetIds.length && !deletedSetIds.length) return;
  const cur = new Set([...(pendingRestoreIntentByOwner.get(oid) || []), ...readPersistedRestoreIds(oid)]);
  restoredSetIds.forEach((id) => cur.add(id));
  deletedSetIds.forEach((id) => cur.delete(id));
  if (cur.size > 0) pendingRestoreIntentByOwner.set(oid, cur);
  else pendingRestoreIntentByOwner.delete(oid);
  writePersistedRestoreIds(oid, [...cur]);
};

syncUserData.peekRestoreIntent = (ownerId) => {
  const oid = String(ownerId ?? 'guest');
  const combined = [...new Set([...(pendingRestoreIntentByOwner.get(oid) || []), ...readPersistedRestoreIds(oid)])];
  return combined.length > 0 ? { restoredSetIds: combined } : undefined;
};

syncUserData.consumeRestoreIntent = syncUserData.peekRestoreIntent;

export async function flushSyncUserData(options = {}) {
  if (syncDebounceTimer) {
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = null;
  }

  if (pendingSyncPayload) {
    const toSend = pendingSyncPayload;
    const opts = { ...pendingSyncOptions, ...options };
    pendingSyncPayload = null;
    pendingSyncOptions = {};
    return await executeCloudSync(toSend, opts);
  }

  if (isSyncInProgress && activeInFlightSyncPromise) {
    return await activeInFlightSyncPromise;
  }

  // Nothing pending and nothing in-flight: return no-op, NEVER manufacture { sets: [], folders: [] }
  return { success: true, noop: true };
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    flushSyncUserData({ isUnload: true });
  });
  window.addEventListener('pagehide', () => {
    flushSyncUserData({ isUnload: true });
  });
  if (typeof document !== 'undefined') {
    if (typeof document.addEventListener === 'function') {
      document.addEventListener('freeze', () => {
        flushSyncUserData({ isUnload: true });
      });
    }
    window.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        flushSyncUserData({ isUnload: true });
      }
    });
  }
  window.addEventListener('online', () => {
    processOfflineSyncQueue();
  });
}

export function getTokenRemainingDays() {
  const token = getAuthToken();
  if (!token) return 0;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return 14;
    // Buffer / atob browser & node polyfill
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const jsonStr = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('utf8');
    const payload = JSON.parse(jsonStr);
    if (!payload.exp) return 14;
    const remainingSeconds = payload.exp - Math.floor(Date.now() / 1000);
    return Math.max(0, remainingSeconds / 86400);
  } catch {
    return 14;
  }
}

// Single-flight refreshToken per originating (generation, userId, token) session identity (Ticket 03)
const refreshTokenFlights = new Map();

export async function refreshToken() {
  const startToken = getAuthToken();
  if (!startToken) return null;
  const startUserId = String(getCurrentUser()?.id ?? '');
  const startGen = currentSessionGeneration;
  const flightKey = `${startGen}:${startUserId}:${startToken}`;

  if (refreshTokenFlights.has(flightKey)) {
    return refreshTokenFlights.get(flightKey);
  }

  const isSameOriginatingSession = () => {
    if (currentSessionGeneration !== startGen) return false;
    const nowToken = getAuthToken();
    if (!nowToken || nowToken !== startToken) return false;
    const nowUserId = String(getCurrentUser()?.id ?? '');
    return nowUserId === startUserId;
  };

  const promise = (async () => {
    try {
      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        headers: { Authorization: `Bearer ${startToken}` },
      });
      if (!isSameOriginatingSession()) return null;
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (!isSameOriginatingSession()) return null;
        if (data && data.access_token) {
          localStorage.setItem(TOKEN_KEY, data.access_token);
          return data.access_token;
        }
      }
    } catch (e) {
      console.warn('Silent token refresh failed:', e);
    }
    return null;
  })();

  const tracked = promise.finally(() => {
    if (refreshTokenFlights.get(flightKey) === tracked) {
      refreshTokenFlights.delete(flightKey);
    }
  });
  refreshTokenFlights.set(flightKey, tracked);
  return tracked;
}

// --- ETag cho /api/sync/data ---
// Server đóng dấu phiên bản (ETag) theo đúng nội dung payload. Client lưu dấu
// này kèm user id; lần tải sau gửi If-None-Match — dữ liệu chưa đổi thì server
// trả 304 rỗng và fetchUserData trả { unchanged: true } để App bỏ qua merge.
function getStoredSyncEtag(userId) {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(SYNC_ETAG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && parsed.userId === userId && typeof parsed.etag === 'string' ? parsed.etag : null;
  } catch {
    return null;
  }
}

function storeSyncEtag(userId, etag) {
  if (!userId || !etag) return;
  try {
    localStorage.setItem(SYNC_ETAG_KEY, JSON.stringify({ userId, etag }));
  } catch {
    // localStorage đầy/không khả dụng: bỏ qua — lần sau tải full như cũ.
  }
}

// Single-flight theo phiên tài khoản (Ticket 13):
// Map key theo session identity để cùng phiên vẫn gộp 1 request, nhưng khi đổi sang
// tài khoản B thì B có flight riêng ngay lập tức và finally của A không xóa flight của B.
const fetchUserDataFlights = new Map();

export async function bootstrapLibrary({sets = [], deletedSetIds = [], deletedFolderIds = []} = {}) {
  const token = getAuthToken();
  if (!token) return;
  const ids = new Set(DEMO_SET_IDS);
  const res = await fetch('/api/sync/bootstrap', {
    method:'POST', headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},
    body:JSON.stringify({sets:sets.filter(s=>ids.has(s.id)),deleted_set_ids:deletedSetIds.filter(id=>ids.has(id)),deleted_folder_ids:deletedFolderIds.filter(id=>id==='folder-demo')}),
  });
  if (!res.ok) { const err = new Error(`HTTP ${res.status}`); err.status=res.status; throw err; }
  localStorage.removeItem(SYNC_ETAG_KEY);
}

export function fetchUserData() {
  const token = getAuthToken();
  if (!token) return Promise.resolve(null);
  const rawUserId = getCurrentUser()?.id ?? null;
  const userIdStr = rawUserId !== null && rawUserId !== undefined ? String(rawUserId) : '';
  const requestGen = currentSessionGeneration;
  const flightKey = userIdStr ? `u:${requestGen}:${userIdStr}` : `t:${requestGen}:${token}`;

  if (fetchUserDataFlights.has(flightKey)) {
    return fetchUserDataFlights.get(flightKey);
  }

  const flightPromise = fetchUserDataOnce({
    startToken: token,
    userId: rawUserId,
    userIdStr,
    requestGen,
  }).finally(() => {
    if (fetchUserDataFlights.get(flightKey) === flightPromise) {
      fetchUserDataFlights.delete(flightKey);
    }
  });

  fetchUserDataFlights.set(flightKey, flightPromise);
  return flightPromise;
}

async function fetchUserDataOnce({ startToken, userId, userIdStr, requestGen }) {
  const isSameAccountSession = () => {
    if (currentSessionGeneration !== requestGen) return false;
    const nowToken = getAuthToken();
    if (!nowToken) return false;
    const nowUserIdStr = String(getCurrentUser()?.id ?? '');
    if (nowUserIdStr !== userIdStr) return false;
    // Nếu phiên không có user.id thì bắt buộc token phải khớp tuyệt đối;
    // nếu có user.id thì cho phép token xoay vòng (refreshToken) trong cùng phiên của đúng user đó.
    if (!userIdStr && nowToken !== startToken) return false;
    return true;
  };

  if (!isSameAccountSession()) return null;

  const etag = getStoredSyncEtag(userId);
  const headers = { Authorization: `Bearer ${startToken}` };
  if (etag) headers['If-None-Match'] = etag;

  let res;
  try {
    res = await fetch('/api/sync/data', { headers });
  } catch (netErr) {
    const err = new Error('Không thể kết nối đến máy chủ.');
    err.isNetworkError = true;
    err.originalError = netErr;
    throw err;
  }

  if (!isSameAccountSession()) return null;
  if (res.status === 304) {
    // Dữ liệu trên server giống hệt bản client đã nhận lần trước.
    let cachedSetIds = [];
    try {
      if (userId) {
        const raw = localStorage.getItem(`quizfast_synced_set_ids_${userId}`);
        if (raw) cachedSetIds = JSON.parse(raw);
      }
    } catch {}
    return { unchanged: true, cachedSetIds };
  }

  if (!res.ok) {
    if (res.status === 401 && isSameAccountSession()) {
      clearAuthSession();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('auth:expired'));
      }
    }
    // Trước đây !res.ok trả về null → App hiểu nhầm là "lần đầu sync" và upload ngược lên.
    // Bây giờ ném lỗi để App hiện toast thay vì âm thầm sai nhánh.
    // Snapshot chỉ được commit ở nhánh res.ok bên dưới — throw tại đây không đụng vào nó.
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  const data = await res.json().catch(() => null);
  if (!isSameAccountSession()) return null;
  if (data && Array.isArray(data.sets)) {
    // Lưu ETag của đúng payload vừa nhận để lần tải sau được 304 khi chưa đổi
    storeSyncEtag(userId, res.headers?.get?.('ETag'));
    try {
      if (userId) {
        localStorage.setItem(`quizfast_synced_set_ids_${userId}`, JSON.stringify(data.sets.map((s) => s.id)));
      }
    } catch {}
    // Nạp snapshot (side effect nội bộ): sync kế tiếp với cùng data sẽ không delta nào phát sinh
    syncSnapshot = snapshotFromCloudData(data);
    syncRevisions = {setRevisions:data.setRevisions || {},folderRevisions:data.folderRevisions || {}};
  }
  // Sliding session: Nếu token còn dưới 5 ngày (của hạn 14 ngày), âm thầm gia hạn thêm 14 ngày
  if (getTokenRemainingDays() < 5) {
    refreshToken().catch(() => {});
  }
  return data;
}

export async function fetchAllSystemSets() {
  try {
    const token = getAuthToken();
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const res = await fetch('/api/sync/all-system-sets', { headers });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    return data?.sets || [];
  } catch (e) {
    console.warn('Error fetching all system sets:', e);
    return null;
  }
}

export async function changeAdminPassword(currentPassword, newPassword) {
  const token = getAuthToken();
  if (!token) throw new Error('Chưa đăng nhập');

  const res = await fetch('/api/admin/change-password', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      current_password: currentPassword,
      new_password: newPassword,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || 'Lỗi khi đổi mật khẩu Quản trị viên');
  }

  if (data.access_token) {
    setAuthSession(data.access_token, getCurrentUser());
  }

  return data;
}

export async function resetUserPassword(userId, newPassword = null) {
  const token = getAuthToken();
  if (!token) throw new Error('Chưa đăng nhập');

  const res = await fetch(`/api/admin/users/${userId}/reset-password`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      new_password: newPassword,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || 'Lỗi khi cấp lại mật khẩu người dùng');
  }

  return data;
}

export async function fetchClassProgress(className = '') {
  const token = getAuthToken();
  if (!token) throw new Error('Chưa đăng nhập');

  const url = className && className !== 'all'
    ? `/api/admin/class-progress?class_name=${encodeURIComponent(className)}`
    : '/api/admin/class-progress';

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || 'Lỗi khi tải tiến độ lớp học');
  }

  return data;
}

export async function assignUserClass(userId, className) {
  const token = getAuthToken();
  if (!token) throw new Error('Chưa đăng nhập');

  const res = await fetch(`/api/admin/users/${userId}/class`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ class_name: className }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || 'Lỗi khi gán lớp cho học viên');
  }

  return data;
}

export async function fetchAdminLearningReport(params = {}) {
  const token = getAuthToken();
  if (!token) throw new Error('Chưa đăng nhập');
  const query = new URLSearchParams(params).toString();
  const res = await fetch(`/api/admin/reports/learning?${query}`, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || 'Lỗi khi tải báo cáo tiến độ học tập.');
  }
  return await res.json();
}

export function getExportReportCsvUrl(params = {}) {
  const token = getAuthToken();
  const query = new URLSearchParams(params).toString();
  return (async () => {
    const res = await fetch(`/api/admin/reports/export-csv?${query}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error('Lỗi khi tải file CSV');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = 'report.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      try { URL.revokeObjectURL(url); } catch (_) {}
      throw err;
    }
    const revokeTimer = setTimeout(() => {
      try { URL.revokeObjectURL(url); } catch (_) {}
    }, 1000);
    revokeTimer?.unref?.();
    return url;
  })();
}

export async function checkApprovalStatus(username) {
  const clean = (username || '').trim();
  if (!clean) return { exists: false, is_approved: false };
  const res = await fetch(`/api/auth/approval-status?username=${encodeURIComponent(clean)}`);
  if (!res.ok) {
    throw new Error(`Không thể kiểm tra trạng thái duyệt (${res.status})`);
  }
  return await res.json();
}

