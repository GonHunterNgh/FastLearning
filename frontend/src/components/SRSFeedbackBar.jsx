import React, { memo } from 'react';
import { RotateCcw, X, Check, Shuffle, Maximize2, Settings, Play, Pause } from 'lucide-react';

/**
 * SRSFeedbackBar.jsx
 * 
 * Thanh điều khiển và phản hồi SRS (Chưa thuộc / Thuộc / Hoàn tác / Xáo trộn / Focus).
 * Tách biệt và memoize để ngăn re-render không cần thiết khi các state khác thay đổi.
 */
function SRSFeedbackBar({
  handleUndo,
  canUndo,
  handleRate,
  currentIndex,
  totalCards,
  handleShuffle,
  setIsFocusMode,
  onOpenSettings,
  autoPlay = false,
  toggleAutoPlay = null,
  disabled = false,
}) {
  return (
    <div className="srs-action-bar-wrapper">
      <div className="quizlet-control-bar">
        {/* Bên trái: Nút Hoàn tác + Nhãn Sắp xếp thẻ ghi nhớ (Ảnh 5) */}
        <div className="quizlet-ctrl-side quizlet-ctrl-left">
          <button
            type="button"
            className="quizlet-action-round-btn btn-card-undo"
            onClick={handleUndo}
            disabled={!canUndo || disabled}
            title="Hoàn tác (Ctrl+Z)"
            aria-label="Hoàn tác (Ctrl+Z)"
          >
            <RotateCcw size={18} />
          </button>
          <span className="quizlet-sort-pill" title="Chế độ sắp xếp thẻ ghi nhớ thông minh (SRS)">
            Sắp xếp thẻ ghi nhớ
          </span>
        </div>

        {/* Cụm giữa: Nút tròn đỏ [ ✕ ] kèm chữ Chưa thuộc, Bộ đếm, Nút tròn xanh [ ✓ ] kèm chữ Thuộc */}
        <div className="quizlet-ctrl-center" style={{ alignItems: 'flex-start', gap: 'clamp(18px, 4.5vw, 28px)' }}>
          <div className="srs-btn-wrapper" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
            <button
              type="button"
              className="srs-round-btn btn-again"
              onClick={() => handleRate(false)}
              disabled={disabled}
              title="Chưa thuộc (1 / ←)"
              aria-label="Chưa thuộc (1 / ←)"
              style={{ minHeight: 48, minWidth: 48 }}
            >
              <X size={22} strokeWidth={2.5} />
            </button>
            <span className="srs-round-btn-label" style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent-red)' }}>
              Chưa thuộc
            </span>
          </div>

          <div className="quizlet-counter" style={{ marginTop: 8 }}>
            {currentIndex + 1} / {totalCards || 1}
          </div>

          <div className="srs-btn-wrapper" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
            <button
              type="button"
              className="srs-round-btn btn-good"
              onClick={() => handleRate(true)}
              disabled={disabled}
              title="Thuộc (2 / →)"
              aria-label="Thuộc (2 / →)"
              style={{ minHeight: 48, minWidth: 48 }}
            >
              <Check size={22} strokeWidth={2.5} />
            </button>
            <span className="srs-round-btn-label" style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent-green)' }}>
              Thuộc
            </span>
          </div>
        </div>

        {/* Cụm bên phải: Xáo trộn, Tự động phát âm, Cài đặt, Toàn màn hình */}
        <div className="quizlet-ctrl-side quizlet-ctrl-right">
          <button
            type="button"
            className="quizlet-action-round-btn"
            onClick={handleShuffle}
            title="Xáo trộn thứ tự thẻ"
            aria-label="Xáo trộn thứ tự thẻ"
          >
            <Shuffle size={18} />
          </button>

          {toggleAutoPlay && (
            <button
              type="button"
              className={`quizlet-action-round-btn ${autoPlay ? 'active' : ''}`}
              onClick={toggleAutoPlay}
              title={autoPlay ? 'Dừng tự động phát âm' : 'Bật tự động phát âm (Play)'}
              aria-label={autoPlay ? 'Dừng tự động phát âm' : 'Bật tự động phát âm (Play)'}
            >
              {autoPlay ? <Pause size={17} /> : <Play size={17} />}
            </button>
          )}

          {onOpenSettings && (
            <button
              type="button"
              className="quizlet-action-round-btn"
              onClick={onOpenSettings}
              title="Cài đặt thẻ ghi nhớ"
              aria-label="Cài đặt thẻ ghi nhớ"
            >
              <Settings size={18} />
            </button>
          )}

          <button
            type="button"
            className="quizlet-action-round-btn"
            onClick={() => setIsFocusMode(true)}
            title="Toàn màn hình / Chế độ tập trung"
            aria-label="Toàn màn hình / Chế độ tập trung"
          >
            <Maximize2 size={18} />
          </button>
        </div>
      </div>
    </div>
  );
}

export default memo(SRSFeedbackBar);
