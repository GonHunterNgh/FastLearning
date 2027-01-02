import { getTodayDateString, parseDate, addDays, isCardNew } from './srsEngine.js';
import { syncStudyActivity } from './api.js';

const ACTIVITY_STORAGE_KEY = 'quizfast_daily_activity_v1';
const CEFR_ORDER = ['A1', 'A2', 'B1', 'B2', 'C1'];

/**
 * Ghi nhận số lượng thẻ học vào ngày hôm nay để vẽ Heatmap chính xác
 * và đồng bộ hoạt động học lên server (N4 fix).
 */
export function recordDailyActivity(cardsCount = 1, options = {}) {
  try {
    const today = getTodayDateString();
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(ACTIVITY_STORAGE_KEY) : null;
    const history = raw ? JSON.parse(raw) : {};

    history[today] = (history[today] || 0) + cardsCount;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(ACTIVITY_STORAGE_KEY, JSON.stringify(history));
    }

    try {
      if (typeof syncStudyActivity === 'function') {
        syncStudyActivity({
          date: today,
          cards_studied: cardsCount,
          reviews_count: cardsCount,
          correct_count: options?.correct ? cardsCount : 0,
          incorrect_count: options?.incorrect ? cardsCount : 0,
        }).catch(() => {});
      }
    } catch {}

    return history;
  } catch {
    return {};
  }
}

/**
 * Lấy lịch sử hoạt động hàng ngày từ localStorage
 */
