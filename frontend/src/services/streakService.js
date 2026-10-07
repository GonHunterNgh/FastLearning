import { getTodayDateString } from './srsEngine';
import { getCurrentUser } from './auth';

const STREAK_KEY_PREFIX = 'quizfast_streak_v1';

// Streak theo từng account: trước đây 1 key chung nên acc mới trên cùng máy
// thừa hưởng chuỗi của acc cũ. userId không truyền thì tự lấy từ session.
function streakKeyFor(userId) {
  const uid = userId || getCurrentUser()?.id || 'guest';
  return `${STREAK_KEY_PREFIX}__${uid}`;
}

function getYesterdayDateString() {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getStreakData(userId) {
  try {
    const raw = localStorage.getItem(streakKeyFor(userId));
    if (!raw) {
      return {
        currentStreak: 0,
        lastStudyDate: null,
        bestStreak: 0,
        cardsStudiedToday: 0,
      };
    }
    const data = JSON.parse(raw);
    const today = getTodayDateString();
    const yesterday = getYesterdayDateString();

    // Check if streak was broken (last study was before yesterday)
    let currentStreak = data.currentStreak || 0;
    if (data.lastStudyDate && data.lastStudyDate < yesterday) {
      currentStreak = 0;
    }

    return {
      currentStreak,
      lastStudyDate: data.lastStudyDate || null,
      bestStreak: data.bestStreak || 0,
      cardsStudiedToday: data.lastStudyDate === today ? (data.cardsStudiedToday || 0) : 0,
    };
  } catch (e) {
    return { currentStreak: 0, lastStudyDate: null, bestStreak: 0, cardsStudiedToday: 0 };
  }
}

export function recordStudyActivity(cardsCount = 1, userId) {
  try {
    const current = getStreakData(userId);
    const today = getTodayDateString();
    const yesterday = getYesterdayDateString();

    let newStreak = current.currentStreak;
    let cardsToday = current.cardsStudiedToday + cardsCount;

    if (current.lastStudyDate === today) {
      // Already recorded today, keep streak
      newStreak = Math.max(1, current.currentStreak);
    } else if (current.lastStudyDate === yesterday) {
      // Studied yesterday, increment streak
      newStreak = current.currentStreak + 1;
      cardsToday = cardsCount;
    } else {
      // Missed at least 1 day or first time
      newStreak = 1;
      cardsToday = cardsCount;
    }

    const newBest = Math.max(current.bestStreak || 0, newStreak);

    const payload = {
      currentStreak: newStreak,
      lastStudyDate: today,
      bestStreak: newBest,
      cardsStudiedToday: cardsToday,
      updatedAt: new Date().toISOString(),
    };

    localStorage.setItem(streakKeyFor(userId), JSON.stringify(payload));
    return payload;
  } catch (e) {
    return { currentStreak: 1, lastStudyDate: getTodayDateString(), bestStreak: 1, cardsStudiedToday: cardsCount };
  }
}
