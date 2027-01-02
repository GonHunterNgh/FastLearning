import React, { useState, useEffect, useMemo, useCallback, useLayoutEffect, useRef } from 'react';
import {
  X,
  ArrowRight,
  ArrowLeft,
  Compass,
  BookOpen,
  Layers,
  BookA,
  PlusCircle,
  Sparkles,
  Settings,
  HelpCircle,
  Check,
  Flame,
  Gamepad2,
  Headphones,
  ClipboardCheck,
  Target,
} from 'lucide-react';
import {
  LEARNING_GOALS,
  buildLearningRoadmap,
  getGoalConfig,
} from '../services/learningRoadmap.js';
import { ONBOARDING_GUIDE_VERSION } from '../services/studyPreferences.js';

const TOUR_STEPS = [
  {
    id: 'nav-catalog',
    target: 'nav-catalog',
    icon: BookOpen,
    badge: 'Bước 1 / 6 · Khám phá',
    title: 'Kho từ vựng & Lộ trình đề xuất',
    mobileHint: 'Chọn tab "Kho từ" ở thanh dưới cùng',
    description:
      'Gồm 6 kho từ chuẩn hóa (1000 & 3000 từ thiết yếu, TOEIC và IELTS). Chọn bất kỳ bộ từ nào để xem trước và bắt đầu học ngay.',
    tips: [
      'Tiến độ học được giữ xuyên suốt các bộ từ dùng chung từ vựng.',
    ],
  },
  {
    id: 'nav-my-sets',
    target: 'nav-my-sets',
    icon: Layers,
    badge: 'Bước 2 / 6 · Bộ từ của tôi',
    title: 'Bộ từ của tôi & Thư mục',
    mobileHint: 'Chọn tab "Bộ của tôi" ở thanh dưới cùng',
    description:
      'Tất cả bộ từ bạn tự tạo, nhập từ Quizlet/Excel hoặc lưu từ kho đều nằm gọn ở đây. Chia theo Thư mục để quản lý dễ hơn.',
    tips: [
      'Mở lại giữa chừng sẽ học tiếp đúng thẻ đang dở.',
    ],
  },
  {
    id: 'nav-dictionary',
    target: 'nav-dictionary',
    icon: BookA,
    badge: 'Bước 3 / 6 · Tra cứu',
    title: 'Từ điển kèm phát âm',
    mobileHint: 'Chọn tab "Từ điển" ở thanh dưới cùng',
    description:
      'Gõ từ tiếng Anh để tra nghĩa, loại từ, phiên âm IPA, câu ví dụ song ngữ và nghe phát âm Anh–Mỹ / Anh–Anh.',
    tips: [
      'Bấm "Lưu vào bộ từ" ngay trên kết quả để đưa từ vào danh sách ôn.',
    ],
  },
  {
    id: 'create-set',
    target: 'create-set',
    icon: PlusCircle,
    badge: 'Bước 4 / 6 · Tạo & Nhập',
    title: 'Tạo bộ từ mới hoặc Nhập từ',
    mobileHint: 'Bấm nút "+ Tạo" trên thanh trên cùng (máy tính) hoặc thanh dưới cùng (điện thoại)',
    description:
      'Tự nhập danh sách từ, tạo nhanh bằng AI hoặc nhập từ link Quizlet, bảng Excel / Google Sheets chỉ trong vài giây.',
    tips: [
      'Gõ tới thẻ cuối cùng, ô thẻ mới sẽ tự mở thêm.',
    ],
  },
  {
    id: 'study-modes',
    target: null,
    icon: Sparkles,
    badge: 'Bước 5 / 6 · 5 Chế độ học',
    title: '5 chế độ học & Nhắc ôn thông minh',
    description:
      'Chuyển linh hoạt giữa Thẻ ghi nhớ, Trắc nghiệm, Ghép thẻ, Chính tả và Luyện nói. Từ đã thuộc sẽ tự giãn lịch ôn (1 → 2 → 4 → 7 → 14 → 28 ngày):',
    showModesPreview: true,
    tips: [
      'Bấm "Chưa thuộc" không bị hạ cấp — từ quay lại sau 2–10 thẻ để nhớ chắc ngay trong phiên.',
      'Phím tắt: Space (lật thẻ), 1 / ← (Chưa thuộc), 2 / → (Thuộc), S (nghe từ).',
    ],
  },
  {
    id: 'header-account-menu',
    target: 'header-account-menu',
    icon: Settings,
    badge: 'Bước 6 / 6 · Tùy chỉnh & Trợ giúp',
    title: 'Cài đặt, Giao diện & Trợ giúp',
    mobileHint: 'Mở menu tài khoản (hoặc nút ⋮ / ☰ ở góc trên phải)',
    description:
      'Mở menu tài khoản (hoặc nút ⋮ trên máy tính / ☰ trên điện thoại) để đổi giọng đọc, bật chế độ Sáng/Tối, đặt số từ mới mỗi ngày, xem phím tắt hoặc đổi mục tiêu học.',
    tips: [
      'Bạn đã sẵn sàng! Bấm "Hoàn tất & Bắt đầu học" để bắt đầu.',
    ],
  },
];

