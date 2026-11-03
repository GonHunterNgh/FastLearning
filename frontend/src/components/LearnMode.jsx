import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import confetti from 'canvas-confetti';
import {
  Volume2,
  RotateCw,
  RotateCcw,
  Check,
  Sparkles,
  CheckCircle2,
  Brain,
  Star,
  Flame,
  Shuffle,
  VolumeX,
  Layers,
  ArrowLeft,
  ArrowRight,
  Maximize2,
  Pencil,
  X,
  Flag,
  Headphones,
  Languages,
  Loader2,
} from 'lucide-react';
import { parseCardTerm, parseDefinitionContent, resolvePos, sanitizeDisplayIpa } from '../services/termParser';
import { playAudio, fetchBatchPhonetics, translateExample, prewarmAudio } from '../services/api';
import { audioEngine } from '../services/audioEngine';
import {
  getDueCards,
  calculateNextReviewIPU,
  getIPUIntervalPreview,
  getSRSStats,
  getTodayDateString,
  initCardSRS,
} from '../services/srsEngine';
import TermsList from './TermsList';
import { recordStudyActivity } from '../services/streakService';
import { recordDailyActivity } from '../services/analyticsEngine';
import { toast } from '../services/toast';
import { useModalGuards } from '../hooks/useModalGuards';
import { useStudySession } from '../hooks/useStudySession';


