import React from 'react';
import { Brain, Gamepad2, Headphones } from 'lucide-react';

export default function ModeNavigation({
  activeMode = 'learn',
  onSelectMode,
  srsStats,
}) {
  return (
    <nav className="mode-navigation-bar" aria-label="Chế độ học tập">
      <div className="mode-tabs-container">
        <button
          type="button"
          className={`mode-tab-btn ${activeMode === 'learn' ? 'active' : ''}`}
          onClick={() => onSelectMode('learn')}
          title="Chế độ Học & Ôn tập (Lật thẻ 3D, nghe phát âm Azure TTS, ôn tập ngắt quãng IPU với 2 mức: Thuộc & Chưa thuộc)"
        >
          <Brain size={18} className="mode-icon" />
          <span className="mode-label">Học & Ôn tập (Learn)</span>
          {srsStats && srsStats.dueCount > 0 ? (
            <span className="mode-progress-badge badge-srs-due">
              {srsStats.dueCount} cần học/ôn
            </span>
          ) : (
            <span className="mode-progress-badge badge-srs-done">
              Xong hôm nay
            </span>
          )}
        </button>

        <button
          type="button"
          className={`mode-tab-btn ${activeMode === 'match' ? 'active' : ''}`}
          onClick={() => onSelectMode('match')}
          title="Trò chơi Ghép thẻ (Match Game) nối từ tính giờ"
        >
          <Gamepad2 size={18} className="mode-icon" />
          <span className="mode-label">Ghép thẻ (Match)</span>
        </button>

        <button
          type="button"
          className={`mode-tab-btn ${activeMode === 'spelling' ? 'active' : ''}`}
          onClick={() => onSelectMode('spelling')}
          title="Chế độ Luyện viết chính tả (Dictation & Spelling) qua âm thanh Azure TTS"
        >
          <Headphones size={18} className="mode-icon" />
          <span className="mode-label">Chính tả (Spelling)</span>
        </button>
      </div>
    </nav>
  );
}
