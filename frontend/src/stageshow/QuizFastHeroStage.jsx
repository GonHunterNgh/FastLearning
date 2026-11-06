import React, { useState } from 'react';
import { Volume2, Star, Sparkles, Flame, CheckCircle, ChevronDown, ChevronUp, Play, X } from 'lucide-react';
import { Stage } from './kit/stage';
import { Window } from './kit/window';
import './quizfast-stageshow.css';

const initial = {
  flipped: false,
  playingAudio: false,
  stage: 0,
  knowPressed: false,
  streak: 7,
  nextWord: false,
};

const poster = {
  flipped: true,
  playingAudio: false,
  stage: 1,
  knowPressed: false,
  streak: 8,
  nextWord: false,
};

async function script(a) {
  // Beat 1: Dừng nhẹ để mắt người đọc nhìn mặt trước thẻ
  await a.wait(700);

  // Beat 2: Con trỏ di chuyển đến nút loa Azure TTS và bấm nghe
  await a.click('audio-btn');
  await a.set({ playingAudio: true });
  await a.wait(1300);
  await a.set({ playingAudio: false });

  // Beat 3: Di chuyển vào giữa thẻ và lật 3D
  await a.wait(400);
  await a.click('card-body');
  await a.set({ flipped: true });
  await a.wait(1400);

  // Beat 4: Bấm nút "Thuộc" -> Thăng cấp IPU Spaced Repetition & tăng Streak
  await a.click('btn-know');
  await a.set({ knowPressed: true, stage: 1, streak: 8 });
  await a.wait(350);
  await a.set({ knowPressed: false });
  await a.wait(1800);

  // Beat 5: Thẻ trượt chuyển tiếp và reset ngầm cho vòng lặp tiếp theo
  await a.set({ nextWord: true });
  await a.wait(700);
  await a.snap(initial);
}

