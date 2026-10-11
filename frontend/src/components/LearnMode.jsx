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
import { parseCardTerm } from '../services/termParser';
import { playAudio, fetchBatchPhonetics, translateExample, prewarmAudio } from '../services/api';
import { audioPrefetchManager } from '../services/audioPrefetchManager';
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
import { toast } from '../services/toast';
import { useModalGuards } from '../hooks/useModalGuards';
import {
  saveSessionProgress,
  getSessionProgress,
  clearSessionProgress,
} from '../services/storage';

// Pure helper to compute initial queue taking saved session progress into account
function computeInitialSessionQueue(scope, cardsList, dueList, currentSetId) {
  const safeCards = Array.isArray(cardsList) ? cardsList.filter((c) => Boolean(c && c.id)) : [];
  const safeDue = Array.isArray(dueList) ? dueList.filter((c) => Boolean(c && c.id)) : [];

  const baseList = scope === 'due'
    ? (safeDue.length > 0 ? [...safeDue] : [...safeCards])
    : [...safeCards];

  const totalCards = baseList.length;

  if (!currentSetId || (typeof currentSetId !== 'string' && typeof currentSetId !== 'number')) {
    return { queue: baseList, initialCount: totalCards, reviewed: 0 };
  }

  const saved = currentSetId ? getSessionProgress(currentSetId) : null;
  if (
    saved &&
    typeof saved === 'object' &&
    (!saved.scope || saved.scope === scope) &&
    Array.isArray(saved.remainingCardIds) &&
    saved.remainingCardIds.length > 0
  ) {
    const cardMap = new Map(safeCards.map((c) => [String(c.id), c]));
    const seenRestoredIds = new Set();
    const restored = [];
    for (const rawId of saved.remainingCardIds) {
      if (rawId === null || rawId === undefined) continue;
      const strId = String(rawId).trim();
      if (!strId || seenRestoredIds.has(strId)) continue;
      const card = cardMap.get(strId);
      if (card && card.id) {
        seenRestoredIds.add(strId);
        restored.push(card);
      }
    }

    if (restored.length > 0) {
      const initialCount = totalCards;
      const validStudiedCount = Array.isArray(saved.studiedCardIds)
        ? saved.studiedCardIds.filter((id) => cardMap.has(String(id))).length
        : 0;
      const reviewed = validStudiedCount > 0
        ? validStudiedCount
        : Math.max(0, initialCount - restored.length);
      return {
        queue: restored,
        initialCount,
        reviewed,
      };
    }
  }

  return { queue: baseList, initialCount: totalCards, reviewed: 0 };
}

