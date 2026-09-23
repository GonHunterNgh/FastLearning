import React from 'react';
import { Brain, Gamepad2, Headphones } from 'lucide-react';

export default function ModeNavigation({
  activeMode = 'learn',
  onSelectMode,
  srsStats,
}) {
  const dueCount = srsStats?.dueCount || 0;

  return (
    <nav className="mode-navigation-bar" aria-label="Chế độ học tập">
      <div className="mode-tabs-container">
        <button
          type="button"
          className={`mode-tab-btn ${activeMode === 'learn' ? 'active' : ''}`}
          onClick={() => onSelectMode('learn')}
          title="Chế độ học tập thẻ ghi nhớ và ôn tập ngắt quãng"
        >
          <Brain size={18} className="mode-icon" />
          <span className="mode-label">Học tập</span>
          {dueCount > 0 && (
            <span className="mode-badge">{dueCount > 99 ? '99+' : dueCount}</span>
          )}
        </button>

        <button
          type="button"
          className={`mode-tab-btn ${activeMode === 'match' ? 'active' : ''}`}
          onClick={() => onSelectMode('match')}
          title="Trò chơi ghép thẻ nối từ tính giờ"
        >
          <Gamepad2 size={18} className="mode-icon" />
          <span className="mode-label">Ghép thẻ</span>
        </button>

        <button
          type="button"
          className={`mode-tab-btn ${activeMode === 'spelling' ? 'active' : ''}`}
          onClick={() => onSelectMode('spelling')}
          title="Chế độ luyện viết chính tả qua âm thanh"
        >
          <Headphones size={18} className="mode-icon" />
          <span className="mode-label">Chính tả</span>
        </button>
      </div>
    </nav>
  );
}
