import { formatDate, getTodayDateString, parseDate, addDays } from './srsEngine.js';
import { syncStudyActivity } from './api.js';

const ACTIVITY_STORAGE_KEY = 'quizfast_daily_activity_v1';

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
  } catch (e) {
    return {};
  }
}

/**
 * Lấy lịch sử hoạt động hàng ngày từ localStorage
 */
export function getDailyActivityHistory() {
  try {
    const raw = localStorage.getItem(ACTIVITY_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    return {};
  }
}

/**
 * Tính toán số liệu phân tích cá nhân cho học viên
 * @param {Array} sets - Danh sách học phần của người dùng
 * @param {Object} streakData - Dữ liệu streak { currentStreak, cardsStudiedToday, ... }
 */
export function getPersonalAnalytics(sets = [], streakData = null) {
  const validSets = Array.isArray(sets) ? sets : [];

  let totalCards = 0;
  let masteredCount = 0; // Stage >= 3
  let learningCount = 0; // Stage 1 hoặc 2
  let newCount = 0;      // Stage 0 hoặc chưa học

  // 6 cấp độ IPU: [Mới học, Nhớ tạm, Quen dần, Đã thuộc, Nhớ sâu, Thành thạo]
  const ipuDistribution = [
    { stage: 0, label: 'Mới học', interval: 'Chưa ôn', count: 0, color: '#939bb4' },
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

  // Lấy lịch sử 30 ngày gần nhất (neo theo ngày GMT+7)
  const storedHistory = getDailyActivityHistory();
  const todayStr = getTodayDateString();
  const today = parseDate(todayStr);

  const activityLast30Days = [];

  for (let i = 29; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const dateStr = formatDate(d);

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
      dayOfMonth: d.getDate(),
      month: d.getMonth() + 1,
      count,
      level,
      isToday: dateStr === todayStr,
    });
  }

  return {
    totalCards,
    masteredCount,
    learningCount,
    newCount,
    masteryPercentage,
    ipuDistribution,
    activityLast30Days,
    streak: streakData?.currentStreak || 0,
    bestStreak: streakData?.bestStreak || 0,
  };
}
