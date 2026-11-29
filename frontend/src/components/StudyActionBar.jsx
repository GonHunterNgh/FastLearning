import React, { memo } from 'react';

/**
 * StudyActionBar.jsx
 * 
 * Thanh thao tác phụ trong LearnMode (Bật/Tắt tự động phát âm, Chế độ rảnh tay).
 * Ẩn khi ở chế độ tập trung (Focus Mode). Memoize để tránh re-render khi lật thẻ.
 */
function StudyActionBar({
  isFocusMode,
  reviewedCount,
  reviewQueueLength,
  initialQueueCount,
  handleRestartSession,
  autoPlay,
  setAutoPlay,
  toast,
  onOpenHandsFree,
}) {
  if (isFocusMode) return null;

  return (
    <div
      className="secondary-controls-bar quiet-controls-row"
    >

      <button
        type="button"
        className={`quiet-control-btn ${autoPlay ? 'is-active' : ''}`}
        aria-pressed={autoPlay}
        onClick={() => {
          const nextVal = !autoPlay;
          setAutoPlay(nextVal);
          try {
            localStorage.setItem('fastlearning_autoplay', String(nextVal));
          } catch {}
          if (toast) {
            toast(nextVal ? 'Đã bật tự động phát âm.' : 'Đã tắt tự động phát âm.', { type: 'info', key: 'autoplay_toggle' });
          }
        }}
        title="Tự động phát âm từ vựng khi chuyển sang thẻ mới hoặc lật về tiếng Anh"
      >
        <span>{autoPlay ? 'Tự động phát âm: Đang bật' : 'Tự động phát âm'}</span>
      </button>

      {onOpenHandsFree && (
        <button
          type="button"
          className="quiet-control-btn"
          onClick={onOpenHandsFree}
          title="Luyện nghe rảnh tay — tự động lướt và phát âm từng từ kèm ví dụ"
        >
          <span>Rảnh tay</span>
        </button>
      )}
    </div>
  );
}

export default memo(StudyActionBar);