function LearnMode({
  set,
  sets,
  initialScope = 'all',
  onSelectSet,
  onUpdateSets,
  onUpdateSet,
  onToggleStar,
  autoPlayDefault = false,
  onCardChange,
  cardFrontSide = 'term',
  onUpdateCardIpa,
  onDeleteCard,
  onAddCard,
  onUpdateCard,
  todayStr: propTodayStr,
  recentLearnedCards = [],
  onSaveRecentLearned,
  onStartSetDue,
  onOpenFeedback,
  onOpenHandsFree,
  onOpenSettings,
}) {
  const isDefinitionFirst = cardFrontSide === 'definition';
  const [todayStr, setTodayStr] = useState(() => propTodayStr || getTodayDateString());

  useEffect(() => {
    if (propTodayStr) {
      setTodayStr(propTodayStr);
    }
  }, [propTodayStr]);

  // Tự động làm mới ngày khi ứng dụng chạy qua nửa đêm (khi không giả lập ngày)
  useEffect(() => {
    if (propTodayStr) return;
    const interval = setInterval(() => {
      const nowStr = getTodayDateString();
      setTodayStr((prev) => (prev !== nowStr ? nowStr : prev));
    }, 60000);
    return () => clearInterval(interval);
  }, [propTodayStr]);

  const [isFocusMode, setIsFocusMode] = useState(false);

  // Initialize all cards with IPU SRS metadata if missing
  const initializedCards = useMemo(() => {
    if (!set || !Array.isArray(set.cards)) return [];
    return set.cards.map((c) => initCardSRS(c, todayStr));
  }, [set, todayStr]);

  const dueCardsList = useMemo(() => {
    return getDueCards(initializedCards, todayStr);
  }, [initializedCards, todayStr]);

  const starredCardsList = useMemo(() => {
    const liveById = new Map((set?.cards || []).map((c) => [c.id, c]));
    return initializedCards.filter((c) => {
      const live = liveById.get(c.id);
      return live ? live.isStarred : c.isStarred;
    });
  }, [initializedCards, set?.cards]);

  const studySession = useStudySession({
    set,
    sets,
    cards: initializedCards,
    initialScope,
    todayStr,
    recentLearnedCards,
    onUpdateSets,
    onSaveRecentLearned,
    onFinish: () => {
      try {
        confetti({
          particleCount: 80,
          spread: 80,
          ticks: 60,
          origin: { y: 0.6 },
        });
      } catch (e) {}
    },
  });

  const {
    currentCard: sessionCurrentCard,
    currentIndex,
    totalCards,
    isFlipped,
    flip: sessionFlip,
    recordAnswer: sessionRecordAnswer,
    undoLastAnswer: sessionUndoLastAnswer,
    canUndo,
    resetSession: sessionResetSession,
    progressPercentage: progressPercent,
    isFinished,
    sessionStats,
    activeQueue: reviewQueue,
    learnedIds,
    forgottenIds,
    studyScope,
    sessionLearnedCards,
    shuffle: sessionShuffle,
    updateCard: updateCardInSession,
    toggleStar: toggleStarInSession,
    studyAll: handleStudyAllCards,
    studyWeak: handleStudyWeakCards,
    studyDue: handleStudyDueCards,
    studyStarred: handleStudyStarredCards,
    studyRecent: handleStudySessionLearnedCards,
  } = studySession;

  const handleShuffle = useCallback(() => {
    sessionShuffle();
    toast('Đã xáo trộn thứ tự thẻ', { type: 'info', key: 'shuffle_toast' });
  }, [sessionShuffle]);

  const initialQueueCount = totalCards;
  const reviewedCount = sessionStats.reviewedCount;
  const reviewedUnique = currentIndex;

  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [audioError, setAudioError] = useState(null);
  const [loadingIpaId, setLoadingIpaId] = useState(null);
  const [translatingCardId, setTranslatingCardId] = useState(null);
  const [autoPlay, setAutoPlay] = useState(() => {
    try {
      const saved = localStorage.getItem('fastlearning_autoplay');
      if (saved !== null) return saved === 'true';
    } catch {}
    return autoPlayDefault;
  });
  const [dragOffset, setDragOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [swipeDirection, setSwipeDirection] = useState(null);

  const prevCardIdRef = useRef(null);
  const prevShowingEnglishRef = useRef(false);

  // Prefetch: nạp danh sách thẻ vào engine khi mở học phần hoặc khi đổi phạm vi lọc (scope)
  useEffect(() => {
    if (reviewQueue && reviewQueue.length > 0) {
      audioEngine.setCards(studyScope === 'all' && initializedCards.length > 0 ? initializedCards : reviewQueue);
    } else if (initializedCards && initializedCards.length > 0) {
      audioEngine.setCards(initializedCards);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [set?.id, studyScope]);

  // Đảm bảo khi mở học phần hoặc đổi bộ từ trên điện thoại, trang luôn cuộn lên đầu (focus vào thẻ từ vựng)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    } catch (_) {
      window.scrollTo(0, 0);
    }
    if (document.documentElement) document.documentElement.scrollTop = 0;
    if (document.body) document.body.scrollTop = 0;

    const rafId = requestAnimationFrame(() => {
      try {
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      } catch (_) {
        window.scrollTo(0, 0);
      }
      if (document.documentElement) document.documentElement.scrollTop = 0;
      if (document.body) document.body.scrollTop = 0;
    });

    return () => cancelAnimationFrame(rafId);
  }, [set?.id]);

  // Handle Escape key to exit Focus Mode
  useEffect(() => {
    if (!isFocusMode) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setIsFocusMode(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFocusMode]);

  // Current active card in queue, merged with liveCardData (hỗ trợ cả bộ gộp __global_due__)
  const rawCurrentCard = reviewQueue[0] || null;
  const liveCardData = useMemo(() => {
    if (!rawCurrentCard) return null;
    if (set?.id === '__global_due__' && Array.isArray(sets)) {
      const originSet = sets.find((s) => s.id === rawCurrentCard.originSetId);
      if (originSet && Array.isArray(originSet.cards)) {
        const found = originSet.cards.find((c) => c.id === rawCurrentCard.id);
        if (found) return found;
      }
    }
    return set?.cards?.find((c) => c.id === rawCurrentCard.id) ?? null;
  }, [set?.id, set?.cards, sets, rawCurrentCard]);
  const currentCard = useMemo(() => {
    if (!rawCurrentCard) return null;
    return {
      ...rawCurrentCard,
      ...(liveCardData || {}),
      ipa: liveCardData?.ipa || rawCurrentCard?.ipa || '',
    };
  }, [rawCurrentCard, liveCardData]);
  // Two-Flag Relearning: thẻ hiện tại từng bấm "Chưa thuộc" trong phiên và đã bấm
  // "Thuộc" được 1/2 lần — hiện nhãn để người học biết cần thuộc thêm 1 lần nữa.
  const isRelearnHalfway = Boolean(
    currentCard &&
    (currentCard.masteryFlags ?? 0) === 1 &&
    (forgottenIds.has(currentCard.id) || forgottenIds.has(String(currentCard.id))) &&
    !learnedIds.has(currentCard.id)
  );
  const parsedFront = useMemo(
    () => currentCard ? parseCardTerm(currentCard.term) : null,
    [currentCard?.term]
  );
  const parsedBack = useMemo(
    () => currentCard ? parseDefinitionContent(currentCard.definition, currentCard.term) : null,
    [currentCard?.definition, currentCard?.term]
  );
  const effectiveWord = parsedFront?.cleanWord || currentCard?.term || '';
  const effectivePos = parsedFront?.pos || parsedBack?.pos || resolvePos(currentCard?.pos);
  const effectiveDefinition = parsedBack?.cleanDef || currentCard?.definition || '';
  const effectiveExample = currentCard?.example || parsedFront?.exampleText || parsedBack?.exampleText || '';
  const effectiveExampleVi = currentCard?.example_vi || parsedBack?.exampleVi || '';

  const displayIpa = useMemo(() => {
    const rawIpa = currentCard?.ipa || parsedBack?.ipa || '';
    return sanitizeDisplayIpa(rawIpa, effectiveWord);
  }, [currentCard?.ipa, parsedBack?.ipa, effectiveWord]);
  const isCurrentStarred = Boolean(currentCard?.isStarred);

  // Deck statistics
  const srsStats = useMemo(() => {
    if (!set || !Array.isArray(set.cards)) {
      return { totalCards: 0, dueCount: 0, stage0Count: 0, stage1Count: 0, stage2Count: 0, stage3Count: 0, stage4Count: 0, stage5Count: 0, masteredCount: 0 };
    }
    return getSRSStats(set.cards, todayStr);
  }, [set, todayStr]);

  // Other sets with cards due today according to Spaced Repetition schedule
  const otherDueSets = useMemo(() => {
    if (!Array.isArray(sets)) return [];
    return sets
      .filter((s) => s.id !== set?.id && Array.isArray(s.cards) && s.cards.length > 0)
      .map((s) => {
        const stats = getSRSStats(s.cards, todayStr);
        return {
          ...s,
          dueCount: stats.dueCount,
        };
      })
      .filter((s) => s.dueCount > 0);
  }, [sets, set?.id, todayStr]);

  // Interval preview for current card
  const intervalPreview = useMemo(() => {
    if (!currentCard) return { notLearned: 'Học lại hôm nay', learned: '+1 ngày' };
    return {
      notLearned: 'Học lại hôm nay',
      learned: getIPUIntervalPreview(currentCard.srs, todayStr),
    };
  }, [currentCard, todayStr]);

  // Notify parent and audioEngine of card change (kèm reviewQueue thực tế để prefetch đúng thứ tự thẻ sắp học)
  useEffect(() => {
    if (currentCard) {
      const fullCards = set?.cards || [];
      const idx = fullCards.findIndex((c) => c.id === currentCard.id);
      const effectiveIndex = idx !== -1 ? idx : currentIndex;
      audioEngine.onCardChange(effectiveIndex, reviewQueue);

      if (onCardChange && idx !== -1) {
        onCardChange(idx);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentCard?.id, onCardChange, set?.id]);

  // Speak handler
  const handleSpeak = useCallback(
    async (text, e) => {
      if (e) e.stopPropagation();
      if (!text) return;

      setIsPlayingAudio(true);
      setAudioError(null);
      try {
        await playAudio(text);
      } catch (err) {
        console.error('Audio error:', err);
        const msg = (typeof navigator !== 'undefined' && !navigator.onLine)
          ? 'Mất kết nối mạng. Vui lòng kiểm tra lại.'
          : (err?.status === 429 || err?.message?.includes('429'))
            ? 'Đã đạt giới hạn lượt phát âm. Thử lại sau.'
            : (err?.message?.includes('Kokoro') || err?.message?.includes('model'))
              ? 'Giọng đọc trên thiết bị chưa sẵn sàng.'
              : (err?.message || 'Máy chủ chưa sẵn sàng phát âm thanh.');
        setAudioError(msg);
        toast(msg, { type: 'error', key: 'tts' });
      } finally {
        setIsPlayingAudio(false);
      }
    },
    []
  );

  // Mở modal báo lỗi & góp ý kèm khôi phục phát âm sau khi đóng
  const handleOpenCardFeedback = useCallback(
    (e) => {
      if (e) e.stopPropagation();
      if (!onOpenFeedback || !currentCard) return;

      onOpenFeedback({
        cardId: currentCard.id,
        cardTerm: currentCard.term,
        setTitle: set?.title,
        onClosed: ({ feedbackType, submitted }) => {
          try {
            prewarmAudio();
          } catch (_) {}
          setIsPlayingAudio(false);
          // Nếu người dùng vừa gửi báo cáo hoặc autoPlay đang bật -> tự động phát lại âm thanh
          if (submitted && (autoPlay || feedbackType === 'pronunciation')) {
            const word = parsedFront?.cleanWord || currentCard.term;
            if (word) {
              setTimeout(() => {
                handleSpeak(word);
              }, 250);
            }
          }
        },
      });
    },
    [onOpenFeedback, currentCard, set?.title, autoPlay, parsedFront?.cleanWord, handleSpeak]
  );

  // Auto-play audio: Triggers EXACTLY ONCE whenever the English face appears
  // (either when moving to a new card, or when flipping from Vietnamese back to English)
  // Vietnamese face NEVER triggers audio
  useEffect(() => {
    if (!autoPlay || !currentCard) return;

    const isShowingEnglish = !isDefinitionFirst ? !isFlipped : isFlipped;
    const isNewCard = prevCardIdRef.current !== currentCard.id;
    const justAppearedEnglish =
      (!prevShowingEnglishRef.current && isShowingEnglish) ||
      (isNewCard && isShowingEnglish);

    // Update state tracking refs
    prevCardIdRef.current = currentCard.id;
    prevShowingEnglishRef.current = isShowingEnglish;

    if (justAppearedEnglish) {
      const word = parsedFront?.cleanWord || currentCard.term;
      handleSpeak(word);
    }
  }, [currentCard?.id, isFlipped, autoPlay, isDefinitionFirst, parsedFront?.cleanWord, currentCard?.term, handleSpeak]);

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
        updateCardInSession(card.id, { ipa });
      }
    } catch (err) {
      toast('Không tạo được phiên âm. Kiểm tra kết nối mạng.', { type: 'error', key: 'ipa' });
    } finally {
      setLoadingIpaId(null);
    }
  };

  // Wrapped onUpdateCardIpa handler to immediately update local reviewQueue when triggered from TermsList
  const handleUpdateCardIpaLocal = useCallback(
    (cardId, ipa) => {
      if (onUpdateCardIpa) {
        onUpdateCardIpa(cardId, ipa);
      }
      updateCardInSession(cardId, { ipa });
    },
    [onUpdateCardIpa, updateCardInSession]
  );

  // Wrapped onUpdateCard handler to sync both parent state and local reviewQueue
  const handleUpdateCardLocal = useCallback(
    (updatedCard) => {
      if (onUpdateCard) {
        onUpdateCard(updatedCard);
      }
      updateCardInSession(updatedCard.id, updatedCard);
    },
    [onUpdateCard, updateCardInSession]
  );

  // Stable onSaveSet for TermsList: TermsList is wrapped in React.memo, so an
  // inline arrow prop would get a new identity on every render and force the
  // full terms list to re-render on every card flip / session tick. Keep the
  // reference stable unless the save path itself actually changes.
  const handleSaveSetFromTermsList = useCallback(
    (updatedSet) => {
      if (onUpdateSet) {
        onUpdateSet(updatedSet);
      } else if (onUpdateSets && sets) {
        onUpdateSets(sets.map((s) => (s.id === updatedSet.id ? updatedSet : s)));
      }
    },
    [onUpdateSet, onUpdateSets, sets]
  );

  // Translate example sentence on-demand
  const handleTranslateCardExample = async (card, e, customSentence = null) => {
    if (e) {
      e.stopPropagation();
    }
    if (!card || translatingCardId === card.id) return;
    const sentenceToTranslate = customSentence || card.example || parsedFront?.exampleText;
    if (!sentenceToTranslate) return;

    setTranslatingCardId(card.id);
    try {
      const viTranslation = await translateExample(sentenceToTranslate);
      if (viTranslation) {
        const updatedCard = {
          ...card,
          example_vi: viTranslation,
        };
        handleUpdateCardLocal(updatedCard);
      }
    } catch (err) {
      console.error('Translation error in LearnMode:', err);
      toast(err.message || 'Không thể dịch câu ví dụ lúc này.', { type: 'error', key: 'translate' });
    } finally {
      setTranslatingCardId(null);
    }
  };

  // Quick Edit Card Modal State
  const [editingCard, setEditingCard] = useState(null);
  const [editWord, setEditWord] = useState('');
  const [editPos, setEditPos] = useState('');
  const [editDef, setEditDef] = useState('');
  const [editIpa, setEditIpa] = useState('');
  const [editExample, setEditExample] = useState('');
  const [editExampleVi, setEditExampleVi] = useState('');
  const [loadingEditIpa, setLoadingEditIpa] = useState(false);

  useModalGuards(Boolean(editingCard), () => setEditingCard(null));

  const handleStartEditCard = () => {
    if (!currentCard) return;
    const parsed = parseCardTerm(currentCard.term);
    setEditWord(parsed.cleanWord || currentCard.term);
    setEditPos(parsed.pos?.tag || resolvePos(currentCard.pos)?.tag || '');
    setEditDef(currentCard.definition || '');
    setEditIpa(currentCard.ipa || '');
    setEditExample(currentCard.example || parsed.exampleText || '');
    setEditExampleVi(currentCard.example_vi || '');
    setEditingCard(currentCard);
  };

  const handleSaveEditCard = (e) => {
    e.preventDefault();
    if (!editingCard || !editWord.trim() || !editDef.trim()) return;

    const parsed = parseCardTerm(editWord);
    const clean = parsed.pos ? parsed.cleanWord : editWord.trim();
    const pos = editPos.trim() || (parsed.pos ? parsed.pos.tag : '');
    const finalTerm = pos ? `${clean} (${pos})` : clean;

    const updatedCard = {
      ...editingCard,
      term: finalTerm,
      pos: pos || null,
      definition: editDef.trim(),
      ipa: editIpa.trim(),
      example: editExample.trim(),
      example_vi: editExampleVi.trim(),
    };

    handleUpdateCardLocal(updatedCard);
    setEditingCard(null);
  };

  // Flip card
  const handleFlip = useCallback(() => {
    try {
      prewarmAudio();
    } catch {
      // Non-blocking: audio prewarm failure never stops user card flipping
    }
    sessionFlip();
  }, [sessionFlip]);

  // Restart session from scratch
  const handleRestartSession = useCallback(() => {
    sessionResetSession();
    toast('Đã làm mới phiên học từ đầu', { type: 'info' });
  }, [sessionResetSession]);

  // Toggle star handler with instant local queue sync
  const handleToggleCardStar = useCallback(
    (cardId, e) => {
      if (e) e.stopPropagation();
      if (!cardId) return;

      if (onToggleStar) {
        onToggleStar(cardId);
      }
      toggleStarInSession(cardId);
    },
    [onToggleStar, toggleStarInSession]
  );

  // Chống cộng đúp số thẻ học trong ngày khi người dùng bấm Thuộc -> Hoàn tác -> Thuộc lại
  const recordedActivityCardIdsRef = useRef(new Set());
  useEffect(() => {
    recordedActivityCardIdsRef.current = new Set();
  }, [set?.id]);

  const hasNotifiedRelearningRef = useRef(false);

  // Rate card: isKnown = true (Thuộc) or false (Chưa thuộc)
  const handleRate = useCallback(
    (isKnown) => {
      try {
        prewarmAudio();
      } catch {
        // Non-blocking: audio prewarm failure never stops study session
      }
      if (currentCard?.id && !recordedActivityCardIdsRef.current.has(currentCard.id)) {
        recordedActivityCardIdsRef.current.add(currentCard.id);
        recordStudyActivity(1);
        recordDailyActivity(1, isKnown ? { correct: true } : { incorrect: true });
      }
      if (!isKnown && !hasNotifiedRelearningRef.current) {
        hasNotifiedRelearningRef.current = true;
        toast('Từ này sẽ quay lại sau vài thẻ để bạn ôn luyện sâu hơn.', { type: 'info', key: 'relearn-hint', duration: 4000 });
      }
      sessionRecordAnswer(isKnown);
    },
    [sessionRecordAnswer, currentCard?.id]
  );

  // Undo last rated card (Ctrl+Z / button)
  const handleUndo = useCallback(() => {
    if (sessionUndoLastAnswer && sessionUndoLastAnswer()) {
      toast('↩ Đã hoàn tác thẻ vừa chấm', { type: 'info', key: 'undo-card', duration: 2000 });
    }
  }, [sessionUndoLastAnswer]);

  // Mobile Real-time Touch Drag & Swipe (Swipe Right -> Thuộc, Swipe Left -> Chưa thuộc)
  const touchStartXRef = useRef(null);
  const touchStartYRef = useRef(null);
  const touchDirectionRef = useRef(null); // 'horizontal' | 'vertical' | null
  const touchMovedRef = useRef(false);
  const cardPerspectiveBoxRef = useRef(null);

  const handleTouchStart = (e) => {
    if (e.touches && e.touches.length === 1) {
      touchStartXRef.current = e.touches[0].clientX;
      touchStartYRef.current = e.touches[0].clientY;
      touchDirectionRef.current = null;
      touchMovedRef.current = false;
      setIsDragging(true);
    }
  };

  // Bind non-passive touchmove directly to DOM element for fluid directional locking
  useEffect(() => {
    const el = cardPerspectiveBoxRef.current;
    if (!el) return;

    const onNativeTouchMove = (e) => {
      if (touchStartXRef.current === null || !e.touches || e.touches.length !== 1) return;
      const currentX = e.touches[0].clientX;
      const currentY = e.touches[0].clientY;
      const diffX = currentX - touchStartXRef.current;
      const diffY = currentY - touchStartYRef.current;
      const absX = Math.abs(diffX);
      const absY = Math.abs(diffY);

      // Lock direction after initial 8px threshold
      if (touchDirectionRef.current === null) {
        if (absX > 8 || absY > 8) {
          if (absX >= absY) {
            touchDirectionRef.current = 'horizontal';
          } else {
            touchDirectionRef.current = 'vertical';
          }
        }
      }

      // If user is swiping horizontally -> animate card & prevent vertical scroll
      if (touchDirectionRef.current === 'horizontal') {
        touchMovedRef.current = true;
        if (e.cancelable) {
          e.preventDefault();
        }
        setDragOffset(diffX);
      }
      // If user is scrolling vertically -> do not block, allow smooth native browser scroll
    };

    el.addEventListener('touchmove', onNativeTouchMove, { passive: false });
    return () => el.removeEventListener('touchmove', onNativeTouchMove);
  }, [reviewQueue.length]);

  const handleTouchEnd = () => {
    if (touchStartXRef.current === null) return;
    setIsDragging(false);

    const isHorizontalSwipe = touchDirectionRef.current === 'horizontal';
    const threshold = 65; // px threshold for swipe

    if (isHorizontalSwipe && dragOffset > threshold) {
      // Swiped Right -> THUỘC (Know)
      setSwipeDirection('right');
      setTimeout(() => {
        handleRate(true);
        setDragOffset(0);
        setSwipeDirection(null);
        touchMovedRef.current = false;
        touchDirectionRef.current = null;
      }, 220);
    } else if (isHorizontalSwipe && dragOffset < -threshold) {
      // Swiped Left -> CHƯA THUỘC (Still Learning)
      setSwipeDirection('left');
      setTimeout(() => {
        handleRate(false);
        setDragOffset(0);
        setSwipeDirection(null);
        touchMovedRef.current = false;
        touchDirectionRef.current = null;
      }, 220);
    } else {
      // Released without reaching threshold or vertical scroll -> Spring back to center
      setDragOffset(0);
      setTimeout(() => {
        touchMovedRef.current = false;
        touchDirectionRef.current = null;
      }, 60);
    }

    touchStartXRef.current = null;
    touchStartYRef.current = null;
  };

  const handleCardClick = (e) => {
    // If click happened on any interactive button or control, NEVER flip the card
    if (e && e.target && e.target.closest('button, .btn, input, textarea, select, a, [role="button"]')) {
      return;
    }
    // Only flip if not dragging/swiping
    if (!touchMovedRef.current) {
      handleFlip();
    }
  };

  // Keyboard navigation: giữ listener ổn định qua ref, không unbind/rebind mỗi lần lật thẻ
  const keydownStateRef = useRef({});
  keydownStateRef.current = {
    editingCard,
    canUndo,
    reviewQueue,
    forgottenIds,
    isDefinitionFirst,
    isFlipped,
    parsedFront,
    currentCard,
    handleUndo,
    handleStudyWeakCards,
    handleStudyAllCards,
    handleFlip,
    handleRate,
    handleSpeak,
    handleToggleCardStar,
  };

  useEffect(() => {
    const handleKeyDown = (e) => {
      const state = keydownStateRef.current;
      if (
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) ||
        e.target.isContentEditable ||
        state.editingCard
      ) {
        return;
      }

      if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
        if (state.canUndo) {
          e.preventDefault();
          state.handleUndo();
        }
        return;
      }

      if (state.reviewQueue.length === 0) {
        if (e.code === 'Space' || e.key === 'r' || e.key === 'R') {
          e.preventDefault();
          if (state.forgottenIds.size > 0) {
            state.handleStudyWeakCards();
          } else {
            state.handleStudyAllCards();
          }
        }
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        state.handleFlip();
      } else if (e.key === '1' || e.key === 'ArrowLeft') {
        e.preventDefault();
        state.handleRate(false); // Chưa thuộc
      } else if (e.key === '2' || e.key === 'ArrowRight') {
        e.preventDefault();
        state.handleRate(true); // Thuộc
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        // Speak English word
        const isShowingEnglish = !state.isDefinitionFirst ? !state.isFlipped : state.isFlipped;
        if (isShowingEnglish && (state.parsedFront?.cleanWord || state.currentCard?.term)) {
          state.handleSpeak(state.parsedFront?.cleanWord || state.currentCard?.term);
        }
      } else if (e.key === 'e' || e.key === 'E') {
        e.preventDefault();
        const ex = state.currentCard?.example || state.parsedFront?.exampleText;
        if (ex) {
          state.handleSpeak(ex);
        }
      } else if (e.key === 'x' || e.key === 'X') {
        e.preventDefault();
        if (state.currentCard) {
          state.handleToggleCardStar(state.currentCard.id);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Ponytail: đưa user tới form "Thêm từ" có sẵn của TermsList bên dưới
  // (LearnMode không có prop mở ImportModal nên nút Import chỉ dẫn về thư viện qua text).
  const handleFocusAddTerm = useCallback(() => {
    const section = document.querySelector('.learn-mode-terms-section');
    if (section && section.scrollIntoView) {
      section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    if (!document.getElementById('add-term-form')) {
      section?.querySelector('.terms-btn-add')?.click();
    } else {
      document.getElementById('add-term-form')?.querySelector('input')?.focus();
    }
  }, []);

  // Stage display info (simplified)
  const stageNumber = currentCard?.srs?.stage ?? 0;
  const stageName =
    stageNumber === 0
      ? 'Từ mới'
      : stageNumber >= 5
      ? 'Thành thạo'
      : `Lần ${stageNumber}`;

  return (
    <div className={`study-mode-container ${isFocusMode ? 'zen-focus-active' : ''}`}>
      {/* Zen Focus Header: ONLY back arrow button and counter */}
      {isFocusMode && (
        <div className="zen-focus-top-bar">
          <button
            type="button"
            className="zen-back-btn"
            onClick={() => setIsFocusMode(false)}
            title="Thoát chế độ tập trung"
            style={{ display: 'flex', alignItems: 'center', gap: 6 }}
          >
            <ArrowLeft size={20} />
            <span style={{ fontSize: 13, fontWeight: 600 }}>Thoát</span>
          </button>

          <div className="zen-focus-counter">
            <span>{reviewQueue.length > 0 ? Math.min(reviewedUnique + 1, initialQueueCount || 1) : initialQueueCount || 0} / {initialQueueCount || set?.cards?.length || 1}</span>
          </div>

          <div style={{ width: 44 }} />
        </div>
      )}

      {/* Normal Header: Session Progress Bar */}
      {!isFocusMode && (
        <div className="progress-bar-track learn-progress-track" style={{ margin: '8px 0 16px 0' }}>
          <div
            className="progress-bar-fill learn-progress-fill"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      )}

      {audioError && (
        <div
          style={{
            background: 'rgba(255, 82, 99, 0.15)',
            border: '1px solid var(--accent-red)',
            color: '#ff8591',
            padding: '8px 16px',
            borderRadius: '8px',
            fontSize: '13px',
            marginBottom: '14px',
            textAlign: 'center',
          }}
        >
          {audioError} (Kiểm tra lại SPEECH_KEY hoặc kết nối mạng)
        </div>
      )}

      {/* Main Study Area: Flashcard or Completion Screen */}
      {reviewQueue.length === 0 ? (
        initializedCards.length === 0 ? (
          /* Empty Set Screen: chưa có thẻ nào — CTA tạo thẻ đầu tiên */
          <div className="srs-complete-card" data-testid="learn-empty-set">
            <div className="resume-icon-badge" style={{ background: 'var(--bg-secondary)', color: 'var(--text-secondary)' }}>
              <Layers size={44} />
            </div>
            <h2 className="resume-title">Học phần này chưa có thẻ nào</h2>
            <p className="resume-desc">
              Hãy thêm từ vựng đầu tiên để bắt đầu học. Bạn cũng có thể import hàng loạt
              từ Quizlet ở màn hình thư viện học phần.
            </p>
            <div className="resume-actions" style={{ marginTop: 20, display: 'flex', gap: 12, justifyContent: 'center' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleFocusAddTerm}
                title="Mở form thêm từ vựng đầu tiên"
              >
                ＋ Thêm từ đầu tiên
              </button>
            </div>
          </div>
        ) : studyScope === 'starred' && starredCardsList.length === 0 ? (
          /* Empty Starred Cards Screen */
          <div className="srs-complete-card">
            <div className="resume-icon-badge" style={{ background: 'rgba(255, 205, 31, 0.15)', color: '#ffcd1f' }}>
              <Star size={44} fill="#ffcd1f" />
            </div>
            <h2 className="resume-title">Chưa có từ nào được gắn sao</h2>
            <p className="resume-desc">
              Bạn có thể gắn sao cho các từ khó (bấm biểu tượng ⭐ hoặc phím <kbd className="kbd">X</kbd>) để tập trung ôn tập riêng.
            </p>
            <div className="resume-actions" style={{ marginTop: 20, display: 'flex', gap: 12, justifyContent: 'center' }}>
              <button
                type="button"
                className="btn btn-secondary full-restart-btn"
                onClick={handleStudyAllCards}
                title="Học lại toàn bộ thẻ từ đầu"
              >
                Học lại toàn bộ ({initializedCards.length})
              </button>
            </div>
          </div>
        ) : reviewedCount === 0 && sessionLearnedCards.length === 0 ? (
          /* Skeleton: queue rỗng nhưng bộ vẫn còn cards (đang chuyển bộ/khởi tạo) */
          <div className="card-perspective-box" data-testid="learn-skeleton">
            <div className="card-face card-front" role="status" aria-busy="true" aria-label="Đang tải thẻ học">
              <div className="card-center-content">
                <Loader2 size={36} className="spin-icon" style={{ color: 'var(--text-secondary)' }} />
                <p style={{ color: 'var(--text-secondary)', fontSize: 14, marginTop: 12 }}>
                  Đang chuẩn bị thẻ học...
                </p>
              </div>
            </div>
          </div>
        ) : (
          /* Completed Session Screen */
          <div className="srs-complete-card">
            <div className="resume-icon-badge" style={{ background: 'rgba(35, 194, 137, 0.15)', color: '#23c289' }}>
              <CheckCircle2 size={48} />
            </div>
            <h2 className="resume-title">
              🎉 Xuất sắc! Bạn đã học xong lượt này!
            </h2>
            <p className="resume-desc">
              Bạn đã hoàn thành phiên học cho học phần <strong>{set?.title}</strong>.{' '}
              Ứng dụng sẽ tự động nhắc bạn khi đến ngày cần ôn tập tiếp theo!
            </p>

            <div className="srs-stats-pills-row">
              <div className="srs-stat-pill">
                <span className="pill-label">Đã thuộc</span>
                <span className="pill-val text-primary">{sessionLearnedCards.length || initialQueueCount || initializedCards.length} từ</span>
              </div>
              <div className="srs-stat-pill">
                <span className="pill-label">Tổng lượt luyện tập</span>
                <span className="pill-val text-info">{reviewedCount} lượt</span>
              </div>
              <div className="srs-stat-pill">
                <span className="pill-label">Lần 1 - 2 (Đang nhớ)</span>
                <span className="pill-val text-warning">{(srsStats.stage1Count || 0) + (srsStats.stage2Count || 0)} từ</span>
              </div>
              <div className="srs-stat-pill">
                <span className="pill-label">Lần 3+ (Thành thạo)</span>
                <span className="pill-val text-success">{(srsStats.stage3Count || 0) + (srsStats.stage4Count || 0) + (srsStats.masteredCount || 0)} từ</span>
              </div>
            </div>

            {/* Học lại (phạm vi: chỉ bộ đang học) — đặt trên danh sách bộ đến hạn để khỏi cuộn */}
            <div className="resume-actions" style={{ marginTop: 24, display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
              {canUndo && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handleUndo}
                  title="Hoàn tác thẻ vừa chấm cuối cùng (Ctrl+Z)"
                >
                  <RotateCcw size={16} />
                  <span>↩ Hoàn tác thẻ vừa chấm</span>
                </button>
              )}
              {forgottenIds.size > 0 && (
                <button
                  type="button"
                  className="btn btn-warning weak-restart-btn"
                  onClick={handleStudyWeakCards}
                  title="Học lại các từ chưa thuộc trong phiên này"
                >
                  Học lại các từ còn yếu ({forgottenIds.size})
                </button>
              )}
              {(sessionLearnedCards.length > 0 || recentLearnedCards.length > 0) && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleStudySessionLearnedCards}
                  title="Ôn tập lại ngay các từ vừa hoàn thành trong phiên này"
                >
                  <RotateCcw size={16} />
                  <span>Ôn lại các từ vừa học ({(sessionLearnedCards.length > 0 ? sessionLearnedCards : recentLearnedCards).length} từ)</span>
                </button>
              )}
            </div>

            {/* Suggestions for other sets due today based on Spaced Repetition */}
            {otherDueSets.length > 0 ? (
              <div className="next-due-set-banner" style={{ marginTop: 24, textAlign: 'left', width: '100%', maxWidth: 520, margin: '24px auto 0 auto' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Brain size={18} color="var(--accent-blue)" />
                    <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' }}>
                      Hôm nay còn {otherDueSets.length} bộ từ tới hạn ôn tập!
                    </h3>
                  </div>
                </div>

                {/* Top next due set CTA */}
                <div
                  style={{
                    background: 'linear-gradient(135deg, rgba(66, 85, 255, 0.12), rgba(168, 85, 247, 0.12))',
                    border: '1px solid rgba(114, 130, 255, 0.35)',
                    borderRadius: 'var(--radius-md)',
                    padding: '14px 16px',
                    marginBottom: 12,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: '#ffcd1f', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 2 }}>
                      ⚡ Bộ kế tiếp cần ôn:
                    </div>
                    <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {otherDueSets[0].title}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                      <strong style={{ color: '#ff725b' }}>{otherDueSets[0].dueCount} từ</strong> đến hạn ôn tập
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ fontSize: 13, padding: '8px 16px', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 6 }}
                    onClick={() => {
                      if (onStartSetDue) {
                        onStartSetDue(otherDueSets[0].id);
                      } else if (onSelectSet) {
                        onSelectSet(otherDueSets[0].id);
                      }
                    }}
                  >
                    <span>Tiếp tục học</span>
                    <ArrowRight size={14} />
                  </button>
                </div>

                {/* Other due sets if > 1 */}
                {otherDueSets.length > 1 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', fontWeight: 600 }}>
                      Các bộ còn lại ({otherDueSets.length - 1}):
                    </div>
                    {otherDueSets.slice(1).map((dueSet) => (
                      <div
                        key={dueSet.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '10px 14px',
                          borderRadius: 'var(--radius-md)',
                          background: 'var(--bg-primary)',
                          border: '1px solid var(--border-color)',
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1, marginRight: 12 }}>
                          <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {dueSet.title}
                          </div>
                          <div style={{ fontSize: 12, color: '#f59e0b', fontWeight: 500 }}>
                            {dueSet.dueCount} từ đến hạn
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          style={{ fontSize: 12, padding: '5px 12px', whiteSpace: 'nowrap' }}
                          onClick={() => {
                            if (onStartSetDue) {
                              onStartSetDue(dueSet.id);
                            } else if (onSelectSet) {
                              onSelectSet(dueSet.id);
                            }
                          }}
                        >
                          Học
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div style={{ marginTop: 20, padding: '12px 16px', background: 'rgba(35, 194, 137, 0.1)', borderRadius: 'var(--radius-md)', border: '1px solid rgba(35, 194, 137, 0.25)', color: '#23c289', fontSize: 13, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                <CheckCircle2 size={16} />
                <span>Tuyệt vời! Tất cả các bộ từ của bạn đều đã hoàn thành ôn tập hôm nay.</span>
              </div>
            )}

          </div>
        )
      ) : (
        <>
          {isRelearnHalfway && (
            <div className="relearn-flag-badge" role="status">
              <span>Đã thuộc 1/2 — thuộc thêm 1 lần nữa để hoàn thành từ này</span>
            </div>
          )}
          <div
            ref={cardPerspectiveBoxRef}
            className={`card-perspective-box ${isDragging && dragOffset !== 0 ? 'is-dragging' : ''}`}
            onClick={handleCardClick}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
          >
            <div
              key={currentCard?.id}
              className={`flashcard-inner card-enter ${isFlipped ? 'is-flipped' : ''} ${isDragging && dragOffset !== 0 ? 'is-dragging' : ''} ${swipeDirection ? `swipe-fly-${swipeDirection}` : ''} ${dragOffset > 15 ? 'swipe-tint-right' : dragOffset < -15 ? 'swipe-tint-left' : ''}`}
              style={{
                transform: swipeDirection
                  ? undefined
                  : dragOffset !== 0
                  ? `${isFlipped ? 'rotateY(180deg) ' : ''}translateX(${dragOffset}px) rotate(${dragOffset * 0.05}deg)`
                  : undefined,
                transition: isDragging ? 'none' : undefined,
              }}
            >
              {/* FACE 1: FRONT */}
              <div className="card-face card-front">
                <div className="card-header-bar" style={{ justifyContent: 'space-between', display: 'flex', alignItems: 'center' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    {currentCard?.originSetTitle && (
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 600,
                          color: '#7282ff',
                          background: 'rgba(66, 85, 255, 0.12)',
                          padding: '2px 8px',
                          borderRadius: 12,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                        }}
                      >
                        📚 {currentCard.originSetTitle}
                      </span>
                    )}
                    {/* Pill "Củng cố x/2" ẩn theo yêu cầu — logic 2-flag giữ nguyên */}

                  </div>
                  <div
                    style={{ display: 'flex', gap: '8px', alignItems: 'center' }}
                    onClick={(e) => e.stopPropagation()}
                    onTouchStart={(e) => e.stopPropagation()}
                  >
                    {/* Only show audio button on English face */}
                    {!isDefinitionFirst && (
                      <button
                        type="button"
                        className={`btn btn-icon btn-audio ${isPlayingAudio ? 'playing' : ''}`}
                        onClick={(e) => handleSpeak(parsedFront?.cleanWord || currentCard.term, e)}
                        onTouchStart={(e) => e.stopPropagation()}
                        title="Nghe phát âm (S)"
                      >
                        <Volume2 size={22} />
                      </button>
                    )}

                    <button
                      type="button"
                      className={`btn btn-icon btn-star ${isCurrentStarred ? 'starred' : ''}`}
                      onClick={(e) => handleToggleCardStar(currentCard.id, e)}
                      title={isCurrentStarred ? 'Bỏ sao (X)' : 'Đánh dấu sao (X)'}
                    >
                      <Star
                        size={22}
                        fill={isCurrentStarred ? '#ffcd1f' : 'none'}
                        color={isCurrentStarred ? '#ffcd1f' : 'currentColor'}
                      />
                    </button>

                    <button
                      type="button"
                      className="btn btn-icon btn-ghost btn-card-edit-top"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleStartEditCard();
                      }}
                      onTouchStart={(e) => e.stopPropagation()}
                      title="Sửa nhanh thẻ này"
                    >
                      <Pencil size={18} />
                    </button>

                    <button
                      type="button"
                      className="btn btn-icon btn-ghost btn-card-flag"
                      onClick={handleOpenCardFeedback}
                      onTouchStart={(e) => e.stopPropagation()}
                      title="Báo lỗi thẻ này (phát âm, nghĩa, chính tả)"
                    >
                      <Flag size={18} />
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
                            onError={(e) => {
                              e.target.style.display = 'none';
                            }}
                          />
                        </div>
                      )}
                      <div className="card-def-text" style={{ fontSize: 26, fontWeight: 700, lineHeight: 1.4 }}>
                        {currentCard.definition}
                      </div>
                      {/* English example on front if present */}
                      {currentCard.example && (
                        <div className="card-example-box" style={{ marginTop: 14 }}>
                          <div className="example-en">
                            <span>"{currentCard.example}"</span>
                            <button
                              type="button"
                              className="btn btn-icon btn-ghost"
                              style={{ padding: 4, width: 28, height: 28, minWidth: 28, borderRadius: '50%', color: '#7282ff' }}
                              onClick={(e) => handleSpeak(currentCard.example, e)}
                              onTouchStart={(e) => e.stopPropagation()}
                              title="Nghe ví dụ (E)"
                            >
                              <Volume2 size={16} />
                            </button>
                          </div>
                          {currentCard.example_vi ? (
                            <div className="example-vi" style={{ marginTop: 4, color: '#939bb4', fontSize: '13px', fontStyle: 'italic', whiteSpace: 'pre-line' }}>
                              {currentCard.example_vi}
                            </div>
                          ) : (
                            <button
                              type="button"
                              className="btn-translate-example"
                              style={{ marginTop: 4, alignSelf: 'flex-start' }}
                              onClick={(e) => handleTranslateCardExample(currentCard, e, currentCard.example)}
                              onTouchStart={(e) => e.stopPropagation()}
                              disabled={translatingCardId === currentCard.id}
                              title="Dịch câu ví dụ sang tiếng Việt"
                            >
                              {translatingCardId === currentCard.id ? (
                                <>
                                  <Loader2 size={12} className="spin-icon" />
                                  <span>Đang dịch...</span>
                                </>
                              ) : (
                                <>
                                  <Languages size={12} />
                                  <span>Dịch ví dụ</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="card-term-container">
                      <div className="card-main-word-row">
                        <span className="card-main-word">{effectiveWord}</span>
                        {effectivePos && (
                          <span className="pos-pill-badge" title={effectivePos.full}>
                            <span className="pos-tag">({effectivePos.tag})</span>
                            <span className="pos-label-vi">{effectivePos.label}</span>
                          </span>
                        )}
                      </div>

                      {displayIpa ? (
                        <div className="card-ipa-text">{displayIpa}</div>
                      ) : (
                        <button
                          type="button"
                          className="btn-create-ipa"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleCreateIpa(currentCard, e);
                          }}
                          onTouchStart={(e) => e.stopPropagation()}
                          disabled={loadingIpaId === currentCard.id}
                          title="Tạo cách đọc"
                        >
                          <Sparkles size={14} />
                          <span>{loadingIpaId === currentCard.id ? 'Đang tạo...' : 'Thêm cách đọc'}</span>
                        </button>
                      )}

                      {/* English example on front if present */}
                      {effectiveExample && (
                        <div className="card-example-box" style={{ marginTop: 14 }}>
                          <div className="example-en">
                            <span>"{effectiveExample}"</span>
                            <button
                              type="button"
                              className="btn btn-icon btn-ghost"
                              style={{ padding: 4, width: 28, height: 28, minWidth: 28, borderRadius: '50%', color: '#7282ff' }}
                              onClick={(e) => handleSpeak(effectiveExample, e)}
                              onTouchStart={(e) => e.stopPropagation()}
                              title="Nghe ví dụ (E)"
                            >
                              <Volume2 size={16} />
                            </button>
                          </div>
                          {effectiveExampleVi ? (
                            <div className="example-vi" style={{ marginTop: 4, color: 'var(--text-secondary, #939bb4)', fontSize: '13px', fontStyle: 'italic', whiteSpace: 'pre-line' }}>
                              <strong style={{ fontStyle: 'normal', color: 'var(--text-secondary)' }}>Dịch: </strong>
                              {effectiveExampleVi}
                            </div>
                          ) : (
                            <button
                              type="button"
                              className="btn-translate-example"
                              style={{ marginTop: 4, alignSelf: 'flex-start' }}
                              onClick={(e) => handleTranslateCardExample(currentCard, e, effectiveExample)}
                              onTouchStart={(e) => e.stopPropagation()}
                              disabled={translatingCardId === currentCard.id}
                              title="Dịch câu ví dụ sang tiếng Việt"
                            >
                              {translatingCardId === currentCard.id ? (
                                <>
                                  <Loader2 size={12} className="spin-icon" />
                                  <span>Đang dịch...</span>
                                </>
                              ) : (
                                <>
                                  <Languages size={12} />
                                  <span>Dịch ví dụ</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* FACE 2: BACK */}
              <div className="card-face card-back">
                <div className="card-header-bar" style={{ justifyContent: 'space-between', display: 'flex', alignItems: 'center' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    {currentCard?.originSetTitle && (
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 600,
                          color: '#7282ff',
                          background: 'rgba(66, 85, 255, 0.12)',
                          padding: '2px 8px',
                          borderRadius: 12,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                        }}
                      >
                        📚 {currentCard.originSetTitle}
                      </span>
                    )}
                    {/* Pill "Củng cố x/2" ẩn theo yêu cầu — logic 2-flag giữ nguyên */}

                  </div>
                  <div
                    style={{ display: 'flex', gap: '8px', alignItems: 'center' }}
                    onClick={(e) => e.stopPropagation()}
                    onTouchStart={(e) => e.stopPropagation()}
                  >
                    {/* Audio button available on both card faces */}
                    <button
                      type="button"
                      className={`btn btn-icon btn-audio ${isPlayingAudio ? 'playing' : ''}`}
                      onClick={(e) => handleSpeak(parsedFront?.cleanWord || currentCard.term, e)}
                      onTouchStart={(e) => e.stopPropagation()}
                      title="Nghe phát âm (S)"
                    >
                      <Volume2 size={22} />
                    </button>

                    <button
                      type="button"
                      className={`btn btn-icon btn-star ${isCurrentStarred ? 'starred' : ''}`}
                      onClick={(e) => handleToggleCardStar(currentCard.id, e)}
                      title={isCurrentStarred ? 'Bỏ sao (X)' : 'Đánh dấu sao (X)'}
                    >
                      <Star
                        size={22}
                        fill={isCurrentStarred ? '#ffcd1f' : 'none'}
                        color={isCurrentStarred ? '#ffcd1f' : 'currentColor'}
                      />
                    </button>

                    <button
                      type="button"
                      className="btn btn-icon btn-ghost btn-card-edit-top"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleStartEditCard();
                      }}
                      onTouchStart={(e) => e.stopPropagation()}
                      title="Sửa nhanh thẻ này"
                    >
                      <Pencil size={18} />
                    </button>

                    <button
                      type="button"
                      className="btn btn-icon btn-ghost btn-card-flag"
                      onClick={handleOpenCardFeedback}
                      onTouchStart={(e) => e.stopPropagation()}
                      title="Báo lỗi thẻ này (phát âm, nghĩa, chính tả)"
                    >
                      <Flag size={18} />
                    </button>
                  </div>
                </div>

                <div className="card-center-content">
                  {isDefinitionFirst ? (
                    <div className="card-term-container">
                      <div className="card-main-word-row">
                        <span className="card-main-word">{effectiveWord}</span>
                        {effectivePos && (
                          <span className="pos-pill-badge" title={effectivePos.full}>
                            <span className="pos-tag">({effectivePos.tag})</span>
                            <span className="pos-label-vi">{effectivePos.label}</span>
                          </span>
                        )}
                      </div>

                      {displayIpa && <div className="card-ipa-text">{displayIpa}</div>}

                      {effectiveExample && (
                        <div className="card-example-box" style={{ marginTop: 12 }}>
                          <div className="example-en">
                            <span>"{effectiveExample}"</span>
                            <button
                              type="button"
                              className="btn btn-icon btn-ghost"
                              style={{ padding: 4, width: 28, height: 28, minWidth: 28, borderRadius: '50%', color: '#7282ff' }}
                              onClick={(e) => handleSpeak(effectiveExample, e)}
                              onTouchStart={(e) => e.stopPropagation()}
                              title="Nghe ví dụ (E)"
                            >
                              <Volume2 size={16} />
                            </button>
                          </div>
                          {effectiveExampleVi ? (
                            <div className="example-vi" style={{ marginTop: 4, color: 'var(--text-secondary, #939bb4)', fontSize: '13px', fontStyle: 'italic', whiteSpace: 'pre-line' }}>
                              <strong style={{ fontStyle: 'normal', color: 'var(--text-secondary)' }}>Dịch: </strong>
                              {effectiveExampleVi}
                            </div>
                          ) : (
                            <button
                              type="button"
                              className="btn-translate-example"
                              style={{ marginTop: 4, alignSelf: 'flex-start' }}
                              onClick={(e) => handleTranslateCardExample(currentCard, e, effectiveExample)}
                              onTouchStart={(e) => e.stopPropagation()}
                              disabled={translatingCardId === currentCard.id}
                              title="Dịch câu ví dụ sang tiếng Việt"
                            >
                              {translatingCardId === currentCard.id ? (
                                <>
                                  <Loader2 size={12} className="spin-icon" />
                                  <span>Đang dịch...</span>
                                </>
                              ) : (
                                <>
                                  <Languages size={12} />
                                  <span>Dịch ví dụ</span>
                                </>
                              )}
                            </button>
                          )}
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
                            onError={(e) => {
                              e.target.style.display = 'none';
                            }}
                          />
                        </div>
                      )}
                      <div className="card-def-text">
                        {effectiveDefinition}
                        {effectivePos && !parsedFront?.pos && (
                          <span className="pos-pill-badge" style={{ marginLeft: 8, verticalAlign: 'middle' }} title={effectivePos.full}>
                            <span className="pos-tag">({effectivePos.tag})</span>
                            <span className="pos-label-vi">{effectivePos.label}</span>
                          </span>
                        )}
                      </div>

                      {effectiveExample && (
                        <div className="card-example-box">
                          <div className="example-en">
                            <span>"{effectiveExample}"</span>
                            <button
                              type="button"
                              className="btn btn-icon btn-ghost"
                              style={{ padding: 4, width: 28, height: 28, minWidth: 28, borderRadius: '50%', color: '#7282ff' }}
                              onClick={(e) => handleSpeak(effectiveExample, e)}
                              onTouchStart={(e) => e.stopPropagation()}
                              title="Nghe ví dụ (E)"
                            >
                              <Volume2 size={16} />
                            </button>
                          </div>
                          {effectiveExampleVi ? (
                            <div className="example-vi" style={{ marginTop: 4, color: 'var(--text-secondary, #939bb4)', fontSize: '13px', fontStyle: 'italic', whiteSpace: 'pre-line' }}>
                              <strong style={{ fontStyle: 'normal', color: 'var(--text-secondary)' }}>Dịch: </strong>
                              {effectiveExampleVi}
                            </div>
                          ) : (
                            <button
                              type="button"
                              className="btn-translate-example"
                              style={{ marginTop: 4, alignSelf: 'flex-start' }}
                              onClick={(e) => handleTranslateCardExample(currentCard, e, effectiveExample)}
                              onTouchStart={(e) => e.stopPropagation()}
                              disabled={translatingCardId === currentCard.id}
                              title="Dịch câu ví dụ sang tiếng Việt"
                            >
                              {translatingCardId === currentCard.id ? (
                                <>
                                  <Loader2 size={12} className="spin-icon" />
                                  <span>Đang dịch...</span>
                                </>
                              ) : (
                                <>
                                  <Languages size={12} />
                                  <span>Dịch ví dụ</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Quizlet Control Bar */}
          <div className="srs-action-bar-wrapper">
            <div className="quizlet-control-bar">
              {/* Bên trái: Nút Hoàn tác (nằm bên trái nút [ ✕ Chưa thuộc ]) */}
              <div className="quizlet-ctrl-side quizlet-ctrl-left">
                <button
                  type="button"
                  className="quizlet-action-round-btn btn-card-undo"
                  onClick={handleUndo}
                  disabled={!canUndo}
                  title="Hoàn tác (Ctrl+Z)"
                  aria-label="Hoàn tác (Ctrl+Z)"
                >
                  <RotateCcw size={18} />
                </button>
              </div>

              {/* Cụm giữa: Nút tròn đỏ [ ✕ ] kèm chữ Chưa thuộc, Bộ đếm, Nút tròn xanh [ ✓ ] kèm chữ Thuộc */}
              <div className="quizlet-ctrl-center" style={{ alignItems: 'flex-start', gap: 16 }}>
                <div className="srs-btn-wrapper" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                  <button
                    type="button"
                    className="srs-round-btn btn-again"
                    onClick={() => handleRate(false)}
                    title="Chưa thuộc (1 / ←)"
                    aria-label="Chưa thuộc (1 / ←)"
                  >
                    <X size={22} strokeWidth={2.5} />
                  </button>
                  <span className="srs-round-btn-label" style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent-red)' }}>
                    Chưa thuộc
                  </span>
                </div>

                <div className="quizlet-counter" style={{ marginTop: 8 }}>
                  {currentIndex + 1} / {totalCards || 1}
                </div>

                <div className="srs-btn-wrapper" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                  <button
                    type="button"
                    className="srs-round-btn btn-good"
                    onClick={() => handleRate(true)}
                    title="Thuộc (2 / →)"
                    aria-label="Thuộc (2 / →)"
                  >
                    <Check size={22} strokeWidth={2.5} />
                  </button>
                  <span className="srs-round-btn-label" style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent-green)' }}>
                    Thuộc
                  </span>
                </div>
              </div>

              {/* Cụm bên phải: Xáo trộn, Toàn màn hình */}
              <div className="quizlet-ctrl-side quizlet-ctrl-right">
                <button
                  type="button"
                  className="quizlet-action-round-btn"
                  onClick={handleShuffle}
                  title="Xáo trộn thứ tự thẻ"
                  aria-label="Xáo trộn thứ tự thẻ"
                >
                  <Shuffle size={18} />
                </button>

                <button
                  type="button"
                  className="quizlet-action-round-btn"
                  onClick={() => setIsFocusMode(true)}
                  title="Toàn màn hình / Chế độ tập trung"
                  aria-label="Toàn màn hình / Chế độ tập trung"
                >
                  <Maximize2 size={18} />
                </button>
              </div>
            </div>
          </div>

          {/* Secondary Controls Bar (Hidden in Focus Mode) */}
          {!isFocusMode && (
            <div
              className="secondary-controls-bar"
              style={{
                display: 'flex',
                justifyContent: 'center',
                gap: 10,
                marginTop: 10,
                flexWrap: 'wrap',
              }}
            >
              {(reviewedCount > 0 || reviewQueue.length < initialQueueCount) && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleRestartSession}
                  title="Bỏ qua tiến trình dở dang, học lại từ đầu toàn bộ thẻ"
                >
                  <RotateCcw size={14} />
                  <span>Học lại từ đầu</span>
                </button>
              )}

              <button
                type="button"
                className={`btn btn-sm ${autoPlay ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => {
                  const nextVal = !autoPlay;
                  setAutoPlay(nextVal);
                  try {
                    localStorage.setItem('fastlearning_autoplay', String(nextVal));
                  } catch {}
                  toast(nextVal ? 'Đã bật tự động phát âm.' : 'Đã tắt tự động phát âm.', { type: 'info', key: 'autoplay_toggle' });
                }}
                title="Tự động phát âm từ vựng khi chuyển sang thẻ mới hoặc lật về tiếng Anh"
              >
                {autoPlay ? <Volume2 size={14} /> : <VolumeX size={14} />}
                <span>{autoPlay ? 'Tự động phát âm: Đang bật' : 'Tự động phát âm'}</span>
              </button>

              {onOpenHandsFree && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={onOpenHandsFree}
                  title="Luyện nghe rảnh tay — tự động lướt và phát âm từng từ kèm ví dụ"
                  style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                >
                  <Headphones size={14} />
                  <span>Rảnh tay</span>
                </button>
              )}
            </div>
          )}
        </>
      )}

      {/* Terms List Below Flashcard (Shown in normal mode, hidden in focus mode) */}
      {!isFocusMode && (
        <div className="learn-mode-terms-section" style={{ marginTop: 32 }}>
          <TermsList
            cards={set?.cards || []}
            set={set}
            onSaveSet={handleSaveSetFromTermsList}
            onToggleStar={onToggleStar}
            onDeleteCard={onDeleteCard}
            onAddCard={onAddCard}
            onUpdateCard={handleUpdateCardLocal}
            onUpdateCardIpa={handleUpdateCardIpaLocal}
            onOpenSettings={onOpenSettings}
          />
        </div>
      )}

      {/* Quick Edit Card Modal */}
      {editingCard && (
        <div className="modal-overlay" onClick={() => setEditingCard(null)}>
          <div
            className="modal-dialog"
            style={{ maxWidth: 540 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h3 className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Pencil size={18} />
                <span>Chỉnh sửa thẻ từ vựng</span>
              </h3>
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                onClick={() => setEditingCard(null)}
                title="Đóng"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveEditCard}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div className="import-meta-grid" style={{ marginBottom: 0 }}>
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label">Từ tiếng Anh (*)</label>
                    <input
                      type="text"
                      className="form-input"
                      value={editWord}
                      onChange={(e) => {
                        const val = e.target.value;
                        const parsed = parseCardTerm(val);
                        if (parsed.pos) {
                          setEditWord(parsed.cleanWord);
                          setEditPos(parsed.pos.tag);
                        } else {
                          setEditWord(val);
                        }
                      }}
                      placeholder="VD: abandon, elaborate..."
                      required
                      autoFocus
                    />
                  </div>
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label">Loại từ</label>
                    <select
                      className="form-select"
                      value={editPos}
                      onChange={(e) => setEditPos(e.target.value)}
                    >
                      <option value="">-- Không --</option>
                      <option value="n">(n) Danh từ</option>
                      <option value="v">(v) Động từ</option>
                      <option value="adj">(adj) Tính từ</option>
                      <option value="adv">(adv) Trạng từ</option>
                      <option value="phrase">(phrase) Cụm từ</option>
                      <option value="idiom">(idiom) Thành ngữ</option>
                      <option value="prep">(prep) Giới từ</option>
                    </select>
                  </div>
                </div>

                <div className="form-group" style={{ margin: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <label className="form-label" style={{ margin: 0 }}>Cách đọc</label>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ fontSize: 12, padding: '2px 8px', height: 'auto', color: 'var(--accent-blue)' }}
                      disabled={loadingEditIpa || !editWord.trim()}
                      onClick={async () => {
                        if (!editWord.trim()) return;
                        setLoadingEditIpa(true);
                        try {
                          const map = await fetchBatchPhonetics([editWord.trim()]);
                          if (map[editWord.trim()]) {
                            setEditIpa(map[editWord.trim()]);
                          }
                        } catch (err) {
                          console.error('Fetch IPA error:', err);
                        } finally {
                          setLoadingEditIpa(false);
                        }
                      }}
                    >
                      {loadingEditIpa ? 'Đang tra...' : '⚡ Tra cách đọc'}
                    </button>
                  </div>
                  <input
                    type="text"
                    className="form-input"
                    value={editIpa}
                    onChange={(e) => setEditIpa(e.target.value)}
                    placeholder="VD: /əˈbæn.dən/"
                  />
                </div>

                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label">Nghĩa tiếng Việt (*)</label>
                  <textarea
                    className="form-input"
                    rows={2}
                    style={{ height: 'auto', padding: '8px 12px' }}
                    value={editDef}
                    onChange={(e) => setEditDef(e.target.value)}
                    placeholder="VD: từ bỏ, ruồng bỏ..."
                    required
                  />
                </div>

                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label">Câu ví dụ tiếng Anh</label>
                  <input
                    type="text"
                    className="form-input"
                    value={editExample}
                    onChange={(e) => setEditExample(e.target.value)}
                    placeholder="VD: They had to abandon their car in the snow."
                  />
                </div>

                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label">Dịch câu ví dụ</label>
                  <input
                    type="text"
                    className="form-input"
                    value={editExampleVi}
                    onChange={(e) => setEditExampleVi(e.target.value)}
                    placeholder="VD: Họ đã phải bỏ xe lại trong tuyết."
                  />
                </div>
              </div>

              <div className="modal-footer" style={{ padding: '16px 24px', display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setEditingCard(null)}
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  style={{ padding: '8px 20px' }}
                >
                  Lưu thay đổi
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default React.memo(LearnMode);
