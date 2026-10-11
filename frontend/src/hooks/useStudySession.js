import React, { useRef, useState, useEffect, useMemo } from 'react';
import {
  saveSessionProgress,
  getSessionProgress,
  clearSessionProgress,
} from '../services/storage.js';
import {
  getDueCards,
  calculateNextReviewIPU,
  getTodayDateString,
  initCardSRS,
} from '../services/srsEngine.js';

/**
 * Pure Study Session State Machine & Controller
 */
export class StudySession {
  constructor(options = {}) {
    this.options = options;
    this.setId = options.setId || options.set?.id || null;
    this.sets = options.sets || null;
    this.todayStr = options.todayStr || getTodayDateString();
    this.scope = options.initialScope || (options.isDailyDueMode ? 'due' : 'all');
    this.onUpdateSets = options.onUpdateSets || null;
    this.onSaveRecentLearned = options.onSaveRecentLearned || null;
    this.onFinish = options.onFinish || null;

    this.isFlipped = false;
    this.learnedIds = new Set();
    this.forgottenIds = new Set();
    this.sessionLearnedCards = [];
    this.reviewedCount = 0;
    this.listeners = new Set();
    this.lastRatedCard = null;

    const rawCards = options.cards || options.set?.cards || [];
    this.allCards = Array.isArray(rawCards)
      ? rawCards.filter((c) => Boolean(c && c.id)).map((c) => initCardSRS(c, this.todayStr))
      : [];

    this.initSession();
  }

  computeBaseList() {
    if (this.scope === 'due') {
      const due = getDueCards(this.allCards, this.todayStr);
      return due.length > 0 ? due : [...this.allCards];
    }
    if (this.scope === 'starred') {
      return this.allCards.filter((c) => Boolean(c.isStarred));
    }
    if (this.scope === 'weak') {
      const weak = this.allCards.filter((c) => this.forgottenIds.has(c.id));
      return weak.length > 0 ? weak : [...this.allCards];
    }
    if (this.scope === 'recent') {
      const recent = this.sessionLearnedCards.length > 0
        ? this.sessionLearnedCards
        : (this.options.recentLearnedCards || []);
      return recent.length > 0 ? recent : [...this.allCards];
    }
    return [...this.allCards];
  }

  initSession() {
    const baseList = this.computeBaseList();
    this.totalCards = baseList.length;

    // Check localStorage saved session progress
    if (this.setId) {
      const saved = getSessionProgress(this.setId);
      if (
        saved &&
        typeof saved === 'object' &&
        (!saved.scope || saved.scope === this.scope) &&
        Array.isArray(saved.remainingCardIds) &&
        saved.remainingCardIds.length > 0
      ) {
        const cardMap = new Map(this.allCards.map((c) => [String(c.id), c]));
        const restored = [];
        const seenIds = new Set();
        for (const rawId of saved.remainingCardIds) {
          if (rawId === null || rawId === undefined) continue;
          const strId = String(rawId).trim();
          if (!strId || seenIds.has(strId)) continue;
          const found = cardMap.get(strId);
          if (found) {
            seenIds.add(strId);
            restored.push(found);
          }
        }

        if (restored.length > 0) {
          this.activeQueue = restored;
          if (Array.isArray(saved.studiedCardIds)) {
            saved.studiedCardIds.forEach((id) => {
              if (id) this.learnedIds.add(String(id).trim());
            });
          }
          this.totalCards = baseList.length || (this.learnedIds.size + this.activeQueue.length);
          this.reviewedCount = this.learnedIds.size;
          return;
        }
      }
    }

    this.activeQueue = [...baseList];
  }

  get currentCard() {
    return this.activeQueue[0] || null;
  }

  get currentIndex() {
    return Math.max(0, this.totalCards - this.activeQueue.length);
  }

  get isFinished() {
    return this.activeQueue.length === 0;
  }

  get progressPercentage() {
    if (this.totalCards <= 0) return 100;
    return Math.min(100, Math.round((this.learnedIds.size / this.totalCards) * 100));
  }

  get isDailyDueMode() {
    return this.scope === 'due';
  }

  get sessionStats() {
    return {
      totalCards: this.totalCards,
      reviewedCount: this.reviewedCount,
      learnedCount: this.learnedIds.size,
      forgottenCount: this.forgottenIds.size,
      weakCount: this.forgottenIds.size,
      learnedCards: [...this.sessionLearnedCards],
      weakCardIds: new Set(this.forgottenIds),
    };
  }

  flip() {
    this.isFlipped = !this.isFlipped;
    this.notify();
    return this.isFlipped;
  }