function getDailyActivityHistory() {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(ACTIVITY_STORAGE_KEY) : null;
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

/**
 * Dự báo số từ đến hạn ôn tập trong 14 ngày tới (từ hôm nay -> +13 ngày).
 * Các thẻ đã học quá hạn (dueDate < todayStr) được gộp vào cột Hôm nay (kèm overdueCount).
 */
export function computeReviewForecast14Days(sets = [], todayStr = getTodayDateString()) {
  const validSets = Array.isArray(sets) ? sets : [];
  const days = [];
  const byDate = new Map();

  for (let offset = 0; offset < 14; offset++) {
    const dateStr = addDays(todayStr, offset);
    const d = parseDate(dateStr);
    const dayOfMonth = d.getUTCDate();
    const month = d.getUTCMonth() + 1;
    const entry = {
      date: dateStr,
      offset,
      dayOfMonth,
      month,
      label: `${String(dayOfMonth).padStart(2, '0')}/${String(month).padStart(2, '0')}`,
      isToday: offset === 0,
      count: 0,
      overdueCount: 0,
    };
    days.push(entry);
    byDate.set(dateStr, entry);
  }

  for (const s of validSets) {
    if (!s || !Array.isArray(s.cards)) continue;
    for (const card of s.cards) {
      if (!card || !card.srs || isCardNew(card)) continue;
      const dueDate = card.srs.dueDate;
      if (!dueDate || typeof dueDate !== 'string') continue;

      if (dueDate <= todayStr) {
        days[0].count += 1;
        if (dueDate < todayStr) {
          days[0].overdueCount += 1;
        }
      } else if (byDate.has(dueDate)) {
        byDate.get(dueDate).count += 1;
      }
    }
  }

  return days;
}

/**
 * Thống kê tỷ lệ thành thạo theo chuẩn CEFR (A1–C1, tự thêm C2 nếu có thẻ C2).
 */
export function computeCefrMastery(sets = []) {
  const validSets = Array.isArray(sets) ? sets : [];
  const buckets = new Map(
    CEFR_ORDER.map((level) => [
      level,
      { level, total: 0, mastered: 0, learning: 0, newCount: 0, masteryPercent: 0 },
    ])
  );
  const c2Bucket = { level: 'C2', total: 0, mastered: 0, learning: 0, newCount: 0, masteryPercent: 0 };

  for (const s of validSets) {
    if (!s || !Array.isArray(s.cards)) continue;
    for (const card of s.cards) {
      if (!card) continue;
      const rawCefr = String(card.cefr || '').trim().toUpperCase();
      if (!rawCefr) continue;
      const target = buckets.get(rawCefr) || (rawCefr === 'C2' ? c2Bucket : null);
      if (!target) continue;

      const stage = Number(card?.srs?.stage) || 0;
      target.total += 1;
      if (stage >= 3) {
        target.mastered += 1;
      } else if (stage === 1 || stage === 2 || !isCardNew(card)) {
        target.learning += 1;
      } else {
        target.newCount += 1;
      }
    }
  }

  const result = [...buckets.values()];
  if (c2Bucket.total > 0) {
    result.push(c2Bucket);
  }

  for (const item of result) {
    item.masteryPercent = item.total > 0 ? Math.round((item.mastered / item.total) * 100) : 0;
  }

  return result;
}

/**
 * Tính toán số liệu phân tích cá nhân cho học viên
 * @param {Array} sets - Danh sách học phần của người dùng
 * @param {Object} streakData - Dữ liệu streak { currentStreak, cardsStudiedToday, freezesAvailable, ... }
 * @param {string} todayStrOverride - Optional YYYY-MM-DD for deterministic tests
 */
export function getPersonalAnalytics(sets = [], streakData = null, todayStrOverride = null) {
  const validSets = Array.isArray(sets) ? sets : [];

  let totalCards = 0;
  let masteredCount = 0; // Stage >= 3
  let learningCount = 0; // Stage 1 hoặc 2
  let newCount = 0;      // Stage 0 hoặc chưa học

  // 6 cấp độ IPU: [Mới học, Nhớ tạm, Quen dần, Đã thuộc, Nhớ sâu, Thành thạo]
  const ipuDistribution = [
    { stage: 0, label: 'Chưa học', interval: 'Chưa ôn', count: 0, color: '#939bb4' },
    { stage: 1, label: 'Nhớ tạm', interval: 'Sau 1 ngày', count: 0, color: '#38bdf8' },
    { stage: 2, label: 'Quen dần', interval: 'Sau 2 ngày', count: 0, color: '#6366f1' },
    { stage: 3, label: 'Đã thuộc', interval: 'Sau 4 ngày', count: 0, color: '#a855f7' },
    { stage: 4, label: 'Nhớ sâu', interval: 'Sau 1 tuần', count: 0, color: '#ec4899' },
    { stage: 5, label: 'Thành thạo', interval: 'Sau 2-4 tuần', count: 0, color: '#23c289' },
  ];

  // Map đếm ngày học từ dữ liệu thẻ (lastReviewedDate hoặc lastAdvancedDate)
  const cardDateActivity = {};

  for (const s of validSets) {
    if (!Array.isArray(s.cards)) continue;

    for (const card of s.cards) {
      totalCards++;
      const stage = card?.srs?.stage ?? 0;
      const state = card?.srs?.state;

      // Phân loại tổng quát
      if (stage >= 3) {
        masteredCount++;
      } else if (stage === 1 || stage === 2) {
        learningCount++;
      } else {
        newCount++;
      }

      // Phân bổ chu kỳ IPU
      if (stage === 0 || !card?.srs || state === 'new') {
        ipuDistribution[0].count++;
      } else if (stage === 1) {
        ipuDistribution[1].count++;
      } else if (stage === 2) {
        ipuDistribution[2].count++;
      } else if (stage === 3) {
        ipuDistribution[3].count++;
      } else if (stage === 4) {
        ipuDistribution[4].count++;
      } else if (stage >= 5) {
        ipuDistribution[5].count++;
      }

      // Đếm lịch sử từ card srs
      const revDate = card?.srs?.lastReviewedDate || card?.srs?.lastAdvancedDate;
      if (revDate) {
        cardDateActivity[revDate] = (cardDateActivity[revDate] || 0) + 1;
      }
    }
  }

  // Tỷ lệ ghi nhớ / thành thạo (% Mastery)
  const masteryPercentage = totalCards > 0 ? Math.round((masteredCount / totalCards) * 100) : 0;

  // Lấy lịch sử 30 ngày gần nhất (neo theo ngày GMT+7, UTC arithmetic tránh lệch DST)
  const storedHistory = getDailyActivityHistory();
  const todayStr = todayStrOverride || getTodayDateString();

  const activityLast30Days = [];

  for (let i = 29; i >= 0; i--) {
    const dateStr = addDays(todayStr, -i);
    const d = parseDate(dateStr);

    // Lấy số lớn hơn giữa lịch sử append-only (recordDailyActivity) và số suy từ
    // lastReviewedDate của thẻ: nguồn suy diễn chỉ tính mỗi thẻ ở lần ôn gần nhất
    // nên ngày cũ sẽ tụt khi thẻ được ôn lại vào ngày khác; max() tránh đếm trùng.
    let count = Math.max(storedHistory[dateStr] || 0, cardDateActivity[dateStr] || 0);

    // Nếu là hôm nay, kết hợp với cardsStudiedToday từ streakData
    if (dateStr === todayStr && streakData?.cardsStudiedToday) {
      count = Math.max(count, streakData.cardsStudiedToday);
    }

    // Phân cấp mức độ (Level 0..4) cho Heatmap
    let level = 0;
    if (count > 30) level = 4;
    else if (count >= 16) level = 3;
    else if (count >= 6) level = 2;
    else if (count >= 1) level = 1;

    activityLast30Days.push({
      date: dateStr,
      dayOfMonth: d.getUTCDate(),
      month: d.getUTCMonth() + 1,
      count,
      level,
      isToday: dateStr === todayStr,
    });
  }

  const reviewForecast14Days = computeReviewForecast14Days(validSets, todayStr);
  const cefrMastery = computeCefrMastery(validSets);
  const hasCefrData = cefrMastery.some((item) => item.total > 0);

  return {
    totalCards,
    masteredCount,
    learningCount,
    newCount,
    masteryPercentage,
    ipuDistribution,
    activityLast30Days,
    reviewForecast14Days,
    cefrMastery,
    hasCefrData,
    streak: streakData?.currentStreak || 0,
    bestStreak: streakData?.bestStreak ?? streakData?.longestStreak ?? 0,
    freezesAvailable: Number(streakData?.freezesAvailable) || 0,
    freezeUsedToday: Boolean(streakData?.freezeUsedToday),
  };
}
