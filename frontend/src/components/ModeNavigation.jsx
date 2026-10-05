import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, Gamepad2, Headphones, Check, Flame, ArrowLeft, FileQuestion } from 'lucide-react';

function ModeNavigation({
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

  const isGameActive = activeMode === 'match' || activeMode === 'spelling' || activeMode === 'quiz';

  const getGameLabel = () => {
    if (activeMode === 'match') return 'Ghép thẻ';
    if (activeMode === 'spelling') return 'Chính tả';
    if (activeMode === 'quiz') return 'Luyện thi';
    return 'Trò chơi';
  };

  const handleSelectGame = (mode) => {
    onSelectMode(mode);
    setIsGameMenuOpen(false);
  };

  return (
    <nav className="mode-navigation-bar" aria-label="Chế độ học tập">
      <div className="mode-tabs-container">
        {/* Tab 1: Ôn hôm nay (Chế độ học chính) */}
        <button
          type="button"
          className={`mode-tab-btn ${!isGameActive ? 'active' : ''} ${dueCount > 0 ? 'has-due' : ''}`}
          onClick={() => {
            setIsGameMenuOpen(false);
            onSelectMode('due');
          }}
          title="Ôn các từ cần nhớ hôm nay"
          style={{ display: 'flex', alignItems: 'center', gap: 6 }}
        >
          <Flame size={15} className="mode-icon-flame" color="currentColor" />
          <span className="mode-label">Ôn hôm nay</span>
          {dueCount > 0 && (
            <span className="mode-badge">{dueCount > 99 ? '99+' : dueCount}</span>
          )}
        </button>

        <div className="mode-tab-divider" aria-hidden="true" />

        {/* Tab 3: Trò chơi Dropdown (Ghép thẻ & Chính tả) */}
        <div className="mode-dropdown-wrapper" ref={dropdownRef}>
          <button
            type="button"
            className={`mode-tab-btn mode-tab-dropdown-btn ${isGameActive ? 'active' : ''}`}
            onClick={() => setIsGameMenuOpen((prev) => !prev)}
            aria-expanded={isGameMenuOpen}
            aria-haspopup="true"
            title="Trò chơi luyện tập"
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
                  <span className="mode-dropdown-item-desc">Ghép từ nhanh</span>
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
                  <span className="mode-dropdown-item-desc">Luyện nghe &amp; viết từ</span>
                </div>
                {activeMode === 'spelling' && <Check size={14} className="mode-dropdown-check" />}
              </button>

              <button
                type="button"
                className={`mode-dropdown-item ${activeMode === 'quiz' ? 'selected' : ''}`}
                onClick={() => handleSelectGame('quiz')}
                role="menuitem"
              >
                <div className="mode-dropdown-item-icon">
                  <FileQuestion size={16} />
                </div>
                <div className="mode-dropdown-item-text">
                  <span className="mode-dropdown-item-title">Luyện thi (Quiz)</span>
                  <span className="mode-dropdown-item-desc">Trắc nghiệm &amp; Đúng/Sai</span>
                </div>
                {activeMode === 'quiz' && <Check size={14} className="mode-dropdown-check" />}
              </button>
            </div>
          )}
        </div>
      </div>
    </nav>
  );
}

export default React.memo(ModeNavigation);
