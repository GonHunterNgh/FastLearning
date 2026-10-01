/**
 * IPU Spaced Repetition System (SRS) Engine
 * Lộ trình lặp lại ngắt quãng tối ưu hóa theo phương pháp IPU:
 * - Lần 1: Ngày đầu (Ngày 0) -> +1 ngày
 * - Lần 2: Cách 1 ngày (Ngày 1) -> +2 ngày
 * - Lần 3: Cách 2 ngày (Ngày 3) -> +4 ngày
 * - Lần 4: Cách 4 ngày (Ngày 7) -> +7 ngày
 * - Lần 5: Cách 7 ngày (Ngày 14) -> +14 ngày
 * - Lần 6: Cách 14 ngày (Ngày 28) -> Thành thạo (Mastered)
 *
 * Nguyên tắc:
 * 1. Đánh giá 2 mức: Thuộc / Chưa thuộc.
 * 2. Không phạt khi Chưa thuộc (giữ nguyên cấp độ, không giảm).
 * 3. Chống tăng cấp liên tục trong cùng một ngày (Rate-Guarding Lock).
 */

export const IPU_STAGES = [
  { stage: 1, name: 'Lần 1 (Ngày đầu)', intervalDays: 1 },
  { stage: 2, name: 'Lần 2 (Cách 1 ngày)', intervalDays: 2 },
  { stage: 3, name: 'Lần 3 (Cách 2 ngày)', intervalDays: 4 },
  { stage: 4, name: 'Lần 4 (Cách 4 ngày)', intervalDays: 7 },
  { stage: 5, name: 'Lần 5 (Cách 7 ngày)', intervalDays: 14 },
  { stage: 6, name: 'Lần 6 (Thành thạo)', intervalDays: 28 },
];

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

/**
 * Khởi tạo metadata IPU SRS cho thẻ nếu chưa có.
 */
export function initCardSRS(card, todayStr = getTodayDateString()) {
  if (card && card.srs && typeof card.srs.stage === 'number') {
    return card;
  }
  return {
    ...card,
    srs: {
      stage: 0,
      dueDate: todayStr,
      lastAdvancedDate: null,
      lastReviewedDate: null,
      state: 'new',
    },
  };
}

/**
 * Kiểm tra xem thẻ có đến hạn học/ôn hôm nay hoặc quá hạn không.
 */
export function isCardDue(card, todayStr = getTodayDateString()) {
  if (!card || !card.srs || !card.srs.dueDate) {
    return true; // Thẻ chưa có SRS được coi là thẻ mới cần học
  }
  return card.srs.dueDate <= todayStr;
}

/**
 * Lọc danh sách các thẻ đến hạn cần học/ôn tập hôm nay.
 */
export function getDueCards(cards = [], todayStr = getTodayDateString()) {
  return cards.filter((card) => isCardDue(card, todayStr));
}

/**
 * Tính toán trạng thái SRS kế tiếp theo lộ trình IPU Spaced Repetition.
 * @param {Object} currentSRS - { stage, dueDate, lastAdvancedDate, lastReviewedDate, state }
 * @param {boolean} isKnown - true: Thuộc, false: Chưa thuộc
 * @param {string} todayStr - Ngày hiện tại 'YYYY-MM-DD'
 */
export function calculateNextReviewIPU(currentSRS, isKnown, todayStr = getTodayDateString()) {
  const currentStage = currentSRS?.stage ?? 0;
  const currentDueDate = currentSRS?.dueDate || todayStr;
  const lastAdvancedDate = currentSRS?.lastAdvancedDate || null;

  if (!isKnown) {
    // ❌ CHƯA THUỘC: KHÔNG GIẢM CẤP ĐỘ!
    // Giữ nguyên stage, dueDate vẫn là hôm nay để luyện trong phiên, ghi nhận lastReviewedDate
    return {
      ...currentSRS,
      stage: currentStage,
      dueDate: currentDueDate,
      lastAdvancedDate,
      lastReviewedDate: todayStr,
      state: currentStage >= 5 ? 'mastered' : 'learning',
      alreadyAdvancedToday: false,
    };
  }

  // ✅ THUỘC: Kiểm tra điều kiện thăng cấp (Anti-farming lock)
  // Chỉ thăng cấp khi:
  // 1. Chưa từng thăng cấp trong ngày hôm nay (lastAdvancedDate !== todayStr)
  // 2. Hôm nay đã đến hoặc quá ngày dueDate (todayStr >= currentDueDate)
  const canAdvance = (!lastAdvancedDate || lastAdvancedDate !== todayStr) && (todayStr >= currentDueDate);

  if (canAdvance) {
    const nextStage = Math.min(currentStage + 1, 6);
    const stageConfig = IPU_STAGES[nextStage - 1] || IPU_STAGES[IPU_STAGES.length - 1];
    const nextInterval = stageConfig.intervalDays;
    const nextDueDate = addDays(todayStr, nextInterval);

    return {
      stage: nextStage,
      interval: nextInterval,
      dueDate: nextDueDate,
      lastAdvancedDate: todayStr,
      lastReviewedDate: todayStr,
      state: nextStage >= 5 ? 'mastered' : 'learning',
      alreadyAdvancedToday: false,
    };
  }

  // Đã thăng cấp hôm nay hoặc chưa tới hạn: KHÔNG TĂNG TRÙNG LẶP!
  return {
    ...currentSRS,
    stage: currentStage,
    dueDate: currentDueDate,
    lastAdvancedDate,
    lastReviewedDate: todayStr,
    alreadyAdvancedToday: true,
  };
}

