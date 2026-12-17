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
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getTodayDateString() {
  const now = new Date();
  const vn = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return vn.toISOString().slice(0, 10);
}

export function parseDate(dateStr) {
  const [year, month, day] = String(dateStr).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

export function addDays(dateStr, days) {
  const d = parseDate(dateStr);
  d.setUTCDate(d.getUTCDate() + days);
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
 * Kiểm tra xem thẻ là thẻ mới chưa từng học/ôn không.
 */
export function isCardNew(card) {
  if (!card || !card.srs) return true;
  const stage = typeof card.srs.stage === 'number' ? card.srs.stage : 0;
  return !card.srs.lastReviewedDate && !card.srs.firstStudiedDate && stage === 0;
}

/**
 * Kiểm tra xem thẻ có phải là thẻ đã học trước đây và đang đến hạn ôn tập hôm nay không.
 */
export function isCardDueForReview(card, todayStr = getTodayDateString()) {
  if (!card || !card.srs || !card.srs.dueDate) return false;
  if (isCardNew(card)) return false;
  return card.srs.dueDate <= todayStr;
}

/**
 * Kiểm tra xem thẻ có đến hạn học/ôn hôm nay hoặc quá hạn không (bao gồm cả thẻ mới).
 */
export function isCardDue(card, todayStr = getTodayDateString()) {
  if (!card || !card.srs || !card.srs.dueDate) {
    return true;
  }
  return card.srs.dueDate <= todayStr;
}

/**
 * Lọc danh sách các thẻ đến hạn cần học/ôn tập hôm nay.
 */
export function getDueCards(cards = [], todayStr = getTodayDateString(), options = {}) {
  const { reviewOnly = false } = options;
  if (reviewOnly) {
    return cards.filter((card) => isCardDueForReview(card, todayStr));
  }
  return cards.filter((card) => isCardDue(card, todayStr));
}

/**
 * Tính toán trạng thái SRS kế tiếp theo lộ trình IPU Spaced Repetition.
 */
export function calculateNextReviewIPU(currentSRS, isKnown, todayStr = getTodayDateString()) {
  const currentStage = currentSRS?.stage ?? 0;
  const currentDueDate = currentSRS?.dueDate || todayStr;
  const lastAdvancedDate = currentSRS?.lastAdvancedDate || null;

  const firstStudiedDate = currentSRS?.firstStudiedDate
    || (!currentSRS?.lastReviewedDate && currentStage === 0 ? todayStr : undefined);
  currentSRS = { ...currentSRS, firstStudiedDate };

  if (!isKnown) {
    const nextLapseCount = (Number(currentSRS?.lapseCount) || 0) + 1;
    return {
      ...currentSRS,
      stage: currentStage,
      dueDate: currentDueDate,
      lastAdvancedDate,
      lastReviewedDate: todayStr,
      lapseCount: nextLapseCount,
      lastFailedDate: todayStr,
      state: currentStage >= 5 ? 'mastered' : 'learning',
      alreadyAdvancedToday: false,
    };
  }

  const canAdvance = (!lastAdvancedDate || lastAdvancedDate !== todayStr) && (todayStr >= currentDueDate);

  if (canAdvance) {
    const nextStage = Math.min(currentStage + 1, 6);
    const stageConfig = IPU_STAGES[nextStage - 1] || IPU_STAGES[IPU_STAGES.length - 1];
    const nextInterval = stageConfig.intervalDays;
    const nextDueDate = addDays(todayStr, nextInterval);

    return {
      ...currentSRS,
      stage: nextStage,
      interval: nextInterval,
      dueDate: nextDueDate,
      lastAdvancedDate: todayStr,
      lastReviewedDate: todayStr,
      state: nextStage >= 5 ? 'mastered' : 'learning',
      alreadyAdvancedToday: false,
    };
  }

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
  if (todayStr < currentDueDate) {
    return 'Chưa tới hạn';
  }

  const nextStage = Math.min(currentStage + 1, 6);
  const stageConfig = IPU_STAGES[nextStage - 1] || IPU_STAGES[IPU_STAGES.length - 1];
  return `+${stageConfig.intervalDays} ngày`;
}

/**
 * Tính toán thống kê tình trạng học tập của toàn bộ bộ thẻ theo chuẩn IPU.
 * Lưu ý: stage5Count và masteredCount cùng đếm stage >= 5 (giữ stage5Count tương thích ngược,
 * bổ sung stage3PlusCount để giao diện hiển thị tổng Lần 3+ mà không bị cộng đúp).
 */
export function getSRSStats(cards = [], todayStr = getTodayDateString()) {
  let dueCount = 0;
  let reviewDueCount = 0;
  let newDueCount = 0;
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
      // Tách 2 nhóm tới hạn để giao diện in riêng, tránh nhãn gộp gây hiểu lầm:
      // "từ cần ôn" = thẻ đã học tới hạn ôn; "từ mới" = thẻ mới đến hạn học lần đầu.
      if (isCardNew(card)) {
        newDueCount++;
      } else {
        reviewDueCount++;
      }
    }

    const stage = card?.srs?.stage;
    const state = card?.srs?.state;

    if (isCardNew(card)) {
      newCount++;
      stage0Count++;
    } else if (stage >= 5 || state === 'mastered') {
      masteredCount++;
      stage5Count++;
    } else {
      learningCount++;
      if (!stage || stage === 0) stage0Count++;
      else if (stage === 1) stage1Count++;
      else if (stage === 2) stage2Count++;
      else if (stage === 3) stage3Count++;
      else if (stage === 4) stage4Count++;
    }
  }

  return {
    totalCards: cards.length,
    dueCount,
    reviewDueCount,
    newDueCount,
    newCount,
    learningCount,
    masteredCount,
    stage0Count,
    stage1Count,
    stage2Count,
    stage3Count,
    stage4Count,
    stage5Count,
    stage3PlusCount: stage3Count + stage4Count + masteredCount,
  };
}

