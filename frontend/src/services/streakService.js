import { getCurrentUser } from './auth.js';

const STREAK_KEY_PREFIX = 'quizfast_streak_v1';
const DEFAULT_DAILY_GOAL = 20;
const MAX_STREAK_FREEZES = 2;
const FREEZE_EARN_INTERVAL = 7;

// Streak theo từng account: trước đây 1 key chung nên acc mới trên cùng máy
// thừa hưởng chuỗi của acc cũ. userId không truyền thì tự lấy từ session.
function streakKeyFor(userId) {
  const uid = userId || getCurrentUser()?.id || 'guest';
  return `${STREAK_KEY_PREFIX}__${uid}`;
}

function addDaysUTC(dateStr, days) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function diffDaysUTC(laterDateStr, earlierDateStr) {
  if (!laterDateStr || !earlierDateStr) return Infinity;
  const [y1, m1, d1] = String(laterDateStr).split('-').map(Number);
  const [y2, m2, d2] = String(earlierDateStr).split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t1 - t2) / (24 * 3600 * 1000));
}

export function todayVN(simulatedDate = null) {
  if (simulatedDate) return simulatedDate;
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

export function yesterdayVN(simulatedDate = null) {
  return addDaysUTC(todayVN(simulatedDate), -1);
}

function readRawStreak(userId) {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(streakKeyFor(userId)) : null;
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function evaluateStreakState(data, today) {
  const rawStreak = Math.max(0, Number(data?.currentStreak) || 0);
  const bestStreak = Math.max(rawStreak, Number(data?.bestStreak) || 0);
  const lastStudyDate = data?.lastStudyDate || null;
  const storedFreezes = Math.min(MAX_STREAK_FREEZES, Math.max(0, Math.trunc(Number(data?.freezesAvailable) || 0)));
  const lastFreezeEarnedAtStreak = Math.max(0, Math.trunc(Number(data?.lastFreezeEarnedAtStreak) || 0));
  const dailyGoal = Math.max(1, Math.trunc(Number(data?.dailyGoal) || DEFAULT_DAILY_GOAL));
  const cardsStudiedToday = lastStudyDate === today ? Math.max(0, Number(data?.cardsStudiedToday) || 0) : 0;

  let currentStreak = rawStreak;
  let freezesAvailable = storedFreezes;
  let freezeUsedToday = data?.freezeUsedDate === today;
  let pendingFreezeConsumption = false;

  if (lastStudyDate && lastStudyDate < today) {
    const gapDays = diffDaysUTC(today, lastStudyDate);
    if (gapDays === 1) {
      // Studied yesterday -> streak intact
    } else if (gapDays === 2 && rawStreak > 0 && storedFreezes > 0) {
      // Missed exactly 1 day -> Streak Freeze saves the streak automatically!
      currentStreak = rawStreak;
      freezesAvailable = storedFreezes - 1;
      freezeUsedToday = true;
      pendingFreezeConsumption = true;
    } else if (gapDays >= 2) {
      // Missed 2+ days or no freeze left -> streak resets
      currentStreak = 0;
    }
  }

  return {
    currentStreak,
    lastStudyDate,
    bestStreak,
    cardsStudiedToday,
    dailyGoal,
    freezesAvailable,
    freezeUsedToday,
    freezeUsedDate: data?.freezeUsedDate || null,
    lastFreezeEarnedAtStreak,
    pendingFreezeConsumption,
  };
}

export function getStreakData(userId, simulatedDate = null) {
  try {
    const today = todayVN(simulatedDate);
    const data = readRawStreak(userId);
    if (!data) {
      return {
        currentStreak: 0,
        lastStudyDate: null,
        bestStreak: 0,
        cardsStudiedToday: 0,
        freezesAvailable: 0,
        freezeUsedToday: false,
        dailyGoal: DEFAULT_DAILY_GOAL,
      };
    }
    const evaluated = evaluateStreakState(data, today);
    return {
      currentStreak: evaluated.currentStreak,
      lastStudyDate: evaluated.lastStudyDate,
      bestStreak: evaluated.bestStreak,
      cardsStudiedToday: evaluated.cardsStudiedToday,
      freezesAvailable: evaluated.freezesAvailable,
      freezeUsedToday: evaluated.freezeUsedToday,
      dailyGoal: evaluated.dailyGoal,
    };
  } catch {
    return {
      currentStreak: 0,
      lastStudyDate: null,
      bestStreak: 0,
      cardsStudiedToday: 0,
      freezesAvailable: 0,
      freezeUsedToday: false,
      dailyGoal: DEFAULT_DAILY_GOAL,
    };
  }
}

export function getStreakInfo(userId, simulatedDate = null, dailyGoalOverride = null) {
  const data = getStreakData(userId, simulatedDate);
  const dailyGoal = Number.isFinite(dailyGoalOverride) && dailyGoalOverride > 0
    ? Math.trunc(dailyGoalOverride)
    : (data.dailyGoal || DEFAULT_DAILY_GOAL);
  const dailyCount = data.cardsStudiedToday || 0;
  const goalProgress = Math.min(100, Math.round((dailyCount / dailyGoal) * 100));
  const isDoneToday = dailyCount >= dailyGoal;

  return {
    currentStreak: data.currentStreak,
    longestStreak: data.bestStreak,
    freezesAvailable: data.freezesAvailable,
    freezeUsedToday: data.freezeUsedToday,
    dailyCount,
    dailyGoal,
    goalProgress,
    isDoneToday,
  };
}

export function recordStudyActivity(cardsCount = 1, userId, simulatedDate = null) {
  try {
    const today = todayVN(simulatedDate);
    const yesterday = yesterdayVN(simulatedDate);
    const raw = readRawStreak(userId);
    const evaluated = evaluateStreakState(raw, today);

    let newStreak = evaluated.currentStreak;
    let cardsToday = evaluated.cardsStudiedToday + cardsCount;
    let freezesAvailable = evaluated.freezesAvailable;
    let freezeUsedDate = evaluated.freezeUsedDate;
    let lastFreezeEarnedAtStreak = evaluated.lastFreezeEarnedAtStreak;
    let streakAdvanced = false;

    if (evaluated.lastStudyDate === today) {
      // Already recorded today, keep streak
      newStreak = Math.max(1, evaluated.currentStreak);
    } else if (evaluated.lastStudyDate === yesterday) {
      // Studied yesterday, increment streak
      newStreak = evaluated.currentStreak + 1;
      cardsToday = cardsCount;
      streakAdvanced = true;
    } else if (evaluated.pendingFreezeConsumption) {
      // Missed 1 day, saved by Streak Freeze -> continue streak & consume 1 freeze
      newStreak = evaluated.currentStreak + 1;
      cardsToday = cardsCount;
      freezeUsedDate = today;
      streakAdvanced = true;
    } else {
      // Missed >= 1 day without freeze, or first time studying
      newStreak = 1;
      cardsToday = cardsCount;
      lastFreezeEarnedAtStreak = 0;
      streakAdvanced = true;
    }

    // Auto-earn 1 Streak Freeze per 7-day streak milestone (cap 2)
    if (
      streakAdvanced &&
      newStreak > 0 &&
      newStreak % FREEZE_EARN_INTERVAL === 0 &&
      newStreak > lastFreezeEarnedAtStreak
    ) {
      freezesAvailable = Math.min(MAX_STREAK_FREEZES, freezesAvailable + 1);
      lastFreezeEarnedAtStreak = newStreak;
    }

    const newBest = Math.max(evaluated.bestStreak || 0, newStreak);
    const freezeUsedToday = freezeUsedDate === today;

    const payload = {
      currentStreak: newStreak,
      lastStudyDate: today,
      bestStreak: newBest,
      cardsStudiedToday: cardsToday,
      dailyGoal: evaluated.dailyGoal,
      freezesAvailable,
      freezeUsedDate,
      freezeUsedToday,
      lastFreezeEarnedAtStreak,
      updatedAt: new Date().toISOString(),
    };

    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(streakKeyFor(userId), JSON.stringify(payload));
    }
    return payload;
  } catch {
    return {
      currentStreak: 1,
      lastStudyDate: todayVN(simulatedDate),
      bestStreak: 1,
      cardsStudiedToday: cardsCount,
      freezesAvailable: 0,
      freezeUsedToday: false,
      dailyGoal: DEFAULT_DAILY_GOAL,
    };
  }
}

/**
 * Hydrate local streak cache from server overview payload (cross-device sync).
 * Merges conservatively so local progress from today is never lost.
 */
export function hydrateStreakFromServer(overview, userId = null, simulatedDate = null) {
  if (!overview || typeof overview !== 'object') {
    return getStreakInfo(userId, simulatedDate);
  }
  try {
    const today = todayVN(simulatedDate);
    const raw = readRawStreak(userId) || {};
    const local = evaluateStreakState(raw, today);

    const serverStreak = Math.max(
      0,
      Math.trunc(Number(overview.currentStreak ?? overview.current_streak ?? 0) || 0)
    );
    const serverBest = Math.max(
      serverStreak,
      Math.trunc(Number(overview.longestStreak ?? overview.longest_streak ?? overview.bestStreak ?? overview.best_streak ?? 0) || 0)
    );
    const serverFreezes = overview.freezesAvailable ?? overview.freezes_available;
    const heatmap = Array.isArray(overview.heatmap) ? overview.heatmap : [];
    let heatmapTodayCount = 0;
    let heatmapLastDate = null;
    for (const entry of heatmap) {
      if (!entry || typeof entry.date !== 'string') continue;
      const d = entry.date.slice(0, 10);
      const cnt = Math.max(0, Math.trunc(Number(entry.count) || 0));
      if (d === today) {
        heatmapTodayCount = Math.max(heatmapTodayCount, cnt);
      }
      if (cnt > 0 && d <= today && (!heatmapLastDate || d > heatmapLastDate)) {
        heatmapLastDate = d;
      }
    }
    const serverDailyCount = Math.max(
      0,
      Math.trunc(
        Number(
          overview.dailyCount ??
            overview.daily_count ??
            overview.cardsStudiedToday ??
            overview.cards_studied_today ??
            heatmapTodayCount
        ) || 0
      )
    );
    const serverDailyGoal = Number(overview.dailyGoal ?? overview.daily_goal);
    const serverLastDate = overview.lastStudyDate || overview.last_study_date || heatmapLastDate || null;

    const mergedLastDate =
      local.lastStudyDate && serverLastDate
        ? (local.lastStudyDate >= serverLastDate ? local.lastStudyDate : serverLastDate)
        : (local.lastStudyDate || serverLastDate);

    const mergedStreak = Math.max(local.currentStreak, serverStreak);
    const mergedBest = Math.max(local.bestStreak, serverBest, mergedStreak);
    // Preserve unspent freeze when local is in pendingFreezeConsumption (1 missed day, old lastStudyDate)
    // so re-evaluating the hydrated payload does not double-spend or drop the protected streak.
    const localStoredFreezes = local.pendingFreezeConsumption
      ? Math.min(MAX_STREAK_FREEZES, local.freezesAvailable + 1)
      : local.freezesAvailable;
    const serverMilestone = Math.floor(mergedStreak / FREEZE_EARN_INTERVAL) * FREEZE_EARN_INTERVAL;
    const milestoneAlreadyCredited =
      local.lastFreezeEarnedAtStreak >= serverMilestone && local.lastFreezeEarnedAtStreak > 0;
    const inferredFreezes = milestoneAlreadyCredited
      ? localStoredFreezes
      : Math.max(localStoredFreezes, Math.floor(mergedStreak / FREEZE_EARN_INTERVAL));
    const hasExplicitServerFreezes =
      serverFreezes !== undefined && serverFreezes !== null && Number.isFinite(Number(serverFreezes));
    const mergedFreezes = hasExplicitServerFreezes
      ? Math.min(MAX_STREAK_FREEZES, Math.max(localStoredFreezes, Math.trunc(Number(serverFreezes))))
      : Math.min(MAX_STREAK_FREEZES, inferredFreezes);
    const mergedCardsToday =
      mergedLastDate === today ? Math.max(local.cardsStudiedToday, serverDailyCount) : local.cardsStudiedToday;
    const mergedDailyGoal =
      Number.isFinite(serverDailyGoal) && serverDailyGoal > 0 ? Math.trunc(serverDailyGoal) : local.dailyGoal;

    const payload = {
      currentStreak: mergedStreak,
      lastStudyDate: mergedLastDate,
      bestStreak: mergedBest,
      cardsStudiedToday: mergedCardsToday,
      dailyGoal: mergedDailyGoal,
      freezesAvailable: mergedFreezes,
      freezeUsedDate: raw.freezeUsedDate || null,
      freezeUsedToday: raw.freezeUsedDate === today,
      lastFreezeEarnedAtStreak: Math.max(
        local.lastFreezeEarnedAtStreak,
        Math.floor(mergedStreak / FREEZE_EARN_INTERVAL) * FREEZE_EARN_INTERVAL
      ),
      updatedAt: new Date().toISOString(),
    };

    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(streakKeyFor(userId), JSON.stringify(payload));
    }
    return getStreakInfo(userId, simulatedDate);
  } catch {
    return getStreakInfo(userId, simulatedDate);
  }
}
