import React, { memo } from 'react';
import { RotateCcw, Volume2, VolumeX, Headphones } from 'lucide-react';

/**
 * StudyActionBar.jsx
 * 
 * Thanh thao tác phụ trong LearnMode (Học lại từ đầu, Bật/Tắt tự động phát âm, Chế độ rảnh tay).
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
      className="secondary-controls-bar"
      style={{
        display: 'flex',
        justifyContent: 'center',
        gap: 10,
        marginTop: 10,
        flexWrap: 'wrap',
      }}
    >
      {(reviewedCount > 0 || reviewQueueLength < initialQueueCount) && (
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={handleRestartSession}
          title="Bỏ qua tiến trình dở dang, học lại từ đầu toàn bộ thẻ"
        >
          <RotateCcw size={14} />
          <span>Học lại từ đầu</span>
        </button>
      )}

      <button
        type="button"
        className={`btn btn-sm ${autoPlay ? 'btn-primary' : 'btn-secondary'}`}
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
        {autoPlay ? <Volume2 size={14} /> : <VolumeX size={14} />}
        <span>{autoPlay ? 'Tự động phát âm: Đang bật' : 'Tự động phát âm'}</span>
      </button>

      {onOpenHandsFree && (
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={onOpenHandsFree}
          title="Luyện nghe rảnh tay — tự động lướt và phát âm từng từ kèm ví dụ"
          style={{ display: 'flex', alignItems: 'center', gap: 6 }}
        >
          <Headphones size={14} />
          <span>Rảnh tay</span>
        </button>
      )}
    </div>
  );
}

export default memo(StudyActionBar);