  recordAnswer(isKnown) {
    if (!this.currentCard) return;
    const card = this.currentCard;

    // Chặn double-rate trên cùng 1 card instance
    if (this.lastRatedCard === card) return;
    this.lastRatedCard = card;

    this.reviewedCount += 1;
    this.isFlipped = false;

    // Tính toán SRS (khi Chưa thuộc -> giữ nguyên cấp độ SRS)
    const nextSRS = calculateNextReviewIPU(card.srs, isKnown, this.todayStr);

    // Cập nhật sets nếu có callback onUpdateSets và sets
    if (this.onUpdateSets && Array.isArray(this.sets)) {
      const targetSetId = card.originSetId || this.setId;
      const updatedSets = this.sets.map((s) => {
        if (s.id !== targetSetId) return s;
        const updatedCards = s.cards.map((c) =>
          c.id === card.id ? { ...c, srs: nextSRS } : c
        );
        return { ...s, cards: updatedCards };
      });
      this.onUpdateSets(updatedSets);
    }

    const nextQ = this.activeQueue.slice(1);

    if (isKnown) {
      this.learnedIds.add(card.id);
      if (!this.sessionLearnedCards.some((c) => c.id === card.id)) {
        this.sessionLearnedCards.push({ ...card, srs: nextSRS });
        if (this.onSaveRecentLearned) {
          this.onSaveRecentLearned([...this.sessionLearnedCards]);
        }
      }
    } else {
      // ❌ Chưa thuộc: giữ nguyên cấp độ SRS, đánh dấu forgottenIds
      this.forgottenIds.add(card.id);
      const cardToReinsert = { ...card, srs: nextSRS };

      // AGENTS.md 2.14: chèn lại thẻ vào vị trí từ 2 đến 10 vị trí tiếp theo trong activeQueue
      if (nextQ.length === 0) {
        nextQ.push(cardToReinsert);
      } else {
        const minOffset = Math.min(2, nextQ.length);
        const maxOffset = Math.min(10, nextQ.length);
        const randomOffset =
          Math.floor(Math.random() * (maxOffset - minOffset + 1)) + minOffset;
        nextQ.splice(randomOffset, 0, cardToReinsert);
      }
    }

    this.activeQueue = nextQ;

    // Session persistence trong localStorage
    if (this.setId) {
      if (nextQ.length === 0) {
        clearSessionProgress(this.setId);
      } else {
        saveSessionProgress(this.setId, {
          remainingCardIds: nextQ.map((c) => c.id),
          studiedCardIds: Array.from(this.learnedIds),
          scope: this.scope,
          date: this.todayStr,
        });
      }
    }

    if (nextQ.length === 0 && this.onFinish) {
      this.onFinish();
    }

    this.notify();
  }

  resetSession() {
    if (this.setId) {
      clearSessionProgress(this.setId);
    }
    this.forgottenIds.clear();
    this.learnedIds.clear();
    this.sessionLearnedCards = [];
    this.reviewedCount = 0;
    this.isFlipped = false;
    this.lastRatedCard = null;

    const baseList = this.computeBaseList();
    this.activeQueue = [...baseList];
    this.totalCards = baseList.length;
    this.notify();
  }

  setStudyScope(scope) {
    this.scope = scope;
    this.resetSession();
  }

  shuffle() {
    this.activeQueue = [...this.activeQueue].sort(() => Math.random() - 0.5);
    this.isFlipped = false;
    this.notify();
  }

  updateCard(cardId, updates) {
    this.activeQueue = this.activeQueue.map((c) =>
      c.id === cardId ? { ...c, ...updates } : c
    );
    this.allCards = this.allCards.map((c) =>
      c.id === cardId ? { ...c, ...updates } : c
    );
    this.notify();
  }

  toggleStar(cardId) {
    const card = this.allCards.find((c) => c.id === cardId);
    if (card) {
      this.updateCard(cardId, { isStarred: !card.isStarred });
    }
  }

  syncWithCards(liveCards) {
    if (!Array.isArray(liveCards)) return;
    const cardMap = new Map(liveCards.map((c) => [c.id, c]));
    const knownIds = new Set(this.allCards.map((c) => c.id));
    const newCards = liveCards.filter((c) => !knownIds.has(c.id));

    this.activeQueue = this.activeQueue
      .filter((c) => cardMap.has(c.id))
      .map((c) => ({ ...c, ...cardMap.get(c.id) }));

    if (newCards.length > 0) {
      const initializedNew = newCards.map((c) => initCardSRS(c, this.todayStr));
      this.activeQueue = [...this.activeQueue, ...initializedNew];
      this.totalCards += newCards.length;
    }
    this.allCards = liveCards.map((c) => initCardSRS(c, this.todayStr));
    this.notify();
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notify() {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (err) {
        console.error('Error in study session listener', err);
      }
    }
  }
}

