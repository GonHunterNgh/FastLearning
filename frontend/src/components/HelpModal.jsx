import React from 'react';
import { X, Flame, Gamepad2, Headphones, ClipboardCheck, Star, Volume2, Keyboard, Sparkles } from 'lucide-react';
import { useModalGuards } from '../hooks/useModalGuards';
import QuizFastModeShowcase from '../stageshow/QuizFastModeShowcase.jsx';

const MODES = [
  { icon: Flame, color: '#ff725b', title: 'Flashcard', desc: 'Học tập trung các từ đã đến hạn. Nếu không có từ nào đến hạn, bạn vẫn có thể bấm để học toàn bộ học phần.' },
  { icon: Gamepad2, color: '#22c55e', title: 'Ghép thẻ', desc: 'Nối từ với nghĩa nhanh, củng cố phản xạ.' },
  { icon: Headphones, color: '#06b6d4', title: 'Chính tả', desc: 'Nghe phát âm rồi gõ đúng từ — luyện tai và chính tả cùng lúc.' },
  { icon: ClipboardCheck, color: '#a855f7', title: 'Luyện thi', desc: 'Kiểm tra đa dạng với 3 dạng câu hỏi: trắc nghiệm 4 lựa chọn, đúng / sai và điền từ khuyết vào câu ví dụ.' },
];

export default function HelpModal({ isOpen, onClose, onSelectMode }) {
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
              <Keyboard size={15} color="#4255ff" /> Các chế độ học
            </h3>
            <QuizFastModeShowcase onSelectMode={(mode) => {
              if (typeof onSelectMode === 'function') {
                onSelectMode(mode);
              } else {
                onClose();
              }
            }} />
            <div className="help-modes-grid">
              {MODES.map((m) => (
                <div key={m.title} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                  <m.icon size={17} color={m.color} style={{ flexShrink: 0, marginTop: 2 }} />
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>{m.title}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.45 }}>{m.desc}</div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Mẹo nhanh & Phím tắt cốt lõi: Đặt ngay trên nếp gấp dưới các chế độ học để người dùng thấy ngay */}
          <section className="help-quick-tips" style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-color)', borderLeft: '4px solid #4255ff', borderRadius: 10, padding: '12px 14px' }}>
            <h3 style={{ margin: '0 0 6px', fontSize: 13.5, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Sparkles size={15} color="#eab308" /> Mẹo nhanh & Phím tắt
            </h3>
            <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              {' '}<Volume2 size={13} style={{ verticalAlign: -2 }} />{' '} bấm 🔊 để nghe phát âm ·{' '}
              <kbd className="kbd">1</kbd> / <kbd className="kbd">←</kbd> Chưa thuộc · <kbd className="kbd">2</kbd> / <kbd className="kbd">→</kbd> Thuộc ·{' '}
              mở lại hộp thoại này bất cứ lúc nào bằng nút <b>?</b> ở thanh công cụ.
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
              <div><strong style={{ color: 'var(--text-primary)' }}>IPU (Spaced Repetition):</strong> Lịch giãn cách thông minh (1, 2, 4, 7, 14, 28 ngày) giúp ôn tập ngay trước khi quên.</div>
              <div><strong style={{ color: 'var(--text-primary)' }}>POS (Part of Speech):</strong> Từ loại như (n) danh từ, (v) động từ, (adj) tính từ, (adv) trạng từ.</div>
              <div><strong style={{ color: 'var(--text-primary)' }}>Streak (Chuỗi ngày học):</strong> Số ngày liên tiếp bạn duy trì học tập từ vựng mỗi ngày.</div>
              <div style={{ gridColumn: '1 / -1' }}><strong style={{ color: 'var(--text-primary)' }}>Lưu ý phiên học:</strong> Xáo trộn thẻ và lịch sử Hoàn tác áp dụng trong phiên học hiện tại.</div>
            </div>
          </section>

          <section>
            <h3 style={{ margin: '0 0 4px', fontSize: 13.5, color: 'var(--text-primary)' }}>Nút 🔥 “Flashcard” là gì?</h3>
            <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
              Chế độ học chính: lọc đúng các từ cần ôn hôm nay (số trong huy hiệu là số từ chờ bạn ôn).
              Bấm vào vẫn học được toàn bộ học phần khi bạn muốn học tự do — không bị ép buộc.
            </p>
          </section>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Đã hiểu
          </button>
        </div>
      </div>
    </div>
  );
}
