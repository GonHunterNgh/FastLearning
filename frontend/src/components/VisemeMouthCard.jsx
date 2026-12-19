import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Play, Volume2 } from 'lucide-react';
import { getVisemeDescriptor, phonemeToViseme } from '../services/visemeEngine';
import { cleanTextForTTS } from '../services/termParser';
import { playAudio } from '../services/api';

function buildMouthGeometry(desc) {
  const jaw = desc.jawOpen ?? 0.25;
  const widthScale = desc.lipWidth ?? 1;
  const halfW = 46 * widthScale;
  const cx = 110;
  const cy = 68;
  const openH = Math.max(2, jaw * 34);
  const topY = cy - openH * 0.42;
  const botY = cy + openH * 0.78;
  const leftX = cx - halfW;
  const rightX = cx + halfW;

  const lipPath = `M ${leftX} ${cy} Q ${cx} ${topY - 12} ${rightX} ${cy} Q ${cx} ${botY + 14} ${leftX} ${cy} Z`;
  const cavityPath = `M ${leftX + 5} ${cy} Q ${cx} ${topY} ${rightX - 5} ${cy} Q ${cx} ${botY} ${leftX + 5} ${cy} Z`;

  let tonguePath = `M ${cx - 26} ${botY + 2} Q ${cx} ${botY - 8} ${cx + 26} ${botY + 2} Z`;
  if (desc.tongueMode === 'teeth') {
    tonguePath = `M ${cx - 20} ${cy + 4} Q ${cx} ${cy - 4} ${cx + 20} ${cy + 4} Q ${cx} ${cy + 10} ${cx - 20} ${cy + 4} Z`;
  } else if (desc.tongueMode === 'ridge' || desc.tongueMode === 'tip_up') {
    tonguePath = `M ${cx - 22} ${botY} Q ${cx} ${topY + 3} ${cx + 22} ${botY} Z`;
  } else if (desc.tongueMode === 'curl') {
    tonguePath = `M ${cx - 20} ${botY - 1} Q ${cx + 2} ${topY + 5} ${cx + 12} ${botY - 8} Q ${cx + 18} ${botY} ${cx + 22} ${botY} Z`;
  } else if (desc.tongueMode === 'back') {
    tonguePath = `M ${cx - 26} ${botY} Q ${cx + 8} ${topY + 4} ${cx + 28} ${botY + 2} Z`;
  }

  return {
    cx,
    cy,
    halfW,
    openH,
    topY,
    botY,
    lipPath,
    cavityPath,
    tonguePath,
  };
}

