import React, { useState, useEffect, useCallback, useMemo } from 'react';
import confetti from 'canvas-confetti';
import {
  Volume2,
  RotateCw,
  Sparkles,
  ArrowLeft,
  CheckCircle2,
  Brain,
  Flame,
  Calendar,
  Layers,
} from 'lucide-react';
import { parseCardTerm } from '../services/termParser';
import { playAudio, fetchBatchPhonetics } from '../services/api';
import {
  getDueCards,
  calculateNextReview,
  getRatingIntervalPreviews,
  getSRSStats,
  getTodayDateString,
  initCardSRS,
} from '../services/srsEngine';

export default function SRSMode({
  set,
  sets,
  onUpdateSets,
  onBackToLearn,
  autoPlayDefault = false,
  cardFrontSide = 'term',
  onUpdateCardIpa,
}) {
  const isDefinitionFirst = cardFrontSide === 'definition';
  const todayStr = useMemo(() => getTodayDateString(), []);

  // Initialize review session queue from due cards
  const [reviewQueue, setReviewQueue] = useState(() => {
    if (!set || !Array.isArray(set.cards)) return [];
    const initialized = set.cards.map((c) => initCardSRS(c, todayStr));
    return getDueCards(initialized, todayStr);
  });

  // Track initial count for session progress bar
  const [initialDueCount, setInitialDueCount] = useState(() => reviewQueue.length);
  const [reviewedCount, setReviewedCount] = useState(0);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [audioError, setAudioError] = useState(null);
  const [loadingIpaId, setLoadingIpaId] = useState(null);

  const rawCurrentCard = reviewQueue[currentIndex] || null;
  const liveCardData = set?.cards?.find((c) => c.id === rawCurrentCard?.id);
  const currentCard = rawCurrentCard
    ? { ...rawCurrentCard, ...(liveCardData || {}) }
    : null;
  const parsedFront = currentCard ? parseCardTerm(currentCard.term) : null;

  // Deck statistics
  const srsStats = useMemo(() => {
    if (!set || !Array.isArray(set.cards)) {
      return { totalCards: 0, dueCount: 0, newCount: 0, learningCount: 0, reviewCount: 0, masteredCount: 0 };
    }
    return getSRSStats(set.cards, todayStr);
  }, [set, todayStr]);

  // Next intervals preview for 4 buttons
  const intervalPreviews = useMemo(() => {
    if (!currentCard) return { again: '< 1 ngày', hard: '1 ngày', good: '6 ngày', easy: '15 ngày' };
    return getRatingIntervalPreviews(currentCard.srs, todayStr);
  }, [currentCard, todayStr]);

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

  // Auto-play audio when showing new question card
  useEffect(() => {
    if (autoPlayDefault && currentCard && !isFlipped && parsedFront) {
      handleSpeak(parsedFront.cleanWord || currentCard.term);
    }
  }, [currentIndex, currentCard, hasStartedAudio => undefined]);

  // Generate IPA on-demand
  const handleCreateIpa = async (card, e) => {
    if (e) e.stopPropagation();
    if (!card || loadingIpaId === card.id) return;

    setLoadingIpaId(card.id);
    try {
      const cleanWord = parseCardTerm(card.term)?.cleanWord || card.term;
      const phoneticsMap = await fetchBatchPhonetics([card.term, cleanWord]);
      const ipa = phoneticsMap[card.term] || phoneticsMap[cleanWord] || '';
      if (ipa) {
        if (onUpdateCardIpa) {
          onUpdateCardIpa(card.id, ipa);
        }
        setReviewQueue((prev) =>
          prev.map((c) => (c.id === card.id ? { ...c, ipa } : c))
        );
      }
    } catch (err) {
      console.error('Failed to create IPA in SRSMode:', err);
    } finally {
      setLoadingIpaId(null);
    }
  };

  // Process rating choice (0: Again, 1: Hard, 2: Good, 3: Easy)
  const handleRate = useCallback(
    (rating) => {
      if (!currentCard || !set) return;

      const nextSRS = calculateNextReview(currentCard.srs, rating, todayStr);

      // Persist nextSRS to set cards in storage
      const updatedSets = sets.map((s) => {
        if (s.id !== set.id) return s;
        const updatedCards = s.cards.map((c) =>
          c.id === currentCard.id ? { ...c, srs: nextSRS } : c
        );
        return { ...s, cards: updatedCards };
      });
      onUpdateSets(updatedSets);

      setIsFlipped(false);
      setReviewedCount((prev) => prev + 1);

      // If user clicked AGAIN (0), re-queue this card at the end of the session queue
      if (rating === 0) {
        const recycledCard = { ...currentCard, srs: nextSRS };
        setReviewQueue((prevQueue) => {
          const nextQ = [...prevQueue];
          nextQ.splice(currentIndex, 1); // Remove from current position
          nextQ.push(recycledCard); // Re-insert at end for repetition
          return nextQ;
        });
      } else {
        // Remove from queue
        setReviewQueue((prevQueue) => {
          const nextQ = [...prevQueue];
          nextQ.splice(currentIndex, 1);
          return nextQ;
        });
      }

      // Check if finished
      if (reviewQueue.length <= 1 && rating !== 0) {
        try {
          confetti({
            particleCount: 120,
            spread: 90,
            origin: { y: 0.6 },
          });
        } catch (e) {}
      }
    },
    [currentCard, set, sets, todayStr, currentIndex, reviewQueue.length, onUpdateSets]
  );

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;

      if (e.code === 'Space') {
        e.preventDefault();
        setIsFlipped((prev) => !prev);
      } else if (isFlipped) {
        if (e.key === '1') {
          e.preventDefault();
          handleRate(0); // Again
        } else if (e.key === '2') {
          e.preventDefault();
          handleRate(1); // Hard
        } else if (e.key === '3') {
          e.preventDefault();
          handleRate(2); // Good
        } else if (e.key === '4') {
          e.preventDefault();
          handleRate(3); // Easy
        }
      }

      if (e.key === 's' || e.key === 'S') {
        if (parsedFront?.cleanWord || currentCard?.term) {
          handleSpeak(parsedFront?.cleanWord || currentCard?.term);
        }
      } else if (e.key === 'e' || e.key === 'E') {
        if (parsedFront?.exampleText || currentCard?.example) {
          handleSpeak(parsedFront?.exampleText || currentCard?.example);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFlipped, handleRate, handleSpeak, parsedFront, currentCard]);

  // Restart review session for all cards
  const handleReviewAllCards = () => {
    if (!set || !Array.isArray(set.cards)) return;
    const all = set.cards.map((c) => initCardSRS(c, todayStr));
    setReviewQueue(all);
    setInitialDueCount(all.length);
    setReviewedCount(0);
    setCurrentIndex(0);
    setIsFlipped(false);
  };

  // Completed view
  if (!currentCard || reviewQueue.length === 0) {
    return (
      <div className="study-mode-container">
        <div className="srs-complete-card">
          <div className="resume-icon-badge" style={{ background: 'rgba(35, 194, 137, 0.15)', color: '#23c289' }}>
            <CheckCircle2 size={48} />
          </div>
          <h2 className="resume-title">Tuyệt vời! Bạn đã hoàn thành ôn tập hôm nay</h2>
          <p className="resume-desc">
            Không còn từ vựng nào đến hạn trong học phần <strong>{set?.title}</strong>.
            Hệ thống lặp lại ngắt quãng SM-2 sẽ tự động nhắc nhở khi đến chu kỳ ôn tập tiếp theo!
          </p>

          <div className="srs-stats-pills-row">
            <div className="srs-stat-pill">
              <span className="pill-label">Đã ôn phiên này</span>
              <span className="pill-val text-primary">{reviewedCount} từ</span>
            </div>
            <div className="srs-stat-pill">
              <span className="pill-label">Đang học (Learning)</span>
              <span className="pill-val text-warning">{srsStats.learningCount} từ</span>
            </div>
            <div className="srs-stat-pill">
              <span className="pill-label">Đang ôn (Review)</span>
              <span className="pill-val text-info">{srsStats.reviewCount} từ</span>
            </div>
            <div className="srs-stat-pill">
              <span className="pill-label">Thành thạo (Mastered)</span>
              <span className="pill-val text-success">{srsStats.masteredCount} từ</span>
            </div>
          </div>

          <div className="resume-actions" style={{ marginTop: 24 }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onBackToLearn}
              title="Quay lại chế độ Thẻ ghi nhớ"
            >
              <ArrowLeft size={16} />
              <span>Về Thẻ ghi nhớ</span>
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleReviewAllCards}
              title="Luyện tập lại toàn bộ thẻ trong học phần"
            >
              <RotateCw size={16} />
              <span>Ôn tập thêm toàn bộ bộ từ</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const progressPercent = Math.min(
    100,
    Math.round((reviewedCount / Math.max(1, initialDueCount)) * 100)
  );

  return (
    <div className="study-mode-container">
      {/* Top Header Bar */}
      <div className="srs-header-bar">
        <div className="srs-header-left">
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={onBackToLearn}
            title="Quay về chế độ Học"
          >
            <ArrowLeft size={18} />
          </button>
          <div>
            <div className="srs-mode-badge">
              <Brain size={14} />
              <span>Spaced Repetition (SM-2)</span>
            </div>
            <div className="srs-card-counter">
              Còn lại <strong>{reviewQueue.length}</strong> từ cần ôn tập hôm nay
            </div>
          </div>
        </div>

        <div className="srs-header-right">
          <div className="srs-meta-pill" title="Trạng thái hiện tại của từ">
            <Flame size={14} color="#ffcd1f" />
            <span>
              {currentCard.srs?.state === 'new'
                ? 'Từ mới'
                : currentCard.srs?.state === 'learning'
                ? `Học lại (Lần ${currentCard.srs?.repetition || 0})`
                : currentCard.srs?.state === 'mastered'
                ? 'Thành thạo'
                : `Ôn tập (${currentCard.srs?.interval || 0} ngày)`}
            </span>
          </div>
        </div>
      </div>

      {/* Progress Bar */}
      <div className="test-progress-bar-container" style={{ margin: '8px 0 16px 0' }}>
        <div
          className="test-progress-fill"
          style={{ width: `${progressPercent}%`, background: 'linear-gradient(90deg, #4255ff, #23c289)' }}
        />
      </div>

      {/* 3D Flashcard Viewer */}
      <div className="flashcard-scene" style={{ height: 380 }}>
        <div
          className={`flashcard ${isFlipped ? 'flipped' : ''}`}
          onClick={() => setIsFlipped((prev) => !prev)}
        >
          {/* FACE 1: FRONT */}
          <div className="card-face card-front">
            <div className="card-header-bar">
              <span className="card-badge">
                {isDefinitionFirst ? 'Định nghĩa (Hãy nhớ từ tiếng Anh)' : 'Thuật ngữ tiếng Anh'}
              </span>

              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <button
                  type="button"
                  className={`btn btn-icon btn-audio ${isPlayingAudio ? 'playing' : ''}`}
                  onClick={(e) => handleSpeak(parsedFront?.cleanWord || currentCard.term, e)}
                  title="Phát âm từ vựng (Phím S)"
                >
                  <Volume2 size={22} />
                </button>
              </div>
            </div>

            <div className="card-center-content">
              {isDefinitionFirst ? (
                <div className="card-term-container" style={{ textAlign: 'center' }}>
                  {currentCard.imageUrl && (
                    <div className="card-image-box">
                      <img
                        src={currentCard.imageUrl}
                        alt=""
                        className="card-image-media"
                        onError={(e) => { e.target.style.display = 'none'; }}
                      />
                    </div>
                  )}
                  <div className="card-def-text" style={{ fontSize: 26, fontWeight: 700, color: '#ffffff', lineHeight: 1.4 }}>
                    {currentCard.definition}
                  </div>
                  {currentCard.example_vi && (
                    <div className="card-front-sentence" style={{ marginTop: 14 }}>
                      <span>"{currentCard.example_vi}"</span>
                    </div>
                  )}
                </div>
              ) : (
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

                  {currentCard.ipa ? (
                    <div className="card-ipa-text">{currentCard.ipa}</div>
                  ) : (
                    <button
                      type="button"
                      className="btn-create-ipa"
                      onClick={(e) => handleCreateIpa(currentCard, e)}
                      disabled={loadingIpaId === currentCard.id}
                      title="Tạo phiên âm IPA cho từ này"
                    >
                      <Sparkles size={14} />
                      <span>{loadingIpaId === currentCard.id ? 'Đang tạo...' : '✨ Tạo IPA'}</span>
                    </button>
                  )}

                  {parsedFront?.exampleText && (
                    <div className="card-front-sentence">
                      <span>"{parsedFront.exampleText}"</span>
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        style={{ padding: 4, flexShrink: 0 }}
                        onClick={(e) => handleSpeak(parsedFront.exampleText, e)}
                        title="Nghe đọc câu ví dụ (Phím E)"
                      >
                        <Volume2 size={16} />
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="card-footer-hint">
              <RotateCw size={14} />
              <span>Bấm vào thẻ hoặc phím Space để xem đáp án</span>
            </div>
          </div>

          {/* FACE 2: BACK */}
          <div className="card-face card-back">
            <div className="card-header-bar">
              <span className="card-badge">
                {isDefinitionFirst ? 'Thuật ngữ & Đáp án' : 'Định nghĩa & Đáp án'}
              </span>

              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <button
                  type="button"
                  className={`btn btn-icon btn-audio ${isPlayingAudio ? 'playing' : ''}`}
                  onClick={(e) => handleSpeak(parsedFront?.cleanWord || currentCard.term, e)}
                  title="Nghe phát âm từ tiếng Anh (Phím S)"
                >
                  <Volume2 size={22} />
                </button>
              </div>
            </div>

            <div className="card-center-content">
              {isDefinitionFirst ? (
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

                  {currentCard.ipa && <div className="card-ipa-text">{currentCard.ipa}</div>}

                  {(parsedFront?.exampleText || currentCard.example) && (
                    <div className="card-example-box" style={{ marginTop: 12 }}>
                      <div className="example-en">
                        <span>"{parsedFront?.exampleText || currentCard.example}"</span>
                        <button
                          type="button"
                          className="btn btn-icon btn-ghost"
                          style={{ padding: 4 }}
                          onClick={(e) => handleSpeak(parsedFront?.exampleText || currentCard.example, e)}
                          title="Nghe đọc câu ví dụ (Phím E)"
                        >
                          <Volume2 size={16} />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  {currentCard.imageUrl && (
                    <div className="card-image-box">
                      <img
                        src={currentCard.imageUrl}
                        alt=""
                        className="card-image-media"
                        onError={(e) => { e.target.style.display = 'none'; }}
                      />
                    </div>
                  )}
                  <div className="card-def-text">{currentCard.definition}</div>

                  {currentCard.example && (
                    <div className="card-example-box">
                      <div className="example-en">
                        <span>"{currentCard.example}"</span>
                        <button
                          type="button"
                          className="btn btn-icon btn-ghost"
                          style={{ padding: 4 }}
                          onClick={(e) => handleSpeak(currentCard.example, e)}
                          title="Nghe đọc câu ví dụ (Phím E)"
                        >
                          <Volume2 size={16} />
                        </button>
                      </div>
                      {currentCard.example_vi && (
                        <div className="example-vi">{currentCard.example_vi}</div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="card-footer-hint">
              <span>Đánh giá mức độ nhớ bên dưới (Phím 1, 2, 3, 4)</span>
            </div>
          </div>
        </div>
      </div>

      {/* 4 SRS Action Buttons */}
      <div className="srs-action-bar-wrapper">
        <div className="srs-rating-buttons-grid">
          {/* Button 1: AGAIN */}
          <button
            type="button"
            className="srs-btn srs-btn-again"
            onClick={() => handleRate(0)}
            disabled={!isFlipped}
            title="Quên từ vựng này, cần học lại trong phiên này (Phím 1)"
          >
            <span className="srs-interval-preview">{intervalPreviews.again}</span>
            <span className="srs-btn-title">Quên</span>
            <span className="srs-hotkey-badge">1</span>
          </button>

          {/* Button 2: HARD */}
          <button
            type="button"
            className="srs-btn srs-btn-hard"
            onClick={() => handleRate(1)}
            disabled={!isFlipped}
            title="Nhớ được nhưng vất vả (Phím 2)"
          >
            <span className="srs-interval-preview">{intervalPreviews.hard}</span>
            <span className="srs-btn-title">Khó</span>
            <span className="srs-hotkey-badge">2</span>
          </button>

          {/* Button 3: GOOD */}
          <button
            type="button"
            className="srs-btn srs-btn-good"
            onClick={() => handleRate(2)}
            disabled={!isFlipped}
            title="Nhớ tốt với nỗ lực bình thường (Phím 3)"
          >
            <span className="srs-interval-preview">{intervalPreviews.good}</span>
            <span className="srs-btn-title">Tốt</span>
            <span className="srs-hotkey-badge">3</span>
          </button>

          {/* Button 4: EASY */}
          <button
            type="button"
            className="srs-btn srs-btn-easy"
            onClick={() => handleRate(3)}
            disabled={!isFlipped}
            title="Rất dễ, phản xạ tức thì (Phím 4)"
          >
            <span className="srs-interval-preview">{intervalPreviews.easy}</span>
            <span className="srs-btn-title">Dễ</span>
            <span className="srs-hotkey-badge">4</span>
          </button>
        </div>

        {!isFlipped && (
          <div className="srs-flip-reminder">
            <span>💡 Hãy lật thẻ (Space) để kiểm tra trí nhớ trước khi đánh giá!</span>
          </div>
        )}
      </div>
    </div>
  );
}
