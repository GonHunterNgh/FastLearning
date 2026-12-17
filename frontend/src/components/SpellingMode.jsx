import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Volume2,
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
  RotateCw,
  Lightbulb,
  CornerDownLeft,
  HelpCircle,
  Eye,
} from 'lucide-react';
import { parseCardTerm, parseDefinitionContent, resolvePos, sanitizeDisplayIpa } from '../services/termParser';
import { resolveCardMeanings } from '../services/cardMeaningResolver';
import { playAudio, stopAudio, fetchBatchPhonetics } from '../services/api';
import { getWeakCards } from '../services/srsEngine';
import { getSpellingProgress, saveSpellingProgress, clearSpellingProgress } from '../services/storage';
import { recordStudyActivity } from '../services/streakService';
import { recordDailyActivity } from '../services/analyticsEngine';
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
import LobbyDeckSelector from './LobbyDeckSelector';

export default function SpellingMode({
  set,
  sets = [],
  recentLearnedCards = [],
  onSelectSet,
  onBackToLearn,
}) {
  const [selectedDeckSource, setSelectedDeckSource] = useState('current');

  const weakDeckCards = useMemo(() => {
    const sourceSets = Array.isArray(sets) && sets.length > 0 ? sets : (set ? [set] : []);
    return getWeakCards(sourceSets);
  }, [sets, set]);

  // Compute effective deck based on user choice
  const effectiveDeck = useMemo(() => {
    if (selectedDeckSource === 'weak' && weakDeckCards.length >= 1) {
      return {
        id: 'weak',
        title: 'Từ hay quên',
        cards: weakDeckCards,
      };
    }
    if (selectedDeckSource === 'recent' && recentLearnedCards.length >= 1) {
      return {
        id: 'recent',
        title: 'Các từ vừa học gần nhất',
        cards: recentLearnedCards,
      };
    }
    if (selectedDeckSource !== 'current' && selectedDeckSource !== 'recent' && selectedDeckSource !== 'weak') {
      const target = sets.find((s) => s.id === selectedDeckSource);
      if (target && Array.isArray(target.cards)) {
        return target;
      }
    }
    return set || { id: 'default', title: 'Học phần', cards: [] };
  }, [selectedDeckSource, weakDeckCards, recentLearnedCards, sets, set]);

  const effectiveCards = effectiveDeck?.cards || [];

  // Helper to compute initial restored state synchronously on mount (zero race condition)
  const initialSpellingSnapshot = useMemo(() => {
    const saved = effectiveDeck?.id ? getSpellingProgress(effectiveDeck.id) : null;
    const cardMap = new Map(effectiveCards.map((c) => [String(c.id), c]));
    if (saved && Array.isArray(saved.queueCardIds) && saved.queueCardIds.length > 0) {
      const mapped = saved.queueCardIds.map((id) => cardMap.get(String(id))).filter(Boolean);
      if (mapped.length > 0 && saved.currentIndex >= 0 && saved.currentIndex < mapped.length) {
        return {
          queue: mapped,
          currentIndex: saved.currentIndex,
          initialTotal: saved.initialTotal || effectiveCards.length,
          firstTryCorrectCount: saved.firstTryCorrectCount || 0,
          attemptedFirstTimeSet: new Set(saved.attemptedFirstTimeIds || []),
          isRestored: true,
        };
      }
    }
    return {
      queue: [...effectiveCards],
      currentIndex: 0,
      initialTotal: effectiveCards.length,
      firstTryCorrectCount: 0,
      attemptedFirstTimeSet: new Set(),
      isRestored: false,
    };
  }, [effectiveDeck?.id, effectiveCards]);

  // Session cards queue (initialized directly from restored snapshot synchronously)
  const [queue, setQueue] = useState(() => initialSpellingSnapshot.queue);
  const [currentIndex, setCurrentIndex] = useState(() => initialSpellingSnapshot.currentIndex);
  const [userInput, setUserInput] = useState('');
  const [hintLevel, setHintLevel] = useState(0);

  // Evaluation states: 'answering' | 'correct' | 'wrong' | 'retry_wrong'
  const [evalState, setEvalState] = useState('answering');
  const [diffTokens, setDiffTokens] = useState([]);
  const [showAnswer, setShowAnswer] = useState(false);

  // Audio playing indicator & fetched IPA cache
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [fetchedIpaMap, setFetchedIpaMap] = useState({});

  // Statistics
  const [initialTotal, setInitialTotal] = useState(() => initialSpellingSnapshot.initialTotal);
  const [firstTryCorrectCount, setFirstTryCorrectCount] = useState(() => initialSpellingSnapshot.firstTryCorrectCount);
  const [attemptedFirstTimeSet, setAttemptedFirstTimeSet] = useState(() => initialSpellingSnapshot.attemptedFirstTimeSet);
  const [isFinished, setIsFinished] = useState(false);

  // Sync queue when deck identity changes (string key — không reset theo object identity)
  const inputRef = useRef(null);
  const advanceTimerRef = useRef(null);
  const focusTimerRef = useRef(null);
  const requeuedSlotRef = useRef(null);
  const evalStateRef = useRef('answering');
  const advancedForRef = useRef(null);
  const hasMountedRef = useRef(false);

  useEffect(() => {
    hasMountedRef.current = true;
  }, []);

  const deckKey = `${effectiveDeck?.id || 'none'}-${effectiveCards.length}-${selectedDeckSource}`;
  const [queueDeckKey, setQueueDeckKey] = useState(deckKey);
  const prevDeckKeyRef = useRef(deckKey);
  useEffect(() => {
    if (prevDeckKeyRef.current === deckKey) return;
    prevDeckKeyRef.current = deckKey;

    const saved = effectiveDeck?.id ? getSpellingProgress(effectiveDeck.id) : null;
    const cardMap = new Map(effectiveCards.map((c) => [String(c.id), c]));
    let restoredQueue = null;
    if (saved && Array.isArray(saved.queueCardIds) && saved.queueCardIds.length > 0) {
      const mapped = saved.queueCardIds.map((id) => cardMap.get(String(id))).filter(Boolean);
      if (mapped.length > 0 && saved.currentIndex >= 0 && saved.currentIndex < mapped.length) {
        restoredQueue = mapped;
      } else if (effectiveDeck?.id) {
        clearSpellingProgress(effectiveDeck.id);
      }
    }

    if (restoredQueue) {
      setQueue(restoredQueue);
      setQueueDeckKey(deckKey);
      setInitialTotal(saved.initialTotal || effectiveCards.length);
      setCurrentIndex(saved.currentIndex);
      setFirstTryCorrectCount(saved.firstTryCorrectCount || 0);
      setAttemptedFirstTimeSet(new Set(saved.attemptedFirstTimeIds || []));
    } else {
      setQueue([...effectiveCards]);
      setQueueDeckKey(deckKey);
      setInitialTotal(effectiveCards.length);
      setCurrentIndex(0);
      setFirstTryCorrectCount(0);
      setAttemptedFirstTimeSet(new Set());
    }

    setUserInput('');
    setHintLevel(0);
    setEvalState('answering');
    setDiffTokens([]);
    setShowAnswer(false);
    setIsFinished(false);
    evalStateRef.current = 'answering';
    advancedForRef.current = null;
    requeuedSlotRef.current = null;
  }, [deckKey, effectiveDeck?.id, effectiveCards]);

  // Persist spelling session progress whenever queue/index/stats change (guarded by hasMountedRef against mount race)
  useEffect(() => {
    if (!hasMountedRef.current) return;
    if (!effectiveDeck?.id || isFinished || queue.length === 0) return;
    if (currentIndex === 0 && attemptedFirstTimeSet.size === 0 && queue.length === effectiveCards.length) {
      return;
    }
    saveSpellingProgress(effectiveDeck.id, {
      queueCardIds: queue.map((c) => c?.id).filter(Boolean),
      currentIndex,
      initialTotal,
      firstTryCorrectCount,
      attemptedFirstTimeIds: Array.from(attemptedFirstTimeSet),
    });
  }, [effectiveDeck?.id, queue, currentIndex, initialTotal, firstTryCorrectCount, attemptedFirstTimeSet, isFinished, effectiveCards.length]);

  // Prefetch: nạp deck Chính tả vào manager (chỉ nạp headwords để tránh tốn 70% CPU cho ví dụ không dùng đến)
  const syncedPrefetchDeckRef = useRef(null);
  const lastPrefetchWindowSigRef = useRef('');
  useEffect(() => {
    if (queueDeckKey !== deckKey) return;
    const targetCards = queue.length > 0 ? queue : effectiveCards;
    if (syncedPrefetchDeckRef.current !== deckKey) {
      syncedPrefetchDeckRef.current = deckKey;
      lastPrefetchWindowSigRef.current = `${deckKey}:${currentIndex}:${queue.map((c) => c?.id).join(',')}`;
      audioPrefetchManager.setCards(targetCards, { headwordsOnly: true });
    }
  }, [deckKey, queueDeckKey, queue, effectiveCards, currentIndex]);

  // Prefetch: trượt cửa sổ theo tiến trình gõ và cập nhật khi queue đổi (re-insert từ sai)
  useEffect(() => {
    if (queueDeckKey !== deckKey || syncedPrefetchDeckRef.current !== deckKey) return;
    const windowSig = `${deckKey}:${currentIndex}:${queue.map((c) => c?.id).join(',')}`;
    if (lastPrefetchWindowSigRef.current === windowSig) return;
    lastPrefetchWindowSigRef.current = windowSig;
    const upcoming = queue.slice(currentIndex);
    audioPrefetchManager.onCardChange(currentIndex, upcoming.length > 0 ? upcoming : null);
  }, [deckKey, queueDeckKey, currentIndex, queue]);

  useEffect(() => {
    return () => {
      if (advanceTimerRef.current) {
        clearTimeout(advanceTimerRef.current);
        advanceTimerRef.current = null;
      }
      if (focusTimerRef.current) {
        clearTimeout(focusTimerRef.current);
        focusTimerRef.current = null;
      }
      stopAudio();
    };
  }, []);

  const currentCard = queue[currentIndex] || null;
  const parsed = currentCard ? parseCardTerm(currentCard.term) : null;
  const parsedDef = useMemo(
    () => (currentCard ? parseDefinitionContent(currentCard.definition, currentCard.term) : null),
    [currentCard?.definition, currentCard?.term]
  );
  const targetWord = useMemo(() => {
    if (!currentCard) return '';
    return getTargetSpellingWord(currentCard.term);
  }, [currentCard]);

  const displayIpa = useMemo(() => {
    if (!currentCard) return '';
    const rawIpa =
      fetchedIpaMap[currentCard.id] ||
      currentCard.ipa ||
      parsed?.inlineIpa ||
      parsedDef?.ipa ||
      '';
    return sanitizeDisplayIpa(rawIpa, targetWord);
  }, [currentCard, fetchedIpaMap, parsed?.inlineIpa, parsedDef?.ipa, targetWord]);

  // On-demand IPA fetch if card has no valid IPA yet (race-safe per cardId, <= 3 words)
  useEffect(() => {
    if (!currentCard?.id || !targetWord || displayIpa) return;
    const wordCount = targetWord.trim().split(/\s+/).filter(Boolean).length;
    if (wordCount === 0 || wordCount > 3) return;
    let cancelled = false;
    const cardId = currentCard.id;
    fetchBatchPhonetics([targetWord])
      .then((res) => {
        if (cancelled || !res) return;
        const cleanIpa = sanitizeDisplayIpa(res[targetWord] || '', targetWord);
        if (cleanIpa) {
          setFetchedIpaMap((prev) => (prev[cardId] === cleanIpa ? prev : { ...prev, [cardId]: cleanIpa }));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [currentCard?.id, targetWord, displayIpa]);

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
      requeuedSlotRef.current = null;

      handleSpeak(targetWord);

      if (focusTimerRef.current) {
        clearTimeout(focusTimerRef.current);
      }
      focusTimerRef.current = setTimeout(() => {
        focusTimerRef.current = null;
        if (inputRef.current) inputRef.current.focus();
      }, 100);
    }
    return () => {
      if (focusTimerRef.current) {
        clearTimeout(focusTimerRef.current);
        focusTimerRef.current = null;
      }
    };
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
      // Completed all words in queue -> clear saved progress
      if (effectiveDeck?.id) {
        clearSpellingProgress(effectiveDeck.id);
      }
      import('canvas-confetti')
        .then(({ default: confetti }) => {
          confetti({
            particleCount: 80,
            spread: 80,
            ticks: 60,
            origin: { y: 0.6 },
          });
        })
        .catch(() => {});
      setIsFinished(true);
    }
  }, [currentIndex, queue.length, currentCard?.id, effectiveDeck?.id]);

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

      // Track first-try stats & record study activity strictly once per card (BN5)
      const cardId = currentCard.id;
      if (!attemptedFirstTimeSet.has(cardId)) {
        setAttemptedFirstTimeSet((prev) => new Set(prev).add(cardId));
        if (isCorrect && hintLevel === 0) {
          setFirstTryCorrectCount((prev) => prev + 1);
        }
        try {
          recordStudyActivity(1);
          recordDailyActivity(1, { correct: isCorrect });
        } catch {}
      }

      if (isCorrect) {
        setEvalState('correct');
        evalStateRef.current = 'correct';
        // Pause on correct banner so learner can review word + IPA and press Enter / click "Từ tiếp theo →"
      } else {
        const diff = diffSpelling(userInput, targetWord);
        setDiffTokens(diff);
        setEvalState('wrong');
        evalStateRef.current = 'wrong';
        setShowAnswer(false);

        // Re-queue this card for reinforcement at most ONCE per (currentIndex, cardId) slot
        // so retyping after a wrong answer never appends duplicate copies.
        const slotKey = `${currentIndex}:${currentCard.id}`;
        if (requeuedSlotRef.current !== slotKey) {
          requeuedSlotRef.current = slotKey;
          setQueue((prevQueue) => (prevQueue.length > 1 ? [...prevQueue, currentCard] : prevQueue));
        }
      }
    },
    [currentCard, currentIndex, targetWord, userInput, hintLevel, attemptedFirstTimeSet, handleAdvance]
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
      if (e.isComposing || e.keyCode === 229) return;
      if (typeof document !== 'undefined' && document.querySelector('.modal-overlay, [role="dialog"]')) {
        return;
      }

      const tag = e.target?.tagName;
      if (e.key === 'Enter' && (evalStateRef.current === 'correct' || evalStateRef.current === 'wrong')) {
        if (tag === 'BUTTON' || tag === 'A' || tag === 'SELECT' || tag === 'TEXTAREA' || e.target?.isContentEditable) {
          return;
        }
        e.preventDefault();
        handleAdvance();
        return;
      }

      // Space or S outside input triggers audio
      if (tag !== 'INPUT') {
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
  }, [handleSpeak, targetWord, handleAdvance]);

  // Restart session
  const handleRestart = () => {
    if (!effectiveCards || effectiveCards.length === 0) return;
    if (advanceTimerRef.current) {
      clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
    if (effectiveDeck?.id) {
      clearSpellingProgress(effectiveDeck.id);
    }
    evalStateRef.current = 'answering';
    advancedForRef.current = null;
    requeuedSlotRef.current = null;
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
  };

  if (!effectiveCards || effectiveCards.length === 0) {
    return (
      <div className="study-mode-container">
        <div className="srs-complete-card">
          <AlertCircle size={48} color="#fa8c16" style={{ margin: '0 auto 16px' }} />
          <h2 className="resume-title">Chưa có từ vựng nào trong danh sách này</h2>

          <LobbyDeckSelector
            id="spelling-empty-deck-select"
            label="Chọn bộ từ khác để luyện chính tả:"
            selectedDeckSource={selectedDeckSource}
            setSelectedDeckSource={setSelectedDeckSource}
            set={set}
            sets={sets}
            recentLearnedCards={recentLearnedCards}
            minCards={1}
            onSelectSet={onSelectSet}
            style={{ maxWidth: 420, margin: '16px auto' }}
          />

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
      <div className="spelling-header-bar" style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-start', marginBottom: 12 }}>
        <div className="srs-card-counter" style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)' }}>
          Từ <strong>{currentIndex + 1}</strong> / {queue.length}
        </div>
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
            title="Bấm để nghe phát âm từ vựng"
          >
            <Volume2 size={36} />
          </button>
          <span className="spelling-audio-hint">Chạm vào loa để nghe lại</span>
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
            {resolveCardMeanings(currentCard).mainMeaning || parsedDef?.cleanDef || currentCard?.definition}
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
              placeholder="Gõ từ bạn nghe được..."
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

            <span className="spelling-enter-hint">
              {evalState === 'answering' ? (
                <>Nhấn <strong>Enter</strong> để kiểm tra</>
              ) : (
                <>Nhấn <strong>Enter</strong> để sang từ tiếp theo</>
              )}
            </span>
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
                  {displayIpa && <span className="feedback-ipa">{displayIpa}</span>}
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

            {/* Visual Character Diff Highlight (Positional feedback without spoiling expected letters) */}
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
                        ? 'Sai ký tự'
                        : token.status === 'missing'
                        ? 'Thiếu ký tự'
                        : 'Thừa ký tự'
                    }
                  >
                    {token.status === 'missing'
                      ? token.expected === ' ' || token.expected === '-'
                        ? token.expected
                        : '_'
                      : token.char}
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
              {displayIpa && <span className="feedback-ipa">{displayIpa}</span>}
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
