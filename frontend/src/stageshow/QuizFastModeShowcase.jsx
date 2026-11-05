import React from 'react';
import { Flame, Gamepad2, Headphones, ClipboardCheck, ArrowRight, Volume2, Check } from 'lucide-react';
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
            <span>Flashcard 3D & IPU</span>
          </div>
          <span style={{ fontSize: 11, color: '#7d8eff', display: 'flex', alignItems: 'center', gap: 3 }}>
            Chính <ArrowRight size={12} />
          </span>
        </div>
        <p className="qf-bento-desc">
          Lật thẻ 3D mượt mà, phát âm Azure Speech bản xứ và thuật toán giãn cách thông minh.
        </p>
        <div className="qf-bento-preview-box">
          <div
            style={{
              width: '85%',
              background: '#1e2448',
              border: '1px solid #3e4b7a',
              borderRadius: 6,
              padding: '6px 10px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              boxShadow: '0 4px 12px rgba(0,0,0,0.25)',
            }}
          >
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: '#fff' }}>ephemeral</div>
              <div style={{ fontSize: 10, color: '#9cb0d9' }}>[ɪˈfem.ər.əl] · (adj)</div>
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
          <div style={{ flex: 1, background: '#1c3327', border: '1px solid #22c55e', borderRadius: 6, padding: '6px 8px', fontSize: 11, fontWeight: 700, color: '#4ade80', textAlign: 'center' }}>
            resilience
          </div>
          <div style={{ flex: 1, background: '#1c3327', border: '1px solid #22c55e', borderRadius: 6, padding: '6px 8px', fontSize: 11, fontWeight: 700, color: '#4ade80', textAlign: 'center' }}>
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
          <div style={{ background: 'rgba(6, 182, 212, 0.2)', border: '1px solid #06b6d4', borderRadius: 6, padding: '6px 10px', display: 'flex', alignItems: 'center', gap: 6, color: '#38bdf8' }}>
            <Volume2 size={14} />
            <span style={{ fontSize: 11, fontWeight: 700 }}>Nghe</span>
          </div>
          <div style={{ flex: 1, background: '#171c38', border: '1px solid #334175', borderRadius: 6, padding: '6px 8px', fontSize: 12, color: '#fff', letterSpacing: 2, fontFamily: 'monospace' }}>
            e p h e m e r a l <span style={{ color: '#06b6d4', animation: 'blink 1s infinite' }}>|</span>
          </div>
        </div>
      </div>

      {/* Tile 4: Luyện thi (Quiz Mode) */}
      <div
        className="qf-bento-tile"
        onClick={() => handleModeClick('quiz')}
        title="Vào Luyện thi trắc nghiệm"
      >
        <div className="qf-bento-head">
          <div className="qf-bento-title-row">
            <ClipboardCheck size={18} color="#a855f7" />
            <span>Luyện Thi Đa Dạng (Quiz)</span>
          </div>
          <span style={{ fontSize: 11, color: '#a855f7', display: 'flex', alignItems: 'center', gap: 3 }}>
            Thi <ArrowRight size={12} />
          </span>
        </div>
        <p className="qf-bento-desc">
          3 dạng câu hỏi phong phú: Trắc nghiệm 4 đáp án, Đúng / Sai và Điền từ ngữ cảnh.
        </p>
        <div className="qf-bento-preview-box">
          <div style={{ width: '90%', display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', background: 'rgba(168, 85, 247, 0.15)', border: '1px solid #a855f7', borderRadius: 4, padding: '4px 8px', fontSize: 10, color: '#e9d5ff', fontWeight: 600 }}>
              <span>C. Phù du, chóng tàn</span>
              <Check size={12} color="#a855f7" />
            </div>
            <div style={{ background: '#1a1f3d', border: '1px solid #2a3461', borderRadius: 4, padding: '4px 8px', fontSize: 10, color: '#6a79a6' }}>
              D. Vĩnh cửu, trường tồn
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
