import { getAuthToken, getCurrentUser } from './auth.js';

const currentOwner = () => String(getCurrentUser()?.id ?? 'guest');
const validLimit = value => Number.isInteger(value) && value >= 0 && value <= 200;
const cacheKey = userId => `quizfast_daily_new_limit__${userId}`;
const saveVersions = new Map();

export function getDailyNewLimit(userId = currentOwner()) {
  try {
    const raw = localStorage.getItem(cacheKey(userId));
    const value = raw?.trim() ? Number(raw) : NaN;
    return validLimit(value) ? value : 20;
  } catch {
    return 20;
  }
}

export function notifyStudyPreferences(userId, dailyNewLimit) {
  window.dispatchEvent(new CustomEvent('study:preferences', {
    detail: { userId: String(userId), dailyNewLimit },
  }));
}

function cachePreferences(userId, dailyNewLimit) {
  localStorage.setItem(cacheKey(userId), String(dailyNewLimit));
  notifyStudyPreferences(userId, dailyNewLimit);
  return { dailyNewLimit };
}

export async function loadStudyPreferences(userId = currentOwner()) {
  const owner = String(userId);
  const token = getAuthToken();
  const version = saveVersions.get(owner);
  const cached = () => ({ dailyNewLimit: getDailyNewLimit(owner) });
  if (owner === 'guest' || owner !== currentOwner() || !token) return cached();
  try {
    const response = await fetch('/api/study/preferences', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) return cached();
    const data = await response.json();
    if (owner !== currentOwner() || token !== getAuthToken() || version !== saveVersions.get(owner) || !validLimit(data?.dailyNewLimit)) return cached();
    return cachePreferences(owner, data.dailyNewLimit);
  } catch {
    return cached();
  }
}

export async function saveStudyPreferences(limit, userId = currentOwner()) {
  if (!validLimit(limit)) throw new Error('Nhập số nguyên từ 0 đến 200.');
  const owner = String(userId);
  const token = getAuthToken();
  const assertOwner = () => {
    if (owner !== currentOwner() || token !== getAuthToken()) {
      throw new Error('Tài khoản đã thay đổi. Vui lòng mở lại cài đặt.');
    }
  };
  assertOwner();
  saveVersions.set(owner, (saveVersions.get(owner) ?? 0) + 1);
  if (owner === 'guest') return cachePreferences(owner, limit);
  if (!token) throw new Error('Vui lòng đăng nhập lại để lưu cài đặt.');
  const response = await fetch('/api/study/preferences', {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ dailyNewLimit: limit }),
  });
  if (!response.ok) throw new Error('Không lưu được giới hạn từ mới. Vui lòng thử lại.');
  const data = await response.json();
  assertOwner();
  if (!validLimit(data?.dailyNewLimit)) throw new Error('Máy chủ trả về giới hạn không hợp lệ.');
  return cachePreferences(owner, data.dailyNewLimit);
}
