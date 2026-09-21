import React from 'react';
import { Brain, Gamepad2, Headphones } from 'lucide-react';

export default function MobileBottomNav({
  activeMode = 'learn',
  onSelectMode,
  srsStats,
}) {
  const dueCount = srsStats?.dueCount || 0;

  return (
    <nav className="mobile-bottom-nav" aria-label="Điều hướng chế độ học tập di động">
      <button
        type="button"
        className={`mobile-nav-item ${activeMode === 'learn' ? 'active' : ''}`}
        onClick={() => onSelectMode('learn')}
        title="Học tập thẻ ghi nhớ"
      >
        <div className="mobile-nav-icon-wrap">
          <Brain size={20} />
          {dueCount > 0 && (
            <span className="mobile-nav-badge">{dueCount > 99 ? '99+' : dueCount}</span>
          )}
        </div>
        <span className="mobile-nav-label">Học tập</span>
      </button>

      <button
        type="button"
        className={`mobile-nav-item ${activeMode === 'match' ? 'active' : ''}`}
        onClick={() => onSelectMode('match')}
        title="Ghép thẻ nối từ tính giờ"
      >
        <div className="mobile-nav-icon-wrap">
          <Gamepad2 size={20} />
        </div>
        <span className="mobile-nav-label">Ghép thẻ</span>
      </button>

      <button
        type="button"
        className={`mobile-nav-item ${activeMode === 'spelling' ? 'active' : ''}`}
        onClick={() => onSelectMode('spelling')}
        title="Luyện nghe viết chính tả"
      >
        <div className="mobile-nav-icon-wrap">
          <Headphones size={20} />
        </div>
        <span className="mobile-nav-label">Chính tả</span>
      </button>
    </nav>
  );
}
