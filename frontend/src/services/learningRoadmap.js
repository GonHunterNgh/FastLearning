/**
 * Pure learning goal, current-level, roadmap, and deck recommendation engine.
 * Maps user profiles (IELTS / TOEIC / General) directly to canonical catalog tracks
 * from backend/services/library_taxonomy.py.
 */

export const LEARNING_GOALS = [
  {
    id: 'ielts',
    label: 'IELTS',
    subtitle: 'Học thuật, Reading, Writing & Speaking',
    icon: '🎯',
    currentLevels: [
      { id: 'ielts_starter', label: 'Mất gốc / < 4.5', hint: 'Cần xây lại nền từ vựng cốt lõi trước' },
      { id: 'ielts_4_5', label: '4.5 – 5.5', hint: 'Đã có nền cơ bản, cần mở rộng B1–B2' },
      { id: 'ielts_6_0', label: '6.0+', hint: 'Tập trung từ học thuật & 24 chủ đề IELTS' },
    ],
    targetLevels: [
      { id: 'ielts_6_0', label: 'IELTS 6.0 – 6.5' },
      { id: 'ielts_7_0', label: 'IELTS 7.0 – 7.5' },
      { id: 'ielts_8_0', label: 'IELTS 8.0+' },
    ],
    defaultCurrent: 'ielts_4_5',
    defaultTarget: 'ielts_7_0',
  },
  {
    id: 'toeic',
    label: 'TOEIC',
    subtitle: 'Công sở, Kinh doanh, Nghe & Đọc',
    icon: '💼',
    currentLevels: [
      { id: 'toeic_starter', label: 'Mất gốc / < 450', hint: 'Bắt đầu từ 1000 từ nền + 50 bài TOEIC' },
      { id: 'toeic_450', label: '450 – 600', hint: 'Tăng tốc 50 bài chủ đề + từ lõi TSL' },
      { id: 'toeic_650', label: '650+', hint: 'Phủ trọn TOEIC Core TSL hướng tới 800–900+' },
    ],
    targetLevels: [
      { id: 'toeic_600', label: 'TOEIC 600+' },
      { id: 'toeic_750', label: 'TOEIC 750 – 800' },
      { id: 'toeic_900', label: 'TOEIC 900+' },
    ],
    defaultCurrent: 'toeic_450',
    defaultTarget: 'toeic_750',
  },
  {
    id: 'general',
    label: 'Giao tiếp & Nền tảng',
    subtitle: 'Đọc hiểu, phản xạ đời sống & công việc',
    icon: '🌍',
    currentLevels: [
      { id: 'general_a1', label: 'Mới bắt đầu (A1–A2)', hint: 'Học 1000 từ thông dụng nhất mỗi ngày' },
      { id: 'general_b1', label: 'Trung cấp (B1)', hint: 'Mở rộng lên 3000 từ cốt lõi & chủ đề thực tế' },
    ],
    targetLevels: [
      { id: 'general_b1', label: 'Giao tiếp vững (B1)' },
      { id: 'general_b2', label: 'Tự tin đọc/nói (B2)' },
      { id: 'general_c1', label: 'Thành thạo (C1)' },
    ],
    defaultCurrent: 'general_a1',
    defaultTarget: 'general_b2',
  },
];

export const TRACK_CATALOG_INFO = {
  essential_1000: {
    id: 'essential_1000',
    title: '1000 Từ Thiết Yếu',
    badge: 'A1–A2',
    desc: '1.000 từ thông dụng nhất theo tần suất để lấy lại gốc nhanh.',
  },
  essential_3000: {
    id: 'essential_3000',
    title: '3000 Từ Thiết Yếu (NGSL)',
    badge: 'A1–B2',
    desc: 'Phủ ~92% văn bản tiếng Anh thường gặp, nền tảng bắt buộc cho mọi kỳ thi.',
  },
  toeic_lesson: {
    id: 'toeic_lesson',
    title: 'TOEIC 50 Bài Theo Chủ Đề',
    badge: 'TOEIC 600+',
    desc: '50 bài học × 12 từ xoay quanh 10 tình huống văn phòng & kinh doanh.',
  },
  toeic_core: {
    id: 'toeic_core',
    title: 'TOEIC Core (TSL)',
    badge: 'TOEIC 750+',
    desc: '1.200 từ lõi TOEIC Service List — phủ tới 99% đề thi TOEIC.',
  },
  academic_nawl: {
    id: 'academic_nawl',
    title: 'IELTS Học Thuật Nền (NAWL)',
    badge: 'B2–C1',
    desc: '963 từ học thuật thiết yếu cho IELTS Reading & Writing Task 2.',
  },
  ielts_topic: {
    id: 'ielts_topic',
    title: 'IELTS Theo 24 Chủ Đề',
    badge: 'IELTS 6.5–8.0',
    desc: 'Từ vựng trọng tâm cho 24 chủ đề thường ra thi IELTS Speaking & Writing.',
  },
};

