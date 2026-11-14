import { buildSyncDelta, snapshotFromCloudData, mergeCloudChanges } from './syncDiff.js';
import { toast } from './toast.js';
import { clearUserData, getDeletedSetIds, getDeletedFolderIds } from './storage.js';

const TOKEN_KEY = 'quizfast_token_v1';
const USER_KEY = 'quizfast_user_v1';
const OFFLINE_SYNC_QUEUE_KEY = 'quizfast_offline_sync_queue_v1';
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

export function enqueueOfflineSync(payload) {
  if (typeof localStorage === 'undefined' || !payload) return;
  const currentUserId = getCurrentUser()?.id;
  const ownerId = payload.userId ?? currentUserId;
  // Strict match immutable owner: payload must have a valid owner
  if (!ownerId) return;
  try {
    const queueData = {
      sets: payload.sets || [],
      folders: payload.folders || [],
      timestamp: Date.now(),
      userId: ownerId,
      baseSnapshot: syncSnapshot,
      revisions: syncRevisions,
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

let syncRetryCount = 0;
let syncRetryTimer = null;
const MAX_QUEUE_RETRIES = 5;

export async function processOfflineSyncQueue() {
  const queued = getOfflineSyncQueue();
  if (!queued) return;
  const token = getAuthToken();
  if (!token) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  const currentUserId = getCurrentUser()?.id;
  // Strict match immutable owner for every queued/pending payload,
  // old missing owner quarantined/cleared WITHOUT sending
  if (!queued.userId) {
    clearOfflineSyncQueue();
    return;
  }
  if (!currentUserId || String(queued.userId) !== String(currentUserId)) {
    return;
  }

  if (syncConflict) return;
  if (queued.baseSnapshot) {
    syncSnapshot = queued.baseSnapshot;
    syncRevisions = queued.revisions || {setRevisions:{},folderRevisions:{}};
  } else {
    syncConflict = true;
    toast('Có dữ liệu chờ đồng bộ từ phiên bản cũ. Dữ liệu trên máy được giữ lại; cần đối chiếu trước khi gửi.', {type:'error',key:'sync'});
    return {success:false,conflict:true};
  }
  const result = await executeCloudSync({ sets: queued.sets, folders: queued.folders, userId: queued.userId });
  if (result?.conflict) return result;
  if (result && result.success) {
    clearOfflineSyncQueue();
    syncRetryCount = 0;
    if (syncRetryTimer) {
      clearTimeout(syncRetryTimer);
      syncRetryTimer = null;
    }
  } else if (result && result.terminal) {
    clearOfflineSyncQueue();
    syncRetryCount = 0;
    if (syncRetryTimer) {
      clearTimeout(syncRetryTimer);
      syncRetryTimer = null;
    }
  } else {
    syncRetryCount++;
    if (syncRetryCount <= MAX_QUEUE_RETRIES) {
      const delay = Math.min(1000 * Math.pow(2, syncRetryCount - 1), 15000);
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
    }
  }
  return result;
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

function mirrorTokenCookie(token) {
  try {
    const secure = typeof location !== 'undefined' && location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `quizfast_token_v1=${encodeURIComponent(token)}; path=/; max-age=31536000; SameSite=Lax${secure}`;
  } catch (_) {}
}

export function setAuthSession(token, user) {
  const previousUser = getCurrentUser();
  const isDifferentUser =
    (previousUser && user && String(previousUser.id) !== String(user.id)) ||
    (!previousUser && user) ||
    (previousUser && !user);

  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
    mirrorTokenCookie(token);
  }
  if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));

  if (isDifferentUser) {
    currentSessionGeneration++;
    // Switching user clears only sync queue/transient state, not study data
    clearOfflineSyncQueue();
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
    lastFailedPayload = null;
  }
}

export function clearAuthSession() {
  currentSessionGeneration++;
  const user = getCurrentUser();
  if (user?.id) {
    clearUserData(user.id);
  }
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  try {
    document.cookie = 'quizfast_token_v1=; path=/; max-age=0; SameSite=Lax';
  } catch (_) {}
  localStorage.removeItem(SYNC_ETAG_KEY);
  localStorage.removeItem('quizlet_jenny_sets_v1');
  localStorage.removeItem('quizlet_folders_v1');
  localStorage.removeItem('quizlet_jenny_active_set_id_v1');
  clearOfflineSyncQueue();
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

export async function loginWithGoogle(credential) {
  const res = await fetch('/api/auth/google', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credential, privacy_accepted: true }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || `Đăng nhập Google thất bại (${res.status})`);
  }

  setAuthSession(data.access_token, data.user);
  return data;
}

