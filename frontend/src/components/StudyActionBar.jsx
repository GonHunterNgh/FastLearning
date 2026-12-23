import React, { memo } from 'react';
import { Volume2, VolumeX, Headphones } from 'lucide-react';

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
        {autoPlay ? <Volume2 size={14} aria-hidden="true" /> : <VolumeX size={14} aria-hidden="true" />}
        <span>Tự động phát âm</span>
        <span className="quiet-control-dot" aria-hidden="true" />
      </button>

      {onOpenHandsFree && (
        <button
          type="button"
          className="quiet-control-btn"
          onClick={onOpenHandsFree}
          title="Luyện nghe rảnh tay — tự động lướt và phát âm từng từ kèm ví dụ"
        >
          <Headphones size={14} aria-hidden="true" />
          <span>Rảnh tay</span>
        </button>
      )}
    </div>
  );
}

export default memo(StudyActionBar);
