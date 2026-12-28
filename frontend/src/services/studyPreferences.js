import { getAuthToken, getCurrentUser } from './auth.js';

export const ONBOARDING_GUIDE_VERSION = 2;

const currentOwner = () => String(getCurrentUser()?.id ?? 'guest');
const validLimit = value => Number.isInteger(value) && value >= 0 && value <= 200;
const cacheKey = userId => `quizfast_daily_new_limit__${userId}`;
const profileCacheKey = userId => `quizfast_learning_profile_v2__${userId}`;
const profileDirtyKey = userId => `quizfast_learning_profile_dirty_v2__${userId}`;
const sessionDismissKey = userId => `quizfast_onboarding_session_dismissed_v2__${userId}`;
const saveVersions = new Map();

function isProfileDirty(userId) {
  try {
    return localStorage.getItem(profileDirtyKey(userId)) === '1';
  } catch {
    return false;
  }
}

function setProfileDirty(userId, dirty) {
  try {
    if (dirty) localStorage.setItem(profileDirtyKey(userId), '1');
    else localStorage.removeItem(profileDirtyKey(userId));
  } catch {}
}

const DEFAULT_LEARNING_PROFILE = Object.freeze({
  learningGoal: null,
  currentLevel: null,
  targetLevel: null,
  onboardingGuideVersion: 0,
});

const ALLOWED_CURRENT_LEVELS = {
  ielts: new Set(['ielts_starter', 'ielts_4_5', 'ielts_6_0']),
  toeic: new Set(['toeic_starter', 'toeic_450', 'toeic_650']),
  general: new Set(['general_a1', 'general_b1']),
};
const ALLOWED_TARGET_LEVELS = {
  ielts: new Set(['ielts_6_0', 'ielts_7_0', 'ielts_8_0']),
  toeic: new Set(['toeic_600', 'toeic_750', 'toeic_900']),
  general: new Set(['general_b1', 'general_b2', 'general_c1']),
};

function normalizeLearningProfile(raw) {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_LEARNING_PROFILE };
  const goal = typeof raw.learningGoal === 'string' && ['ielts', 'toeic', 'general'].includes(raw.learningGoal)
    ? raw.learningGoal
    : null;
  const rawCurrent = typeof raw.currentLevel === 'string' && raw.currentLevel.trim()
    ? raw.currentLevel.trim().slice(0, 32)
    : null;
  const rawTarget = typeof raw.targetLevel === 'string' && raw.targetLevel.trim()
    ? raw.targetLevel.trim().slice(0, 32)
    : null;
  const currentLevel = goal && rawCurrent && ALLOWED_CURRENT_LEVELS[goal]?.has(rawCurrent) ? rawCurrent : null;
  const targetLevel = goal && rawTarget && ALLOWED_TARGET_LEVELS[goal]?.has(rawTarget) ? rawTarget : null;
  const ver = Number.isInteger(raw.onboardingGuideVersion) && raw.onboardingGuideVersion >= 0
    ? Math.min(raw.onboardingGuideVersion, ONBOARDING_GUIDE_VERSION)
    : 0;
  return {
    learningGoal: goal,
    currentLevel,
    targetLevel,
    onboardingGuideVersion: ver,
  };
}

export function getDailyNewLimit(userId = currentOwner()) {
  try {
    const raw = localStorage.getItem(cacheKey(userId));
    const value = raw?.trim() ? Number(raw) : NaN;
    return validLimit(value) ? value : 20;
  } catch {
    return 20;
  }
}

export function getLearningProfile(userId = currentOwner()) {
  try {
    const raw = localStorage.getItem(profileCacheKey(userId));
    if (!raw) return { ...DEFAULT_LEARNING_PROFILE };
    return normalizeLearningProfile(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_LEARNING_PROFILE };
  }
}

export function isOnboardingDismissedForSession(userId = currentOwner()) {
  try {
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(sessionDismissKey(userId)) === '1';
  } catch {
    return false;
  }
}

export function dismissOnboardingForSession(userId = currentOwner()) {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(sessionDismissKey(userId), '1');
    }
  } catch {}
}