/**
 * Tạo nhãn hiển thị khoảng cách ngày trên nút "Thuộc"
 */
export function getIPUIntervalPreview(currentSRS, todayStr = getTodayDateString()) {
  const currentStage = currentSRS?.stage ?? 0;
  const lastAdvancedDate = currentSRS?.lastAdvancedDate || null;
  const currentDueDate = currentSRS?.dueDate || todayStr;

  if (lastAdvancedDate === todayStr && todayStr < currentDueDate) {
    return 'Đã ôn hôm nay';
  }

  const nextStage = Math.min(currentStage + 1, 6);
  const stageConfig = IPU_STAGES[nextStage - 1] || IPU_STAGES[IPU_STAGES.length - 1];
  return `+${stageConfig.intervalDays} ngày`;
}

/**
 * Tính toán thống kê tình trạng học tập của toàn bộ bộ thẻ theo chuẩn IPU.
 */
export function getSRSStats(cards = [], todayStr = getTodayDateString()) {
  let dueCount = 0;
  let newCount = 0;
  let learningCount = 0;
  let masteredCount = 0;
  let stage0Count = 0;
  let stage1Count = 0;
  let stage2Count = 0;
  let stage3Count = 0;
  let stage4Count = 0;
  let stage5Count = 0;

  for (const card of cards) {
    if (isCardDue(card, todayStr)) {
      dueCount++;
    }

    const stage = card?.srs?.stage;
    const state = card?.srs?.state;

    if (stage === undefined || stage === 0 || state === 'new') {
      newCount++;
      stage0Count++;
    } else if (stage >= 5 || state === 'mastered') {
      masteredCount++;
      stage5Count++;
    } else {
      learningCount++;
      if (stage === 1) stage1Count++;
      else if (stage === 2) stage2Count++;
      else if (stage === 3) stage3Count++;
      else if (stage === 4) stage4Count++;
    }
  }

  return {
    totalCards: cards.length,
    dueCount,
    newCount,
    learningCount,
    masteredCount,
    stage0Count,
    stage1Count,
    stage2Count,
    stage3Count,
    stage4Count,
    stage5Count,
  };
}

/**
 * Backward compatibility alias for legacy tests/calls
 */
export function calculateNextReview(currentSRS, rating, todayStr = getTodayDateString()) {
  const isKnown = rating >= 2;
  const res = calculateNextReviewIPU(currentSRS, isKnown, todayStr);
  return {
    ...res,
    interval: res.interval || 1,
    repetition: res.stage,
    easeFactor: 2.5,
  };
}

/**
 * Lấy tất cả các từ đến hạn hôm nay trên toàn bộ các học phần của người dùng
 */
export function getGlobalDueCards(sets = [], todayStr = getTodayDateString()) {
  const dueCards = [];
  if (!Array.isArray(sets)) return dueCards;
  for (const s of sets) {
    if (!Array.isArray(s.cards)) continue;
    for (const card of s.cards) {
      const initialized = initCardSRS(card, todayStr);
      if (isCardDue(initialized, todayStr)) {
        dueCards.push({
          ...initialized,
          setId: s.id,
          setTitle: s.title,
        });
      }
    }
  }
  return dueCards;
}

/**
 * Tổng hợp và xếp hạng các học phần có từ vựng đến hạn hôm nay theo Độ Khẩn Cấp SRS (Urgency Score).
 * Bộ nào có từ quá hạn lâu nhất sẽ xếp lên đầu (topDueSet).
 */
export function getSetsWithDueSummary(sets = [], todayStr = getTodayDateString()) {
  if (!Array.isArray(sets)) {
    return { dueSets: [], totalDueCards: 0, topDueSet: null };
  }

  const todayTime = parseDate(todayStr).getTime();
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;

  const dueSets = [];
  let totalDueCards = 0;

  for (const s of sets) {
    if (!Array.isArray(s.cards) || s.cards.length === 0) continue;

    const dueCards = [];
    let oldestOverdueDays = 0;

    for (const card of s.cards) {
      const initialized = initCardSRS(card, todayStr);
      if (isCardDue(initialized, todayStr)) {
        dueCards.push(initialized);

        if (initialized.srs?.dueDate) {
          const dueTime = parseDate(initialized.srs.dueDate).getTime();
          const overdueDays = Math.max(0, Math.floor((todayTime - dueTime) / ONE_DAY_MS));
          if (overdueDays > oldestOverdueDays) {
            oldestOverdueDays = overdueDays;
          }
        }
      }
    }

    if (dueCards.length > 0) {
      totalDueCards += dueCards.length;
      // Trọng số: Ngày quá hạn nhân 100 + số lượng thẻ đến hạn
      const urgencyScore = oldestOverdueDays * 100 + dueCards.length;

      dueSets.push({
        id: s.id,
        title: s.title,
        dueCount: dueCards.length,
        totalCards: s.cards.length,
        oldestOverdueDays,
        urgencyScore,
        cards: dueCards,
      });
    }
  }

  // Sắp xếp giảm dần theo urgencyScore (độ khẩn cấp cao nhất lên đầu)
  dueSets.sort((a, b) => b.urgencyScore - a.urgencyScore);

  return {
    dueSets,
    totalDueCards,
    topDueSet: dueSets[0] || null,
  };
}
