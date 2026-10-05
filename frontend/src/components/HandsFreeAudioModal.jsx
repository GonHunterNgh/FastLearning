import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  X,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Repeat,
  Volume2,
  Clock,
  Headphones,
  Sparkles,
} from 'lucide-react';
import audioPlayerEngine from '../services/audioPlayerEngine';
import { parseCardContent } from '../services/termParser';
import { useModalGuards } from '../hooks/useModalGuards';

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
      audioPlayerEngine.setCards(cards, initialIndex);
      audioPlayerEngine.play();
    } else if (!isOpen && wasOpenRef.current) {
      wasOpenRef.current = false;
      audioPlayerEngine.stop();
    }
  }, [isOpen, cards, initialIndex]);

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
  const progressPercent = playerState.totalCards > 0
    ? Math.round(((playerState.currentIndex + 1) / playerState.totalCards) * 100)
    : 0;

  const getPhaseBadge = () => {
    switch (playerState.phase) {
      case 'headword':
        return { text: 'Đang phát: Từ vựng', color: 'var(--accent-blue)', bg: 'var(--accent-blue-light)' };
      case 'pause_headword':
        return { text: 'Nghỉ ngắn...', color: '#939bb4', bg: 'rgba(255, 255, 255, 0.08)' };
      case 'example':
        return { text: 'Đang phát: Câu ví dụ', color: '#23c289', bg: 'rgba(35, 194, 137, 0.15)' };
      case 'pause_example':
        return { text: 'Chuẩn bị từ tiếp theo...', color: '#939bb4', bg: 'rgba(255, 255, 255, 0.08)' };
      case 'finished':
        return { text: 'Đã phát hết danh sách', color: '#ffcd1f', bg: 'rgba(255, 205, 31, 0.15)' };
      default:
        return playerState.isPaused
          ? { text: 'Tạm dừng', color: '#f59e0b', bg: 'rgba(245, 158, 11, 0.15)' }
          : { text: 'Sẵn sàng', color: '#939bb4', bg: 'rgba(255, 255, 255, 0.08)' };
    }
  };

  const badge = getPhaseBadge();

  return (
    <div
      className="modal-overlay hands-free-overlay"
      onClick={() => onClose()}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'rgba(10, 9, 45, 0.88)',
        backdropFilter: 'blur(8px)',
        zIndex: 1300,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
    >
      <div
        className="modal-dialog hands-free-dialog"
        onClick={(e) => e.stopPropagation()}
        style={{
          background: 'var(--bg-card)',
          border: '1px solid var(--border-color, #2e3856)',
          borderRadius: 20,
          width: '100%',
          maxWidth: 620,
          padding: 24,
          boxShadow: '0 20px 60px rgba(0, 0, 0, 0.5)',
          display: 'flex',
          flexDirection: 'column',
          gap: 20,
        }}
      >
        {/* Header Bar */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 36,
                height: 36,
                borderRadius: '50%',
                background: 'linear-gradient(135deg, var(--accent-blue), var(--accent-green))',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#ffffff',
              }}
            >
              <Headphones size={20} />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: 'var(--text-primary)' }}>
                {title}
              </h3>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Tự động lướt &amp; phát âm tuần tự
              </span>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={onClose}
            title="Đóng chế độ rảnh tay (Esc)"
          >
            <X size={20} />
          </button>
        </div>

        {/* Progress & Status Row */}
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>
              Từ {playerState.currentIndex + 1} / {playerState.totalCards}
            </span>
            <span
              style={{
                fontSize: 12,
                fontWeight: 600,
                padding: '3px 10px',
                borderRadius: 12,
                background: badge.bg,
                color: badge.color,
                transition: 'all 0.2s',
              }}
            >
              {badge.text}
            </span>
          </div>

          <div
            style={{
              height: 5,
              background: 'var(--bg-main, var(--bg-primary))',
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
            background: 'var(--bg-main, var(--bg-primary))',
            border: `2px solid ${
              playerState.phase === 'headword'
                ? 'var(--accent-blue)'
                : playerState.phase === 'example'
                ? 'var(--accent-green)'
                : 'var(--border-color, #2e3856)'
            }`,
            borderRadius: 16,
            padding: '32px 24px',
            textAlign: 'center',
            minHeight: 220,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            alignItems: 'center',
            gap: 12,
            transition: 'border-color 0.3s ease, box-shadow 0.3s ease',
            boxShadow:
              playerState.phase === 'headword'
                ? '0 0 24px rgba(66, 85, 255, 0.25)'
                : playerState.phase === 'example'
                ? '0 0 24px rgba(35, 194, 137, 0.25)'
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
                  gap: 10,
                  justifyContent: 'center',
                }}
              >
                <span>{parsed?.cleanWord || playerState.headword}</span>
                {parsed?.pos && (
                  <span
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      color: 'var(--accent-blue)',
                      background: 'rgba(66, 85, 255, 0.15)',
                      padding: '2px 8px',
                      borderRadius: 8,
                    }}
                  >
                    ({parsed.pos.tag})
                  </span>
                )}
              </div>

              {/* IPA if present */}
              {currentCard.ipa && (
                <div style={{ fontSize: 15, color: '#939bb4', fontStyle: 'italic' }}>
                  /{currentCard.ipa.replace(/^\/|\/$/g, '')}/
                </div>
              )}

              {/* Vietnamese Definition */}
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

              {/* Example Sentence with highlight */}
              {playerState.example ? (
                <div
                  style={{
                    fontSize: 14,
                    color: playerState.phase === 'example' ? 'var(--text-primary)' : 'var(--text-secondary)',
                    background: playerState.phase === 'example' ? 'rgba(35, 194, 137, 0.12)' : 'rgba(255, 255, 255, 0.03)',
                    border: `1px solid ${playerState.phase === 'example' ? 'rgba(35, 194, 137, 0.4)' : 'transparent'}`,
                    padding: '10px 16px',
                    borderRadius: 10,
                    maxWidth: 480,
                    lineHeight: 1.5,
                    transition: 'all 0.3s ease',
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
            margin: '4px 0',
          }}
        >
          {/* Previous Card */}
          <button
            type="button"
            className="btn btn-icon btn-secondary"
            onClick={() => audioPlayerEngine.prev()}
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
            title={playerState.isPlaying ? 'Tạm dừng (Phím Space)' : 'Phát tiếp (Phím Space)'}
            style={{
              width: 64,
              height: 64,
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'linear-gradient(135deg, var(--accent-blue), var(--accent-green))',
              boxShadow: '0 6px 20px rgba(66, 85, 255, 0.4)',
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
            title="Thẻ kế tiếp (Mũi tên Phải)"
            style={{ width: 44, height: 44, borderRadius: '50%' }}
          >
            <SkipForward size={20} />
          </button>
        </div>

        {/* Footer Options Row (Delay Speed & Loop Toggle) */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderTop: '1px solid var(--border-color, #2e3856)',
            paddingTop: 16,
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
                className={`btn btn-sm ${playerState.delaySpeed === sec ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => audioPlayerEngine.setDelay(sec)}
                style={{
                  padding: '3px 9px',
                  fontSize: 12,
                  fontWeight: 600,
                  borderRadius: 6,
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
            style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}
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