export default function QuizFastHeroStage({
  onStartStudy,
  onDismiss,
  theme = 'dark',
  defaultExpanded = true,
}) {
  const isMobile = typeof window !== 'undefined' && window.innerWidth < 680;
  const [isExpanded, setIsExpanded] = useState(() => {
    try {
      const saved = localStorage.getItem('quizfast_hero_stage_expanded');
      return saved !== null ? saved === 'true' : (!isMobile && defaultExpanded);
    } catch (_) {
      return !isMobile && defaultExpanded;
    }
  });

  const toggleExpand = () => {
    setIsExpanded((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('quizfast_hero_stage_expanded', String(next));
      } catch (_) {}
      return next;
    });
  };

  return (
    <div className="qf-hero-wrap">
      <div className="qf-hero-banner-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Sparkles size={16} color="#ffcd1f" />
          <span>Trải Nghiệm Học Chuẩn QuizFast (3D Flashcards & Azure TTS)</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {onStartStudy && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                if (onDismiss) onDismiss();
                onStartStudy();
              }}
              style={{ padding: '3px 10px', fontSize: 11.5 }}
            >
              <Play size={12} />
              <span>Học ngay</span>
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={toggleExpand}
            style={{ padding: '2px 8px', fontSize: 11.5 }}
            title={isExpanded ? 'Thu gọn' : 'Mở rộng'}
          >
            {isExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            <span>{isExpanded ? 'Thu gọn' : 'Xem mô phỏng'}</span>
          </button>
          {onDismiss && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onDismiss}
              style={{ padding: '2px 6px', fontSize: 11.5 }}
              title="Đóng / Bỏ qua giới thiệu"
              aria-label="Đóng giới thiệu"
            >
              <X size={15} />
            </button>
          )}
        </div>
      </div>

      {isExpanded && (
        <div className="qf-hero-stage-container">
          <Stage
            width={760}
            height={420}
            compact={{ below: 760, width: 358, height: 420 }}
            theme={theme || "dark"}
            initial={initial}
            poster={poster}
            script={isMobile ? undefined : script}
            cursor={{
              at: { wide: { x: 580, y: 350 }, compact: { x: 280, y: 350 } },
              style: 'arrow',
              ripple: true,
            }}
          >
            {(s, _rect, layout) => (
              <Window
                url="app.quizfast.dev/learn/oxford-3000"
                controls="mac"
                className="qf-stage-window"
                style={{ width: '100%', height: '100%' }}
              >
                <div className="qf-stage-card-wrap">
                  <div
                    data-target="card-body"
                    className={`qf-stage-card-3d ${s.flipped ? 'flipped' : ''}`}
                    style={{
                      transform: s.nextWord
                        ? 'translateX(-120%) scale(0.9)'
                        : undefined,
                      transition: s.nextWord
                        ? 'transform 0.4s cubic-bezier(0.3, 0, 1, 1)'
                        : undefined,
                      WebkitTapHighlightColor: 'transparent',
                    }}
                  >
                    {/* FACE 1: FRONT */}
                    <div className="qf-stage-card-face front">
                      <div className="qf-stage-card-head">
                        <span className="qf-stage-set-pill">
                          📚 Oxford 3000
                        </span>
                        <div className="qf-stage-actions-top">
                          <button
                            type="button"
                            data-target="audio-btn"
                            className={`qf-stage-audio-btn ${s.playingAudio ? 'playing' : ''}`}
                          >
                            <Volume2 size={13} />
                            <span>{s.playingAudio ? 'US · Nova' : 'Phát âm'}</span>
                            {s.playingAudio && (
                              <span className="qf-stage-wave-bars">
                                <span className="qf-stage-wave-bar" />
                                <span className="qf-stage-wave-bar" />
                                <span className="qf-stage-wave-bar" />
                              </span>
                            )}
                          </button>
                          <Star size={14} color="#ffcd1f" fill="#ffcd1f" />
                        </div>
                      </div>

                      <div style={{ textAlign: 'center', margin: 'auto 0' }}>
                        <h2 className="qf-stage-term">ephemeral</h2>
                        <div className="qf-stage-ipa-pos">
                          <span className="qf-stage-ipa">[ɪˈfem.ər.əl]</span>
                          <span className="qf-stage-pos">(adj)</span>
                        </div>
                      </div>

                      <div className="qf-stage-footer">
                        <span className={`qf-stage-srs-status stage-${s.stage}`}>
                          {s.stage === 0 ? 'Stage 0 · Mới' : 'Stage 1 · +1 ngày'}
                        </span>
                        <span style={{ fontSize: 11, color: '#6375a8' }}>
                          Bấm lật xem nghĩa ➔
                        </span>
                      </div>
                    </div>

                    {/* FACE 2: BACK */}
                    <div className="qf-stage-card-face back">
                      <div className="qf-stage-card-head">
                        <span className="qf-stage-set-pill">
                          🔥 Chuỗi {s.streak} ngày
                        </span>
                        <div className="qf-stage-actions-top">
                          <span style={{ fontSize: 11, color: '#9cb0d9' }}>
                            Spaced Repetition (IPU)
                          </span>
                        </div>
                      </div>

                      <div style={{ textAlign: 'center', margin: 'auto 0' }}>
                        <h3 className="qf-stage-def">Phù du, chóng tàn, ngắn ngủi</h3>
                        <div className="qf-stage-example">
                          "Fame in the internet age is ephemeral."
                        </div>
                        <div className="qf-stage-example-vi">
                          (Danh tiếng thời internet thật phù du.)
                        </div>
                      </div>

                      <div className="qf-stage-footer">
                        <span className={`qf-stage-srs-status stage-${s.stage}`}>
                          {s.stage === 0 ? 'Stage 0' : '✓ Stage 1 (+1 ngày)'}
                        </span>
                        <div className="qf-stage-srs-buttons">
                          <button
                            type="button"
                            className="qf-stage-srs-btn red"
                          >
                            Chưa thuộc
                          </button>
                          <button
                            type="button"
                            data-target="btn-know"
                            className={`qf-stage-srs-btn green ${s.knowPressed ? 'pressed' : ''}`}
                          >
                            {s.stage === 1 ? '✓ Thuộc' : 'Thuộc (+1d)'}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </Window>
            )}
          </Stage>
        </div>
      )}
    </div>
  );
}