function LearnMode({
  set,
  sets,
  initialScope = 'all',
  onSelectSet,
  onUpdateSets,
  onToggleStar,
  autoPlayDefault = false,
  onCardChange,
  cardFrontSide = 'term',
  onUpdateCardIpa,
  onDeleteCard,
  onAddCard,
  onUpdateCard,
  onOpenSettings,
  recentLearnedCards = [],
  onSaveRecentLearned,
  onStartSetDue,
  onOpenFeedback,
  onOpenHandsFree,
}) {
  const isDefinitionFirst = cardFrontSide === 'definition';
  const [todayStr, setTodayStr] = useState(() => getTodayDateString());

  // Tự động làm mới ngày khi ứng dụng chạy qua nửa đêm
  useEffect(() => {
    const interval = setInterval(() => {
      const nowStr = getTodayDateString();
      setTodayStr((prev) => (prev !== nowStr ? nowStr : prev));
    }, 60000);
    return () => clearInterval(interval);
  }, []);

  const [isFocusMode, setIsFocusMode] = useState(false);
  const [studyScope, setStudyScope] = useState(initialScope);
  const [sessionLearnedCards, setSessionLearnedCards] = useState([]);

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

  // Session queue of cards to study: based on initialScope and saved session progress
  const [sessionInit] = useState(() =>
    computeInitialSessionQueue(initialScope, initializedCards, dueCardsList, set?.id)
  );
  const [reviewQueue, setReviewQueue] = useState(sessionInit.queue);
  const [initialQueueCount, setInitialQueueCount] = useState(sessionInit.initialCount);
  const [reviewedCount, setReviewedCount] = useState(sessionInit.reviewed);
  const [isFlipped, setIsFlipped] = useState(false);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [audioError, setAudioError] = useState(null);
  const [loadingIpaId, setLoadingIpaId] = useState(null);
  const [translatingCardId, setTranslatingCardId] = useState(null);
  const [autoPlay, setAutoPlay] = useState(autoPlayDefault);
  const [dragOffset, setDragOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [swipeDirection, setSwipeDirection] = useState(null);

  const prevSetIdRef = useRef(set?.id);
  const prevScopeRef = useRef(initialScope);
  const hasInitializedDeckRef = useRef(Boolean(set?.cards && set.cards.length > 0));
  const prevCardIdRef = useRef(null);
  const prevShowingEnglishRef = useRef(false);
  const relearnFlagsRef = useRef(new Map()); // cardId -> count of consecutive correct passes (0 or 1)
  const knownSetCardIdsRef = useRef(new Set(set?.cards?.map((c) => c.id) || []));
  const weakCardIdsRef = useRef(new Set()); // cardId set of words marked as weak/unknown during session
  const reviewQueueLengthRef = useRef(0); // perf: avoid reviewQueue.length in handleRate deps
  const lastRatedCardRef = useRef(null); // guard chống double-fire: cùng 1 object thẻ (chưa kịp re-render) thì bỏ qua lần 2

  // Sync when set or initialScope changes, or when cards load for active set
  useEffect(() => {
    const isNewSet = set?.id !== prevSetIdRef.current;
    const isNewScope = initialScope !== prevScopeRef.current;
    const isFirstCardLoad = !hasInitializedDeckRef.current && Boolean(set?.cards && set.cards.length > 0);

    if (isNewSet || isNewScope || isFirstCardLoad) {
      prevSetIdRef.current = set?.id;
      prevScopeRef.current = initialScope;
      if (set?.cards && set.cards.length > 0) {
        hasInitializedDeckRef.current = true;
      }
      knownSetCardIdsRef.current = new Set(set?.cards?.map((c) => c.id) || []);
      weakCardIdsRef.current.clear();
      relearnFlagsRef.current.clear();
      lastRatedCardRef.current = null;
      
      const { queue, initialCount, reviewed } = computeInitialSessionQueue(
        initialScope,
        initializedCards,
        dueCardsList,
        set?.id
      );

      setStudyScope(initialScope);
      setSessionLearnedCards([]);
      setReviewQueue(queue);
      setInitialQueueCount(initialCount);
      setReviewedCount(reviewed);
      setIsFlipped(false);
      prevCardIdRef.current = null;
      prevShowingEnglishRef.current = false;
    }
  }, [set?.id, set?.cards, initialScope, initializedCards, dueCardsList]);

  // Sync reviewQueue cards with set.cards updates (new cards addition, edits, deletions, IPA)
  useEffect(() => {
    if (!set?.cards) return;
    const currentCards = set.cards;
    const newCards = currentCards.filter((c) => !knownSetCardIdsRef.current.has(c.id));
    knownSetCardIdsRef.current = new Set(currentCards.map((c) => c.id));

    setReviewQueue((prevQueue) => {
      const cardMap = new Map(currentCards.map((c) => [c.id, c]));
      const filtered = prevQueue.filter((c) => cardMap.has(c.id));
      const updatedQueue = filtered.map((c) => {
        const live = cardMap.get(c.id);
        if (!live) return c;
        return { ...c, ...live };
      });

      if (newCards.length > 0) {
        const initializedNew = newCards.map((c) => initCardSRS(c, todayStr));
        return [...updatedQueue, ...initializedNew];
      }
      return updatedQueue;
    });

    if (newCards.length > 0) {
      setInitialQueueCount((prev) => prev + newCards.length);
    }
  }, [set?.cards, todayStr]);

  // Prefetch: nạp deck Học vào manager 1 lần khi đổi bộ (key theo set.id, không theo object identity)
  useEffect(() => {
    audioPrefetchManager.setCards(initializedCards);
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

  // Current active card in queue, merged with liveCardData from set.cards for instant reactivity (IPA, stars, edits)
  const rawCurrentCard = reviewQueue[0] || null;
  const liveCardData = useMemo(
    () => set?.cards?.find((c) => c.id === rawCurrentCard?.id) ?? null,
    [set?.cards, rawCurrentCard?.id]
  );
  const currentCard = useMemo(() => {
    if (!rawCurrentCard) return null;
    return {
      ...rawCurrentCard,
      ...(liveCardData || {}),
      ipa: liveCardData?.ipa || rawCurrentCard?.ipa || '',
    };
  }, [rawCurrentCard, liveCardData]);
  const parsedFront = useMemo(
    () => currentCard ? parseCardTerm(currentCard.term) : null,
    [currentCard?.term]
  );
  const displayIpa = useMemo(() => {
    if (!currentCard?.ipa) return '';
    const rawIpa = currentCard.ipa.trim();
    if (parsedFront?.exampleText && parsedFront?.cleanWord) {
      const cleanWordCount = parsedFront.cleanWord.trim().split(/\s+/).length;
      const inner = rawIpa.replace(/^\/|\/$/g, '').trim();
      const ipaWords = inner.split(/\s+/);
      if (ipaWords.length > cleanWordCount * 2) {
        return `/${ipaWords.slice(0, cleanWordCount).join(' ')}/`;
      }
    }
    return rawIpa;
  }, [currentCard?.ipa, parsedFront?.cleanWord, parsedFront?.exampleText]);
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

  // Notify parent of card change
  useEffect(() => {
    if (onCardChange && currentCard) {
      const fullCards = set?.cards || [];
      const idx = fullCards.findIndex((c) => c.id === currentCard.id);
      if (idx !== -1) {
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
        setAudioError(err.message || 'Lỗi kết nối Azure TTS');
      } finally {
        setIsPlayingAudio(false);
      }
    },
    []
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
        setReviewQueue((prev) =>
          prev.map((c) => (c.id === card.id ? { ...c, ipa } : c))
        );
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
      setReviewQueue((prev) =>
        prev.map((c) => (c.id === cardId ? { ...c, ipa } : c))
      );
    },
    [onUpdateCardIpa]
  );

  // Wrapped onUpdateCard handler to sync both parent state and local reviewQueue
  const handleUpdateCardLocal = useCallback(
    (updatedCard) => {
      if (onUpdateCard) {
        onUpdateCard(updatedCard);
      }
      setReviewQueue((prev) =>
        prev.map((c) => (c.id === updatedCard.id ? { ...c, ...updatedCard } : c))
      );
    },
    [onUpdateCard]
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
    setEditPos(parsed.pos?.tag || '');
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
    setIsFlipped((prev) => !prev);
  }, []);

  // Shuffle current queue
  const handleShuffle = useCallback(() => {
    setReviewQueue((prev) => {
      const shuffled = [...prev].sort(() => Math.random() - 0.5);
      return shuffled;
    });
    setIsFlipped(false);
  }, []);

  // Restart session from scratch
  const handleRestartSession = useCallback(() => {
    if (!set?.id) return;
    clearSessionProgress(set.id);
    weakCardIdsRef.current.clear();
    relearnFlagsRef.current.clear();
    lastRatedCardRef.current = null;
    const baseList = studyScope === 'due'
      ? (dueCardsList.length > 0 ? [...dueCardsList] : [...initializedCards])
      : [...initializedCards];
    setReviewQueue(baseList);
    setInitialQueueCount(baseList.length);
    setReviewedCount(0);
    setIsFlipped(false);
    toast('Đã làm mới phiên học từ đầu', { type: 'info' });
  }, [set?.id, studyScope, dueCardsList, initializedCards]);

  // Toggle star handler with instant local queue sync
  const handleToggleCardStar = useCallback(
    (cardId, e) => {
      if (e) e.stopPropagation();
      if (!cardId) return;

      if (onToggleStar) {
        onToggleStar(cardId);
      }

      setReviewQueue((prev) =>
        prev.map((c) => (c.id === cardId ? { ...c, isStarred: !c.isStarred } : c))
      );
    },
    [onToggleStar]
  );

  // Rate card: isKnown = true (Thuộc) or false (Chưa thuộc)
  // Keep queue length in ref so handleRate deps don't include reviewQueue.length
  reviewQueueLengthRef.current = reviewQueue.length;
  const handleRate = useCallback(
    (isKnown) => {
      try {
        prewarmAudio();
      } catch {
        // Non-blocking: audio prewarm failure never stops study session
      }
      if (!currentCard || !set) return;

      // Chặn double-fire: click đúp / giữ phím / swipe+click gọi 2 lần trước khi
      // re-render — lần 2 thấy cùng object currentCard cũ (stale closure) nên bỏ qua.
      // So sánh object (không phải id + thời gian) nên không chặn nhầm lần Thuộc thứ 2
      // hợp lệ ở cuối bộ (thẻ chèn lại là object mới sau re-render).
      // Nếu không chặn, lần 2 sẽ slice mất thẻ kế tiếp và nhân đôi thẻ hiện tại
      // -> lặp cùng 1 ảnh 2 lần liên tiếp + mất thẻ khỏi hàng đợi.
      if (lastRatedCardRef.current === currentCard) return;
      lastRatedCardRef.current = currentCard;

      const hasFlag = relearnFlagsRef.current.has(currentCard.id);
      const currentFlags = hasFlag ? relearnFlagsRef.current.get(currentCard.id) : 0;

      // Nếu là lần đầu bấm Thuộc khi đang dính cờ củng cố: CHƯA thăng cấp SRS
      const isIntermediateRelearn = isKnown && hasFlag && currentFlags === 0;

      let nextSRS;
      if (isIntermediateRelearn) {
        nextSRS = {
          ...currentCard.srs,
          lastReviewedDate: todayStr,
        };
      } else {
        nextSRS = calculateNextReviewIPU(currentCard.srs, isKnown, todayStr);
      }

      // Persist updated SRS state to sets (supporting originSetId for global due mode)
      const targetSetId = currentCard.originSetId || set.id;
      const updatedSets = sets.map((s) => {
        if (s.id !== targetSetId) return s;
        const updatedCards = s.cards.map((c) =>
          c.id === currentCard.id ? { ...c, srs: nextSRS } : c
        );
        return { ...s, cards: updatedCards };
      });
      onUpdateSets(updatedSets);

      setIsFlipped(false);
      setReviewedCount((prev) => prev + 1);

      // Record study activity to streak
      if (isKnown) {
        recordStudyActivity(1);
      }

      // Reset state tracking refs when advancing
      prevCardIdRef.current = null;
      prevShowingEnglishRef.current = false;

      // Two-Flag Relearning Queue Management:
      const willReinsert = !isKnown || (hasFlag && currentFlags === 0);
      if (!isKnown) {
        // ❌ CHƯA THUỘC: Đánh dấu từ yếu và đặt cờ = 0 (reset cờ nếu đã có 1)
        weakCardIdsRef.current.add(currentCard.id);
        relearnFlagsRef.current.set(currentCard.id, 0);
      } else if (hasFlag && currentFlags === 0) {
        // ✅ THUỘC lần 1 sau khi từng chưa thuộc: Tăng lên 1 cờ, chèn lại củng cố
        relearnFlagsRef.current.set(currentCard.id, 1);
      } else {
        // ✅ THUỘC thành thạo: 2 cờ liên tiếp hoặc thuộc ngay từ đầu
        if (hasFlag) {
          relearnFlagsRef.current.delete(currentCard.id);
        }
        setSessionLearnedCards((prev) => {
          if (prev.some((c) => c.id === currentCard.id)) return prev;
          const updated = [...prev, currentCard];
          if (onSaveRecentLearned) onSaveRecentLearned(updated);
          return updated;
        });
      }

      // Đảm bảo SRS luôn là object hợp lệ, phòng hộ null/undefined
      const safeSRS = (nextSRS && typeof nextSRS === 'object')
        ? nextSRS
        : (currentCard.srs && typeof currentCard.srs === 'object')
          ? currentCard.srs
          : {};

      setReviewQueue((prevQueue) => {
        const nextQ = prevQueue.slice(1);
        let cardToReinsert = null;
        if (!isKnown) {
          cardToReinsert = { ...currentCard, srs: safeSRS, relearnProgress: 0 };
        } else if (hasFlag && currentFlags === 0) {
          cardToReinsert = { ...currentCard, srs: safeSRS, relearnProgress: 1 };
        }

        if (cardToReinsert) {
          if (nextQ.length === 0) {
            nextQ.push(cardToReinsert);
          } else {
            const minOffset = Math.min(2, nextQ.length);
            const maxOffset = Math.min(10, nextQ.length);
            const randomOffset = Math.floor(Math.random() * (maxOffset - minOffset + 1)) + minOffset;
            nextQ.splice(randomOffset, 0, cardToReinsert);
          }
        }

        if (set?.id) {
          if (nextQ.length === 0) {
            clearSessionProgress(set.id);
          } else {
            const studiedIds = !willReinsert
              ? Array.from(new Set([...(sessionLearnedCards || []).map((c) => c.id), currentCard.id]))
              : (sessionLearnedCards || []).map((c) => c.id);
            saveSessionProgress(set.id, {
              remainingCardIds: nextQ.map((c) => c.id),
              studiedCardIds: studiedIds,
              scope: studyScope,
              date: todayStr,
            });
          }
        }
        return nextQ;
      });

      // Check if finished
      if (!willReinsert && reviewQueueLengthRef.current <= 1) {
        try {
          confetti({
            particleCount: 80,
            spread: 80,
            ticks: 60,
            origin: { y: 0.6 },
          });
        } catch (e) {}
      }
    },
    [currentCard, set, sets, todayStr, studyScope, onUpdateSets, onSaveRecentLearned]
  );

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
  }, []);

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

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) ||
        e.target.isContentEditable ||
        editingCard
      ) {
        return;
      }

      if (reviewQueue.length === 0) {
        if (e.code === 'Space' || e.key === 'r' || e.key === 'R') {
          e.preventDefault();
          if (weakCardIdsRef.current.size > 0) {
            handleStudyWeakCards();
          } else {
            handleStudyAllCards();
          }
        }
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        handleFlip();
      } else if (e.key === '1' || e.key === 'ArrowLeft') {
        e.preventDefault();
        handleRate(false); // Chưa thuộc
      } else if (e.key === '2' || e.key === 'ArrowRight') {
        e.preventDefault();
        handleRate(true); // Thuộc
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        // Speak English word
        const isShowingEnglish = !isDefinitionFirst ? !isFlipped : isFlipped;
        if (isShowingEnglish && (parsedFront?.cleanWord || currentCard?.term)) {
          handleSpeak(parsedFront?.cleanWord || currentCard?.term);
        }
      } else if (e.key === 'e' || e.key === 'E') {
        e.preventDefault();
        const ex = currentCard?.example || parsedFront?.exampleText;
        if (ex) {
          handleSpeak(ex);
        }
      } else if (e.key === 'x' || e.key === 'X') {
        e.preventDefault();
        if (currentCard) {
          handleToggleCardStar(currentCard.id);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleFlip, handleRate, handleSpeak, parsedFront, currentCard, isDefinitionFirst, isFlipped, handleToggleCardStar]);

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

  // Scope handlers
  const handleStudyAllCards = () => {
    weakCardIdsRef.current.clear();
    relearnFlagsRef.current.clear();
    lastRatedCardRef.current = null;
    setStudyScope('all');
    setReviewQueue([...initializedCards]);
    setInitialQueueCount(initializedCards.length);
    setReviewedCount(0);
    setIsFlipped(false);
    prevCardIdRef.current = null;
    prevShowingEnglishRef.current = false;
  };

  const handleStudyWeakCards = () => {
    const weakCards = initializedCards.filter((c) => weakCardIdsRef.current.has(c.id));
    if (weakCards.length === 0) return;
    weakCardIdsRef.current.clear();
    relearnFlagsRef.current.clear();
    lastRatedCardRef.current = null;
    setStudyScope('weak');
    setReviewQueue([...weakCards]);
    setInitialQueueCount(weakCards.length);
    setReviewedCount(0);
    setIsFlipped(false);
    prevCardIdRef.current = null;
    prevShowingEnglishRef.current = false;
  };

  const handleStudyDueCards = () => {
    setStudyScope('due');
    lastRatedCardRef.current = null;
    const queue = [...dueCardsList];
    setReviewQueue(queue);
    setInitialQueueCount(queue.length);
    setReviewedCount(0);
    setIsFlipped(false);
    prevCardIdRef.current = null;
    prevShowingEnglishRef.current = false;
  };

  const handleStudyStarredCards = () => {
    setStudyScope('starred');
    lastRatedCardRef.current = null;
    const queue = [...starredCardsList];
    setReviewQueue(queue);
    setInitialQueueCount(queue.length);
    setReviewedCount(0);
    setIsFlipped(false);
    prevCardIdRef.current = null;
    prevShowingEnglishRef.current = false;
  };

  const handleStudySessionLearnedCards = () => {
    const cardsToStudy = sessionLearnedCards.length > 0 ? sessionLearnedCards : recentLearnedCards;
    if (cardsToStudy.length === 0) return;
    setStudyScope('recent');
    lastRatedCardRef.current = null;
    setReviewQueue([...cardsToStudy]);
    setInitialQueueCount(cardsToStudy.length);
    setReviewedCount(0);
    setIsFlipped(false);
    prevCardIdRef.current = null;
    prevShowingEnglishRef.current = false;
  };

  // Progress percentage (unique: mỗi thẻ tính 1 lần, không nhân đôi thẻ học lại)
  const reviewedUnique = Math.max(0, initialQueueCount - reviewQueue.length);
  const progressPercent = Math.min(
    100,
    Math.round((reviewedUnique / Math.max(1, initialQueueCount)) * 100)
  );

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
          >
            <ArrowLeft size={24} />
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
                <span className="pill-val text-success">{(srsStats.stage3Count || 0) + (srsStats.stage4Count || 0) + (srsStats.stage5Count || 0) + (srsStats.masteredCount || 0)} từ</span>
              </div>
            </div>

            {/* Học lại (phạm vi: chỉ bộ đang học) — đặt trên danh sách bộ đến hạn để khỏi cuộn */}
            <div className="resume-actions" style={{ marginTop: 24, display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
              {weakCardIdsRef.current.size > 0 && (
                <button
                  type="button"
                  className="btn btn-warning weak-restart-btn"
                  onClick={handleStudyWeakCards}
                  title="Học lại các từ chưa thuộc trong phiên này"
                >
                  Học lại các từ còn yếu ({weakCardIdsRef.current.size})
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
                        title="Nghe phát âm (S)"
                      >
                        <Volume2 size={22} />
                      </button>
                    )}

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
                      onClick={(e) => {
                        e.stopPropagation();
                        if (onOpenFeedback && currentCard) {
                          onOpenFeedback({
                            cardId: currentCard.id,
                            cardTerm: currentCard.term,
                            setTitle: set?.title,
                          });
                        }
                      }}
                      onTouchStart={(e) => e.stopPropagation()}
                      title="Báo lỗi thẻ này (phát âm, nghĩa, chính tả)"
                    >
                      <Flag size={18} />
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

                    {!isFocusMode && (
                      <button
                        type="button"
                        className="btn btn-icon btn-focus-trigger"
                        onClick={(e) => {
                          e.stopPropagation();
                          setIsFocusMode(true);
                        }}
                        title="Toàn màn hình"
                      >
                        <Maximize2 size={20} />
                      </button>
                    )}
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
                        <span className="card-main-word">{parsedFront?.cleanWord || currentCard.term}</span>
                        {parsedFront?.pos && (
                          <span className="pos-pill-badge" title={parsedFront.pos.full}>
                            <span className="pos-tag">({parsedFront.pos.tag})</span>
                            <span className="pos-label-vi">{parsedFront.pos.label}</span>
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
                      {(parsedFront?.exampleText || currentCard.example) && (
                        <div className="card-example-box" style={{ marginTop: 14 }}>
                          <div className="example-en">
                            <span>"{parsedFront?.exampleText || currentCard.example}"</span>
                            <button
                              type="button"
                              className="btn btn-icon btn-ghost"
                              style={{ padding: 4, width: 28, height: 28, minWidth: 28, borderRadius: '50%', color: '#7282ff' }}
                              onClick={(e) => handleSpeak(parsedFront?.exampleText || currentCard.example, e)}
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
                              onClick={(e) => handleTranslateCardExample(currentCard, e, parsedFront?.exampleText || currentCard.example)}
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
                    {/* Only show audio button on English face */}
                    {isDefinitionFirst && (
                      <button
                        type="button"
                        className={`btn btn-icon btn-audio ${isPlayingAudio ? 'playing' : ''}`}
                        onClick={(e) => handleSpeak(parsedFront?.cleanWord || currentCard.term, e)}
                        title="Nghe phát âm (S)"
                      >
                        <Volume2 size={22} />
                      </button>
                    )}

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
                      onClick={(e) => {
                        e.stopPropagation();
                        if (onOpenFeedback && currentCard) {
                          onOpenFeedback({
                            cardId: currentCard.id,
                            cardTerm: currentCard.term,
                            setTitle: set?.title,
                          });
                        }
                      }}
                      onTouchStart={(e) => e.stopPropagation()}
                      title="Báo lỗi thẻ này (phát âm, nghĩa, chính tả)"
                    >
                      <Flag size={18} />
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

                    {!isFocusMode && (
                      <button
                        type="button"
                        className="btn btn-icon btn-focus-trigger"
                        onClick={(e) => {
                          e.stopPropagation();
                          setIsFocusMode(true);
                        }}
                        title="Toàn màn hình"
                      >
                        <Maximize2 size={20} />
                      </button>
                    )}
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

                      {displayIpa && <div className="card-ipa-text">{displayIpa}</div>}

                      {(parsedFront?.exampleText || currentCard.example) && (
                        <div className="card-example-box" style={{ marginTop: 12 }}>
                          <div className="example-en">
                            <span>"{parsedFront?.exampleText || currentCard.example}"</span>
                            <button
                              type="button"
                              className="btn btn-icon btn-ghost"
                              style={{ padding: 4, width: 28, height: 28, minWidth: 28, borderRadius: '50%', color: '#7282ff' }}
                              onClick={(e) => handleSpeak(parsedFront?.exampleText || currentCard.example, e)}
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
                              onClick={(e) => handleTranslateCardExample(currentCard, e, parsedFront?.exampleText || currentCard.example)}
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
                      <div className="card-def-text">{currentCard.definition}</div>

                      {(currentCard.example || parsedFront?.exampleText) && (
                        <div className="card-example-box">
                          <div className="example-en">
                            <span>"{currentCard.example || parsedFront?.exampleText}"</span>
                            <button
                              type="button"
                              className="btn btn-icon btn-ghost"
                              style={{ padding: 4, width: 28, height: 28, minWidth: 28, borderRadius: '50%', color: '#7282ff' }}
                              onClick={(e) => handleSpeak(currentCard.example || parsedFront?.exampleText, e)}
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
                              onClick={(e) => handleTranslateCardExample(currentCard, e, currentCard.example || parsedFront?.exampleText)}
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

          {/* 2 IPU Spaced Repetition Evaluation Buttons */}
          <div className="srs-action-bar-wrapper" style={{ marginTop: 18 }}>
            <div
              className="srs-rating-buttons-grid"
              style={{
                gridTemplateColumns: '1fr 1fr',
                maxWidth: 540,
                margin: '0 auto',
                gap: 16,
              }}
            >
              {/* Button 1: CHƯA THUỘC (Phím 1) */}
              <button
                type="button"
                className="srs-btn srs-btn-again"
                onClick={() => handleRate(false)}
                title="Chưa thuộc từ này, giữ nguyên cấp độ và ôn lại cuối phiên (Phím 1)"
                style={{ padding: '16px 12px' }}
              >
                <span className="srs-btn-title">
                  Chưa thuộc
                </span>
                <span className="srs-hotkey-badge">1</span>
              </button>

              {/* Button 2: THUỘC (Phím 2) */}
              <button
                type="button"
                className="srs-btn srs-btn-good"
                onClick={() => handleRate(true)}
                title="Thuộc từ này, lần ôn sau lùi xa dần theo lịch 1→2→4→7→14→28 ngày (Phím 2)"
                style={{ padding: '16px 12px' }}
              >
                <span className="srs-btn-title">
                  Thuộc
                </span>
                <span className="srs-hotkey-badge">2</span>
              </button>
            </div>

            {/* Desktop Keyboard shortcuts hint bar */}
            <div
              className="keyboard-shortcuts-hint"
              style={{
                display: 'flex',
                justifyContent: 'center',
                alignItems: 'center',
                gap: 14,
                marginTop: 14,
                fontSize: 12,
                color: 'var(--text-secondary)',
              }}
            >
              <span><kbd className="kbd">←</kbd> / <kbd className="kbd">1</kbd> Chưa thuộc</span>
              <span>•</span>
              <span><kbd className="kbd">→</kbd> / <kbd className="kbd">2</kbd> Thuộc</span>
              <span>•</span>
              <span><kbd className="kbd">Space</kbd> Lật thẻ</span>
              <span>•</span>
              <span><kbd className="kbd">S</kbd> Nghe</span>
              <span>•</span>
              <span><kbd className="kbd">X</kbd> Gắn sao</span>
            </div>
          </div>

          {/* Secondary Controls Bar (Hidden in Focus Mode) */}
          {!isFocusMode && (
            <div
              className="secondary-controls-bar"
              style={{
                display: 'flex',
                justifyContent: 'center',
                gap: 12,
                marginTop: 16,
                flexWrap: 'wrap',
              }}
            >
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setIsFocusMode(true)}
                title="Mở chế độ học tập trung không phân tâm"
              >
                <Maximize2 size={14} />
                <span>Chế độ tập trung</span>
              </button>

              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleShuffle}
                title="Xáo trộn thứ tự các thẻ trong phiên học"
              >
                <Shuffle size={14} />
                <span>Xáo trộn</span>
              </button>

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
                onClick={() => setAutoPlay(!autoPlay)}
                title="Tự động phát âm từ vựng khi chuyển sang thẻ mới hoặc lật về tiếng Anh"
              >
                {autoPlay ? <Volume2 size={14} /> : <VolumeX size={14} />}
                <span>Tự động phát âm</span>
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