export async function linkLegacyAccount(legacyUsername, legacyPassword = '') {
  const token = getAuthToken();
  if (!token) throw new Error('Chưa đăng nhập');

  const res = await fetch('/api/auth/link-legacy-account', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      legacy_username: legacyUsername,
      legacy_password: legacyPassword || '',
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || 'Lỗi khi đồng bộ dữ liệu tài khoản cũ');
  }

  return data;
}

export async function deleteCurrentAccount() {
  const token = getAuthToken();
  if (!token) throw new Error('Chưa đăng nhập');

  const user = getCurrentUser();

  const res = await fetch('/api/auth/me', {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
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

export async function login(username, password) {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || `Đăng nhập thất bại (${res.status})`);
  }

  setAuthSession(data.access_token, data.user);
  return data;
}

export async function register(username, password, fullName = '', inviteCode = '') {
  const payload = {
    username,
    password,
    full_name: fullName,
  };
  if (inviteCode) payload.invite_code = inviteCode;

  const res = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || `Đăng ký thất bại (${res.status})`);
  }

  if (data.is_approved && data.access_token) {
    setAuthSession(data.access_token, data.user);
  }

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
let syncDebounceTimer = null;
let isSyncInProgress = false;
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

async function executeCloudSync(payload, options = {}) {
  const token = getAuthToken();
  if (!token || !payload) return;
  if (syncConflict) { enqueueOfflineSync(payload); return {success:false,conflict:true}; }
  isSyncInProgress = true;
  let httpStatus = 0;
  try {
    // Tính delta NGAY TRƯỚC khi gửi, so với snapshot đã commit gần nhất —
    // giữ ngữ nghĩa send-time của P0 (chặn race add-then-delete): payload xếp hàng
    // khi snapshot còn cũ mà gửi khi snapshot đã chứa set vừa thêm thì vẫn báo
    // đúng phần dirty và id cần xóa tại thời điểm request đi.
    // Legacy admin-only fixture is not a user-owned library set.
    const systemDemoSetIds = new Set(['set-demo']);
    const setsForSync = (payload.sets || []).filter((s) => s && s.id && !systemDemoSetIds.has(s.id));
    const foldersForSync = (payload.folders || [])
      .filter((f) => f && f.id)
      .map((f) => ({
        ...f,
        setIds: (f.setIds || []).filter((id) => !systemDemoSetIds.has(id)),
      }));

    const delta = buildSyncDelta(syncSnapshot, setsForSync, foldersForSync);
    const restoredFolderIds = Array.isArray(options?.restoredFolderIds) ? options.restoredFolderIds : [];
    // State không đổi so với server -> đừng gửi request thừa
    if (!delta.changed && restoredFolderIds.length === 0) return;

    const CHUNK_SIZE = 5;
    const setsToSync = delta.sets;
    const totalSets = setsToSync.length;

    if (totalSets <= CHUNK_SIZE) {
      const bodyStr = JSON.stringify({
        sets: delta.sets,
        folders: delta.folders,
        deleted_set_ids: delta.deleted_set_ids,
        deleted_folder_ids: delta.deleted_folder_ids,
        restored_folder_ids: restoredFolderIds,
        expectedSetRevisions: syncRevisions.setRevisions,
        expectedFolderRevisions: syncRevisions.folderRevisions,
      });
      // Trình duyệt (Chrome/Edge/Safari) giới hạn fetch keepalive tối đa 64 KiB (65,536 bytes).
      // Chỉ bật keepalive khi có cờ isUnload VÀ body < 60KB để không bao giờ bị lỗi quota.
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
      const data = await res.json().catch(() => ({}));
      if (getAuthToken() !== token) return {success:false,accountChanged:true};
      httpStatus = res.status;
      if (res.ok) {
        // Chỉ commit snapshot khi server xác nhận — sync fail thì lần sync sau
        // tự phát hiện lại phần dirty so với snapshot cũ.
        syncSnapshot = delta.snapshot;
        commitSyncRevisions(data, delta.sets, delta.folders, delta.deleted_set_ids, delta.deleted_folder_ids);
      } else {
        console.warn('Cloud sync rejected:', res.status);
        throw new Error(`HTTP ${res.status}`);
      }
    } else {
      // Chunking nhiều bộ từ: chia nhỏ 5 bộ/lần gửi để không nghẽn mạng và không vượt trần payload
      for (let i = 0; i < totalSets; i += CHUNK_SIZE) {
        const chunkSets = setsToSync.slice(i, i + CHUNK_SIZE);
        const isLastChunk = i + CHUNK_SIZE >= totalSets;
        const bodyStr = JSON.stringify({
          sets: chunkSets,
          folders: isLastChunk ? delta.folders : [],
          deleted_set_ids: isLastChunk ? delta.deleted_set_ids : [],
          deleted_folder_ids: isLastChunk ? delta.deleted_folder_ids : [],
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
        if (getAuthToken() !== token) return {success:false,accountChanged:true};
        httpStatus = res.status;
        if (!res.ok) {
          console.warn('Cloud sync chunk rejected:', res.status);
          throw new Error(`HTTP ${res.status}`);
        }
        const saved = await res.json().catch(() => ({}));
        commitSyncRevisions(saved, chunkSets, isLastChunk ? delta.folders : [], isLastChunk ? delta.deleted_set_ids : [], isLastChunk ? delta.deleted_folder_ids : []);
        // Commit từng phần đã xác nhận vào snapshot để nếu rớt mạng giữa chừng không gửi lại phần đã sync
        for (const s of chunkSets) {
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
    if (getAuthToken() !== token) return {success:false,accountChanged:true};
    if (httpStatus === 409 && !options.mergedRetry) {
      try {
        const response = await fetch('/api/sync/data', { headers: { Authorization: `Bearer ${token}` } });
        if (!response.ok) throw err;
        const remote = await response.json();
        if (getAuthToken() !== token) return {success:false};
        const merged = mergeCloudChanges(syncSnapshot, pendingSyncPayload || payload, remote);
        syncSnapshot = snapshotFromCloudData(remote);
        syncRevisions = {setRevisions:remote.setRevisions || {},folderRevisions:remote.folderRevisions || {}};
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('sync:merged', {detail: {...merged, userId:getCurrentUser()?.id}}));
        pendingSyncPayload = null;
        return await executeCloudSync(merged, {...options, mergedRetry:true});
      } catch (mergeError) {
        syncConflict = true;
        enqueueOfflineSync(payload);
        lastFailedPayload = payload;
        toast(mergeError.message || 'Có chỉnh sửa xung đột. Dữ liệu trên máy được giữ lại.', {type:'error',key:'sync',duration:12000});
        return {success:false,conflict:true};
      }
    }
    lastFailedPayload = payload;

    // Circuit breaker: Nếu 401 hoặc 403, không lưu vào hàng đợi offline sync (tránh retry lặp vô tận)
    if (httpStatus === 401 || httpStatus === 403) {
      clearOfflineSyncQueue();
      if (httpStatus === 401) {
        clearAuthSession();
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('auth:expired'));
        }
      }
    } else {
      // Lỗi mạng hoặc HTTP >= 500: Lưu vào queue offline để bảo đảm Zero-Loss
      enqueueOfflineSync(payload);
    }

    // Hiện nguyên nhân thật để user tự xử lý đúng cách (401: login lại; 403: chờ duyệt; offline: ngoại tuyến)
    // thay vì câu chung chung khiến mọi lỗi trông giống nhau.
    const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
    const syncMsg =
      httpStatus === 401
        ? 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'
        : httpStatus === 403
          ? 'Tài khoản đang chờ Quản trị viên duyệt — đồng bộ sẽ tự chạy sau khi được duyệt.'
          : isOffline
            ? 'Bạn đang ngoại tuyến hoặc mất kết nối mạng. Dữ liệu trên máy vẫn an toàn.'
            : `Đồng bộ đám mây thất bại${httpStatus ? ` (mã ${httpStatus})` : ''} — dữ liệu vẫn còn an toàn trên máy này.`;
    // key 'sync' dedupe: finally re-send fail tiếp cũng không bắn toast thứ 2
    toast(syncMsg, {
      type: 'error',
      key: 'sync',
      duration: 8000,
      action: {
        label: 'Thử lại',
        onClick: () => {
          const p = lastFailedPayload;
          lastFailedPayload = null;
          if (p) executeCloudSync(p);
        },
      },
    });
  } finally {
    isSyncInProgress = false;
    // Nếu state thay đổi khi request còn in-flight, gửi snapshot mới nhất
    if (pendingSyncPayload && !syncConflict) {
      const next = pendingSyncPayload;
      pendingSyncPayload = null;
      executeCloudSync(next, options);
    }
  }
}

export function syncUserData(sets, folders, options = {}) {
  // Chỉ xếp hàng trạng thái hiện tại — delta (dirty sets + deleted_*_ids) được
  // tính lúc gửi (executeCloudSync) để luôn so với snapshot mới nhất đã commit.
  pendingSyncPayload = { sets, folders };

  if (options.immediate) {
    if (syncDebounceTimer) {
      clearTimeout(syncDebounceTimer);
      syncDebounceTimer = null;
    }
    const toSend = pendingSyncPayload;
    pendingSyncPayload = null;
    return executeCloudSync(toSend, options);
  }

  if (syncDebounceTimer) {
    clearTimeout(syncDebounceTimer);
  }

  syncDebounceTimer = setTimeout(() => {
    syncDebounceTimer = null;
    if (!isSyncInProgress && pendingSyncPayload) {
      const toSend = pendingSyncPayload;
      pendingSyncPayload = null;
      executeCloudSync(toSend, options);
    }
  }, 800);
}

export async function flushSyncUserData(options = {}) {
  if (syncDebounceTimer) {
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = null;
  }
  if (pendingSyncPayload) {
    const toSend = pendingSyncPayload;
    pendingSyncPayload = null;
    return await executeCloudSync(toSend, options);
  }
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

export async function refreshToken() {
  const token = getAuthToken();
  if (!token) return null;
  try {
    const res = await fetch('/api/auth/refresh', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const data = await res.json().catch(() => null);
      if (data && data.access_token) {
        localStorage.setItem(TOKEN_KEY, data.access_token);
        mirrorTokenCookie(data.access_token);
        return data.access_token;
      }
    }
  } catch (e) {
    console.warn('Silent token refresh failed:', e);
  }
  return null;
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

// Single-flight: nhiều caller gọi fetchUserData cùng lúc (effect mount, đổi
// user…) chỉ tạo đúng 1 request — mọi caller dùng chung 1 promise đang bay.
let fetchUserDataInFlight = null;

export async function bootstrapLibrary({sets = [], deletedSetIds = [], deletedFolderIds = []} = {}) {
  const token = getAuthToken();
  if (!token) return;
  const ids = new Set(['set-guest-trial', 'set-guest-fun-daily', 'set-kokoro-trial']);
  const res = await fetch('/api/sync/bootstrap', {
    method:'POST', headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},
    body:JSON.stringify({sets:sets.filter(s=>ids.has(s.id)),deleted_set_ids:deletedSetIds.filter(id=>ids.has(id)),deleted_folder_ids:deletedFolderIds.filter(id=>id==='folder-demo')}),
  });
  if (!res.ok) { const err = new Error(`HTTP ${res.status}`); err.status=res.status; throw err; }
  localStorage.removeItem(SYNC_ETAG_KEY);
}

export function fetchUserData() {
  if (fetchUserDataInFlight) return fetchUserDataInFlight;
  fetchUserDataInFlight = fetchUserDataOnce().finally(() => {
    fetchUserDataInFlight = null;
  });
  return fetchUserDataInFlight;
}

async function fetchUserDataOnce() {
  const token = getAuthToken();
  if (!token) return null;

  const userId = getCurrentUser()?.id ?? null;
  const etag = getStoredSyncEtag(userId);
  const headers = { Authorization: `Bearer ${token}` };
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

  if (getAuthToken() !== token || String(getCurrentUser()?.id ?? '') !== String(userId ?? '')) return null;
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
    if (res.status === 401) {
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

export async function fetchSharedSet(setId) {
  if (!setId) return null;
  const token = getAuthToken();
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`/api/sync/shared-set/${encodeURIComponent(setId)}`, {
    headers,
    signal: AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined,
  });
  if (!res.ok) {
    const errorData = await res.json().catch(() => null);
    const msg = errorData?.detail || (res.status === 403 ? 'Học phần này ở chế độ riêng tư.' : 'Không tìm thấy học phần được chia sẻ.');
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  const data = await res.json().catch(() => null);
  const sharedSet = data?.set;
  if (!sharedSet) {
    throw new Error('Dữ liệu học phần chia sẻ không hợp lệ hoặc đã bị xoá.');
  }
  return sharedSet;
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

export async function changeUserPassword(currentPassword, newPassword) {
  const token = getAuthToken();
  if (!token) throw new Error('Chưa đăng nhập');

  const res = await fetch('/api/auth/change-password', {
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
    throw new Error(data.detail || 'Lỗi khi đổi mật khẩu');
  }

  if (data.access_token) {
    setAuthSession(data.access_token, getCurrentUser());
  }

  return data;
}

export async function requestForgotPassword(username) {
  const res = await fetch('/api/auth/forgot-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || 'Lỗi khi gửi yêu cầu cấp lại mật khẩu');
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
    const a = document.createElement('a');
    a.href = url;
    a.download = 'report.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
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


