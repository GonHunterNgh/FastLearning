import React from 'react';
import { X, Star, Volume2, Keyboard, Sparkles } from 'lucide-react';
import { useModalGuards } from '../hooks/useModalGuards';
import QuizFastModeShowcase from '../stageshow/QuizFastModeShowcase.jsx';

export default function HelpModal({ isOpen, onClose, onSelectMode, onOpenOnboardingGuide, onOpenFeedback }) {
  useModalGuards(isOpen, onClose);

  if (!isOpen) return null;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-dialog help-modal-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Trợ giúp nhanh">
        <div className="modal-header">
          <h2 className="modal-title">Trợ giúp nhanh</h2>
          <button className="btn btn-icon btn-ghost" onClick={onClose} title="Đóng (Esc)" aria-label="Đóng">
            <X size={20} />
          </button>
        </div>

        <div className="modal-body help-modal-body">
          <section>
            <h3 style={{ margin: '0 0 10px', fontSize: 13.5, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Keyboard size={15} color="var(--accent-blue)" /> Các chế độ học
            </h3>
            <QuizFastModeShowcase onSelectMode={(mode) => {
              if (typeof onSelectMode === 'function') {
                onSelectMode(mode);
              } else {
                onClose();
              }
            }} />
            <div className="help-modes-grid" style={{ display: 'none' }} aria-hidden="true" />
          </section>

          {/* Mẹo nhanh & Phím tắt cốt lõi: Đặt ngay trên nếp gấp dưới các chế độ học để người dùng thấy ngay */}
          <section className="help-quick-tips" style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-color)', borderLeft: '4px solid var(--accent-blue)', borderRadius: 10, padding: '12px 14px' }}>
            <h3 style={{ margin: '0 0 6px', fontSize: 13.5, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Sparkles size={15} color="#eab308" /> Mẹo nhanh & Phím tắt
            </h3>
            <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.65 }}>
              {' '}<Volume2 size={13} style={{ verticalAlign: -2 }} />{' '} bấm 🔊 để nghe phát âm (hoặc phím <kbd className="kbd">S</kbd>) ·{' '}
              <kbd className="kbd">E</kbd> nghe câu ví dụ · <kbd className="kbd">Space</kbd> (phím cách) lật thẻ ·{' '}
              <kbd className="kbd">1</kbd> / <kbd className="kbd">←</kbd> Chưa thuộc · <kbd className="kbd">2</kbd> / <kbd className="kbd">→</kbd> Thuộc ·{' '}
              <kbd className="kbd">V</kbd> xem 1 mặt · <kbd className="kbd">Ctrl+Z</kbd> / <kbd className="kbd">⌘+Z</kbd> hoàn tác.
            </p>
            <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              <b>Phím toàn cục:</b> <kbd className="kbd">⌘K</kbd> / <kbd className="kbd">Ctrl+K</kbd> hoặc <kbd className="kbd">/</kbd> Tìm nhanh ·{' '}
              <kbd className="kbd">Alt+N</kbd> Tạo bộ từ · <kbd className="kbd">Alt+I</kbd> Nhập Quizlet / Sheet ·{' '}
              mở lại hộp thoại này bằng nút <b>?</b> trên thanh công cụ.
            </p>
          </section>

          <section style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-color)', borderRadius: 10, padding: '12px 14px' }}>
            <h3 style={{ margin: '0 0 6px', fontSize: 13.5, color: 'var(--text-primary)' }}>Lịch ôn thông minh</h3>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              <li>Bấm <b style={{ color: '#23c289' }}>Thuộc</b> {' '}→{' '} lịch ôn tự giãn ra: 1 → 2 → 4 → 7 → 14 → 28 ngày.</li>
              <li>Bấm <b style={{ color: '#ff725b' }}>Chưa thuộc</b> {' '}→{' '} <b>không bị hạ cấp</b>, từ quay lại sau 2–10 thẻ trong phiên để bạn nhớ ngay.</li>
              <li>Gắn sao {' '}<Star size={12} style={{ verticalAlign: -1 }} />{' '} cho từ khó để ôn riêng (phím <kbd className="kbd">X</kbd>).</li>
              <li>Học đều mỗi ngày để giữ <b>Streak</b> (cứ 7 ngày liên tiếp nhận thêm Khiên bảo vệ Streak).</li>
            </ul>
          </section>
        </div>

        <div className="modal-footer" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {typeof onOpenOnboardingGuide === 'function' && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  onOpenOnboardingGuide('goal');
                }}
              >
                Hướng dẫn &amp; Đổi mục tiêu
              </button>
            )}
            {typeof onOpenFeedback === 'function' && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={onOpenFeedback}
              >
                Gửi lỗi &amp; Góp ý
              </button>
            )}
          </div>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Đã hiểu
          </button>
        </div>
      </div>
    </div>
  );
}