export default function VisemeMouthCard({ wordResult, onPlayStart }) {
  const phonemes = Array.isArray(wordResult?.phonemes) ? wordResult.phonemes : [];
  const visemes = Array.isArray(wordResult?.visemes) && wordResult.visemes.length > 0
    ? wordResult.visemes
    : ['REST'];

  const [activePhonemeIdx, setActivePhonemeIdx] = useState(0);
  const [activeVisemeCode, setActiveVisemeCode] = useState(visemes[0] || 'REST');
  const [isAnimating, setIsAnimating] = useState(false);
  const timerRef = useRef(null);

  const clearAnimTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setIsAnimating(false);
  }, []);

  useEffect(() => {
    clearAnimTimer();
    if (!wordResult) {
      setActivePhonemeIdx(0);
      setActiveVisemeCode('REST');
      return clearAnimTimer;
    }
    const nextPhonemes = Array.isArray(wordResult.phonemes) ? wordResult.phonemes : [];
    const nextVisemes = Array.isArray(wordResult.visemes) && wordResult.visemes.length > 0
      ? wordResult.visemes
      : ['REST'];
    const firstFlagged = nextPhonemes.findIndex((p) => p.status !== 'ok');
    const initialIdx = firstFlagged >= 0 ? firstFlagged : 0;
    setActivePhonemeIdx(initialIdx);
    const targetPhoneme = nextPhonemes[initialIdx];
    setActiveVisemeCode(
      targetPhoneme?.expected ? phonemeToViseme(targetPhoneme.expected) : (nextVisemes[0] || 'REST')
    );
    return clearAnimTimer;
  }, [wordResult, clearAnimTimer]);

  if (!wordResult) return null;

  const activeDescriptor = getVisemeDescriptor(activeVisemeCode);
  const geo = buildMouthGeometry(activeDescriptor);
  const selectedPhoneme = phonemes[activePhonemeIdx] || null;
  const tipText = selectedPhoneme?.tip_vi || activeDescriptor.labelVi;
  const isAirflowSound = ['TH', 'F', 'S', 'SH', 'HH'].includes(activeVisemeCode);

  const handleSelectPhoneme = (idx) => {
    clearAnimTimer();
    setActivePhonemeIdx(idx);
    const p = phonemes[idx];
    setActiveVisemeCode(p?.expected ? phonemeToViseme(p.expected) : (visemes[idx] || 'REST'));
  };

  const handleAnimateAndPlay = () => {
    clearAnimTimer();
    const sequence = phonemes.length > 0
      ? phonemes.map((p) => (p.expected ? phonemeToViseme(p.expected) : 'REST'))
      : visemes;

    if (sequence.length > 0) {
      setIsAnimating(true);
      let step = 0;
      setActivePhonemeIdx(0);
      setActiveVisemeCode(sequence[0]);
      timerRef.current = setInterval(() => {
        step += 1;
        if (step >= sequence.length) {
          clearAnimTimer();
          setActiveVisemeCode('REST');
          return;
        }
        setActivePhonemeIdx(step);
        setActiveVisemeCode(sequence[step]);
      }, 360);
    }

    onPlayStart?.();
    const clean = cleanTextForTTS(wordResult.word || '');
    if (clean) {
      playAudio(clean).catch(() => {});
    }
  };

  return (
    <div className="viseme-card" data-testid="viseme-mouth-card">
      <div className="viseme-card-header">
        <div className="viseme-word-meta">
          <span className="viseme-word-title">{wordResult.word}</span>
          <span className={`viseme-status-badge is-${wordResult.status || 'ok'}`}>
            {wordResult.status === 'ok'
              ? 'Chuẩn'
              : wordResult.status === 'approx'
                ? 'Gần đúng'
                : 'Cần sửa'}
          </span>
        </div>

        <button
          type="button"
          className="viseme-play-btn"
          onClick={handleAnimateAndPlay}
        >
          {isAnimating ? <Volume2 size={15} /> : <Play size={15} />}
          <span>Xem khẩu hình &amp; Nghe mẫu</span>
        </button>
      </div>

      {/* Expected vs Heard IPA comparison */}
      <div className="viseme-ipa-compare">
        <div className="viseme-ipa-box">
          <span className="viseme-ipa-label">IPA chuẩn</span>
          <span className="viseme-ipa-value">{wordResult.expected_ipa || '—'}</span>
        </div>
        <span className="viseme-ipa-arrow" aria-hidden="true">→</span>
        <div className="viseme-ipa-box">
          <span className="viseme-ipa-label">Nhận diện</span>
          <span className="viseme-ipa-value">{wordResult.heard_ipa || '—'}</span>
        </div>
      </div>

      {/* Animated Articulatory SVG Mouth Diagram */}
      <div className="viseme-stage">
        <svg
          viewBox="0 0 220 140"
          className="viseme-svg"
          role="img"
          aria-label={`Khẩu hình âm ${activeVisemeCode}: ${activeDescriptor.labelVi}`}
        >
          {/* Face backdrop ellipse */}
          <rect x="12" y="10" width="196" height="120" rx="22" className="viseme-svg-bg" />

          {/* Cheek guide arc */}
          <ellipse cx="110" cy="68" rx={58 + activeDescriptor.lipRound * 4} ry={40 + activeDescriptor.jawOpen * 12} className="viseme-svg-cheek" />

          {/* Outer Lips */}
          <path
            d={geo.lipPath}
            className={`viseme-svg-lips ${activeDescriptor.lowerLipTuck ? 'is-tuck' : ''}`}
          />

          {/* Mouth Cavity */}
          <path d={geo.cavityPath} className="viseme-svg-cavity" />

          {/* Upper Teeth */}
          {activeDescriptor.teethVisible && (
            <rect
              x={geo.cx - Math.min(30, geo.halfW - 10)}
              y={geo.topY + 1}
              width={Math.min(60, (geo.halfW - 10) * 2)}
              height={Math.max(5, Math.min(11, geo.openH * 0.42 + 4))}
              rx="3"
              className="viseme-svg-teeth"
            />
          )}

          {/* Lower Lip Tuck indicator for F / V */}
          {activeDescriptor.lowerLipTuck && (
            <path
              d={`M ${geo.cx - 28} ${geo.cy + 5} Q ${geo.cx} ${geo.cy - 2} ${geo.cx + 28} ${geo.cy + 5}`}
              className="viseme-svg-tuck-line"
            />
          )}

          {/* Tongue */}
          <path d={geo.tonguePath} className="viseme-svg-tongue" />

          {/* Subtle airflow dashes for unvoiced fricatives */}
          {isAirflowSound && (
            <g className="viseme-svg-airflow">
              <line x1="168" y1="62" x2="188" y2="58" />
              <line x1="170" y1="68" x2="192" y2="68" />
              <line x1="168" y1="74" x2="188" y2="78" />
            </g>
          )}
        </svg>

        <div className="viseme-cue-panel">
          <div className="viseme-cue-top">
            <span className="viseme-code-pill">{activeVisemeCode}</span>
            <span className="viseme-voice-pill">
              {activeDescriptor.voiced ? 'Hữu thanh (rung cổ)' : 'Vô thanh (thổi hơi)'}
            </span>
          </div>
          <p className="viseme-cue-label">{activeDescriptor.labelVi}</p>
        </div>
      </div>

      {/* Clickable Phoneme Diff Chips */}
      {phonemes.length > 0 && (
        <div className="viseme-phoneme-row" role="group" aria-label="Chi tiết từng âm vị">
          {phonemes.map((p, idx) => (
            <button
              key={`${p.expected || 'ins'}-${p.heard || 'del'}-${idx}`}
              type="button"
              className={`viseme-phoneme-chip is-${p.status || 'ok'} ${idx === activePhonemeIdx ? 'is-selected' : ''}`}
              onClick={() => handleSelectPhoneme(idx)}
            >
              <span>/{p.expected || '∅'}/</span>
              {p.status !== 'ok' && p.heard && (
                <span className="viseme-phoneme-heard">≠ {p.heard}</span>
              )}
            </button>
          ))}
        </div>
      )}

      {/* Vietnamese Articulatory Coaching Tip */}
      {tipText && (
        <div className="viseme-tip-box">
          <strong>Mẹo đặt miệng:</strong> {tipText}
        </div>
      )}
    </div>
  );
}