/**
 * Định dạng ngày ôn (yyyy-MM-dd) thành dd/MM để hiển thị gọn trên giao diện.
 */
export function formatDueDateShort(dueDateStr) {
  if (!dueDateStr || typeof dueDateStr !== 'string') return '';
  const parts = dueDateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return '';
  const [, month, day] = parts;
  return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}`;
}

/**
 * Tóm tắt trạng thái SRS của 1 thẻ để hiển thị trên giao diện (Danh sách từ vựng):
 * - Thẻ mới / chưa học: { isNew: true }
 * - Thẻ đã học: { isNew: false, stage, dueDate, dueShort: 'dd/MM' }
 */
export function getCardSrsSummary(card) {
  if (!card || !card.srs || isCardNew(card)) {
    return { isNew: true, stage: 0, dueDate: card?.srs?.dueDate || null, dueShort: '' };
  }
  const dueDate = card.srs.dueDate || null;
  return {
    isNew: false,
    stage: card.srs.stage ?? 0,
    dueDate,
    dueShort: formatDueDateShort(dueDate),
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
 * (hợp nhất bộ cá nhân + các bộ thư viện đã đăng ký, khử trùng theo lemmaId trong nội bộ thư viện).
 */
export function getGlobalDueCards(sets = [], todayStr = getTodayDateString(), options = {}) {
  const dueCards = [];
  if (Array.isArray(sets)) {
    for (const s of sets) {
      if (!Array.isArray(s.cards)) continue;
      for (const card of s.cards) {
        const initialized = initCardSRS(card, todayStr);
        if (isCardDue(initialized, todayStr)) {
          dueCards.push({
            ...initialized,
            setId: s.id,
            setTitle: s.title,
            originSetId: s.id,
            originSetTitle: s.title,
            originBadge: '[Cá nhân]',
          });
        }
      }
    }
  }
  const enrolledLibrarySets = Array.isArray(options?.enrolledLibrarySets) ? options.enrolledLibrarySets : [];
  if (enrolledLibrarySets.length > 0) {
    const seenLibraryLemmas = new Set();
    const sortedLib = [...enrolledLibrarySets].sort((a, b) => {
      const ta = String(a?.enrolledAt || '');
      const tb = String(b?.enrolledAt || '');
      if (ta !== tb) return tb.localeCompare(ta);
      return String(a?.id || '').localeCompare(String(b?.id || ''));
    });
    for (const libSet of sortedLib) {
      if (!Array.isArray(libSet.cards)) continue;
      for (const card of libSet.cards) {
        const lid = card.lemmaId || card.id;
        if (!lid || seenLibraryLemmas.has(lid)) continue;
        seenLibraryLemmas.add(lid);
        const initialized = initCardSRS(card, todayStr);
        if (isCardDue(initialized, todayStr)) {
          dueCards.push({
            ...initialized,
            id: initialized.id || `lib:${lid}`,
            lemmaId: lid,
            isLibraryCard: true,
            setId: libSet.id,
            setTitle: libSet.title,
            originSetId: '__library__',
            originSetTitle: libSet.title,
            originBadge: '[Thư viện]',
          });
        }
      }
    }
  }
  return dueCards;
}

export function getDailyStudyPlan(sets = [], todayStr = getTodayDateString(), dailyNewLimit = 20, options = {}) {
  dailyNewLimit = Number.isFinite(dailyNewLimit) ? Math.min(200, Math.max(0, Math.trunc(dailyNewLimit))) : 20;
  const seen = new Set();
  const entries = [];
  let introducedToday = 0;
  for (const set of Array.isArray(sets) ? sets : []) {
    for (const card of Array.isArray(set.cards) ? set.cards : []) {
      const key = JSON.stringify([String(set.id), String(card.id)]);
      if (seen.has(key)) continue;
      seen.add(key);
      const srs = card.srs;
      const introduced = Boolean(srs?.firstStudiedDate || srs?.lastReviewedDate || srs?.stage > 0);
      if (srs?.firstStudiedDate === todayStr
        || (!srs?.firstStudiedDate && srs?.stage === 1 && srs?.lastAdvancedDate === todayStr)) {
        introducedToday++;
      }
      if (isCardDue(card, todayStr)) entries.push({ set, card, introduced, isLibrary: false });
    }
  }

  const enrolledLibrarySets = Array.isArray(options?.enrolledLibrarySets) ? options.enrolledLibrarySets : [];
  if (enrolledLibrarySets.length > 0) {
    const seenLibraryLemmas = new Set();
    const sortedLib = [...enrolledLibrarySets].sort((a, b) => {
      const ta = String(a?.enrolledAt || '');
      const tb = String(b?.enrolledAt || '');
      if (ta !== tb) return tb.localeCompare(ta);
      return String(a?.id || '').localeCompare(String(b?.id || ''));
    });
    for (const libSet of sortedLib) {
      for (const card of Array.isArray(libSet.cards) ? libSet.cards : []) {
        const lid = card.lemmaId || card.id;
        if (!lid || seenLibraryLemmas.has(lid)) continue;
        seenLibraryLemmas.add(lid);
        const srs = card.srs;
        const introduced = Boolean(srs?.firstStudiedDate || srs?.lastReviewedDate || srs?.stage > 0);
        if (srs?.firstStudiedDate === todayStr
          || (!srs?.firstStudiedDate && srs?.stage === 1 && srs?.lastAdvancedDate === todayStr)) {
          introducedToday++;
        }
        if (isCardDue(card, todayStr)) {
          entries.push({
            set: libSet,
            card: { ...card, lemmaId: lid, isLibraryCard: true },
            introduced,
            isLibrary: true,
          });
        }
      }
    }
  }
  const remainingNew = Math.max(0, dailyNewLimit - introducedToday);
  const compareEntries = (a, b) => {
    for (const [left, right] of [[a.set.id, b.set.id], [a.card.id, b.card.id]]) {
      if (String(left) !== String(right)) return String(left) < String(right) ? -1 : 1;
    }
    return 0;
  };
  const reviewEntries = entries.filter(({ introduced }) => introduced).sort(compareEntries);
  const newBySet = new Map();
  for (const entry of entries.filter(({ introduced }) => !introduced).sort(compareEntries)) {
    const setKey = String(entry.set.id);
    if (!newBySet.has(setKey)) newBySet.set(setKey, []);
    newBySet.get(setKey).push(entry);
  }

  // Allocate introductions round-robin by set (fair across personal + enrolled library sets).
  const selectedNewEntries = [];
  const newSets = [...newBySet.keys()].sort((a, b) => a.localeCompare(b));
  for (let offset = 0; selectedNewEntries.length < remainingNew && newSets.length > 0; offset++) {
    let addedThisRound = false;
    for (const setKey of newSets) {
      const candidate = newBySet.get(setKey)[offset];
      if (!candidate) continue;
      selectedNewEntries.push(candidate);
      addedThisRound = true;
      if (selectedNewEntries.length >= remainingNew) break;
    }
    if (!addedThisRound) break;
  }

  const selectedEntries = [...reviewEntries, ...selectedNewEntries];
  const filteredSets = new Map();
  for (const { set, card } of selectedEntries) {
    const setKey = String(set.id);
    if (!filteredSets.has(setKey)) {
      filteredSets.set(setKey, {
        ...set,
        _sourceTotalCards: Array.isArray(set.cards) ? set.cards.length : 0,
        cards: [],
      });
    }
    filteredSets.get(setKey).cards.push(card);
  }
  const selectedSets = [...filteredSets.values()];
  const dueCards = selectedEntries.map(({ set, card, isLibrary }) => ({
    ...initCardSRS(card, todayStr),
    setId: set.id,
    setTitle: set.title,
    originSetId: isLibrary ? '__library__' : set.id,
    originSetTitle: set.title,
    originBadge: isLibrary ? '[Thư viện]' : '[Cá nhân]',
    ...(isLibrary ? { isLibraryCard: true, lemmaId: card.lemmaId || card.id } : {}),
  }));
  return {
    dueCards,
    ...getSetsWithDueSummary(selectedSets, todayStr),
    introducedToday,
    remainingNew,
    dailyNewLimit,
  };
}

/**
 * Tổng hợp và xếp hạng các học phần có từ vựng đến hạn hôm nay theo Độ Khẩn Cấp SRS (Urgency Score).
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

        // Chỉ tính số ngày quá hạn (overdue) đối với các thẻ ĐÃ TỪNG HỌC (!isCardNew).
        // Thẻ mới chưa học (stage=0, lastReviewedDate=null) dù dueDate cũ cũng không bao giờ bị tính quá hạn.
        if (!isCardNew(initialized) && initialized.srs?.dueDate) {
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
      const urgencyScore = oldestOverdueDays * 100 + dueCards.length;

      let newCount = 0;
      let reviewDueCount = 0;
      for (const c of dueCards) {
        if (isCardNew(c)) newCount++;
        else reviewDueCount++;
      }

      dueSets.push({
        id: s.id,
        title: s.title,
        dueCount: dueCards.length,
        newCount,
        reviewDueCount,
        totalCards: typeof s._sourceTotalCards === 'number' ? s._sourceTotalCards : s.cards.length,
        oldestOverdueDays,
        urgencyScore,
        cards: dueCards,
      });
    }
  }

  dueSets.sort((a, b) => b.urgencyScore - a.urgencyScore);

  return {
    dueSets,
    totalDueCards,
    topDueSet: dueSets[0] || null,
  };
}

/**
 * Lọc danh sách các thẻ hay quên (Weak / Leech cards) có lapseCount >= minLapses
 * trên toàn bộ học phần (hỗ trợ cả bộ thư viện tùy chọn), sắp xếp từ khó nhớ nhất trước.
 */
export function getWeakCards(sets = [], minLapses = 2, options = {}) {
  const threshold = Number.isFinite(minLapses) ? Math.max(1, Math.trunc(minLapses)) : 2;
  const weakCards = [];

  if (Array.isArray(sets)) {
    for (const s of sets) {
      if (!s || !Array.isArray(s.cards)) continue;
      for (const card of s.cards) {
        if (!card) continue;
        const lapses = Number(card?.srs?.lapseCount) || 0;
        if (lapses >= threshold) {
          weakCards.push({
            ...card,
            setId: s.id,
            setTitle: s.title,
            originSetId: card.originSetId ?? s.id,
            originSetTitle: card.originSetTitle ?? s.title,
            originBadge: card.originBadge || '[Cá nhân]',
          });
        }
      }
    }
  }

  const enrolledLibrarySets = Array.isArray(options?.enrolledLibrarySets) ? options.enrolledLibrarySets : [];
  if (enrolledLibrarySets.length > 0) {
    const seenLibraryLemmas = new Set();
    for (const libSet of enrolledLibrarySets) {
      if (!libSet || !Array.isArray(libSet.cards)) continue;
      for (const card of libSet.cards) {
        if (!card) continue;
        const lid = card.lemmaId || card.id;
        if (!lid || seenLibraryLemmas.has(lid)) continue;
        seenLibraryLemmas.add(lid);
        const lapses = Number(card?.srs?.lapseCount) || 0;
        if (lapses >= threshold) {
          weakCards.push({
            ...card,
            id: card.id || `lib:${lid}`,
            lemmaId: lid,
            isLibraryCard: true,
            setId: libSet.id,
            setTitle: libSet.title,
            originSetId: '__library__',
            originSetTitle: libSet.title,
            originBadge: '[Thư viện]',
          });
        }
      }
    }
  }

  weakCards.sort((a, b) => {
    const lapseDiff = (Number(b?.srs?.lapseCount) || 0) - (Number(a?.srs?.lapseCount) || 0);
    if (lapseDiff !== 0) return lapseDiff;
    const failedA = String(a?.srs?.lastFailedDate || '');
    const failedB = String(b?.srs?.lastFailedDate || '');
    if (failedA !== failedB) return failedB.localeCompare(failedA);
    return String(a?.id || '').localeCompare(String(b?.id || ''));
  });

  return weakCards;
}

/**
 * Chọn tối đa `limit` thẻ ưu tiên nhất cho phiên Ôn nhanh 2 phút (Micro-Sprint):
 * ưu tiên thẻ quá hạn lâu nhất và thẻ có lapseCount cao nhất, sau đó đến thẻ ôn hạn và thẻ mới.
 */
export function buildMicroSprintCards(cards = [], limit = 10, todayStr = getTodayDateString()) {
  if (!Array.isArray(cards) || cards.length === 0) return [];
  const cap = Number.isFinite(limit) ? Math.max(0, Math.trunc(limit)) : 10;
  if (cap === 0) return [];

  const todayTime = parseDate(todayStr).getTime();
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;

  const scored = cards.filter(Boolean).map((card, index) => {
    const isNew = isCardNew(card);
    const isDue = isCardDue(card, todayStr);
    const lapses = Number(card?.srs?.lapseCount) || 0;
    let overdueDays = 0;
    if (!isNew && card?.srs?.dueDate && card.srs.dueDate < todayStr) {
      const dueTime = parseDate(card.srs.dueDate).getTime();
      overdueDays = Math.max(0, Math.floor((todayTime - dueTime) / ONE_DAY_MS));
    }
    const stage = Number(card?.srs?.stage) || 0;
    const dueTier = !isNew && isDue ? 2 : isDue ? 1 : 0;
    // Priority combines overdue urgency + lapse struggle + due readiness
    const priority = overdueDays * 10 + lapses * 25 + dueTier * 15 - stage;
    return { card, index, overdueDays, lapses, dueTier, priority };
  });

  scored.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    if (b.overdueDays !== a.overdueDays) return b.overdueDays - a.overdueDays;
    if (b.lapses !== a.lapses) return b.lapses - a.lapses;
    return a.index - b.index;
  });

  return scored.slice(0, cap).map((entry) => entry.card);
}
