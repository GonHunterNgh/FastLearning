import React from 'react';

const GAME_TABS = [
  { mode: 'quiz', label: 'Trắc nghiệm', title: 'Luyện thi trắc nghiệm (Chọn 1 trong 4 đáp án, Đúng/Sai, Cụm từ & Họ từ)' },
  { mode: 'match', label: 'Ghép thẻ', title: 'Ghép từ nhanh' },
  { mode: 'spelling', label: 'Chính tả', title: 'Luyện nghe & viết từ' },
  { mode: 'shadowing', label: 'Luyện nói', title: 'Luyện phát âm & nhại giọng (Shadowing 0đ)' },
];

function ModeNavigation({
  activeMode = 'learn',
  onSelectMode,
  srsStats,
}) {
  const dueCount = srsStats?.dueCount || 0;
  const isGameActive =
    activeMode === 'match' ||
    activeMode === 'spelling' ||
    activeMode === 'quiz' ||
    activeMode === 'shadowing';

  return (
    <nav className="mode-navigation-bar quizlet-mode-nav" aria-label="Chế độ học tập">
      <div className="mode-tabs-container">
        <div className="mode-tabs-grid">
          {/* Flashcard and review mode */}
          <button
            type="button"
            className={`mode-tab-btn ${!isGameActive ? 'active' : ''} ${dueCount > 0 ? 'has-due' : ''}`}
            onClick={() => onSelectMode('due')}
            title="Học thẻ ghi nhớ & Ôn các từ cần nhớ hôm nay"
            aria-current={!isGameActive ? 'page' : undefined}
          >
            <span className="mode-label">Thẻ ghi nhớ</span>
            {dueCount > 0 && (
              <span className="mode-badge">{dueCount > 99 ? '99+' : dueCount}</span>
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