export function shouldShowOnboardingGuide(userId = currentOwner()) {
  const profile = getLearningProfile(userId);
  if ((profile.onboardingGuideVersion || 0) >= ONBOARDING_GUIDE_VERSION) return false;
  if (isOnboardingDismissedForSession(userId)) return false;
  return true;
}

export function notifyStudyPreferences(userId, dailyNewLimit) {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent('study:preferences', {
    detail: { userId: String(userId), dailyNewLimit },
  }));
}

export function notifyLearningProfile(userId, learningProfile = getLearningProfile(userId)) {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent('study:learning-profile', {
    detail: { userId: String(userId), ...learningProfile },
  }));
}

function cacheLearningProfile(userId, profile) {
  const normalized = normalizeLearningProfile(profile);
  try {
    localStorage.setItem(profileCacheKey(userId), JSON.stringify(normalized));
  } catch {}
  return normalized;
}

function cachePreferences(userId, dailyNewLimit, profileOverride = null) {
  localStorage.setItem(cacheKey(userId), String(dailyNewLimit));
  if (profileOverride) {
    const profile = cacheLearningProfile(userId, profileOverride);
    notifyLearningProfile(userId, profile);
  }
  notifyStudyPreferences(userId, dailyNewLimit);
  return { dailyNewLimit };
}

export async function loadStudyPreferences(userId = currentOwner()) {
  const owner = String(userId);
  const token = getAuthToken();
  const cached = () => ({ dailyNewLimit: getDailyNewLimit(owner) });
  if (owner === 'guest' || owner !== currentOwner() || !token) return cached();

  // If a previous profile PUT failed offline/500, flush it first so server cannot overwrite newer local profile
  if (isProfileDirty(owner)) {
    const localProfile = getLearningProfile(owner);
    await saveLearningProfile(localProfile, owner);
  }

  const version = saveVersions.get(owner);
  try {
    const response = await fetch('/api/study/preferences', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) return cached();
    const data = await response.json();
    if (owner !== currentOwner() || token !== getAuthToken() || version !== saveVersions.get(owner) || !validLimit(data?.dailyNewLimit)) return cached();
    const hasProfileFields = (
      'learningGoal' in data ||
      'currentLevel' in data ||
      'targetLevel' in data ||
      'onboardingGuideVersion' in data
    );
    return cachePreferences(owner, data.dailyNewLimit, hasProfileFields && !isProfileDirty(owner) ? data : null);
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

export async function saveLearningProfile(partial, userId = currentOwner()) {
  const owner = String(userId);
  const token = getAuthToken();
  const prev = getLearningProfile(owner);
  const next = normalizeLearningProfile({ ...prev, ...partial });

  const nextVersion = (saveVersions.get(owner) ?? 0) + 1;
  saveVersions.set(owner, nextVersion);
  cacheLearningProfile(owner, next);
  notifyLearningProfile(owner, next);

  if (owner === 'guest' || !token) {
    return next;
  }

  const payload = {};
  if ('learningGoal' in partial) payload.learningGoal = next.learningGoal;
  if ('currentLevel' in partial) payload.currentLevel = next.currentLevel;
  if ('targetLevel' in partial) payload.targetLevel = next.targetLevel;
  if ('onboardingGuideVersion' in partial) payload.onboardingGuideVersion = next.onboardingGuideVersion;

  if (Object.keys(payload).length === 0) return next;

  try {
    const response = await fetch('/api/study/preferences', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (response.ok) {
      const data = await response.json();
      // Guard against out-of-order responses: only apply if owner, token, and saveVersion still match
      if (owner === currentOwner() && token === getAuthToken() && nextVersion === saveVersions.get(owner)) {
        setProfileDirty(owner, false);
        const synced = cacheLearningProfile(owner, data);
        notifyLearningProfile(owner, synced);
        return synced;
      }
      return getLearningProfile(owner);
    }
    if (owner === currentOwner() && nextVersion === saveVersions.get(owner)) {
      // 4xx validation errors will never succeed on retry -> clear dirty so server truth can recover
      setProfileDirty(owner, response.status >= 500);
    }
  } catch {
    if (owner === currentOwner() && nextVersion === saveVersions.get(owner)) {
      // 4xx validation errors will never succeed on retry -> clear dirty so server truth can recover
      setProfileDirty(owner, response.status >= 500);
    }
  }
  return next;
}
