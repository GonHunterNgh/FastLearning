import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import confetti from 'canvas-confetti';
import {
  Volume2,
  Headphones,
  Sparkles,
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
  RotateCw,
  Lightbulb,
  CornerDownLeft,
  HelpCircle,
  Eye,
} from 'lucide-react';
import { parseCardTerm, resolvePos } from '../services/termParser';
import { playAudio } from '../services/api';
import { audioPrefetchManager } from '../services/audioPrefetchManager';
import { toast } from '../services/toast';
import {
  getTargetSpellingWord,
  checkSpelling,
  diffSpelling,
  getHintMask,
  maskTargetWordInSentence,
  shouldRecordAttempt,
} from '../services/spellingEngine';

export default function SpellingMode({
  set,
  sets = [],
  recentLearnedCards = [],
  onSelectSet,
  onBackToLearn,
}) {
  const [selectedDeckSource, setSelectedDeckSource] = useState('current');

  // Compute effective deck based on user choice
  const effectiveDeck = useMemo(() => {
    if (selectedDeckSource === 'recent' && recentLearnedCards.length >= 1) {
      return {
        id: 'recent',
        title: 'Các từ vừa học gần nhất',
        cards: recentLearnedCards,
      };
    }
    if (selectedDeckSource !== 'current' && selectedDeckSource !== 'recent') {
      const target = sets.find((s) => s.id === selectedDeckSource);
      if (target && Array.isArray(target.cards)) {
        return target;
      }
    }
    return set || { id: 'default', title: 'Học phần', cards: [] };
  }, [selectedDeckSource, recentLearnedCards, sets, set]);

  const effectiveCards = effectiveDeck?.cards || [];

  // Session cards queue
  const [queue, setQueue] = useState(() => [...effectiveCards]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [userInput, setUserInput] = useState('');
  const [hintLevel, setHintLevel] = useState(0);

  // Evaluation states: 'answering' | 'correct' | 'wrong' | 'retry_wrong'
  const [evalState, setEvalState] = useState('answering');
  const [diffTokens, setDiffTokens] = useState([]);
  const [showAnswer, setShowAnswer] = useState(false);

  // Audio playing indicator
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);

  // Statistics
  const [initialTotal, setInitialTotal] = useState(() => effectiveCards.length);
  const [firstTryCorrectCount, setFirstTryCorrectCount] = useState(0);
  const [attemptedFirstTimeSet, setAttemptedFirstTimeSet] = useState(new Set());
  const [isFinished, setIsFinished] = useState(false);

  // Sync queue when deck identity changes (string key — không reset theo object identity)
  const deckKey = `${effectiveDeck?.id || 'none'}-${effectiveCards.length}-${selectedDeckSource}`;
  const prevDeckKeyRef = useRef('');
  useEffect(() => {
    if (prevDeckKeyRef.current === deckKey) return;
    prevDeckKeyRef.current = deckKey;
    setQueue([...effectiveCards]);
    setInitialTotal(effectiveCards.length);
    setCurrentIndex(0);
    setUserInput('');
    setHintLevel(0);
    setEvalState('answering');
    setDiffTokens([]);
    setShowAnswer(false);
    setFirstTryCorrectCount(0);
    setAttemptedFirstTimeSet(new Set());
    setIsFinished(false);
    evalStateRef.current = 'answering';
    advancedForRef.current = null;
  }, [deckKey]);

  // Prefetch: nạp deck Chính tả vào manager (chỉ nạp headwords để tránh tốn 70% CPU cho ví dụ không dùng đến)
  useEffect(() => {
    audioPrefetchManager.setCards(effectiveCards, { headwordsOnly: true });
  }, [deckKey]);

  // Prefetch: trượt cửa sổ theo tiến trình gõ (index của queue = index của deck)
  useEffect(() => {
    audioPrefetchManager.onCardChange(currentIndex);
  }, [currentIndex]);

  const inputRef = useRef(null);
  const advanceTimerRef = useRef(null);
  const evalStateRef = useRef('answering');
  const advancedForRef = useRef(null);

  useEffect(() => {
    return () => {
      if (advanceTimerRef.current) {
        clearTimeout(advanceTimerRef.current);
      }
    };
  }, []);

  const currentCard = queue[currentIndex] || null;
  const parsed = currentCard ? parseCardTerm(currentCard.term) : null;
  const targetWord = useMemo(() => {
    if (!currentCard) return '';
    return getTargetSpellingWord(currentCard.term);
  }, [currentCard]);

  // Audio pronunciation handler
  const handleSpeak = useCallback(
    async (text) => {
      const wordToSpeak = text || targetWord;
      if (!wordToSpeak) return;
      // Không guard isPlayingAudio ở đây: closure stale sẽ bỏ qua autoplay âm thầm
      // (playAudio đã tự stop audio cũ nên không thể chồng tiếng).
      setIsPlayingAudio(true);
      try {
        await playAudio(wordToSpeak);
      } catch (err) {
        const msg = (typeof navigator !== 'undefined' && !navigator.onLine)
          ? 'Mất kết nối mạng. Vui lòng kiểm tra lại.'
          : (err?.status === 429 || err?.message?.includes('429'))
            ? 'Đã đạt giới hạn lượt phát âm. Thử lại sau.'
            : (err?.message?.includes('Kokoro') || err?.message?.includes('model'))
              ? 'Giọng đọc trên thiết bị chưa sẵn sàng.'
              : (err?.message || 'Máy chủ chưa sẵn sàng phát âm thanh.');
        toast(msg, { type: 'error', key: 'tts' });
      } finally {
        setIsPlayingAudio(false);
      }
    },
    [targetWord]
  );

  // Auto-play audio and focus input on new card
  useEffect(() => {
    if (currentCard && targetWord && !isFinished) {
      setUserInput('');
      setHintLevel(0);
      setEvalState('answering');
      evalStateRef.current = 'answering';
      setDiffTokens([]);
      setShowAnswer(false);

      handleSpeak(targetWord);

      setTimeout(() => {
        if (inputRef.current) inputRef.current.focus();
      }, 100);
    }
  }, [currentIndex, currentCard?.id, targetWord, isFinished, handleSpeak]);

  // Advance to next card (idempotent: 1 thẻ chỉ được advance 1 lần)
  const handleAdvance = useCallback(() => {
    if (advanceTimerRef.current) {
      clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }

    const currentId = currentCard?.id;
    const advanceKey = `${currentIndex}:${currentId}`;
    if (!currentId || advancedForRef.current === advanceKey) {
      return;
    }
    advancedForRef.current = advanceKey;

    if (currentIndex < queue.length - 1) {
      setCurrentIndex((prev) => prev + 1);
    } else {
      // Completed all words in queue
      try {
        confetti({
          particleCount: 80,
          spread: 80,
          ticks: 60,
          origin: { y: 0.6 },
        });
      } catch (e) {}
      setIsFinished(true);
    }
  }, [currentIndex, queue.length, currentCard?.id]);

  // Submit answer
  const handleSubmit = useCallback(
    (e) => {
      if (e) e.preventDefault();
      if (!currentCard || !targetWord) return;

      const currentEval = evalStateRef.current;

      // In 'wrong' state or 'correct' state, pressing Enter or clicking advances
      if (currentEval === 'wrong' || currentEval === 'correct') {
        handleAdvance();
        return;
      }

      // Guard rỗng (A1 Lớp 3) & shouldRecordAttempt: Enter hoặc bấm nút khi chưa gõ gì KHÔNG phải 1 lần trả lời!
      if (!userInput.trim() || !shouldRecordAttempt(currentEval, userInput)) {
        if (inputRef.current) inputRef.current.focus();
        return;
      }

      const isCorrect = checkSpelling(userInput, targetWord);

      // Track first-try stats
      const cardId = currentCard.id;
      if (!attemptedFirstTimeSet.has(cardId)) {
        setAttemptedFirstTimeSet((prev) => new Set(prev).add(cardId));
        if (isCorrect && hintLevel === 0) {
          setFirstTryCorrectCount((prev) => prev + 1);
        }
      }

      if (isCorrect) {
        setEvalState('correct');
        evalStateRef.current = 'correct';
        // Auto-advance after 1 second
        advanceTimerRef.current = setTimeout(() => {
          handleAdvance();
        }, 1000);
      } else {
        const diff = diffSpelling(userInput, targetWord);
        setDiffTokens(diff);
        setEvalState('wrong');
        evalStateRef.current = 'wrong';
        setShowAnswer(false);
        // Sai thì tự lộ chữ sai đầu tiên, khỏi cần bấm gợi ý
        const firstWrong = diff.findIndex((t) => t.status !== 'correct');
        if (firstWrong >= 0) setHintLevel(Math.min(targetWord.length, firstWrong + 1));

        // Re-queue this card for reinforcement — sai là bắt lặp lại tới khi
        // đúng 1 phát; còn đúng 1 mình nó thì thôi (khỏi loop vô tận).
        setQueue((prevQueue) => (prevQueue.length > 1 ? [...prevQueue, currentCard] : prevQueue));
      }
    },
    [currentCard, targetWord, userInput, hintLevel, attemptedFirstTimeSet, handleAdvance]
  );

  // Hint button: reveals next character
  const handleUseHint = useCallback(() => {
    if (!targetWord) return;
    setHintLevel((prev) => Math.min(targetWord.length - 1, prev + 1));
    if (inputRef.current) inputRef.current.focus();
  }, [targetWord]);

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e) => {
      // Space or S outside input triggers audio
      if (e.target.tagName !== 'INPUT') {
        if (e.key === ' ' || e.key === 's' || e.key === 'S') {
          e.preventDefault();
          handleSpeak(targetWord);
        }
      } else {
        // Inside input: Ctrl+Space plays audio
        if ((e.ctrlKey || e.metaKey) && e.code === 'Space') {
          e.preventDefault();
          handleSpeak(targetWord);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleSpeak, targetWord]);

  // Restart session
  const handleRestart = () => {
    if (!effectiveCards || effectiveCards.length === 0) return;
    if (advanceTimerRef.current) {
      clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
    evalStateRef.current = 'answering';
    advancedForRef.current = null;
    setQueue([...effectiveCards]);
    setCurrentIndex(0);
    setUserInput('');
    setHintLevel(0);
    setEvalState('answering');
    setDiffTokens([]);
    setFirstTryCorrectCount(0);
    setAttemptedFirstTimeSet(new Set());
    setIsFinished(false);
  };

  if (!effectiveCards || effectiveCards.length === 0) {
    return (
      <div className="study-mode-container">
        <div className="srs-complete-card">
          <AlertCircle size={48} color="#fa8c16" style={{ margin: '0 auto 16px' }} />
          <h2 className="resume-title">Chưa có từ vựng nào trong danh sách này</h2>

          <div className="lobby-deck-selector-box" style={{ maxWidth: 420, margin: '16px auto' }}>
            <label className="lobby-deck-label" htmlFor="spelling-empty-deck-select">
              <Sparkles size={15} color="#23c289" />
              <span>Chọn bộ từ khác để luyện chính tả:</span>
            </label>
            <select
              id="spelling-empty-deck-select"
              className="lobby-deck-select"
              value={selectedDeckSource}
              onChange={(e) => {
                const val = e.target.value;
                setSelectedDeckSource(val);
                if (val !== 'current' && val !== 'recent' && onSelectSet) {
                  onSelectSet(val);
                }
              }}
            >
              <option value="current">
                📁 Bộ hiện tại: {set?.title || 'Chưa chọn'} ({set?.cards?.length || 0} từ)
              </option>
              {recentLearnedCards.length >= 1 && (
                <option value="recent">
                  ⭐ Các từ vừa học gần nhất ({recentLearnedCards.length} từ)
                </option>
              )}
              {sets
                .filter((s) => s.id !== set?.id && Array.isArray(s.cards) && s.cards.length >= 1)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    📚 {s.title} ({s.cards.length} từ)
                  </option>
                ))}
            </select>
          </div>

          <div className="resume-actions" style={{ marginTop: 20 }}>
            <button type="button" className="btn btn-secondary" onClick={onBackToLearn}>
              <ArrowLeft size={16} />
              <span>Về Flashcard</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // VICTORY / COMPLETION SCREEN
  if (isFinished) {
    const accuracyPercent = Math.round((firstTryCorrectCount / Math.max(1, initialTotal)) * 100);

    return (
      <div className="study-mode-container">
        <div className="spelling-finish-card">
          <div className="resume-icon-badge" style={{ background: 'rgba(35, 194, 137, 0.15)', color: '#23c289' }}>
            <CheckCircle2 size={48} />
          </div>

          <h2 className="resume-title">Chúc mừng! Bạn đã hoàn thành bài chính tả</h2>
          <p className="resume-desc">
            Toàn bộ từ vựng trong <strong>{effectiveDeck?.title || set?.title}</strong> đã được kiểm tra và củng cố cách viết chính xác!
          </p>

          <div className="lobby-deck-selector-box" style={{ maxWidth: 460, margin: '16px auto' }}>
            <label className="lobby-deck-label" htmlFor="spelling-finish-deck-select">
              <Sparkles size={15} color="#23c289" />
              <span>Luyện tiếp với bộ từ khác:</span>
            </label>
            <select
              id="spelling-finish-deck-select"
              className="lobby-deck-select"
              value={selectedDeckSource}
              onChange={(e) => {
                const val = e.target.value;
                setSelectedDeckSource(val);
                if (val !== 'current' && val !== 'recent' && onSelectSet) {
                  onSelectSet(val);
                }
              }}
            >
              <option value="current">
                📁 Bộ hiện tại: {set?.title || 'Chưa chọn'} ({set?.cards?.length || 0} từ)
              </option>
              {recentLearnedCards.length >= 1 && (
                <option value="recent">
                  ⭐ Các từ vừa học gần nhất ({recentLearnedCards.length} từ)
                </option>
              )}
              {sets
                .filter((s) => s.id !== set?.id && Array.isArray(s.cards) && s.cards.length >= 1)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    📚 {s.title} ({s.cards.length} từ)
                  </option>
                ))}
            </select>
          </div>

          <div className="srs-stats-pills-row" style={{ margin: '24px 0' }}>
            <div className="srs-stat-pill">
              <span className="pill-label">Độ chính xác lần 1</span>
              <span className="pill-val text-success">{accuracyPercent}%</span>
            </div>
            <div className="srs-stat-pill">
              <span className="pill-label">Đúng ngay lần đầu</span>
              <span className="pill-val text-primary">{firstTryCorrectCount} / {initialTotal} từ</span>
            </div>
            <div className="srs-stat-pill">
              <span className="pill-label">Số từ đã luyện lại</span>
              <span className="pill-val text-warning">{queue.length - initialTotal} từ</span>
            </div>
          </div>

          <div className="resume-actions" style={{ marginTop: 24 }}>
            <button type="button" className="btn btn-secondary" onClick={onBackToLearn}>
              <ArrowLeft size={16} />
              <span>Về Flashcard</span>
            </button>
            <button type="button" className="btn btn-primary btn-lg" onClick={handleRestart}>
              <RotateCw size={18} />
              <span>Luyện lại chính tả</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const maskedSentence = maskTargetWordInSentence(
    parsed?.exampleText || currentCard?.example || '',
    targetWord
  );

  const hintMaskText = hintLevel > 0 ? getHintMask(targetWord, hintLevel) : '';

  return (
    <div className="study-mode-container">
      {/* Top Header Bar */}
      <div className="spelling-header-bar">
        <div className="srs-header-left">
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={onBackToLearn}
            title="Quay lại Flashcard"
          >
            <ArrowLeft size={18} />
          </button>
          <div>
            <div className="srs-mode-badge" style={{ color: 'var(--accent-green)' }}>
              <Headphones size={14} />
              <span>Luyện Viết Chính Tả (Dictation)</span>
            </div>
            <div className="srs-card-counter">
              Từ <strong>{currentIndex + 1}</strong> / {queue.length}
            </div>
          </div>
        </div>

        <div className="spelling-first-try-badge" title="Tỷ lệ gõ đúng ngay lần nghe đầu tiên">
          <Sparkles size={14} color="#ffcd1f" />
          <span>Đúng lần 1: <strong>{(firstTryCorrectCount ?? 0)} / {(initialTotal ?? 0)}</strong></span>
        </div>
      </div>

      {/* Deck Selector in active session */}
      <div className="spelling-deck-pill-row">
        <label className="spelling-deck-pill-label" htmlFor="spelling-active-deck-select">
          <Sparkles size={13} color="#23c289" />
          <span>Bộ từ:</span>
        </label>
        <select
          id="spelling-active-deck-select"
          className="spelling-deck-mini-select"
          value={selectedDeckSource}
          onChange={(e) => {
            const val = e.target.value;
            setSelectedDeckSource(val);
            if (val !== 'current' && val !== 'recent' && onSelectSet) {
              onSelectSet(val);
            }
          }}
        >
          <option value="current">
            📁 {set?.title || 'Bộ hiện tại'} ({set?.cards?.length || 0})
          </option>
          {recentLearnedCards.length >= 1 && (
            <option value="recent">
              ⭐ Các từ vừa học ({recentLearnedCards.length})
            </option>
          )}
          {sets
            .filter((s) => s.id !== set?.id && Array.isArray(s.cards) && s.cards.length >= 1)
            .map((s) => (
              <option key={s.id} value={s.id}>
                📚 {s.title} ({s.cards.length})
              </option>
            ))}
        </select>
      </div>

      {/* Progress Bar */}
      <div className="test-progress-bar-container" style={{ margin: '8px 0 20px 0' }}>
        <div
          className="test-progress-fill"
          style={{
            width: `${Math.min(100, Math.round(((currentIndex + 1) / queue.length) * 100))}%`,
            background: 'var(--accent-blue)',
          }}
        />
      </div>

      {/* Main Dictation Card Box */}
      <div className={`spelling-main-card ${evalState}`}>
        {/* Audio Speaker Center Hero */}
        <div className="spelling-audio-hero">
          <button
            type="button"
            className={`spelling-speaker-btn ${isPlayingAudio ? 'playing' : ''}`}
            onClick={() => handleSpeak(targetWord)}
            title="Bấm để nghe phát âm từ vựng (Phím Space hoặc S)"
          >
            <Volume2 size={36} />
          </button>
          <span className="spelling-audio-hint">Bấm vào loa hoặc phím Space để nghe lại</span>
        </div>

        {/* Vietnamese Definition & Context */}
        <div className="spelling-context-box">
          {currentCard?.imageUrl && (
            <div className="card-image-box" style={{ marginBottom: 12 }}>
              <img
                src={currentCard.imageUrl}
                alt=""
                className="card-image-media"
                onError={(e) => { e.target.style.display = 'none'; }}
              />
            </div>
          )}

          <div className="spelling-def-text">
            {currentCard?.definition}
          </div>

          {(parsed?.pos || resolvePos(currentCard?.pos)) && (
            <div style={{ marginTop: 6 }}>
              <span className="pos-pill-badge" title={(parsed?.pos || resolvePos(currentCard?.pos)).full}>
                <span className="pos-tag">({(parsed?.pos || resolvePos(currentCard?.pos)).tag})</span>
                <span className="pos-label-vi">{(parsed?.pos || resolvePos(currentCard?.pos)).label}</span>
              </span>
            </div>
          )}

          {maskedSentence && (
            <div className="spelling-example-masked">
              <span>"{maskedSentence}"</span>
            </div>
          )}

          {/* Hint preview if activated */}
          {hintLevel > 0 && (
            <div className="spelling-hint-display">
              <Lightbulb size={16} color="#ffcd1f" />
              <span>Gợi ý chữ cái: <strong className="hint-letters">{hintMaskText}</strong></span>
            </div>
          )}
        </div>

        {/* Typing Input Form */}
        <form onSubmit={handleSubmit} className="spelling-form">
          <div className="spelling-input-wrapper">
            <input
              ref={inputRef}
              type="text"
              className={`spelling-input ${evalState}`}
              placeholder="Gõ từ tiếng Anh bạn nghe được..."
              value={userInput}
              onChange={(e) => {
                setUserInput(e.target.value);
                // Đang gõ lại sau khi sai: ẩn ngay đáp án + gợi ý, khỏi nhìn chép.
                if (evalState === 'wrong') {
                  setDiffTokens([]);
                  setShowAnswer(false);
                  setHintLevel(0);
                  setEvalState('answering');
                  evalStateRef.current = 'answering';
                }
              }}
              disabled={evalState === 'correct'}
              autoComplete="off"
              autoCorrect="off"
              spellCheck="false"
            />
            <button
              type="submit"
              className="spelling-submit-btn"
              disabled={evalState !== 'answering'}
              title={evalState === 'answering' ? "Kiểm tra kết quả (Enter)" : "Đã kiểm tra"}
            >
              <CornerDownLeft size={18} />
            </button>
          </div>

          <div className="spelling-controls-row">
            <button
              type="button"
              className="btn-spelling-hint"
              onClick={handleUseHint}
              disabled={evalState !== 'answering'}
              title="Mở thêm 1 chữ cái gợi ý"
            >
              <Lightbulb size={14} />
              <span>Gợi ý chữ cái</span>
            </button>

            <span className="spelling-enter-hint">Nhấn <strong>Enter</strong> để kiểm tra</span>
          </div>
        </form>

        {/* FEEDBACK STATE: CORRECT */}
        {evalState === 'correct' && (
          <div className="spelling-feedback-banner correct" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <CheckCircle2 size={22} color="#23c289" />
              <div>
                <div className="feedback-title">Chính xác xuất sắc! 🎉</div>
                <div className="feedback-details">
                  <strong>{targetWord}</strong>
                  {currentCard?.ipa && <span className="feedback-ipa">{currentCard.ipa}</span>}
                </div>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm btn-advance-spelling"
              onClick={handleAdvance}
              title="Tiếp tục sang từ tiếp theo (Enter)"
            >
              <span>Từ tiếp theo →</span>
            </button>
          </div>
        )}

        {/* FEEDBACK STATE: WRONG (Diff Highlight) */}
        {evalState === 'wrong' && (
          <div className="spelling-feedback-banner wrong">
            <div className="feedback-header-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <AlertCircle size={22} color="#ff4d4f" />
                <span className="feedback-title">Chưa chính xác — Xem chi tiết lỗi:</span>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={handleAdvance}
                title="Tiếp tục sang câu tiếp theo"
              >
                <span>Tiếp tục (Enter)</span>
              </button>
            </div>

            {/* Visual Character Diff Highlight */}
            <div className="spelling-diff-tokens-row">
              <span className="diff-label">Bạn đã gõ:</span>
              <div className="diff-tokens-container">
                {diffTokens.map((token, idx) => (
                  <span
                    key={idx}
                    className={`diff-char-badge ${token.status}`}
                    title={
                      token.status === 'correct'
                        ? 'Ký tự đúng'
                        : token.status === 'wrong'
                        ? `Sai ký tự! Đúng phải là '${token.expected}'`
                        : token.status === 'missing'
                        ? `Thiếu ký tự '${token.expected}'`
                        : 'Thừa ký tự'
                    }
                  >
                    {token.status === 'missing' ? `[${token.expected}]` : token.char}
                  </span>
                ))}
              </div>
            </div>

            {/* Expected Answer: giấu sau box, bấm mới lộ */}
            {!showAnswer ? (
              <button
                type="button"
                className="spelling-reveal-box"
                onClick={() => setShowAnswer(true)}
                title="Xem đáp án đúng"
              >
                <Eye size={16} />
                <span>Xem đáp án</span>
              </button>
            ) : (
            <div className="spelling-expected-box">
              <span>Đáp án đúng:</span>
              <strong className="expected-word">{targetWord}</strong>
              {currentCard?.ipa && <span className="feedback-ipa">{currentCard.ipa}</span>}
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                onClick={() => handleSpeak(targetWord)}
                style={{ padding: 4 }}
                title="Nghe lại đáp án chuẩn"
              >
                <Volume2 size={16} />
              </button>
            </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
