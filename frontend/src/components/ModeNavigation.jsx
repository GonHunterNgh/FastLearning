import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, Gamepad2, Headphones, Check, Flame, ArrowLeft } from 'lucide-react';

export default function ModeNavigation({
  activeMode = 'learn',
  onSelectMode,
  srsStats,
}) {
  const dueCount = srsStats?.dueCount || 0;
  const [isGameMenuOpen, setIsGameMenuOpen] = useState(false);
  const dropdownRef = useRef(null);

  // Close dropdown when clicking outside
  useEffect(() => {
    function handleClickOutside(event) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsGameMenuOpen(false);
      }
    }
    if (isGameMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('touchstart', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, [isGameMenuOpen]);

  const isGameActive = activeMode === 'match' || activeMode === 'spelling';

  const getGameLabel = () => {
    if (activeMode === 'match') return 'Ghép thẻ';
    if (activeMode === 'spelling') return 'Chính tả';
    return 'Trò chơi';
  };

  const handleSelectGame = (mode) => {
    onSelectMode(mode);
    setIsGameMenuOpen(false);
  };

  return (
    <nav className="mode-navigation-bar" aria-label="Chế độ học tập">
      <div className="mode-tabs-container">
        {/* Chuyển đổi giữa Ôn hôm nay và Quay lại học tự do */}
        {activeMode === 'due' ? (
          <button
            type="button"
            className="mode-tab-btn active"
            onClick={() => {
              setIsGameMenuOpen(false);
              onSelectMode('learn');
            }}
            title="Quay lại học tự do toàn bộ thẻ của học phần"
            style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--accent-blue-hover)' }}
          >
            <ArrowLeft size={15} />
            <span className="mode-label">Quay lại học thẻ tự do</span>
          </button>
        ) : (
          <button
            type="button"
            className={`mode-tab-btn ${dueCount > 0 ? 'has-due' : ''}`}
            onClick={() => {
              setIsGameMenuOpen(false);
              onSelectMode('due');
            }}
            title="Tập trung ôn luyện các từ đến hạn Spaced Repetition hôm nay"
            style={{ display: 'flex', alignItems: 'center', gap: 6 }}
          >
            <Flame size={15} color="#ff725b" />
            <span className="mode-label">Ôn hôm nay</span>
            {dueCount > 0 && (
              <span className="mode-badge">{dueCount > 99 ? '99+' : dueCount}</span>
            )}
          </button>
        )}

        <div className="mode-tab-divider" aria-hidden="true" />

        {/* Tab 3: Trò chơi Dropdown (Ghép thẻ & Chính tả) */}
        <div className="mode-dropdown-wrapper" ref={dropdownRef}>
          <button
            type="button"
            className={`mode-tab-btn mode-tab-dropdown-btn ${isGameActive ? 'active' : ''}`}
            onClick={() => setIsGameMenuOpen((prev) => !prev)}
            aria-expanded={isGameMenuOpen}
            aria-haspopup="true"
            title="Các trò chơi luyện tập (Ghép thẻ, Chính tả)"
          >
            <span className="mode-label">{getGameLabel()}</span>
            <ChevronDown
              size={14}
              className={`mode-dropdown-chevron ${isGameMenuOpen ? 'open' : ''}`}
            />
          </button>

          {isGameMenuOpen && (
            <div className="mode-dropdown-menu" role="menu">
              <button
                type="button"
                className={`mode-dropdown-item ${activeMode === 'match' ? 'selected' : ''}`}
                onClick={() => handleSelectGame('match')}
                role="menuitem"
              >
                <div className="mode-dropdown-item-icon">
                  <Gamepad2 size={16} />
                </div>
                <div className="mode-dropdown-item-text">
                  <span className="mode-dropdown-item-title">Ghép thẻ</span>
                  <span className="mode-dropdown-item-desc">Nối từ tính giờ</span>
                </div>
                {activeMode === 'match' && <Check size={14} className="mode-dropdown-check" />}
              </button>

              <button
                type="button"
                className={`mode-dropdown-item ${activeMode === 'spelling' ? 'selected' : ''}`}
                onClick={() => handleSelectGame('spelling')}
                role="menuitem"
              >
                <div className="mode-dropdown-item-icon">
                  <Headphones size={16} />
                </div>
                <div className="mode-dropdown-item-text">
                  <span className="mode-dropdown-item-title">Chính tả</span>
                  <span className="mode-dropdown-item-desc">Nghe & gõ từ vựng</span>
                </div>
                {activeMode === 'spelling' && <Check size={14} className="mode-dropdown-check" />}
              </button>
            </div>
          )}
        </div>
      </div>
    </nav>
  );
}