export function findVisibleTourTarget(targetName) {
  if (!targetName || typeof document === 'undefined') return null;
  const nodes = Array.from(document.querySelectorAll(`[data-tour="${targetName}"]`));
  for (const el of nodes) {
    if (!el || typeof el.getBoundingClientRect !== 'function') continue;
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number.parseFloat(style.opacity || '1') === 0) {
        continue;
      }
    }
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return el;
    }
  }
  return null;
}

function computePopoverLayout(rect, popoverHeight = 360) {
  if (typeof window === 'undefined' || !rect) return null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const isMobile = vw <= 768;
  if (isMobile) return null; // Mobile dùng bottom sheet gọn gàng, không bị tràn cạnh

  const cardWidth = Math.min(420, vw - 32);
  const gap = 16;

  // Ưu tiên đặt bên phải target nếu là sidebar bên trái
  if (rect.left < 280 && rect.right + gap + cardWidth <= vw - 16) {
    const top = Math.max(16, Math.min(rect.top, vh - popoverHeight - 16));
    return { top, left: rect.right + gap, width: cardWidth };
  }

  // Đặt bên dưới target nếu còn đủ chỗ
  if (rect.bottom + gap + popoverHeight <= vh - 16) {
    const left = Math.max(16, Math.min(rect.left, vw - cardWidth - 16));
    return { top: rect.bottom + gap, left, width: cardWidth };
  }

  // Đặt bên trên target
  if (rect.top - gap - popoverHeight >= 16) {
    const left = Math.max(16, Math.min(rect.left, vw - cardWidth - 16));
    return { top: rect.top - gap - popoverHeight, left, width: cardWidth };
  }

  return null;
}

