import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Repeat,
  Clock,
  Headphones,
  Brain,
  Sun,
  Volume2,
} from 'lucide-react';
import audioPlayerEngine from '../services/audioPlayerEngine';
import { parseCardContent, resolvePos } from '../services/termParser';
import { useModalGuards } from '../hooks/useModalGuards';

const RECALL_PAUSE_OPTIONS = [
  { label: '2s', ms: 2000 },
  { label: '3s', ms: 3000 },
  { label: '5s', ms: 5000 },
];

export default function HandsFreeAudioModal({
  isOpen,
  onClose,
  cards = [],
  initialIndex = 0,
  title = 'Luyện nghe Rảnh tay',
}) {
  const [playerState, setPlayerState] = useState(() => audioPlayerEngine.getState());

  // Subscribe to engine state
  useEffect(() => {
    const unsubscribe = audioPlayerEngine.subscribe((state) => {
      setPlayerState({ ...state });
    });
    return () => unsubscribe();
  }, []);

  const wasOpenRef = useRef(false);

  // Initialize and start when modal opens
  useEffect(() => {
    if (isOpen && !wasOpenRef.current && cards.length > 0) {
      wasOpenRef.current = true;
      audioPlayerEngine.setCards(cards, initialIndex, { title });
      audioPlayerEngine.play();
    } else if (!isOpen && wasOpenRef.current) {
      wasOpenRef.current = false;
      audioPlayerEngine.stop();
    }
  }, [isOpen, cards, initialIndex, title]);

  useEffect(() => {
    return () => {
      audioPlayerEngine.stop();
    };
  }, []);

  // Handle keyboard shortcuts (Space = Play/Pause, ArrowLeft = Prev, ArrowRight = Next, Esc = Close)
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e) => {
      if (['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (playerState.isPlaying) {
          audioPlayerEngine.pause();
        } else {
          audioPlayerEngine.resume();
        }
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        audioPlayerEngine.next();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        audioPlayerEngine.prev();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, playerState.isPlaying, onClose]);

  useModalGuards(isOpen, onClose, { closeOnEsc: false });

  if (!isOpen) return null;

  const currentCard = playerState.currentCard;
  const parsed = currentCard ? parseCardContent(currentCard.term) : null;
  const displayPos = parsed?.pos || resolvePos(currentCard?.pos);
  const progressPercent = playerState.totalCards > 0
    ? Math.round(((playerState.currentIndex + 1) / playerState.totalCards) * 100)
    : 0;
  const recallPauseSec = Math.round((playerState.recallPauseMs || 3000) / 1000);
  const maskMeaningForRecall = Boolean(
    playerState.activeRecallMode &&
    playerState.isPlaying &&
    (playerState.phase === 'headword' || playerState.phase === 'recall_pause')
  );

  const getPhaseBadge = () => {
    switch (playerState.phase) {
      case 'headword':
        return { text: 'Đang phát: Từ vựng', color: 'var(--accent-interactive-text, var(--accent-blue))', bg: 'var(--accent-blue-light)' };
      case 'recall_pause':
        return { text: `Đang gợi nhớ (${recallPauseSec}s)...`, color: 'var(--accent-star)', bg: 'var(--amber-soft)' };
      case 'meaning':
        return { text: 'Đang đọc nghĩa tiếng Việt', color: 'var(--accent-interactive-text, var(--accent-blue))', bg: 'var(--accent-blue-light)' };
      case 'pause_headword':
        return { text: 'Nghỉ ngắn...', color: 'var(--text-secondary)', bg: 'var(--bg-elevated)' };
      case 'example':
        return { text: 'Đang phát: Câu ví dụ', color: 'var(--accent-green)', bg: 'var(--green-soft)' };
      case 'pause_example':
        return { text: 'Chuẩn bị từ tiếp theo...', color: 'var(--text-secondary)', bg: 'var(--bg-elevated)' };
      case 'finished':
        return { text: 'Đã phát hết danh sách', color: 'var(--accent-star)', bg: 'var(--amber-soft)' };
      default:
        return playerState.isPaused
          ? { text: 'Tạm dừng', color: 'var(--accent-star)', bg: 'var(--amber-soft)' }
          : { text: 'Sẵn sàng', color: 'var(--text-secondary)', bg: 'var(--bg-elevated)' };
    }
  };

  const badge = getPhaseBadge();

  return (
    <div
      className="modal-overlay hands-free-overlay"
      onClick={() => onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="hands-free-modal-title"
        className="modal-dialog hands-free-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile Bottom Sheet Handle */}
        <div
          className="hands-free-sheet-handle"
          aria-hidden="true"
        />

        {/* Header Bar */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <div
              style={{
                width: 36,
                height: 36,
                flexShrink: 0,
                borderRadius: '50%',
                background: 'linear-gradient(135deg, var(--accent-blue), var(--accent-blue-hover))',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#ffffff',
              }}
            >
              <Headphones size={20} />
            </div>
            <div style={{ minWidth: 0 }}>
              <h3
                id="hands-free-modal-title"
                style={{
                  margin: 0,
                  fontSize: 17,
                  fontWeight: 700,
                  color: 'var(--text-primary)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {title}
              </h3>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                {playerState.activeRecallMode
                  ? `Nghe gợi nhớ: Đọc từ → Dừng ${recallPauseSec}s → Đọc nghĩa`
                  : 'Tự động phát xuyên màn hình khóa & tai nghe'}
              </span>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={onClose}
            aria-label="Đóng chế độ rảnh tay"
            title="Đóng chế độ rảnh tay (Esc)"
            style={{ minWidth: 40, minHeight: 40, flexShrink: 0 }}
          >
            <X size={20} />
          </button>
        </div>

        {/* Progress & Status Row */}
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 8 }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>
              Từ {playerState.currentIndex + 1} / {playerState.totalCards}
            </span>
            <span
              style={{
                fontSize: 12,
                fontWeight: 600,
                padding: '4px 10px',
                borderRadius: 12,
                background: badge.bg,
                color: badge.color,
                border: '1px solid var(--border-color)',
                transition: 'all 0.2s',
              }}
            >
              {badge.text}
            </span>
          </div>

          <div
            style={{
              height: 5,
              background: 'var(--progress-track, var(--bg-main))',
              borderRadius: 3,
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                width: `${progressPercent}%`,
                height: '100%',
                background: 'var(--accent-blue)',
                transition: 'width 0.3s ease',
              }}
            />
          </div>
        </div>

        {/* Center Flashcard Hero */}
        <div
          className="hands-free-card-hero"
          style={{
            border: `2px solid ${
              playerState.phase === 'headword' || playerState.phase === 'meaning'
                ? 'var(--accent-blue)'
                : playerState.phase === 'recall_pause'
                ? 'var(--accent-star)'
                : playerState.phase === 'example'
                ? 'var(--accent-green)'
                : 'var(--border-color)'
            }`,
            boxShadow:
              playerState.phase === 'headword' || playerState.phase === 'meaning'
                ? 'var(--shadow-pop)'
                : 'none',
          }}
        >
          {currentCard ? (
            <>
              {/* Headword */}
              <div
                style={{
                  fontSize: 28,
                  fontWeight: 800,
                  color: 'var(--text-primary)',
                  letterSpacing: '-0.5px',
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 10,
                  justifyContent: 'center',
                }}
              >
                <span>{parsed?.cleanWord || playerState.headword}</span>
                {displayPos && (
                  <span
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      color: 'var(--pos-pill-text, var(--accent-blue))',
                      background: 'var(--pos-pill-bg, var(--accent-blue-light))',
                      border: '1px solid var(--pos-pill-border, var(--border-color))',
                      padding: '2px 8px',
                      borderRadius: 8,
                    }}
                  >
                    ({displayPos.tag})
                  </span>
                )}
              </div>

              {/* IPA if present */}
              {currentCard.ipa && (
                <div style={{ fontSize: 15, color: 'var(--text-secondary)', fontStyle: 'italic' }}>
                  /{currentCard.ipa.replace(/^\/|\/$/g, '')}/
                </div>
              )}

              {/* Vietnamese Definition (masked during Active Recall thinking window) */}
              {maskMeaningForRecall ? (
                <div
                  style={{
                    fontSize: 15,
                    fontWeight: 600,
                    color: 'var(--text-secondary)',
                    background: 'var(--bg-elevated)',
                    border: '1px dashed var(--border-active, var(--border-color))',
                    padding: '8px 16px',
                    borderRadius: 10,
                    margin: '4px 0',
                  }}
                >
                  Hãy tự nhớ nghĩa tiếng Việt...
                </div>
              ) : (
                <div
                  style={{
                    fontSize: 18,
                    fontWeight: 600,
                    color: 'var(--text-primary)',
                    margin: '4px 0',
                  }}
                >
                  {currentCard.definition}
                </div>
              )}

              {/* Example Sentence with highlight */}
              {playerState.example && !maskMeaningForRecall ? (
                <div
                  style={{
                    fontSize: 14,
                    color: playerState.phase === 'example' ? 'var(--text-primary)' : 'var(--text-secondary)',
                    background: playerState.phase === 'example' ? 'var(--green-soft)' : 'var(--bg-elevated)',
                    border: `1px solid ${playerState.phase === 'example' ? 'var(--accent-green)' : 'var(--border-color)'}`,
                    padding: '10px 16px',
                    borderRadius: 10,
                    maxWidth: 480,
                    lineHeight: 1.5,
                    transition: 'all 0.25s ease',
                  }}
                >
                  &ldquo;{playerState.example}&rdquo;
                </div>
              ) : null}
            </>
          ) : (
            <div style={{ color: 'var(--text-secondary)' }}>Không có từ vựng</div>
          )}
        </div>

        {/* Media Controls Bar */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 20,
            margin: '2px 0',
          }}
        >
          {/* Previous Card */}
          <button
            type="button"
            className="btn btn-icon btn-secondary"
            onClick={() => audioPlayerEngine.prev()}
            aria-label="Thẻ trước đó"
            title="Thẻ trước đó (Mũi tên Trái)"
            style={{ width: 44, height: 44, borderRadius: '50%' }}
          >
            <SkipBack size={20} />
          </button>

          {/* Big Play / Pause Button in Center */}
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              if (playerState.isPlaying) {
                audioPlayerEngine.pause();
              } else {
                audioPlayerEngine.resume();
              }
            }}
            aria-label={playerState.isPlaying ? 'Tạm dừng' : 'Phát tiếp'}
            title={playerState.isPlaying ? 'Tạm dừng (Phím Space)' : 'Phát tiếp (Phím Space)'}
            style={{
              width: 64,
              height: 64,
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'linear-gradient(135deg, var(--accent-blue), var(--accent-blue-hover))',
              boxShadow: 'var(--shadow-primary-hover)',
              border: 'none',
              cursor: 'pointer',
              color: '#ffffff',
            }}
          >
            {playerState.isPlaying ? <Pause size={28} /> : <Play size={28} style={{ marginLeft: 3 }} />}
          </button>

          {/* Next Card */}
          <button
            type="button"
            className="btn btn-icon btn-secondary"
            onClick={() => audioPlayerEngine.next()}
            aria-label="Thẻ kế tiếp"
            title="Thẻ kế tiếp (Mũi tên Phải)"
            style={{ width: 44, height: 44, borderRadius: '50%' }}
          >
            <SkipForward size={20} />
          </button>
        </div>

        {/* Commute Audio Controls: Vietnamese Meaning + Active Recall Mode + Wake Lock */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            padding: '12px 14px',
            borderRadius: 12,
            background: 'var(--bg-elevated)',
            border: '1px solid var(--border-color)',
          }}
        >
          {/* Speak Vietnamese Meaning Toggle row */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 8,
              borderBottom: '1px solid var(--border-color)',
              paddingBottom: 10,
            }}
          >
            <button
              type="button"
              className={`btn btn-sm ${playerState.speakMeaningEnabled ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => audioPlayerEngine.toggleSpeakMeaning()}
              aria-pressed={playerState.speakMeaningEnabled}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                minHeight: 40,
                fontSize: 12,
                fontWeight: 600,
                whiteSpace: 'normal',
                textAlign: 'left',
              }}
              title="Đọc nghĩa tiếng Việt bằng Kokoro-Vietnamese ngay sau từ tiếng Anh (chỉ chạy trong Nghe rảnh tay)"
            >
              <Volume2 size={14} style={{ flexShrink: 0 }} />
              <span>
                Đọc nghĩa tiếng Việt: {playerState.speakMeaningEnabled ? 'Bật' : 'Tắt'}
              </span>
            </button>
          </div>

          {/* Active Recall Mode row */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
            <button
              type="button"
              className={`btn btn-sm ${playerState.activeRecallMode ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => audioPlayerEngine.toggleActiveRecallMode()}
              aria-pressed={playerState.activeRecallMode}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                minHeight: 40,
                fontSize: 12,
                fontWeight: 600,
                whiteSpace: 'normal',
                textAlign: 'left',
              }}
              title="Nghe gợi nhớ: Đọc từ tiếng Anh → Dừng để bạn tự nhớ → Đọc nghĩa tiếng Việt & ví dụ"
            >
              <Brain size={14} style={{ flexShrink: 0 }} />
              <span>
                Nghe gợi nhớ: Đọc từ → Dừng {recallPauseSec}s → Đọc nghĩa
              </span>
            </button>

            {playerState.activeRecallMode && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 11, color: 'var(--text-secondary)', marginRight: 2 }}>
                  Dừng:
                </span>
                {RECALL_PAUSE_OPTIONS.map((opt) => (
                  <button
                    key={opt.ms}
                    type="button"
                    className={`btn btn-sm hands-free-pause-btn ${playerState.recallPauseMs === opt.ms ? 'btn-primary' : 'btn-ghost'}`}
                    onClick={() => audioPlayerEngine.setRecallPauseMs(opt.ms)}
                    aria-pressed={playerState.recallPauseMs === opt.ms}
                    style={{
                      minWidth: 44,
                      minHeight: 40,
                      padding: '6px 10px',
                      fontSize: 12.5,
                      fontWeight: 600,
                      borderRadius: 8,
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Wake Lock Toggle row */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 8,
              borderTop: '1px solid var(--border-color)',
              paddingTop: 10,
            }}
          >
            <button
              type="button"
              className={`btn btn-sm ${playerState.wakeLockEnabled ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => audioPlayerEngine.toggleWakeLock()}
              disabled={!playerState.wakeLockSupported}
              aria-pressed={playerState.wakeLockEnabled}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                minHeight: 40,
                fontSize: 12,
                fontWeight: 600,
                whiteSpace: 'normal',
                textAlign: 'left',
                opacity: playerState.wakeLockSupported ? 1 : 0.6,
              }}
              title={
                playerState.wakeLockSupported
                  ? 'Giữ màn hình luôn sáng trong khi luyện nghe'
                  : 'Trình duyệt hiện tại chưa hỗ trợ Screen Wake Lock'
              }
            >
              <Sun size={14} style={{ flexShrink: 0 }} />
              <span>
                Giữ sáng màn hình (Wake Lock): {playerState.wakeLockEnabled ? 'Bật' : 'Tắt'}
              </span>
            </button>
          </div>
        </div>

        {/* Footer Options Row (Delay Speed & Loop Toggle) */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderTop: '1px solid var(--border-color)',
            paddingTop: 14,
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          {/* Delay Speed Buttons */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 4 }}>
              <Clock size={13} />
              <span>Nghỉ:</span>
            </span>
            {[1, 2, 3].map((sec) => (
              <button
                key={sec}
                type="button"
                className={`btn btn-sm hands-free-pause-btn ${playerState.delaySpeed === sec ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => audioPlayerEngine.setDelay(sec)}
                style={{
                  minWidth: 44,
                  minHeight: 40,
                  padding: '6px 10px',
                  fontSize: 12.5,
                  fontWeight: 600,
                  borderRadius: 8,
                }}
              >
                {sec}s
              </button>
            ))}
          </div>

          {/* Loop Toggle Button */}
          <button
            type="button"
            className={`btn btn-sm ${playerState.isLooping ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => audioPlayerEngine.toggleLoop()}
            style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 40, fontSize: 12.5 }}
            title="Lặp lại toàn bộ danh sách khi đọc hết"
          >
            <Repeat size={14} />
            <span>{playerState.isLooping ? 'Lặp lại: Bật' : 'Lặp lại: Tắt'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