export function getGoalConfig(goalId) {
  return LEARNING_GOALS.find((g) => g.id === goalId) || null;
}

export function getLevelLabel(goalId, levelId, kind = 'current') {
  const cfg = getGoalConfig(goalId);
  if (!cfg) return '';
  const list = kind === 'target' ? cfg.targetLevels : cfg.currentLevels;
  const found = list.find((item) => item.id === levelId);
  return found ? found.label : '';
}

/**
 * Returns an ordered study roadmap (2-3 concrete steps) and recommended track IDs
 * tailored to the user's goal + currentLevel + targetLevel.
 */
export function buildLearningRoadmap(profile) {
  const goalId = profile?.learningGoal;
  const cfg = getGoalConfig(goalId);
  if (!cfg) return null;

  const currentLevel = profile?.currentLevel || cfg.defaultCurrent;
  const targetLevel = profile?.targetLevel || cfg.defaultTarget;

  let phases = [];

  if (goalId === 'ielts') {
    if (currentLevel === 'ielts_starter') {
      phases = [
        { step: 1, trackId: 'essential_1000', tag: 'Ưu tiên số 1', reason: 'Xây nền 1.000 từ cốt lõi trước khi vào học thuật' },
        { step: 2, trackId: 'essential_3000', tag: 'Giai đoạn 2', reason: 'Mở rộng vốn từ đọc hiểu lên mức B1–B2' },
        ...(targetLevel !== 'ielts_6_0'
          ? [{ step: 3, trackId: 'academic_nawl', tag: 'Bứt tốc IELTS', reason: 'Nạp 963 từ học thuật NAWL cho Reading & Writing' }]
          : [{ step: 3, trackId: 'ielts_topic', tag: 'Chạm đích 6.0+', reason: 'Luyện từ vựng thực chiến theo 24 chủ đề IELTS' }]),
      ];
    } else if (currentLevel === 'ielts_6_0') {
      if (targetLevel === 'ielts_6_0') {
        phases = [
          { step: 1, trackId: 'ielts_topic', tag: 'Duy trì & nâng phản xạ', reason: 'Củng cố từ vựng 24 chủ đề IELTS Speaking & Writing' },
          { step: 2, trackId: 'academic_nawl', tag: 'Chắc nền học thuật', reason: 'Ôn chọn lọc 963 từ học thuật NAWL hay ra thi' },
        ];
      } else {
        phases = [
          { step: 1, trackId: 'academic_nawl', tag: 'Ưu tiên số 1', reason: 'Củng cố từ học thuật C1 cho Writing & Reading' },
          { step: 2, trackId: 'ielts_topic', tag: 'Trọng tâm thi', reason: 'Luyện sâu 24 chủ đề hay gặp trong IELTS Speaking/Writing' },
          ...(targetLevel === 'ielts_8_0'
            ? [{ step: 3, trackId: 'essential_3000', tag: 'Lấp lỗ hổng 8.0+', reason: 'Rà soát triệt để các từ tần suất cao còn sót' }]
            : []),
        ];
      }
    } else {
      phases = [
        { step: 1, trackId: 'essential_3000', tag: 'Ưu tiên số 1', reason: 'Chắc nền 3.000 từ cốt lõi để đạt ngưỡng 5.5–6.0' },
        { step: 2, trackId: 'academic_nawl', tag: 'Giai đoạn 2', reason: 'Nâng vốn từ học thuật lên band 6.5–7.5' },
        ...(targetLevel !== 'ielts_6_0'
          ? [{ step: 3, trackId: 'ielts_topic', tag: 'Chuyên sâu', reason: 'Ghi điểm lexical resource với 24 chủ đề IELTS' }]
          : []),
      ];
    }
  } else if (goalId === 'toeic') {
    if (currentLevel === 'toeic_starter') {
      phases = [
        { step: 1, trackId: 'essential_1000', tag: 'Ưu tiên số 1', reason: 'Nắm chắc 1.000 từ cơ bản hay xuất hiện ở Part 1–4' },
        { step: 2, trackId: 'toeic_lesson', tag: 'Giai đoạn 2', reason: 'Học 50 bài chủ đề công sở dễ nhớ (12 từ/bài)' },
        ...(targetLevel !== 'toeic_600'
          ? [{ step: 3, trackId: 'toeic_core', tag: 'Chạm đích', reason: 'Phủ trọn 1.200 từ lõi TSL cho Part 5–7' }]
          : []),
      ];
    } else if (currentLevel === 'toeic_650') {
      phases = [
        { step: 1, trackId: 'toeic_core', tag: 'Ưu tiên số 1', reason: 'Tập trung 1.200 từ lõi TSL để bứt điểm Part 5–7' },
        { step: 2, trackId: 'toeic_lesson', tag: 'Ôn theo tình huống', reason: 'Rà nhanh từ vựng hợp đồng, tài chính, quản trị' },
        ...(targetLevel === 'toeic_900'
          ? [{ step: 3, trackId: 'academic_nawl', tag: 'Bứt phá 900+', reason: 'Tăng tốc đọc hiểu bài báo & email dài Part 7' }]
          : []),
      ];
    } else {
      phases = [
        { step: 1, trackId: 'toeic_lesson', tag: 'Ưu tiên số 1', reason: 'Học 50 bài TOEIC theo chủ đề công sở thực chiến' },
        { step: 2, trackId: 'toeic_core', tag: 'Giai đoạn 2', reason: 'Phủ 99% từ vựng đề thi với TOEIC Core (TSL)' },
        ...(targetLevel === 'toeic_900'
          ? [{ step: 3, trackId: 'essential_3000', tag: 'Củng cố 900+', reason: 'Đảm bảo không hổng từ thông dụng khi nghe nhanh' }]
          : []),
      ];
    }
  } else {
    if (currentLevel === 'general_b1') {
      phases = [
        { step: 1, trackId: 'essential_3000', tag: 'Ưu tiên số 1', reason: 'Hoàn thiện 3.000 từ cốt lõi để giao tiếp & đọc tự tin' },
        { step: 2, trackId: 'toeic_lesson', tag: 'Ứng dụng công việc', reason: 'Bổ sung từ vựng văn phòng & hội thoại thực tế' },
        ...(targetLevel === 'general_c1'
          ? [{ step: 3, trackId: 'ielts_topic', tag: 'Mở rộng C1', reason: 'Nói sâu về công nghệ, sức khỏe, du lịch, xã hội' }]
          : []),
      ];
    } else {
      phases = [
        { step: 1, trackId: 'essential_1000', tag: 'Ưu tiên số 1', reason: 'Học 1.000 từ xuất hiện nhiều nhất mỗi ngày (25 từ/bộ)' },
        { step: 2, trackId: 'essential_3000', tag: 'Giai đoạn 2', reason: 'Nâng vốn từ lên 3.000 từ thiết yếu giao tiếp tự nhiên' },
        ...(targetLevel === 'general_c1'
          ? [{ step: 3, trackId: 'ielts_topic', tag: 'Mở rộng chủ đề', reason: 'Mở rộng vốn từ chuyên sâu theo 24 chủ đề' }]
          : []),
      ];
    }
  }

  const enrichedPhases = phases.map((p) => ({
    ...p,
    track: TRACK_CATALOG_INFO[p.trackId] || { id: p.trackId, title: p.trackId, badge: '', desc: '' },
  }));

  return {
    goal: cfg,
    currentLevel,
    targetLevel,
    currentLabel: getLevelLabel(goalId, currentLevel, 'current') || currentLevel,
    targetLabel: getLevelLabel(goalId, targetLevel, 'target') || targetLevel,
    phases: enrichedPhases,
    recommendedTrackIds: enrichedPhases.map((p) => p.trackId),
  };
}

/**
 * Picks up to `limit` concrete catalog sets matching the user's roadmap priority.
 * Prefers the first uncompleted set from each recommended track.
 */
export function pickRecommendedSets(roadmap, allCatalogSets = [], limit = 3) {
  if (!roadmap || !Array.isArray(allCatalogSets) || allCatalogSets.length === 0) return [];
  const picked = [];
  const seenIds = new Set();

  for (const phase of roadmap.phases) {
    if (picked.length >= limit) break;
    const trackSets = allCatalogSets.filter(
      (s) => s && s.track === phase.trackId && !seenIds.has(s.id) && Number(s.lemmaCount || 0) > 0
    );
    if (trackSets.length === 0) continue;
    const nextUnfinished = trackSets.find((s) => Number(s.learnedCount || 0) < Number(s.lemmaCount || 0));
    if (!nextUnfinished) continue; // Skip track if all non-empty sets are already mastered
    seenIds.add(nextUnfinished.id);
    picked.push({
      ...nextUnfinished,
      recommendTag: phase.tag,
      recommendReason: phase.reason,
      recommendStep: phase.step,
    });
  }

  return picked;
}
