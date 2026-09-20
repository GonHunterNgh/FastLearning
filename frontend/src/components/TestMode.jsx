import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Volume2,
  RotateCw,
  Sparkles,
  Layers,
  Play,
  Check,
  X,
  AlertCircle,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { playAudio, fetchBatchPhonetics } from '../services/api';
import { parseCardTerm } from '../services/termParser';
import {
  getSetTestProgress,
  updateCardTestStatus,
  resetSetTestStatus,
} from '../services/storage';

export default function TestMode({
  set,
  sets,
  onUpdateSets,
  onBackToLearn,
  onBackToFlashcards,
  autoPlayDefault = false,
  onCardChange,
  cardFrontSide = 'term',
  onUpdateCardIpa,
}) {
  const isDefinitionFirst = cardFrontSide === 'definition';
  const [isFlipped, setIsFlipped] = useState(false);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [isRetryOnly, setIsRetryOnly] = useState(false);
  const [retryCardIds, setRetryCardIds] = useState([]);
  const [hasStarted, setHasStarted] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [loadingIpaId, setLoadingIpaId] = useState(null);

  // Notify parent of card index change for audio prefetch
  useEffect(() => {
    if (onCardChange) {
      onCardChange(currentIndex);
    }
  }, [currentIndex, onCardChange]);

  // Compute test progress of current set
  const progress = useMemo(() => getSetTestProgress(set), [set]);

  // Determine cards in the current test run
  const testCards = useMemo(() => {
    if (!set || !Array.isArray(set.cards)) return [];
    if (isRetryOnly && retryCardIds.length > 0) {
      return set.cards.filter((c) => retryCardIds.includes(c.id));
    }
    return set.cards;
  }, [set, isRetryOnly, retryCardIds]);

  // Reset or initialize index when set changes
  useEffect(() => {
    setIsFlipped(false);
    setIsRetryOnly(false);
    setRetryCardIds([]);
    setHasStarted(false);

    // If TH1 (untested) or TH3 (completed), start at 0
    // If TH2 (in_progress), find first untested card
    if (set && Array.isArray(set.cards)) {
      const firstUntestedIndex = set.cards.findIndex(
        (c) => !c.testStatus || c.testStatus === 'untested'
      );
      setCurrentIndex(firstUntestedIndex >= 0 ? firstUntestedIndex : 0);
    } else {
      setCurrentIndex(0);
    }
  }, [set?.id]);

  const currentCard = testCards[currentIndex] || null;
  const parsedFront = currentCard ? parseCardTerm(currentCard.term) : null;

  // Speak handler
  const handleSpeak = useCallback(
    async (text, e) => {
      if (e) e.stopPropagation();
      if (!text || isPlayingAudio) return;

      setIsPlayingAudio(true);
      try {
        await playAudio(text);
      } catch (err) {
        console.error('Audio error in TestMode:', err);
      } finally {
        setIsPlayingAudio(false);
      }
    },
    [isPlayingAudio]
  );

  // Generate IPA on-demand for a card in test mode
  const handleCreateIpa = async (card, e) => {
    if (e) e.stopPropagation();
    if (!card || loadingIpaId === card.id) return;

    setLoadingIpaId(card.id);
    try {
      const cleanWord = parseCardTerm(card.term)?.cleanWord || card.term;
      const phoneticsMap = await fetchBatchPhonetics([card.term, cleanWord]);
      const ipa = phoneticsMap[card.term] || phoneticsMap[cleanWord] || '';
      if (ipa && onUpdateCardIpa) {
        onUpdateCardIpa(card.id, ipa);
      }
    } catch (err) {
      console.error('Failed to create IPA in TestMode:', err);
    } finally {
      setLoadingIpaId(null);
    }
  };

  // Auto-play audio when showing new question card
  useEffect(() => {
    if (autoPlayDefault && currentCard && !isFlipped && parsedFront && hasStarted) {
      handleSpeak(parsedFront.cleanWord || currentCard.term);
    }
  }, [currentIndex, currentCard, hasStarted]);

  // Card evaluation handlers
  const handleMarkCard = useCallback(
    (status) => {
      if (!currentCard || !set) return;

      setHasStarted(true);

      // Update card status in storage & state
      const updatedSets = updateCardTestStatus(sets, set.id, currentCard.id, status);
      onUpdateSets(updatedSets);

      setIsFlipped(false);

      if (currentIndex < testCards.length - 1) {
        setCurrentIndex((prev) => prev + 1);
      } else {
        // Finished this test round!
        try {
          confetti({
            particleCount: 100,
            spread: 80,
            origin: { y: 0.6 },
          });
        } catch (e) {}
      }
    },
    [currentCard, set, sets, currentIndex, testCards.length, onUpdateSets]
  );

  // Resume in-progress test (TH2)
  const handleResumeTest = useCallback(() => {
    const firstUntested = set?.cards.findIndex(
      (c) => !c.testStatus || c.testStatus === 'untested'
    );
    setCurrentIndex(firstUntested >= 0 ? firstUntested : 0);
    setIsFlipped(false);
    setHasStarted(true);
  }, [set]);

  // Reset entire test to restart from card 1
  const handleResetEntireTest = useCallback(() => {
    if (!set) return;
    const updatedSets = resetSetTestStatus(sets, set.id);
    onUpdateSets(updatedSets);
    setIsRetryOnly(false);
    setRetryCardIds([]);
    setCurrentIndex(0);
    setIsFlipped(false);
    setHasStarted(true);
  }, [set, sets, onUpdateSets]);

  // Start retry session for only unmastered cards
  const handleStartRetryUnmastered = useCallback(() => {
    if (!set || !Array.isArray(set.cards)) return;
    const unmasteredIds = set.cards
      .filter((c) => c.testStatus === 'learning')
      .map((c) => c.id);

    if (unmasteredIds.length === 0) return;

    setIsRetryOnly(true);
    setRetryCardIds(unmasteredIds);
    setCurrentIndex(0);
    setIsFlipped(false);
    setHasStarted(true);
  }, [set]);

  // Keyboard Shortcuts for Test Mode
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) ||
        e.target.isContentEditable
      ) {
        return;
      }

      // Space flips card
      if (e.code === 'Space') {
        e.preventDefault();
        setIsFlipped((prev) => !prev);
      }
      // '1' or Left Arrow = Chưa thuộc (learning)
      else if (e.key === '1' || e.code === 'ArrowLeft') {
        e.preventDefault();
        handleMarkCard('learning');
      }
      // '2' or Right Arrow = Đã thuộc (mastered)
      else if (e.key === '2' || e.code === 'ArrowRight') {
        e.preventDefault();
        handleMarkCard('mastered');
      }
      // 's' speaks audio of word
      else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        if (currentCard && parsedFront) {
          handleSpeak(parsedFront.cleanWord || currentCard.term);
        }
      }
      // 'e' speaks audio of example sentence
      else if (e.key === 'e' || e.key === 'E') {
        e.preventDefault();
        if (currentCard) {
          const ex = currentCard.example || parsedFront?.exampleText;
          if (ex) {
            handleSpeak(ex);
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleMarkCard, handleSpeak, currentCard, isFlipped, parsedFront]);

  if (!set || !set.cards || set.cards.length === 0) {
    return (
      <div className="study-mode-container">
        <div className="card-face card-front" style={{ position: 'relative', height: 260 }}>
          <div className="card-center-content">
            <p className="text-secondary">Chưa có từ vựng nào trong học phần này.</p>
          </div>
        </div>
      </div>
    );
  }

  // TH2 Prompt: If the user hasn't explicitly clicked Start/Resume yet AND the set is in_progress
  if (!hasStarted && progress.state === 'in_progress' && !isRetryOnly) {
    return (
      <div className="study-mode-container">
        <div className="test-resume-card">
          <div className="resume-icon-badge">
            <AlertCircle size={36} color="#ffcd1f" />
          </div>
          <h2 className="resume-title">Bạn đang làm dở bài kiểm tra này!</h2>
          <p className="resume-desc">
            Học phần đã được đánh giá <strong>{progress.testedCount} / {progress.totalCount} từ</strong>.
            Trong đó có <span className="text-success">{progress.masteredCount} từ đã thuộc</span> và{' '}
            <span className="text-danger">{progress.unmasteredCount} từ chưa thuộc</span>.
          </p>

          <div className="resume-actions">
            <button
              type="button"
              className="btn btn-primary btn-lg"
              onClick={handleResumeTest}
              title="Tiếp tục từ câu đang làm dở"
            >
              <Play size={18} />
              <span>Tiếp tục bài kiểm tra ({progress.testedCount + 1}/{progress.totalCount})</span>
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-lg"
              onClick={handleResetEntireTest}
              title="Bắt đầu lại từ đầu toàn bộ từ"
            >
              <RotateCw size={18} />
              <span>Làm lại từ đầu</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Test Results Summary Screen: When all active test cards have been completed
  const isRoundComplete =
    isRetryOnly
      ? testCards.every((c) => c.testStatus === 'mastered') ||
        (currentIndex >= testCards.length - 1 && currentCard?.testStatus !== 'untested')
      : progress.state === 'completed';

  if (isRoundComplete) {
    const percent = Math.round((progress.masteredCount / progress.totalCount) * 100) || 0;
    const masteredCards = set.cards.filter((c) => c.testStatus === 'mastered');
    const unmasteredCards = set.cards.filter((c) => c.testStatus === 'learning');

    return (
      <div className="study-mode-container">
        <div className="test-results-card">
          {/* Header Score Banner */}
          <div className="results-header-box">
            <div className="results-score-circle">
              <span className="score-percent">{percent}%</span>
              <span className="score-subtext">Đã thuộc</span>
            </div>

            <div className="results-text-block">
              <h2 className="results-title">
                {percent === 100
                  ? 'Xuất sắc! Bạn đã thuộc toàn bộ từ vựng!'
                  : percent >= 70
                  ? 'Làm rất tốt! Bạn sắp làm chủ toàn bộ học phần rồi!'
                  : 'Đã hoàn thành lượt kiểm tra! Cùng ôn lại các từ chưa thuộc nhé.'}
              </h2>
              <p className="results-subtitle">
                Kết quả kiểm tra:{' '}
                <strong className="text-success">{progress.masteredCount} từ đã thuộc</strong> •{' '}
                <strong className="text-danger">{progress.unmasteredCount} từ cần ôn lại</strong>
              </p>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="results-actions-bar">
            {unmasteredCards.length > 0 && (
              <button
                type="button"
                className="btn btn-primary btn-lg"
                onClick={handleStartRetryUnmastered}
                title="Bắt đầu ôn và kiểm tra lại ngay danh sách các từ chưa thuộc"
              >
                <Sparkles size={18} />
                <span>Tiếp tục học các từ chưa thuộc ({unmasteredCards.length} từ)</span>
              </button>
            )}

            <button
              type="button"
              className="btn btn-secondary btn-lg"
              onClick={handleResetEntireTest}
              title="Reset toàn bộ tiến độ và kiểm tra lại 100% từ đầu"
            >
              <RotateCw size={18} />
              <span>Học lại toàn bộ ({progress.totalCount} từ)</span>
            </button>

            {onBackToFlashcards && (
              <button
                type="button"
                className="btn btn-ghost btn-lg"
                onClick={onBackToFlashcards}
                title="Quay lại thẻ ghi nhớ"
              >
                <Layers size={18} />
                <span>Quay lại Thẻ ghi nhớ</span>
              </button>
            )}
          </div>

          {/* Unmastered Words Section (Highlighted for immediate study) */}
          {unmasteredCards.length > 0 && (
            <div className="results-list-section unmastered-section">
              <div className="section-header-row">
                <div className="section-badge badge-unmastered">
                  <X size={16} />
                  <span>Từ cần ôn lại ({unmasteredCards.length})</span>
                </div>
                <span className="section-hint">Bấm vào loa để nghe lại phát âm Azure TTS</span>
              </div>

              <div className="test-term-grid">
                {unmasteredCards.map((card) => {
                  const p = parseCardTerm(card.term);
                  return (
                    <div key={card.id} className="test-term-card term-unmastered">
                      <div className="term-left-info">
                        <div className="term-headword-row">
                          <span className="term-word">{p.cleanWord || card.term}</span>
                          {p.pos && (
                            <span className="pos-pill-badge" title={p.pos.full}>
                              <span className="pos-tag">({p.pos.tag})</span>
                              <span className="pos-label-vi">{p.pos.label}</span>
                            </span>
                          )}
                          {card.ipa ? (
                            <span className="term-ipa">{card.ipa}</span>
                          ) : (
                            <button
                              type="button"
                              className="btn-create-ipa-small"
                              onClick={(e) => handleCreateIpa(card, e)}
                              disabled={loadingIpaId === card.id}
                              title="Tạo phiên âm IPA cho từ này"
                            >
                              <Sparkles size={12} />
                              <span>{loadingIpaId === card.id ? 'Đang tạo...' : 'Tạo IPA'}</span>
                            </button>
                          )}
                        </div>
                        <div className="term-def-row">{card.definition}</div>
                        {card.example && (
                          <div className="term-example-preview" style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--text-secondary)' }}>
                            <span>"{card.example}"</span>
                            <button
                              type="button"
                              className="btn btn-icon btn-ghost"
                              style={{ padding: 2, flexShrink: 0 }}
                              onClick={() => handleSpeak(card.example)}
                              title="Nghe đọc câu ví dụ"
                            >
                              <Volume2 size={14} />
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="term-right-action">
                        <button
                          type="button"
                          className="btn btn-icon btn-audio"
                          onClick={() => handleSpeak(p.cleanWord || card.term)}
                          title="Nghe phát âm chuẩn Azure TTS"
                        >
                          <Volume2 size={18} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Mastered Words Section */}
          {masteredCards.length > 0 && (
            <div className="results-list-section mastered-section">
              <div className="section-header-row">
                <div className="section-badge badge-mastered">
                  <Check size={16} />
                  <span>Từ đã thuộc ({masteredCards.length})</span>
                </div>
              </div>

              <div className="test-term-grid">
                {masteredCards.map((card) => {
                  const p = parseCardTerm(card.term);
                  return (
                    <div key={card.id} className="test-term-card term-mastered">
                      <div className="term-left-info">
                        <div className="term-headword-row">
                          <span className="term-word">{p.cleanWord || card.term}</span>
                          {p.pos && (
                            <span className="pos-pill-badge">
                              <span className="pos-tag">({p.pos.tag})</span>
                            </span>
                          )}
                        </div>
                        <div className="term-def-row">{card.definition}</div>
                      </div>

                      <div className="term-right-action">
                        <button
                          type="button"
                          className="btn btn-icon btn-ghost"
                          onClick={() => handleSpeak(p.cleanWord || card.term)}
                          title="Nghe phát âm"
                        >
                          <Volume2 size={16} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  const testProgressPercent = Math.round(((currentIndex + 1) / testCards.length) * 100);

  return (
    <div className="study-mode-container">
      {/* Test Mode Progress Header */}
      <div className="learn-progress-header">
        <div className="progress-info-row">
          <span className="learn-counter-text">
            {isRetryOnly ? 'Ôn từ chưa thuộc: ' : 'Kiểm tra: '}
            Từ <strong>{currentIndex + 1}</strong> / {testCards.length}
          </span>
          <span className="learn-percent-text">{testProgressPercent}%</span>
        </div>
        <div className="progress-bar-track">
          <div
            className="progress-bar-fill test-progress-fill"
            style={{ width: `${testProgressPercent}%` }}
          />
        </div>
      </div>

      {/* 3D Perspective Card Box */}
      <div className="card-perspective-box" onClick={() => setIsFlipped((prev) => !prev)}>
        <div className={`flashcard-inner ${isFlipped ? 'is-flipped' : ''}`}>
          {/* FACE 1: FRONT */}
          <div className="card-face card-front">
            <div className="card-header-bar">
              <span
                className="card-badge"
                style={isDefinitionFirst ? { background: 'rgba(245, 158, 11, 0.15)', color: '#fbbf24', borderColor: 'rgba(245, 158, 11, 0.3)' } : {}}
              >
                {isDefinitionFirst ? 'Định nghĩa cần kiểm tra' : 'Thuật ngữ cần kiểm tra'}
              </span>

              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <button
                  type="button"
                  className={`btn btn-icon btn-audio ${isPlayingAudio ? 'playing' : ''}`}
                  onClick={(e) => handleSpeak(parsedFront?.cleanWord || currentCard.term, e)}
                  title="Phát âm từ vựng tiếng Anh (Phím S)"
                >
                  <Volume2 size={22} />
                </button>
              </div>
            </div>

            <div className="card-center-content">
              {isDefinitionFirst ? (
                /* Vietnamese Definition Front */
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
                  <div style={{ marginTop: 16, fontSize: 13, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'center' }}>
                    <span>💡 Hãy nhớ lại từ vựng tiếng Anh tương ứng trước khi lật xem đáp án!</span>
                  </div>
                </div>
              ) : (
                /* English Term Front */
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
                      <span>{loadingIpaId === currentCard.id ? 'Đang tạo IPA...' : '✨ Tạo phiên âm IPA'}</span>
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
                        title="Nghe đọc cả câu ví dụ (Phím E)"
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
              <span>{isDefinitionFirst ? 'Bấm vào thẻ hoặc Space để xem đáp án tiếng Anh' : 'Bấm vào thẻ hoặc Space để xem nghĩa trước khi đánh giá'}</span>
            </div>
          </div>

          {/* FACE 2: BACK */}
          <div className="card-face card-back">
            <div className="card-header-bar">
              <span className="card-badge">
                {isDefinitionFirst ? 'Thuật ngữ & Đáp án tiếng Anh' : 'Định nghĩa & Đáp án'}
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
                /* English Term Back */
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
                      <span>{loadingIpaId === currentCard.id ? 'Đang tạo IPA...' : '✨ Tạo phiên âm IPA'}</span>
                    </button>
                  )}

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
                /* Vietnamese Definition Back */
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
              <RotateCw size={14} />
              <span>{isDefinitionFirst ? 'Bấm Space để lật lại mặt định nghĩa' : 'Bấm Space để lật lại mặt trước'}</span>
            </div>
          </div>
        </div>
      </div>

      {/* 2 Big Action Buttons for Evaluation */}
      <div className="test-evaluation-controls">
        <button
          type="button"
          className="btn-eval btn-eval-unmastered"
          onClick={() => handleMarkCard('learning')}
          title="Đánh dấu chưa thuộc (Phím 1 hoặc Mũi tên trái ←)"
        >
          <div className="eval-btn-icon">
            <X size={26} strokeWidth={3} />
          </div>
          <div className="eval-btn-text">
            <span className="eval-btn-label">Chưa thuộc</span>
            <span className="eval-btn-key"><span className="kbd">1</span> hoặc <span className="kbd">←</span></span>
          </div>
        </button>

        <button
          type="button"
          className="btn-eval btn-eval-mastered"
          onClick={() => handleMarkCard('mastered')}
          title="Đánh dấu đã thuộc (Phím 2 hoặc Mũi tên phải →)"
        >
          <div className="eval-btn-icon">
            <Check size={26} strokeWidth={3} />
          </div>
          <div className="eval-btn-text">
            <span className="eval-btn-label">Đã thuộc</span>
            <span className="eval-btn-key"><span className="kbd">2</span> hoặc <span className="kbd">→</span></span>
          </div>
        </button>
      </div>

      {/* Shortcuts Hint Bar */}
      <div className="keyboard-hints-bar">
        <span className="hint-item"><span className="kbd">Space</span> Lật xem nghĩa</span>
        <span className="hint-item"><span className="kbd">1</span> / <span className="kbd">←</span> Chưa thuộc</span>
        <span className="hint-item"><span className="kbd">2</span> / <span className="kbd">→</span> Đã thuộc</span>
        <span className="hint-item"><span className="kbd">S</span> Phát âm từ</span>
        <span className="hint-item"><span className="kbd">E</span> Phát âm câu ví dụ</span>
      </div>
    </div>
  );
}
