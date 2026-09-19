/**
 * SuperMemo SM-2 Spaced Repetition System (SRS) Engine
 * Tối ưu hóa chu kỳ lặp lại ngắt quãng cho việc ghi nhớ từ vựng dài hạn.
 */

export function formatDate(date) {
  const d = date instanceof Date ? date : new Date(date);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getTodayDateString() {
  return formatDate(new Date());
}

export function parseDate(dateStr) {
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function addDays(dateStr, days) {
  const d = parseDate(dateStr);
  d.setDate(d.getDate() + days);
  return formatDate(d);
}

function round2(num) {
  return Math.round(num * 100) / 100;
}

/**
 * Khởi tạo metadata SRS cho thẻ nếu chưa có.
 */
export function initCardSRS(card, todayStr = getTodayDateString()) {
  if (card && card.srs && card.srs.dueDate) {
    return card;
  }
  return {
    ...card,
    srs: {
      interval: 0,
      repetition: 0,
      easeFactor: 2.5,
      dueDate: todayStr,
      state: 'new',
    },
  };
}

/**
 * Kiểm tra xem thẻ có đến hạn ôn tập hôm nay hoặc quá hạn không.
 */
export function isCardDue(card, todayStr = getTodayDateString()) {
  if (!card || !card.srs || !card.srs.dueDate) {
    return true; // Thẻ chưa có SRS được coi là thẻ mới cần học
  }
  return card.srs.dueDate <= todayStr;
}

/**
 * Lọc danh sách các thẻ đến hạn cần ôn tập.
 */
export function getDueCards(cards = [], todayStr = getTodayDateString()) {
  return cards.filter((card) => isCardDue(card, todayStr));
}

/**
 * Tính toán trạng thái SRS kế tiếp theo thuật toán SuperMemo SM-2.
 * @param {Object} currentSRS - { interval, repetition, easeFactor, dueDate, state }
 * @param {number} rating - 0: AGAIN (Quên), 1: HARD (Khó), 2: GOOD (Tốt), 3: EASY (Dễ)
 * @param {string} todayStr - Ngày hiện tại 'YYYY-MM-DD'
 */
export function calculateNextReview(currentSRS, rating, todayStr = getTodayDateString()) {
  const prevInterval = currentSRS?.interval ?? 0;
  const prevRepetition = currentSRS?.repetition ?? 0;
  const prevEF = currentSRS?.easeFactor ?? 2.5;

  let nextInterval = 1;
  let nextRepetition = 0;
  let nextEF = prevEF;
  let nextState = 'learning';

  switch (rating) {
    case 0: {
      // AGAIN: Quên từ -> reset chuỗi ghi nhớ, interval 1 ngày
      nextRepetition = 0;
      nextInterval = 1;
      nextEF = round2(Math.max(1.3, prevEF - 0.2));
      nextState = 'learning';
      break;
    }

    case 1: {
      // HARD: Nhớ vất vả -> tăng nhẹ interval 1.2x, giảm nhẹ EF
      nextRepetition = prevRepetition + 1;
      nextInterval = Math.max(1, Math.round((prevInterval || 1) * 1.2));
      nextEF = round2(Math.max(1.3, prevEF - 0.15));
      nextState = 'review';
      break;
    }

    case 2: {
      // GOOD: Nhớ tốt -> tiến trình SM-2 chuẩn (1 -> 6 -> interval * EF)
      nextRepetition = prevRepetition + 1;
      if (nextRepetition === 1) {
        nextInterval = 1;
      } else if (nextRepetition === 2) {
        nextInterval = 6;
      } else {
        nextInterval = Math.round(prevInterval * prevEF);
      }
      nextEF = prevEF;
      nextState = nextInterval >= 21 ? 'mastered' : 'review';
      break;
    }

    case 3: {
      // EASY: Rất dễ -> thưởng bonus x1.3 và tăng EF +0.15
      nextRepetition = prevRepetition + 1;
      nextEF = round2(prevEF + 0.15);
      nextInterval = Math.max(2, Math.round(Math.max(1, prevInterval) * prevEF * 1.3));
      nextState = nextInterval >= 21 ? 'mastered' : 'review';
      break;
    }

    default:
      break;
  }

  const nextDueDate = addDays(todayStr, nextInterval);

  return {
    interval: nextInterval,
    repetition: nextRepetition,
    easeFactor: nextEF,
    dueDate: nextDueDate,
    lastReviewed: todayStr,
    state: nextState,
  };
}

/**
 * Tạo nhãn thời gian dự báo cho 4 nút đánh giá (Again, Hard, Good, Easy)
 */
export function getRatingIntervalPreviews(currentSRS, todayStr = getTodayDateString()) {
  return {
    again: '< 1 ngày',
    hard: `${calculateNextReview(currentSRS, 1, todayStr).interval} ngày`,
    good: `${calculateNextReview(currentSRS, 2, todayStr).interval} ngày`,
    easy: `${calculateNextReview(currentSRS, 3, todayStr).interval} ngày`,
  };
}

/**
 * Tính toán thống kê tình trạng học tập của toàn bộ bộ thẻ.
 */
export function getSRSStats(cards = [], todayStr = getTodayDateString()) {
  let dueCount = 0;
  let newCount = 0;
  let learningCount = 0;
  let reviewCount = 0;
  let masteredCount = 0;

  for (const card of cards) {
    if (isCardDue(card, todayStr)) {
      dueCount++;
    }

    const state = card?.srs?.state;
    if (!state || state === 'new') {
      newCount++;
    } else if (state === 'learning') {
      learningCount++;
    } else if (state === 'review') {
      reviewCount++;
    } else if (state === 'mastered') {
      masteredCount++;
    }
  }

  return {
    totalCards: cards.length,
    dueCount,
    newCount,
    learningCount,
    reviewCount,
    masteredCount,
  };
}
