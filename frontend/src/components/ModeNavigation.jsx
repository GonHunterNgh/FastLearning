import React, { useEffect, useRef } from 'react';

const GAME_TABS = [
  { mode: 'quiz', label: 'Trắc nghiệm', title: 'Luyện thi trắc nghiệm (Chọn 1 trong 4 đáp án, Đúng/Sai, Cụm từ & Họ từ)' },
  { mode: 'match', label: 'Ghép thẻ', title: 'Ghép từ nhanh' },
  { mode: 'spelling', label: 'Chính tả', title: 'Luyện nghe & viết từ' },
  { mode: 'shadowing', label: 'Luyện nói', title: 'Luyện phát âm & nhại giọng' },
];

function ModeNavigation({
  activeMode = 'learn',
  onSelectMode,
  srsStats,
}) {
  const containerRef = useRef(null);
  const dueCount = srsStats?.dueCount || 0;
  const isGameActive =
    activeMode === 'match' ||
    activeMode === 'spelling' ||
    activeMode === 'quiz' ||
    activeMode === 'shadowing';

  useEffect(() => {
    if (typeof window === 'undefined' || window.innerWidth > 768) return;
    const container = containerRef.current;
    if (!container || typeof container.querySelector !== 'function') return;
    const activeTab = container.querySelector('.mode-tab-btn.active');
    if (activeTab && typeof activeTab.scrollIntoView === 'function') {
      activeTab.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    }
  }, [activeMode]);

  return (
    <nav className="mode-navigation-bar quizlet-mode-nav" aria-label="Chế độ học tập">
      <div className="mode-tabs-container" ref={containerRef}>
        <div className="mode-tabs-grid">
          {/* Flashcard and review mode */}
          <button
            type="button"
            className={`mode-tab-btn ${!isGameActive ? 'active' : ''} ${dueCount > 0 ? 'has-due' : ''}`}
            onClick={() => onSelectMode('due')}
            title="Học thẻ ghi nhớ & Ôn các từ cần nhớ hôm nay"
            aria-label={dueCount > 0 ? `Thẻ ghi nhớ (${dueCount} từ cần ôn hôm nay)` : undefined}
            aria-current={!isGameActive ? 'page' : undefined}
          >
            <span className="mode-label">Thẻ ghi nhớ</span>
            {dueCount > 0 && (
              <span
                className="mode-badge"
                title={`${dueCount} từ cần ôn hôm nay`}
                aria-hidden="true"
              >
                {dueCount > 99 ? '99+' : dueCount}
              </span>
            )}
          </button>

          {/* Practice modes */}
          {GAME_TABS.map(({ mode, label, title }) => (
            <button
              key={mode}
              type="button"
              className={`mode-tab-btn ${activeMode === mode ? 'active' : ''}`}
              onClick={() => onSelectMode(mode)}
              title={title}
              aria-current={activeMode === mode ? 'page' : undefined}
            >
              <span className="mode-label">{label}</span>
            </button>
          ))}
        </div>
      </div>
    </nav>
  );
}

export default React.memo(ModeNavigation);
