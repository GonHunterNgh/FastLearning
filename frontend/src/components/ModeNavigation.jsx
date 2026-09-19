import React from 'react';
import { Layers, CheckSquare, Brain, Gamepad2, Headphones } from 'lucide-react';

export default function ModeNavigation({
  activeMode = 'learn',
  onSelectMode,
  testProgress,
  srsStats,
}) {
  return (
    <nav className="mode-navigation-bar" aria-label="Chế độ học tập">
      <div className="mode-tabs-container">
        <button
          type="button"
          className={`mode-tab-btn ${activeMode === 'learn' ? 'active' : ''}`}
          onClick={() => onSelectMode('learn')}
          title="Chế độ Học bằng Thẻ ghi nhớ (Lật thẻ 3D, nghe phát âm và duyệt danh sách từ)"
        >
          <Layers size={18} className="mode-icon" />
          <span className="mode-label">Học (Thẻ ghi nhớ)</span>
        </button>

        <button
          type="button"
          className={`mode-tab-btn ${activeMode === 'test' ? 'active' : ''}`}
          onClick={() => onSelectMode('test')}
          title="Chế độ Kiểm tra (Tự đánh giá 'Đã thuộc' / 'Chưa thuộc' và lưu kết quả)"
        >
          <CheckSquare size={18} className="mode-icon" />
          <span className="mode-label">Kiểm tra (Test)</span>
          {testProgress && testProgress.totalCount > 0 && testProgress.testedCount > 0 && (
            <span
              className={`mode-progress-badge ${
                testProgress.state === 'completed' ? 'badge-completed' : 'badge-in-progress'
              }`}
            >
              {testProgress.state === 'completed'
                ? `${testProgress.masteredCount}/${testProgress.totalCount}`
                : `${testProgress.testedCount}/${testProgress.totalCount}`}
            </span>
          )}
        </button>

        <button
          type="button"
          className={`mode-tab-btn ${activeMode === 'srs' ? 'active' : ''}`}
          onClick={() => onSelectMode('srs')}
          title="Chế độ Ôn tập ngắt quãng (SuperMemo SM-2 Spaced Repetition) dựa theo chu kỳ quên"
        >
          <Brain size={18} className="mode-icon" />
          <span className="mode-label">Ôn tập (SRS)</span>
          {srsStats && srsStats.dueCount > 0 ? (
            <span className="mode-progress-badge badge-srs-due">
              {srsStats.dueCount} cần ôn
            </span>
          ) : (
            <span className="mode-progress-badge badge-srs-done">
              Xong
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
