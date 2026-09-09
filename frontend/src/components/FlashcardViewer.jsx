import React, { useState, useEffect, useCallback } from 'react';
import {
  Volume2,
  Star,
  ChevronLeft,
  ChevronRight,
  Shuffle,
  RotateCw,
  Sparkles,
  VolumeX,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { playAudio } from '../services/api';
import { parseCardTerm } from '../services/termParser';

export default function FlashcardViewer({
  cards = [],
  onToggleStar,
  autoPlayDefault = false,
}) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [autoPlay, setAutoPlay] = useState(autoPlayDefault);
  const [displayCards, setDisplayCards] = useState(cards);
  const [audioError, setAudioError] = useState(null);

  // Sync display cards when cards prop updates
  useEffect(() => {
    setDisplayCards(cards);
    setCurrentIndex(0);
    setIsFlipped(false);
  }, [cards]);

  const currentCard = displayCards[currentIndex] || null;
  const parsedFront = currentCard ? parseCardTerm(currentCard.term) : null;

  // Speak handler
  const handleSpeak = useCallback(
    async (text, e) => {
      if (e) e.stopPropagation();
      if (!text || isPlayingAudio) return;

      setIsPlayingAudio(true);
      setAudioError(null);
      try {
        await playAudio(text);
      } catch (err) {
        console.error('Audio error:', err);
        setAudioError(err.message || 'Lỗi kết nối Azure TTS');
      } finally {
        setIsPlayingAudio(false);
      }
    },
    [isPlayingAudio]
  );

  // Auto-play when moving to next card (reads clean word without POS)
  useEffect(() => {
    if (autoPlay && currentCard && !isFlipped && parsedFront) {
      handleSpeak(parsedFront.cleanWord || currentCard.term);
    }
  }, [currentIndex, autoPlay, currentCard]);

  // Card Navigation
  const handleNext = useCallback(() => {
    if (currentIndex < displayCards.length - 1) {
      setIsFlipped(false);
      setCurrentIndex((prev) => prev + 1);
    } else {
      // Completed set! Trigger confetti
      confetti({
        particleCount: 80,
        spread: 70,
        origin: { y: 0.6 },
      });
    }
  }, [currentIndex, displayCards.length]);

  const handlePrev = useCallback(() => {
    if (currentIndex > 0) {
      setIsFlipped(false);
      setCurrentIndex((prev) => prev - 1);
    }
  }, [currentIndex]);

  const handleFlip = useCallback(() => {
    setIsFlipped((prev) => !prev);
  }, []);

  const handleShuffle = useCallback(() => {
    const shuffled = [...displayCards].sort(() => Math.random() - 0.5);
    setDisplayCards(shuffled);
    setCurrentIndex(0);
    setIsFlipped(false);
  }, [displayCards]);

  // Global Keyboard Shortcuts
  useEffect(() => {
    const handleKeyDown = (e) => {
      // Ignore shortcut when user is typing in form inputs
      if (
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) ||
        e.target.isContentEditable
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        handleFlip();
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        handleNext();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        handlePrev();
      } else if (e.key === 's' || e.key === 'a' || e.key === 'S' || e.key === 'A') {
        e.preventDefault();
        if (currentCard && parsedFront) {
          handleSpeak(isFlipped ? currentCard.example || parsedFront.cleanWord : parsedFront.cleanWord);
        }
      } else if (e.key === 'x' || e.key === 'X') {
        e.preventDefault();
        if (currentCard && onToggleStar) {
          onToggleStar(currentCard.id);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleFlip, handleNext, handlePrev, handleSpeak, currentCard, isFlipped, parsedFront, onToggleStar]);

  if (!currentCard) {
    return (
      <div className="flashcard-section">
        <div className="card-face card-front" style={{ position: 'relative', height: 280 }}>
          <div className="card-center-content">
            <p className="text-secondary">Chưa có thẻ từ vựng nào trong học phần này.</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flashcard-section">
      {audioError && (
        <div
          style={{
            background: 'rgba(255, 82, 99, 0.15)',
            border: '1px solid var(--accent-red)',
            color: '#ff8591',
            padding: '8px 16px',
            borderRadius: '8px',
            fontSize: '13px',
            marginBottom: '10px',
            maxWidth: '820px',
            width: '100%',
            textAlign: 'center',
          }}
        >
          {audioError} (Kiểm tra lại SPEECH_KEY hoặc kết nối mạng)
        </div>
      )}

      {/* 3D Perspective Flip Box */}
      <div className="card-perspective-box" onClick={handleFlip}>
        <div className={`flashcard-inner ${isFlipped ? 'is-flipped' : ''}`}>
          {/* Front Face (Term) */}
          <div className="card-face card-front">
            <div className="card-header-bar">
              <span className="card-badge">Mặt trước • Thuật ngữ</span>

              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <button
                  className={`btn btn-icon btn-audio ${isPlayingAudio ? 'playing' : ''}`}
                  onClick={(e) => handleSpeak(parsedFront?.cleanWord || currentCard.term, e)}
                  title="Phát âm từ vựng (Phím S)"
                >
                  <Volume2 size={22} />
                </button>

                <button
                  className={`btn btn-icon btn-star ${currentCard.isStarred ? 'starred' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (onToggleStar) onToggleStar(currentCard.id);
                  }}
                  title="Đánh dấu sao từ khó (Phím X)"
                >
                  <Star size={22} fill={currentCard.isStarred ? 'currentColor' : 'none'} />
                </button>
              </div>
            </div>

            <div className="card-center-content">
              <div className="card-term-container">
                <div className="card-main-word-row">
                  <span className="card-main-word">{parsedFront?.cleanWord || currentCard.term}</span>
                  {parsedFront?.pos && (
                    <span className="pos-pill-badge" title={parsedFront.pos.full}>
                      <span className="pos-tag">({parsedFront.pos.tag})</span>
                      <span className="pos-label-vi">{parsedFront.pos.label}</span>
                    </span>
                  )}
                </div>

                {currentCard.ipa && (
                  <div className="card-ipa-text">{currentCard.ipa}</div>
                )}

                {/* Example sentence on second line */}
                {parsedFront?.exampleText && (
                  <div className="card-front-sentence">
                    <span>"{parsedFront.exampleText}"</span>
                    <button
                      className="btn btn-icon btn-ghost"
                      style={{ padding: 4, flexShrink: 0 }}
                      onClick={(e) => handleSpeak(parsedFront.exampleText, e)}
                      title="Nghe đọc cả câu ví dụ"
                    >
                      <Volume2 size={16} />
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="card-footer-hint">
              <RotateCw size={14} />
              <span>Nhấn vào thẻ hoặc bấm phím Space để lật mặt sau</span>
            </div>
          </div>

          {/* Back Face (Definition & Example) */}
          <div className="card-face card-back">
            <div className="card-header-bar">
              <span className="card-badge">Mặt sau • Định nghĩa</span>

              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <button
                  className={`btn btn-icon btn-audio ${isPlayingAudio ? 'playing' : ''}`}
                  onClick={(e) => handleSpeak(currentCard.term, e)}
                  title="Nghe lại phát âm từ (Phím S)"
                >
                  <Volume2 size={22} />
                </button>

                <button
                  className={`btn btn-icon btn-star ${currentCard.isStarred ? 'starred' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (onToggleStar) onToggleStar(currentCard.id);
                  }}
                  title="Đánh dấu sao"
                >
                  <Star size={22} fill={currentCard.isStarred ? 'currentColor' : 'none'} />
                </button>
              </div>
            </div>

            <div className="card-center-content">
              <div className="card-def-text">{currentCard.definition}</div>

              {currentCard.example && (
                <div className="card-example-box">
                  <div className="example-en">
                    <span>"{currentCard.example}"</span>
                    <button
                      className="btn btn-icon btn-ghost"
                      style={{ padding: 4 }}
                      onClick={(e) => handleSpeak(currentCard.example, e)}
                      title="Nghe Jenny đọc cả câu ví dụ"
                    >
                      <Volume2 size={16} />
                    </button>
                  </div>
                  {currentCard.example_vi && (
                    <div className="example-vi">{currentCard.example_vi}</div>
                  )}
                </div>
              )}
            </div>

            <div className="card-footer-hint">
              <RotateCw size={14} />
              <span>Bấm phím Space để lật về mặt trước</span>
            </div>
          </div>
        </div>
      </div>

      {/* Navigation Controls Bar */}
      <div className="card-nav-controls">
        <div className="card-nav-main-bar">
          <div className="nav-buttons-group">
            <button
              className="btn btn-secondary"
              onClick={handleShuffle}
              title="Xáo trộn thứ tự từ"
            >
              <Shuffle size={18} />
              <span>Xáo trộn</span>
            </button>

            <button
              className={`btn ${autoPlay ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setAutoPlay(!autoPlay)}
              title="Tự động đọc từ khi chuyển sang thẻ mới"
            >
              {autoPlay ? <Volume2 size={18} /> : <VolumeX size={18} />}
              <span>Tự động đọc</span>
            </button>
          </div>

          <div className="nav-center-pager">
            <button
              className="btn btn-secondary btn-icon"
              onClick={handlePrev}
              disabled={currentIndex === 0}
              style={{ opacity: currentIndex === 0 ? 0.4 : 1 }}
              title="Thẻ trước (←)"
            >
              <ChevronLeft size={24} />
            </button>

            <span className="counter-badge">
              {currentIndex + 1} / {displayCards.length}
            </span>

            <button
              className="btn btn-secondary btn-icon"
              onClick={handleNext}
              title="Thẻ tiếp theo (→)"
            >
              <ChevronRight size={24} />
            </button>
          </div>

          <div>
            <button
              className="btn btn-secondary"
              onClick={handleFlip}
              title="Lật thẻ (Phím Space)"
            >
              <RotateCw size={16} />
              <span>Lật thẻ</span>
            </button>
          </div>
        </div>

        {/* Clean Keyboard Shortcuts Bar */}
        <div className="keyboard-hints-bar">
          <span className="hint-item"><span className="kbd">Space</span> Lật mặt thẻ</span>
          <span className="hint-item"><span className="kbd">←</span> <span className="kbd">→</span> Chuyển thẻ</span>
          <span className="hint-item"><span className="kbd">S</span> Phát âm từ</span>
          <span className="hint-item"><span className="kbd">X</span> Gắn sao</span>
        </div>
      </div>
    </div>
  );
}
