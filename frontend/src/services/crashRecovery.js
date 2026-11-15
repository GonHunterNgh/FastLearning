// Crash Guard & Emergency Recovery utilities (pure JS module for runtime & Node ESM unit tests)

export const CRASH_GUARD_KEY = 'qf_crash_guard_v1';
export const SAFE_MODE_KEY = 'qf_safe_mode';
export const MODE_BREADCRUMB_KEY = 'qf_last_mode_breadcrumb_v1';
export const CHUNK_RELOAD_GUARD_KEY = 'qf_chunk_reload_guard_v1';

// Keys cleared during "Về trang chủ an toàn" — NEVER includes quizlet_jenny_sets_v1, quizlet_folders_v1, or auth keys!
export const EPHEMERAL_RECOVERY_KEYS = [
  'quizlet_study_mode_v1',
  'quizlet_jenny_active_set_id_v1',
  'quizfast_session_progress_v1',
  'quizfast_create_set_draft_v1',
  MODE_BREADCRUMB_KEY,
];

export function recordCrashAndCheckSafeMode(error, scope = 'root', setId = null) {
  try {
    const now = Date.now();
    const setTag = setId && setId !== 'none' ? `:${setId}` : '';
    const fingerprint = `${scope}${setTag}:${error?.name || 'Error'}:${String(error?.message || '').slice(0, 80)}`;
    let guard = null;
    try {
      const raw = localStorage.getItem(CRASH_GUARD_KEY);
      if (raw) guard = JSON.parse(raw);
    } catch {}

    if (
      guard &&
      typeof guard === 'object' &&
      now - (guard.windowStart || 0) < 60000 &&
      guard.fingerprint === fingerprint
    ) {
      const nextCount = (Number(guard.count) || 1) + 1;
      const updated = { count: nextCount, windowStart: guard.windowStart, fingerprint, lastAt: now };
      localStorage.setItem(CRASH_GUARD_KEY, JSON.stringify(updated));
      if (nextCount >= 2) {
        localStorage.setItem(SAFE_MODE_KEY, '1');
        try {
          localStorage.setItem('quizlet_study_mode_v1', 'learn');
        } catch {}
        return { count: nextCount, safeModeTriggered: true, fingerprint };
      }
      return { count: nextCount, safeModeTriggered: false, fingerprint };
    }

    const initial = { count: 1, windowStart: now, fingerprint, lastAt: now };
    localStorage.setItem(CRASH_GUARD_KEY, JSON.stringify(initial));
    return { count: 1, safeModeTriggered: false, fingerprint };
  } catch {
    return { count: 1, safeModeTriggered: false, fingerprint: 'unknown' };
  }
}

export function clearCrashGuard() {
  try {
    localStorage.removeItem(CRASH_GUARD_KEY);
    localStorage.removeItem(SAFE_MODE_KEY);
  } catch {}
}

export function emergencySafeReset({ navigate = true } = {}) {
  try {
    for (const k of EPHEMERAL_RECOVERY_KEYS) {
      try {
        localStorage.removeItem(k);
      } catch {}
    }
    try {
      localStorage.setItem('quizlet_study_mode_v1', 'learn');
      localStorage.setItem(SAFE_MODE_KEY, '1');
      localStorage.removeItem(CRASH_GUARD_KEY);
    } catch {}
  } catch {}

  if (navigate && typeof window !== 'undefined') {
    window.location.replace('/home?recovery=1');
  }
}

export function emergencyLogout({ navigate = true } = {}) {
  try {
    localStorage.removeItem('quizfast_user_v1');
    localStorage.removeItem('quizfast_token_v1');
    for (const k of EPHEMERAL_RECOVERY_KEYS) {
      try {
        localStorage.removeItem(k);
      } catch {}
    }
    localStorage.removeItem(CRASH_GUARD_KEY);
    localStorage.removeItem(SAFE_MODE_KEY);
  } catch {}

  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.clear();
    }
  } catch {}

  if (navigate && typeof window !== 'undefined') {
    window.location.replace('/?auth=login');
  }
}

export async function clearCacheAndHardReload() {
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((reg) => reg.unregister().catch(() => {})));
    }
  } catch {}

  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((key) => window.caches.delete(key).catch(() => {})));
    }
  } catch {}

  try {
    sessionStorage.removeItem(CHUNK_RELOAD_GUARD_KEY);
  } catch {}

  if (typeof window !== 'undefined') {
    window.location.reload();
  }
}

export function isChunkLoadError(error) {
  const msg = String(error?.message || error || '');
  return (
    msg.includes('Failed to fetch dynamically imported module') ||
    msg.includes('Importing a module script failed') ||
    msg.includes('Loading chunk') ||
    msg.includes('ChunkLoadError') ||
    /Unable to preload CSS/i.test(msg)
  );
}
