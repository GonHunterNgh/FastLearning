import React from 'react';
import { X, Star, Volume2, Keyboard, Sparkles } from 'lucide-react';
import { useModalGuards } from '../hooks/useModalGuards';
import QuizFastModeShowcase from '../stageshow/QuizFastModeShowcase.jsx';

export default function HelpModal({ isOpen, onClose, onSelectMode, onOpenOnboardingGuide }) {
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
            <h3 style={{ margin: '0 0 6px', fontSize: 13.5, color: 'var(--text-primary)' }}>Cách hệ thống nhắc bạn ôn bài đúng lúc</h3>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              <li>Mỗi từ có cấp độ riêng và một <b style={{ color: 'var(--text-primary)' }}>ngày ôn tiếp theo</b>.</li>
              <li>Bấm <b style={{ color: '#23c289' }}>Thuộc</b> {' '}→{' '} từ được đẩy xa dần: 1 → 2 → 4 → 7 → 14 → 28 ngày, rồi thành thạo.</li>
              <li>Bấm <b style={{ color: '#ff725b' }}>Chưa thuộc</b> {' '}→{' '} <b>không bị phạt hạ cấp</b>, từ quay lại sau 2-10 thẻ trong phiên để bạn gặp lại ngay.</li>
              <li>Gắn sao {' '}<Star size={12} style={{ verticalAlign: -1 }} />{' '} cho từ khó để ôn riêng (phím <kbd className="kbd">X</kbd>).</li>
            </ul>
          </section>

          <section style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-color)', borderRadius: 10, padding: '12px 14px' }}>
            <h3 style={{ margin: '0 0 6px', fontSize: 13.5, color: 'var(--text-primary)' }}>Thuật ngữ & Khái niệm thường gặp</h3>
            <div className="help-terms-grid">
              <div><strong style={{ color: 'var(--text-primary)' }}>Stage (Cấp độ nhớ):</strong> Mức độ thuộc của từ từ Stage 0 (Mới) đến Stage 5 (Thành thạo).</div>
              <div><strong style={{ color: 'var(--text-primary)' }}>IPU (Spaced Repetition):</strong> Lịch giãn cách thông minh SRS (1, 2, 4, 7, 14, 28 ngày) giúp ôn tập ngay trước khi quên.</div>
              <div><strong style={{ color: 'var(--text-primary)' }}>POS (Part of Speech):</strong> Từ loại như (n) danh từ, (v) động từ, (adj) tính từ, (adv) trạng từ.</div>
              <div><strong style={{ color: 'var(--text-primary)' }}>Streak (Chuỗi ngày học):</strong> Số ngày liên tiếp bạn duy trì học tập từ vựng mỗi ngày.</div>
              <div style={{ gridColumn: '1 / -1' }}><strong style={{ color: 'var(--text-primary)' }}>Trắc nghiệm (Quiz):</strong> 3 dạng cơ bản (trắc nghiệm 4 lựa chọn, đúng / sai, điền câu) cùng 2 dạng bổ sung (cụm từ, họ từ) khi bộ thẻ có dữ liệu từ điển.</div>
              <div style={{ gridColumn: '1 / -1' }}><strong style={{ color: 'var(--text-primary)' }}>Lưu ý phiên học:</strong> Xáo trộn thẻ và lịch sử Hoàn tác áp dụng trong phiên học hiện tại.</div>
            </div>
          </section>

          <section>
            <h3 style={{ margin: '0 0 4px', fontSize: 13.5, color: 'var(--text-primary)' }}>Tab “Thẻ ghi nhớ” &amp; Thanh điều hướng bên trái</h3>
            <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              <b>Thẻ ghi nhớ</b> là chế độ học chính: số trên huy hiệu là số từ cần ôn hôm nay, và bạn vẫn có thể học tự do toàn bộ học phần bất cứ lúc nào.
              Thanh điều hướng bên trái (có thể thu gọn trên máy tính) gồm <b>Kho từ vựng có sẵn</b>, <b>Bộ từ của tôi</b> (kèm Thư mục), <b>Từ điển</b> và <b>Lỗi &amp; Góp ý</b> cộng đồng.
              Bấm <b>+ Tạo mới</b> trên thanh công cụ để tạo bộ từ bằng AI, nhập thủ công hoặc nhập link Quizlet (hỗ trợ Extension).
            </p>
          </section>
        </div>

        <div className="modal-footer" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          {typeof onOpenOnboardingGuide === 'function' ? (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                onClose();
                onOpenOnboardingGuide('goal');
              }}
            >
              Hướng dẫn từng nút &amp; Đổi mục tiêu
            </button>
          ) : <span />}
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Đã hiểu
          </button>
        </div>
      </div>
    </div>
  );
}
