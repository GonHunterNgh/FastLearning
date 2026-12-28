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
    badge: 'Bước 1 / 7 · Khám phá',
    title: 'Kho từ vựng có sẵn & Lộ trình đề xuất',
    mobileHint: 'Nằm trong thanh điều hướng (hoặc nút ☰ góc trên trái trên điện thoại)',
    description:
      'Tại đây có sẵn 6 kho từ chuẩn hóa (1000 & 3000 từ thiết yếu, TOEIC 50 bài, TOEIC Core TSL, IELTS Học thuật NAWL và 24 chủ đề IELTS). Ngay đầu trang sẽ hiển thị lộ trình và bộ từ đề xuất đúng theo mục tiêu bạn vừa chọn.',
    tips: [
      'Bấm vào bất kỳ bộ từ nào để xem trước danh sách từ, nghe thử phát âm rồi bấm "Học bộ này ngay".',
      'Tiến độ học được đồng bộ xuyên suốt các bộ từ dùng chung từ vựng.',
    ],
  },
  {
    id: 'nav-my-sets',
    target: 'nav-my-sets',
    icon: Layers,
    badge: 'Bước 2 / 7 · Cá nhân hóa',
    title: 'Bộ từ của tôi & Thư mục học tập',
    mobileHint: 'Chọn tab "Bộ từ của tôi" trong thanh điều hướng',
    description:
      'Tất cả bộ từ bạn tự tạo, nhập từ Quizlet/Excel hoặc nhân bản từ kho đều nằm gọn ở đây. Bạn có thể chia vào từng Thư mục riêng (ví dụ: IELTS Reading, Từ vựng trên lớp) để quản lý ngăn nắp.',
    tips: [
      'Dữ liệu bộ từ và tiến độ SRS của bạn luôn được lưu an toàn và đồng bộ theo tài khoản.',
      'Mở lại giữa chừng sẽ học tiếp đúng thẻ đang dở, không bị mất tiến độ.',
    ],
  },
  {
    id: 'nav-dictionary',
    target: 'nav-dictionary',
    icon: BookA,
    badge: 'Bước 3 / 7 · Tra cứu nhanh',
    title: 'Từ điển thông minh kèm phát âm',
    mobileHint: 'Chọn tab "Từ điển" trong thanh điều hướng',
    description:
      'Gõ bất kỳ từ tiếng Anh nào để tra nghĩa chuẩn, từ loại (POS), phiên âm IPA, câu ví dụ song ngữ và nghe phát âm bản xứ tức thì.',
    tips: [
      'Bấm "Lưu vào bộ từ" ngay trong kết quả tra cứu để đưa từ mới vào danh sách ôn tập.',
    ],
  },
  {
    id: 'create-set',
    target: 'create-set',
    icon: PlusCircle,
    badge: 'Bước 4 / 7 · Tạo & Nhập từ',
    title: 'Tạo bộ từ mới hoặc Nhập 1 chạm',
    mobileHint: 'Nút "+ Tạo từ vựng" ngay khung đầu trang hoặc nút "+ Tạo mới" trên thanh trên cùng',
    description:
      'Tự gõ danh sách từ của riêng bạn (AI hỗ trợ điền phiên âm IPA, nghĩa và ví dụ tự động) hoặc nhập hàng loạt từ link Quizlet, bảng Excel / Google Sheets / ChatGPT chỉ trong vài giây.',
    tips: [
      'Khi gõ thẻ cuối cùng, ô thẻ mới sẽ tự động mở thêm — không cần bấm thêm thủ công.',
    ],
  },
  {
    id: 'study-modes',
    target: null,
    icon: Sparkles,
    badge: 'Bước 5 / 7 · 5 Chế độ học & SRS',
    title: 'Học sâu với 5 chế độ & Nhắc ôn thông minh',
    description:
      'Khi bấm vào một bộ từ, bạn có thể chuyển đổi linh hoạt giữa 5 chế độ học (Flashcard 3D, Ghép thẻ, Chính tả, Luyện thi, Luyện nói Shadowing) cùng Nghe rảnh tay và thuật toán giãn cách SRS (1 → 2 → 4 → 7 → 14 → 28 ngày):',
    showModesPreview: true,
    tips: [
      'Bấm "Chưa thuộc" không bị phạt hạ cấp — từ sẽ quay lại sau 2–10 thẻ để bạn nhớ chắc ngay trong phiên.',
      'Phím tắt máy tính: Space (lật thẻ), 1 / ← (Chưa thuộc), 2 / → (Thuộc), A (Nghe phát âm).',
    ],
  },
  {
    id: 'header-settings',
    target: 'header-settings',
    icon: Settings,
    badge: 'Bước 6 / 7 · Tùy chỉnh',
    title: 'Cài đặt giọng đọc, Số từ mới & Nhắc học',
    mobileHint: 'Biểu tượng bánh răng (⚙) ở góc trên bên phải',
    description:
      'Đổi giữa giọng Nữ Mỹ (mặc định) và Nữ Anh, chỉnh sắc thái phát âm (Rõ âm đuôi / Tự nhiên / Hào hứng), đặt số từ mới học mỗi ngày và bật thông báo nhắc ôn bài đúng giờ.',
    tips: [
      'Giọng phát âm trong web đồng bộ với giọng nghe thử ở trang giới thiệu.',
    ],
  },
  {
    id: 'header-help',
    target: 'header-help',
    icon: HelpCircle,
    badge: 'Bước 7 / 7 · Luôn sẵn sàng',
    title: 'Mở lại hướng dẫn bất cứ lúc nào',
    mobileHint: 'Biểu tượng dấu hỏi (?) ở góc trên bên phải',
    description:
      'Cần xem lại phím tắt, cách tính lịch ôn SRS, hoặc muốn chạy lại hướng dẫn từng nút & đổi mục tiêu IELTS/TOEIC? Chỉ cần bấm nút (?) trên thanh công cụ.',
    tips: [
      'Bạn đã sẵn sàng! Bấm "Hoàn tất & Bắt đầu học" để vào ngay lộ trình dành riêng cho bạn.',
    ],
  },
];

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
    const el = document.querySelector(`[data-tour="${currentStep.target}"]`);
    if (!el) {
      setSpotlightRect(null);
      return;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      setSpotlightRect(null);
      return;
    }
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
      const el = document.querySelector(`[data-tour="${currentStep.target}"]`);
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
    finishAndClose({ saveGoal: true });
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
              onClick={() => finishAndClose({ saveGoal: false })}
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
                onClick={() => finishAndClose({ saveGoal: false })}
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