function normalizeOptions(arg1, arg2) {
  if (Array.isArray(arg1)) {
    return { cards: arg1, ...(arg2 || {}) };
  }
  if (arg1 && typeof arg1 === 'object') {
    return { ...arg1, ...(arg2 || {}) };
  }
  return {};
}

function createSessionView(session) {
  return {
    get currentCard() {
      return session.currentCard;
    },
    get currentIndex() {
      return session.currentIndex;
    },
    get totalCards() {
      return session.totalCards;
    },
    get isFlipped() {
      return session.isFlipped;
    },
    get progressPercentage() {
      return session.progressPercentage;
    },
    get isFinished() {
      return session.isFinished;
    },
    get sessionStats() {
      return session.sessionStats;
    },
    get activeQueue() {
      return session.activeQueue;
    },
    get learnedIds() {
      return session.learnedIds;
    },
    get forgottenIds() {
      return session.forgottenIds;
    },
    get isDailyDueMode() {
      return session.isDailyDueMode;
    },
    get studyScope() {
      return session.scope;
    },
    get sessionLearnedCards() {
      return session.sessionLearnedCards;
    },
    flip: () => session.flip(),
    recordAnswer: (isKnown) => session.recordAnswer(isKnown),
    resetSession: () => session.resetSession(),
    setStudyScope: (scope) => session.setStudyScope(scope),
    shuffle: () => session.shuffle(),
    updateCard: (cardId, updates) => session.updateCard(cardId, updates),
    toggleStar: (cardId) => session.toggleStar(cardId),
    studyAll: () => session.setStudyScope('all'),
    studyDue: () => session.setStudyScope('due'),
    studyWeak: () => session.setStudyScope('weak'),
    studyStarred: () => session.setStudyScope('starred'),
    studyRecent: () => session.setStudyScope('recent'),
  };
}

export function createStudySession(arg1, arg2) {
  const options = normalizeOptions(arg1, arg2);
  const session = new StudySession(options);
  return createSessionView(session);
}

/**
 * Deep Hook: useStudySession
 * Quản lý toàn bộ business state & state machine của phiên học Flashcard.
 */
export function useStudySession(arg1, arg2) {
  const isInsideReact = Boolean(
    React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?.ReactCurrentDispatcher?.current
  );

  const options = normalizeOptions(arg1, arg2);

  // Khi chạy trong Node.js unit test (không có React dispatcher)
  if (!isInsideReact) {
    const session = new StudySession(options);
    return createSessionView(session);
  }

  // Khi chạy trong React component
  const sessionRef = useRef(null);
  const [tick, setTick] = useState(0);

  const currentSetId = options.setId || options.set?.id;
  const currentScope = options.initialScope;
  const hasCards = Boolean(
    (options.cards && options.cards.length > 0) ||
    (options.set?.cards && options.set.cards.length > 0)
  );

  const prevSetIdRef = useRef(currentSetId);
  const prevScopeRef = useRef(currentScope);
  const hasInitializedDeckRef = useRef(hasCards);

  const isNewSet = currentSetId !== prevSetIdRef.current;
  const isNewScope = currentScope !== prevScopeRef.current;
  const isFirstCardLoad = !hasInitializedDeckRef.current && hasCards;

  if (
    !sessionRef.current ||
    isNewSet ||
    isNewScope ||
    isFirstCardLoad
  ) {
    if (hasCards) {
      hasInitializedDeckRef.current = true;
    }
    sessionRef.current = new StudySession(options);
    prevSetIdRef.current = currentSetId;
    prevScopeRef.current = currentScope;
  } else {
    // Luôn giữ các options callback / metadata mới nhất
    sessionRef.current.onUpdateSets = options.onUpdateSets || null;
    sessionRef.current.sets = options.sets || null;
    sessionRef.current.onSaveRecentLearned = options.onSaveRecentLearned || null;
    sessionRef.current.onFinish = options.onFinish || null;
    sessionRef.current.todayStr = options.todayStr || getTodayDateString();
  }

  useEffect(() => {
    const session = sessionRef.current;
    if (!session) return;
    const unsubscribe = session.subscribe(() => {
      setTick((t) => t + 1);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (sessionRef.current && (options.cards || options.set?.cards)) {
      sessionRef.current.syncWithCards(options.cards || options.set?.cards);
    }
  }, [options.cards, options.set?.cards]);

  return useMemo(
    () => createSessionView(sessionRef.current),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessionRef.current, tick]
  );
}
