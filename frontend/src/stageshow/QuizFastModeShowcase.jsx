import React from 'react';
import { Flame, Gamepad2, Headphones, ClipboardCheck, Mic, ArrowRight, Volume2, Check } from 'lucide-react';
import './quizfast-stageshow.css';

export default function QuizFastModeShowcase({ onSelectMode }) {
  const handleModeClick = (mode) => {
    if (onSelectMode) {
      onSelectMode(mode);
    }
  };

  return (
    <div className="qf-bento-grid">
      {/* Tile 1: Flashcard 3D */}
      <div
        className="qf-bento-tile"
        onClick={() => handleModeClick('learn')}
        title="Bắt đầu học Flashcard"
      >
        <div className="qf-bento-head">
          <div className="qf-bento-title-row">
            <Flame size={18} color="#ff725b" />
            <span>Thẻ Ghi Nhớ 3D &amp; IPU</span>
          </div>
          <span style={{ fontSize: 11, color: '#7d8eff', display: 'flex', alignItems: 'center', gap: 3 }}>
            Chính <ArrowRight size={12} />
          </span>
        </div>
        <p className="qf-bento-desc">
          Lật thẻ 3D mượt mà, phát âm giọng Mỹ/Anh Kokoro-82M tự nhiên (hỗ trợ Offline) và thuật toán giãn cách thông minh.
        </p>
        <div className="qf-bento-preview-box">
          <div className="qf-preview-card-item">
            <div>
              <div className="qf-preview-word">ephemeral</div>
              <div className="qf-preview-ipa">[ɪˈfem.ər.əl] · (adj)</div>
            </div>
            <span style={{ fontSize: 10, padding: '2px 6px', borderRadius: 4, background: '#23b26d', color: '#fff', fontWeight: 700 }}>
              Stage 1
            </span>
          </div>
        </div>
      </div>

      {/* Tile 2: Ghép thẻ (Match Mode) */}
      <div
        className="qf-bento-tile"
        onClick={() => handleModeClick('match')}
        title="Vào game Ghép thẻ"
      >
        <div className="qf-bento-head">
          <div className="qf-bento-title-row">
            <Gamepad2 size={18} color="#22c55e" />
            <span>Ghép Thẻ Nhanh (Match)</span>
          </div>
          <span style={{ fontSize: 11, color: '#22c55e', display: 'flex', alignItems: 'center', gap: 3 }}>
            Chơi <ArrowRight size={12} />
          </span>
        </div>
        <p className="qf-bento-desc">
          Nối từ với nghĩa nhanh chóng dưới áp lực thời gian để củng cố phản xạ tự nhiên.
        </p>
        <div className="qf-bento-preview-box" style={{ gap: 8 }}>
          <div className="qf-preview-match-pill">
            resilience
          </div>
          <div className="qf-preview-match-pill">
            sự kiên cường
          </div>
        </div>
      </div>

      {/* Tile 3: Chính tả (Spelling Mode) */}
      <div
        className="qf-bento-tile"
        onClick={() => handleModeClick('spelling')}
        title="Vào luyện Chính tả"
      >
        <div className="qf-bento-head">
          <div className="qf-bento-title-row">
            <Headphones size={18} color="#06b6d4" />
            <span>Luyện Nghe & Chính Tả</span>
          </div>
          <span style={{ fontSize: 11, color: '#06b6d4', display: 'flex', alignItems: 'center', gap: 3 }}>
            Nghe <ArrowRight size={12} />
          </span>
        </div>
        <p className="qf-bento-desc">
          Nghe phát âm chuẩn Native rồi gõ chính xác từng ký tự — luyện cả tai lẫn tay.
        </p>
        <div className="qf-bento-preview-box" style={{ gap: 8 }}>
          <div className="qf-preview-spelling-audio">
            <Volume2 size={14} />
            <span style={{ fontSize: 11, fontWeight: 700 }}>Nghe</span>
          </div>
          <div className="qf-preview-spelling-input">
            e p h e m e r a l <span style={{ color: '#06b6d4', animation: 'blink 1s infinite' }}>|</span>
          </div>
        </div>
      </div>

      {/* Tile 4: Trắc nghiệm (Quiz Mode) */}
      <div
        className="qf-bento-tile"
        onClick={() => handleModeClick('quiz')}
        title="Vào chế độ Trắc nghiệm"
      >
        <div className="qf-bento-head">
          <div className="qf-bento-title-row">
            <ClipboardCheck size={18} color="#a855f7" />
            <span>Trắc Nghiệm Đa Dạng (Quiz)</span>
          </div>
          <span style={{ fontSize: 11, color: '#a855f7', display: 'flex', alignItems: 'center', gap: 3 }}>
            Thi <ArrowRight size={12} />
          </span>
        </div>
        <p className="qf-bento-desc">
          3 dạng cơ bản (4 đáp án, Đúng / Sai, Điền câu) và Cụm từ / Họ từ khi thẻ có dữ liệu từ điển.
        </p>
        <div className="qf-bento-preview-box">
          <div style={{ width: '90%', display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div className="qf-preview-quiz-opt-active">
              <span>C. Phù du, chóng tàn</span>
              <Check size={12} color="#a855f7" />
            </div>
            <div className="qf-preview-quiz-opt">
              D. Vĩnh cửu, trường tồn
            </div>
          </div>
        </div>
      </div>

      {/* Tile 5: Luyện nói (Shadowing Mode) */}
      <button
        type="button"
        className="qf-bento-tile"
        style={{ gridColumn: '1 / -1', textAlign: 'left', font: 'inherit', width: '100%' }}
        onClick={() => handleModeClick('shadowing')}
        title="Vào Luyện nói (Shadowing)"
      >
        <div className="qf-bento-head">
          <div className="qf-bento-title-row">
            <Mic size={18} color="#f59e0b" />
            <span>Luyện Nói &amp; Nhại Giọng (Shadowing)</span>
          </div>
          <span style={{ fontSize: 11, color: '#f59e0b', display: 'flex', alignItems: 'center', gap: 3 }}>
            Nói <ArrowRight size={12} />
          </span>
        </div>
        <p className="qf-bento-desc">
          Nghe mẫu bản xứ, đọc nhại theo câu ví dụ và chấm điểm phát âm trực tiếp trên trình duyệt (0đ).
        </p>
      </button>
    </div>
  );
}