export default function OnboardingGuideModal({
  isOpen = true,
  initialPhase = 'goal', // 'goal' | 'tour'
  initialProfile = null,
  onSaveProfile,
  onDismiss,
  onSelectTrack,
}) {
  const [phase, setPhase] = useState(initialPhase);
  const [tourIndex, setTourIndex] = useState(0);
  const [goalConfirmed, setGoalConfirmed] = useState(Boolean(initialProfile?.learningGoal));
  const [dontShowAgain, setDontShowAgain] = useState(
    () => (initialProfile?.onboardingGuideVersion || 0) >= ONBOARDING_GUIDE_VERSION
  );

  const initialGoalId = initialProfile?.learningGoal || 'ielts';
  const initialGoalCfg = getGoalConfig(initialGoalId) || LEARNING_GOALS[0];

  const [selectedGoal, setSelectedGoal] = useState(initialGoalCfg.id);
  const [currentLevel, setCurrentLevel] = useState(
    initialProfile?.currentLevel || initialGoalCfg.defaultCurrent
  );
  const [targetLevel, setTargetLevel] = useState(
    initialProfile?.targetLevel || initialGoalCfg.defaultTarget
  );

  const [spotlightRect, setSpotlightRect] = useState(null);
  const cardRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    setPhase(initialPhase);
    setTourIndex(0);
    const goalCfg = getGoalConfig(initialProfile?.learningGoal || 'ielts') || LEARNING_GOALS[0];
    setSelectedGoal(goalCfg.id);
    setCurrentLevel(initialProfile?.currentLevel || goalCfg.defaultCurrent);
    setTargetLevel(initialProfile?.targetLevel || goalCfg.defaultTarget);
    setGoalConfirmed(Boolean(initialProfile?.learningGoal));
    setDontShowAgain((initialProfile?.onboardingGuideVersion || 0) >= ONBOARDING_GUIDE_VERSION);
  }, [initialPhase, isOpen, initialProfile?.learningGoal, initialProfile?.currentLevel, initialProfile?.targetLevel, initialProfile?.onboardingGuideVersion]);

  const goalConfig = useMemo(
    () => getGoalConfig(selectedGoal) || LEARNING_GOALS[0],
    [selectedGoal]
  );

  const handleSelectGoal = (goalId) => {
    const cfg = getGoalConfig(goalId);
    if (!cfg) return;
    setSelectedGoal(cfg.id);
    setCurrentLevel(cfg.defaultCurrent);
    setTargetLevel(cfg.defaultTarget);
  };

  const previewRoadmap = useMemo(
    () =>
      buildLearningRoadmap({
        learningGoal: selectedGoal,
        currentLevel,
        targetLevel,
      }),
    [selectedGoal, currentLevel, targetLevel]
  );

  const currentStep = TOUR_STEPS[tourIndex] || TOUR_STEPS[0];

  const measureTarget = useCallback(() => {
    if (phase !== 'tour' || !currentStep?.target || typeof document === 'undefined') {
      setSpotlightRect(null);
      return;
    }
    const el = findVisibleTourTarget(currentStep.target);
    if (!el) {
      setSpotlightRect(null);
      return;
    }
    const rect = el.getBoundingClientRect();
    setSpotlightRect({
      top: Math.max(4, rect.top - 6),
      left: Math.max(4, rect.left - 6),
      width: rect.width + 12,
      height: rect.height + 12,
      right: rect.right + 6,
      bottom: rect.bottom + 6,
    });
  }, [phase, currentStep?.target]);

  useLayoutEffect(() => {
    if (!isOpen || phase !== 'tour') {
      setSpotlightRect(null);
      return undefined;
    }
    if (currentStep?.target && typeof document !== 'undefined') {
      const el = findVisibleTourTarget(currentStep.target);
      if (el && typeof el.scrollIntoView === 'function') {
        try {
          el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
        } catch {}
      }
    }
    measureTarget();
    const t = setTimeout(measureTarget, 220);
    window.addEventListener('resize', measureTarget);
    window.addEventListener('scroll', measureTarget, true);
    return () => {
      clearTimeout(t);
      window.removeEventListener('resize', measureTarget);
      window.removeEventListener('scroll', measureTarget, true);
    };
  }, [isOpen, phase, tourIndex, currentStep?.target, measureTarget]);

  const finishAndClose = useCallback(
    ({ saveGoal = true, forcePersistDismiss = false } = {}) => {
      const payload = {};
      if (saveGoal) {
        payload.learningGoal = selectedGoal;
        payload.currentLevel = currentLevel;
        payload.targetLevel = targetLevel;
      }
      if (dontShowAgain || forcePersistDismiss) {
        payload.onboardingGuideVersion = ONBOARDING_GUIDE_VERSION;
      }
      if (Object.keys(payload).length > 0 && typeof onSaveProfile === 'function') {
        onSaveProfile(payload);
      }
      if (typeof onDismiss === 'function') {
        onDismiss({ permanent: Boolean(dontShowAgain || forcePersistDismiss) });
      }
    },
    [selectedGoal, currentLevel, targetLevel, dontShowAgain, onSaveProfile, onDismiss]
  );

  // Keyboard navigation during tour
  useEffect(() => {
    if (!isOpen || phase !== 'tour') return undefined;
    const onKey = (e) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (tourIndex < TOUR_STEPS.length - 1) setTourIndex((i) => i + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (tourIndex > 0) setTourIndex((i) => i - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, phase, tourIndex]);

  if (!isOpen) return null;

  const handleStartTourFromGoal = () => {
    setGoalConfirmed(true);
    if (typeof onSaveProfile === 'function') {
      onSaveProfile({
        learningGoal: selectedGoal,
        currentLevel,
        targetLevel,
      });
    }
    setTourIndex(0);
    setPhase('tour');
  };

  const handleJumpPrimaryTrack = () => {
    setGoalConfirmed(true);
    const primaryTrack = previewRoadmap?.recommendedTrackIds?.[0];
    finishAndClose({ saveGoal: true, forcePersistDismiss: true });
    if (primaryTrack && typeof onSelectTrack === 'function') {
      onSelectTrack(primaryTrack);
    }
  };

  if (phase === 'goal') {
    return (
      <div
        className="qf-onboard-backdrop"
        role="dialog"
        aria-modal="true"
        aria-labelledby="qf-onboard-goal-title"
      >
        <div className="qf-onboard-modal">
          <div className="qf-onboard-header">
            <div className="qf-onboard-header-left">
              <span className="qf-onboard-pill">
                <Compass size={14} /> Chào mừng bạn mới
              </span>
              <h2 id="qf-onboard-goal-title" className="qf-onboard-title">
                Thiết lập mục tiêu &amp; lộ trình học của bạn
              </h2>
              <p className="qf-onboard-sub">
                Chọn mục tiêu và trình độ hiện tại để QuizFast gợi ý đúng bộ từ cần học trước, sau đó hướng dẫn nhanh từng nút cho bạn.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-icon btn-ghost qf-onboard-close"
              onClick={() => finishAndClose({ saveGoal: false, forcePersistDismiss: true })}
              aria-label="Đóng hướng dẫn"
              title="Đóng"
            >
              <X size={19} />
            </button>
          </div>

          <div className="qf-onboard-body">
            {/* Step 1: Goal */}
            <div className="qf-onboard-section">
              <div className="qf-onboard-label">1. Bạn đang học tiếng Anh để làm gì?</div>
              <div className="qf-goal-cards">
                {LEARNING_GOALS.map((g) => {
                  const active = g.id === selectedGoal;
                  return (
                    <button
                      key={g.id}
                      type="button"
                      className={`qf-goal-card ${active ? 'is-active' : ''}`}
                      onClick={() => handleSelectGoal(g.id)}
                      aria-pressed={active}
                    >
                      <span className="qf-goal-icon" aria-hidden="true">{g.icon}</span>
                      <span className="qf-goal-name">{g.label}</span>
                      <span className="qf-goal-desc">{g.subtitle}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Step 2: Current & Target */}
            <div className="qf-level-grid">
              <div className="qf-onboard-section">
                <div className="qf-onboard-label">2. Trình độ hiện tại (Current)</div>
                <div className="qf-chip-group">
                  {goalConfig.currentLevels.map((lvl) => {
                    const active = lvl.id === currentLevel;
                    return (
                      <button
                        key={lvl.id}
                        type="button"
                        className={`qf-level-chip ${active ? 'is-active' : ''}`}
                        onClick={() => setCurrentLevel(lvl.id)}
                        aria-pressed={active}
                      >
                        <strong>{lvl.label}</strong>
                        <span>{lvl.hint}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="qf-onboard-section">
                <div className="qf-onboard-label">3. Mục tiêu mong muốn (Goal)</div>
                <div className="qf-chip-group qf-chip-group-compact">
                  {goalConfig.targetLevels.map((lvl) => {
                    const active = lvl.id === targetLevel;
                    return (
                      <button
                        key={lvl.id}
                        type="button"
                        className={`qf-level-chip qf-level-chip-target ${active ? 'is-active' : ''}`}
                        onClick={() => setTargetLevel(lvl.id)}
                        aria-pressed={active}
                      >
                        <Target size={14} aria-hidden="true" />
                        <strong>{lvl.label}</strong>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Live Roadmap Preview */}
            {previewRoadmap && (
              <div className="qf-roadmap-preview">
                <div className="qf-roadmap-preview-head">
                  <span>✨ Lộ trình đề xuất: {previewRoadmap.currentLabel} → {previewRoadmap.targetLabel}</span>
                </div>
                <div className="qf-roadmap-steps">
                  {previewRoadmap.phases.map((p) => (
                    <div key={p.step} className="qf-roadmap-step-item">
                      <span className="qf-roadmap-step-num">{p.step}</span>
                      <div className="qf-roadmap-step-text">
                        <div className="qf-roadmap-step-title">
                          <strong>{p.track.title}</strong>
                          <span className="qf-roadmap-step-tag">{p.tag}</span>
                        </div>
                        <p>{p.reason}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="qf-onboard-footer">
            <label className="qf-onboard-checkbox">
              <input
                type="checkbox"
                checked={dontShowAgain}
                onChange={(e) => setDontShowAgain(e.target.checked)}
              />
              <span>Từ lần sau vào web không xem nữa</span>
            </label>

            <div className="qf-onboard-actions">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => finishAndClose({ saveGoal: false, forcePersistDismiss: true })}
              >
                Bỏ qua
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleJumpPrimaryTrack}
              >
                Lưu &amp; Vào học ngay
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={handleStartTourFromGoal}
              >
                Hướng dẫn từng nút <ArrowRight size={15} />
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // PHASE 2: INTERACTIVE SPOTLIGHT TOUR
  const StepIcon = currentStep.icon || Compass;
  const popoverStyle = spotlightRect ? computePopoverLayout(spotlightRect, 360) : null;
  const isLastStep = tourIndex === TOUR_STEPS.length - 1;

  return (
    <div
      className="qf-tour-layer"
      role="dialog"
      aria-modal="true"
      aria-labelledby="qf-tour-step-title"
    >
      {spotlightRect ? (
        <div
          className="qf-tour-spotlight"
          style={{
            top: `${spotlightRect.top}px`,
            left: `${spotlightRect.left}px`,
            width: `${spotlightRect.width}px`,
            height: `${spotlightRect.height}px`,
          }}
          aria-hidden="true"
        />
      ) : (
        <div className="qf-tour-dimmer" aria-hidden="true" />
      )}

      <div
        ref={cardRef}
        className={`qf-tour-card ${popoverStyle ? 'is-anchored' : 'is-centered'}`}
        style={
          popoverStyle
            ? {
                top: `${popoverStyle.top}px`,
                left: `${popoverStyle.left}px`,
                width: `${popoverStyle.width}px`,
              }
            : undefined
        }
      >
        <div className="qf-tour-card-head">
          <span className="qf-tour-badge">
            <StepIcon size={14} /> {currentStep.badge}
          </span>
          <button
            type="button"
            className="btn btn-icon btn-ghost qf-tour-close"
            onClick={() => finishAndClose({ saveGoal: goalConfirmed })}
            aria-label="Đóng hướng dẫn"
            title="Đóng"
          >
            <X size={17} />
          </button>
        </div>

        <h3 id="qf-tour-step-title" className="qf-tour-title">
          {currentStep.title}
        </h3>

        <p className="qf-tour-desc">{currentStep.description}</p>

        {!spotlightRect && currentStep.mobileHint && (
          <div className="qf-tour-location-hint">
            📍 Vị trí: {currentStep.mobileHint}
          </div>
        )}

        {currentStep.showModesPreview && (
          <div className="qf-tour-modes-grid">
            <div className="qf-tour-mode-chip">
              <Flame size={15} color="#ff725b" />
              <div>
                <strong>Flashcard 3D</strong>
                <span>Lật thẻ, phát âm AI &amp; SRS</span>
              </div>
            </div>
            <div className="qf-tour-mode-chip">
              <Gamepad2 size={15} color="#22c55e" />
              <div>
                <strong>Ghép thẻ</strong>
                <span>Nối cặp từ – nghĩa cực nhanh</span>
              </div>
            </div>
            <div className="qf-tour-mode-chip">
              <Headphones size={15} color="#06b6d4" />
              <div>
                <strong>Chính tả</strong>
                <span>Nghe giọng bản xứ &amp; gõ lại</span>
              </div>
            </div>
            <div className="qf-tour-mode-chip">
              <ClipboardCheck size={15} color="#a855f7" />
              <div>
                <strong>Luyện thi</strong>
                <span>Trắc nghiệm, Đúng/Sai, Điền từ</span>
              </div>
            </div>
          </div>
        )}

        {Array.isArray(currentStep.tips) && currentStep.tips.length > 0 && (
          <ul className="qf-tour-tips">
            {currentStep.tips.map((tip, idx) => (
              <li key={idx}>{tip}</li>
            ))}
          </ul>
        )}

        {/* Step dots */}
        <div className="qf-tour-dots" aria-hidden="true">
          {TOUR_STEPS.map((st, idx) => (
            <span
              key={st.id}
              className={`qf-tour-dot ${idx === tourIndex ? 'is-active' : idx < tourIndex ? 'is-done' : ''}`}
            />
          ))}
        </div>

        <div className="qf-tour-footer">
          <label className="qf-onboard-checkbox">
            <input
              type="checkbox"
              checked={dontShowAgain}
              onChange={(e) => setDontShowAgain(e.target.checked)}
            />
            <span>Từ lần sau không xem nữa</span>
          </label>

          <div className="qf-tour-actions">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => finishAndClose({ saveGoal: goalConfirmed })}
            >
              Bỏ qua
            </button>
            {tourIndex > 0 ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setTourIndex((i) => Math.max(0, i - 1))}
              >
                <ArrowLeft size={14} /> Trước
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setPhase('goal')}
              >
                <ArrowLeft size={14} /> Đổi mục tiêu
              </button>
            )}
            {isLastStep ? (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => finishAndClose({ saveGoal: goalConfirmed })}
              >
                <Check size={14} /> Hoàn tất
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setTourIndex((i) => Math.min(TOUR_STEPS.length - 1, i + 1))}
              >
                Tiếp theo <ArrowRight size={14} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
