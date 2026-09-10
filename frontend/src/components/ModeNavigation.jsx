import React from 'react';
import { BookOpen, CheckSquare, Layers } from 'lucide-react';

export default function ModeNavigation({
  activeMode = 'learn',
  onSelectMode,
  testProgress,
}) {
  return (
    <nav className="mode-navigation-bar" aria-label="Chế độ học tập">
      <div className="mode-tabs-container">
        <button
          type="button"
          className={`mode-tab-btn ${activeMode === 'learn' ? 'active' : ''}`}
          onClick={() => onSelectMode('learn')}
          title="Chế độ Học (Duyệt từ, nghe phát âm và lật thẻ không lưu trạng thái)"
        >
          <BookOpen size={18} className="mode-icon" />
          <span className="mode-label">Học (Learn)</span>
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
          className={`mode-tab-btn ${activeMode === 'flashcards' ? 'active' : ''}`}
          onClick={() => onSelectMode('flashcards')}
          title="Thẻ ghi nhớ 3D Flashcard & Danh sách toàn bộ từ vựng"
        >
          <Layers size={18} className="mode-icon" />
          <span className="mode-label">Thẻ ghi nhớ</span>
        </button>
      </div>
    </nav>
  );
}
