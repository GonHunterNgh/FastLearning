import React from 'react';
import { Gamepad2, Headphones, Layers, FileQuestion, ArrowLeft } from 'lucide-react';

const GAME_TABS = [
  { mode: 'quiz', label: 'Trắc nghiệm', Icon: FileQuestion, title: 'Luyện thi trắc nghiệm (Chọn 1 trong 4 đáp án & Đúng/Sai)' },
  { mode: 'match', label: 'Ghép thẻ', Icon: Gamepad2, title: 'Ghép từ nhanh' },
  { mode: 'spelling', label: 'Chính tả', Icon: Headphones, title: 'Luyện nghe & viết từ' },
];

function ModeNavigation({
  activeMode = 'learn',
  onSelectMode,
  srsStats,
  onBackToLibrary = null,
}) {
  const dueCount = srsStats?.dueCount || 0;
  const isGameActive = activeMode === 'match' || activeMode === 'spelling' || activeMode === 'quiz';

  return (
    <nav className="mode-navigation-bar quizlet-mode-nav" aria-label="Chế độ học tập">
      <div className="mode-tabs-container">
        {onBackToLibrary && (
          <>
            <button
              type="button"
              className="mode-tab-btn mode-back-btn"
              onClick={onBackToLibrary}
              title="Về Trang chủ / Thư viện"
              aria-label="Về Thư viện"
              style={{ display: 'flex', alignItems: 'center', gap: 6 }}
            >
              <ArrowLeft size={15} color="currentColor" />
              <span className="mode-label">Trang chủ</span>
            </button>
            <div className="mode-tab-divider" aria-hidden="true" />
          </>
        )}
        <div className="mode-tabs-grid">
          {/* Tab 1: Thẻ ghi nhớ / Flashcard (Chế độ học chính) */}
          <button
            type="button"
            className={`mode-tab-btn ${!isGameActive ? 'active' : ''} ${dueCount > 0 ? 'has-due' : ''}`}
            onClick={() => onSelectMode('due')}
            title="Học thẻ ghi nhớ & Ôn các từ cần nhớ hôm nay"
            style={{ display: 'flex', alignItems: 'center', gap: 8 }}
          >
            <span className="mode-icon-box">
              <Layers size={16} className="mode-icon-flame" color="currentColor" />
            </span>
            <span className="mode-label">Thẻ ghi nhớ</span>
            {dueCount > 0 && (
              <span className="mode-badge">{dueCount > 99 ? '99+' : dueCount}</span>
            )}
          </button>

          <div className="mode-tab-divider" aria-hidden="true" />

          {/* 3 chế độ luyện tập & trò chơi cùng hàng */}
          {GAME_TABS.map(({ mode, label, Icon, title }) => (
            <button
              key={mode}
              type="button"
              className={`mode-tab-btn ${activeMode === mode ? 'active' : ''}`}
              onClick={() => onSelectMode(mode)}
              title={title}
              style={{ display: 'flex', alignItems: 'center', gap: 8 }}
            >
              <span className="mode-icon-box">
                <Icon size={16} color="currentColor" />
              </span>
              <span className="mode-label">{label}</span>
            </button>
          ))}
        </div>
      </div>
    </nav>
  );
}

export default React.memo(ModeNavigation);
