import { formatDate, getTodayDateString, parseDate, addDays } from './srsEngine.js';

const ACTIVITY_STORAGE_KEY = 'quizfast_daily_activity_v1';

/**
 * Ghi nhận số lượng thẻ học vào ngày hôm nay để vẽ Heatmap chính xác
 */
export function recordDailyActivity(cardsCount = 1) {
  try {
    const today = getTodayDateString();
    const raw = localStorage.getItem(ACTIVITY_STORAGE_KEY);
    const history = raw ? JSON.parse(raw) : {};

    history[today] = (history[today] || 0) + cardsCount;
    localStorage.setItem(ACTIVITY_STORAGE_KEY, JSON.stringify(history));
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

  // 6 cấp độ IPU: [Stage 0, Stage 1 (+1d), Stage 2 (+2d), Stage 3 (+4d), Stage 4 (+7d), Stage 5 (+14d/28d)]
  const ipuDistribution = [
    { stage: 0, label: 'Stage 0', interval: 'Mới', count: 0, color: '#939bb4' },
    { stage: 1, label: 'Stage 1', interval: '+1d', count: 0, color: '#38bdf8' },
    { stage: 2, label: 'Stage 2', interval: '+2d', count: 0, color: '#6366f1' },
    { stage: 3, label: 'Stage 3', interval: '+4d', count: 0, color: '#a855f7' },
    { stage: 4, label: 'Stage 4', interval: '+7d', count: 0, color: '#ec4899' },
    { stage: 5, label: 'Stage 5+', interval: '+14d/28d', count: 0, color: '#23c289' },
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

  // Lấy lịch sử 30 ngày gần nhất
  const storedHistory = getDailyActivityHistory();
  const todayStr = getTodayDateString();
  const today = new Date();

  const activityLast30Days = [];

  for (let i = 29; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const dateStr = formatDate(d);

    let count = storedHistory[dateStr] || cardDateActivity[dateStr] || 0;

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
