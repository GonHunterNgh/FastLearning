import React from 'react';
import { X, Flame, Gamepad2, Headphones, ClipboardCheck, Star, Volume2, Keyboard } from 'lucide-react';
import { useModalGuards } from '../hooks/useModalGuards';

const MODES = [
  { icon: Flame, color: '#ff725b', title: 'Ôn hôm nay', desc: 'Học tập trung các từ đã đến hạn. Không có từ nào đến hạn thì bấm vẫn học được cả bộ.' },
  { icon: Gamepad2, color: '#22c55e', title: 'Ghép thẻ', desc: 'Nối từ với nghĩa nhanh, củng cố phản xạ.' },
  { icon: Headphones, color: '#06b6d4', title: 'Chính tả', desc: 'Nghe phát âm rồi gõ đúng từ — luyện tai và chính tả cùng lúc.' },
  { icon: ClipboardCheck, color: '#a855f7', title: 'Luyện thi', desc: 'Trắc nghiệm 4 lựa chọn để kiểm tra nhanh mức độ nhớ.' },
];

export default function HelpModal({ isOpen, onClose }) {
  useModalGuards(isOpen, onClose);

  if (!isOpen) return null;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Trợ giúp nhanh">
        <div className="modal-header">
          <h2 className="modal-title">Trợ giúp nhanh</h2>
          <button className="btn btn-icon btn-ghost" onClick={onClose} title="Đóng (Esc)" aria-label="Đóng">
            <X size={20} />
          </button>
        </div>

        <div className="modal-body">
          <section>
            <h3 style={{ margin: '0 0 10px', fontSize: 14, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Keyboard size={15} color="#4255ff" /> Các chế độ học
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {MODES.map((m) => (
                <div key={m.title} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                  <m.icon size={17} color={m.color} style={{ flexShrink: 0, marginTop: 2 }} />
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>{m.title}</div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>{m.desc}</div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-color)', borderRadius: 10, padding: 14 }}>
            <h3 style={{ margin: '0 0 8px', fontSize: 14, color: 'var(--text-primary)' }}>Ôn tập giãn cách (SRS) hoạt động thế nào?</h3>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.7 }}>
              <li>Mỗi từ có cấp độ riêng và một <b style={{ color: 'var(--text-primary)' }}>ngày ôn tiếp theo</b>.</li>
              <li>Bấm <b style={{ color: '#23c289' }}>Đã thuộc</b> → từ được đẩy xa dần: 1 → 2 → 4 → 7 → 14 → 28 ngày, rồi thành thạo.</li>
              <li>Bấm <b style={{ color: '#ff725b' }}>Chưa thuộc</b> → <b>không bị phạt hạ cấp</b>, từ quay lại sau 2-10 thẻ trong phiên để bạn gặp lại ngay.</li>
              <li>Gắn <Star size={12} style={{ verticalAlign: -1 }} /> cho từ khó để ôn riêng (phím <kbd className="kbd">X</kbd>).</li>
            </ul>
          </section>

          <section>
            <h3 style={{ margin: '0 0 8px', fontSize: 14, color: 'var(--text-primary)' }}>Nút 🔥 “Ôn hôm nay” là gì?</h3>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              Chế độ học chính: lọc đúng các từ <b>đến hạn hôm nay</b> theo lịch SRS (số trong huy hiệu là số từ chờ ôn).
              Bấm vào vẫn học được toàn bộ học phần khi bạn muốn học tự do — không bị ép buộc.
            </p>
          </section>

          <section>
            <h3 style={{ margin: '0 0 8px', fontSize: 14, color: 'var(--text-primary)' }}>Mẹo nhanh</h3>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              <Volume2 size={13} style={{ verticalAlign: -2 }} /> bấm 🔊 để nghe phát âm ·{' '}
              <kbd className="kbd">1</kbd>/<kbd className="kbd">←</kbd> Chưa thuộc · <kbd className="kbd">2</kbd>/<kbd className="kbd">→</kbd> Đã thuộc ·
              mở lại hộp thoại này bất cứ lúc nào bằng nút <b>?</b> ở thanh công cụ.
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
