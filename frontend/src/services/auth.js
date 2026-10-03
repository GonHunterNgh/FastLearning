import { computeDeletedIds } from './syncDiff.js';

const TOKEN_KEY = 'quizfast_token_v1';
const USER_KEY = 'quizfast_user_v1';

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

export function setAuthSession(token, user) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearAuthSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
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

export async function register(username, password, fullName = '') {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username,
      password,
      full_name: fullName,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || `Đăng ký thất bại (${res.status})`);
  }

  if (data.access_token && data.user) {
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
// Ảnh chụp lần sync/fetch thành công gần nhất — nguồn tính deleted_*_ids tường minh
let lastSyncedSetIds = null;
let lastSyncedFolderIds = null;

async function executeCloudSync(payload) {
  const token = getAuthToken();
  if (!token || !payload) return;
  isSyncInProgress = true;
  try {
    // Tính deleted ids NGAY TRƯỚC khi gửi, so với snapshot đã commit gần nhất —
    // chặn race "add-then-delete": payload xếp hàng khi snapshot còn cũ mà gửi
    // khi snapshot đã chứa set vừa thêm thì vẫn báo đúng id cần xóa.
    const body = {
      ...payload,
      deleted_set_ids: computeDeletedIds(lastSyncedSetIds, payload.sets),
      deleted_folder_ids: computeDeletedIds(lastSyncedFolderIds, payload.folders),
    };
    const res = await fetch('/api/sync/data', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      lastSyncedSetIds = new Set((payload.sets || []).map((s) => s && s.id).filter(Boolean));
      lastSyncedFolderIds = new Set((payload.folders || []).map((f) => f && f.id).filter(Boolean));
    }
    return data;
  } catch (err) {
    console.warn('Cloud sync background error:', err);
  } finally {
    isSyncInProgress = false;
    // Nếu state thay đổi khi request còn in-flight, gửi snapshot mới nhất
    if (pendingSyncPayload) {
      const next = pendingSyncPayload;
      pendingSyncPayload = null;
      executeCloudSync(next);
    }
  }
}

export function syncUserData(sets, folders, options = {}) {
  // Chỉ xếp hàng sets/folders — deleted ids được tính lúc gửi (executeCloudSync)
  // để luôn so với snapshot lastSynced* mới nhất, không phải snapshot tại thời điểm xếp hàng.
  const payload = { sets, folders };
  pendingSyncPayload = payload;

  if (options.immediate) {
    if (syncDebounceTimer) {
      clearTimeout(syncDebounceTimer);
      syncDebounceTimer = null;
    }
    const toSend = pendingSyncPayload;
    pendingSyncPayload = null;
    return executeCloudSync(toSend);
  }

  if (syncDebounceTimer) {
    clearTimeout(syncDebounceTimer);
  }

  syncDebounceTimer = setTimeout(() => {
    syncDebounceTimer = null;
    if (!isSyncInProgress && pendingSyncPayload) {
      const toSend = pendingSyncPayload;
      pendingSyncPayload = null;
      executeCloudSync(toSend);
    }
  }, 800);
}

export async function flushSyncUserData() {
  if (syncDebounceTimer) {
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = null;
  }
  if (pendingSyncPayload) {
    const toSend = pendingSyncPayload;
    pendingSyncPayload = null;
    return await executeCloudSync(toSend);
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    flushSyncUserData();
  });
  window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushSyncUserData();
    }
  });
}

export async function fetchUserData() {
  const token = getAuthToken();
  if (!token) return null;

  const res = await fetch('/api/sync/data', {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  if (data && Array.isArray(data.sets)) {
    lastSyncedSetIds = new Set(data.sets.map((s) => s && s.id).filter(Boolean));
    lastSyncedFolderIds = new Set((Array.isArray(data.folders) ? data.folders : []).map((f) => f && f.id).filter(Boolean));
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
  try {
    const res = await fetch(`/api/sync/shared-set/${encodeURIComponent(setId)}`);
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    return (data && data.set) || null;
  } catch (e) {
    console.warn('Error fetching shared set:', e);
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

export async function resetUserPassword(userId, newPassword = '123456') {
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

