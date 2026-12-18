import React, { useRef, useState, useEffect, useMemo } from 'react';
import {
  saveSessionProgress,
  getSessionProgress,
  clearSessionProgress,
} from '../services/storage.js';
import {
  getDueCards,
  getDailyStudyPlan,
  calculateNextReviewIPU,
  getTodayDateString,
  initCardSRS,
} from '../services/srsEngine.js';
import { generateOpId, recordLemmaReview, revertLemmaReview } from '../services/libraryStore.js';

export const COMPOSITE_VIRTUAL_SET_IDS = new Set([
  '__global_due__',
  '__micro_sprint__',
  '__weak_words__',
]);

export function isCompositeVirtualSetId(setId) {
  return COMPOSITE_VIRTUAL_SET_IDS.has(setId);
}

/**
 * Helper kiểm tra thẻ có phù hợp với phạm vi học (scope) đang chọn không
 */
export function matchesStudyScope(card, scope, todayStr = getTodayDateString(), session = null) {
  if (!card) return false;
  if (scope === 'starred') {
    return Boolean(card.isStarred);
  }
  if (scope === 'due') {
    return getDueCards([card], todayStr).length > 0;
  }
  if (scope === 'weak') {
    const key = session?.cardKey ? session.cardKey(card) : String(card.id);
    if (session?.weakSessionCardIds && session.weakSessionCardIds.size > 0) {
      return session.weakSessionCardIds.has(key)
        || (!isCompositeVirtualSetId(session.setId) && session.weakSessionCardIds.has(card.id));
    }
    if (session?.forgottenIds) {
      return session.forgottenIds.has(key)
        || (!isCompositeVirtualSetId(session.setId) && session.forgottenIds.has(card.id));
    }
    return Boolean(card.isWeak);
  }
  return true;
}

/**
 * Pure Study Session State Machine & Controller
 * Hỗ trợ:
 * - Cơ chế 2 Cờ (Two-Flag Relearning): Thẻ từng bấm "Chưa thuộc" phải được bấm "Thuộc" 2 lần liên tiếp (masteryFlags: 2/2) mới hoàn thành phiên.
 * - Hoàn tác (Undo): Khôi phục trạng thái trước khi đánh giá thẻ vừa rồi (kể cả hoàn tác SRS trong sets).
 */
export class StudySession {
  constructor(options = {}) {
    this.options = options;
    this.setId = options.setId || options.set?.id || null;
    this.sets = options.sets || null;
    this.dailyNewLimit = options.dailyNewLimit ?? 20;
    this.userId = options.userId ?? null;
    this.progressKey = this.userId == null ? this.setId : JSON.stringify([this.userId, this.setId]);
    this.todayStr = options.todayStr || getTodayDateString();
    this.scope = options.initialScope || (options.isDailyDueMode ? 'due' : 'all');
    this.onUpdateSets = options.onUpdateSets || null;
    this.onUpdateLibraryLemma = options.onUpdateLibraryLemma || null;
    this.onSaveRecentLearned = options.onSaveRecentLearned || null;
    this.onFinish = options.onFinish || null;

    this.isFlipped = false;
    this.learnedIds = new Set();
    this.forgottenIds = new Set();
    this.weakSessionCardIds = null;
    this.masteryFlagsById = new Map();
    this.relearnAttemptsById = new Map();
    this.relearnAttempts = 0;
    this.historyStack = [];
    this.sessionLearnedCards = [];
    this.reviewedCount = 0;
    this.listeners = new Set();
    this.lastRatedCard = null;

    this.enrolledLibrarySets = Array.isArray(options.enrolledLibrarySets) ? options.enrolledLibrarySets : [];
    const rawCards = this.setId === '__global_due__' && (this.sets || this.enrolledLibrarySets.length > 0)
      ? this._buildGlobalRawCards()
      : options.cards || options.set?.cards || [];
    this.allCards = Array.isArray(rawCards)
      ? rawCards.filter((c) => Boolean(c && c.id)).map((c) => initCardSRS(c, this.todayStr))
      : [];

    this.initSession();
  }

  _buildGlobalRawCards() {
    const personal = Array.isArray(this.sets)
      ? this.sets.flatMap((s) => (s.cards || []).map((c) => ({ ...c, originSetId: s.id, originSetTitle: s.title })))
      : [];
    const library = Array.isArray(this.enrolledLibrarySets)
      ? this.enrolledLibrarySets.flatMap((s) => (s.cards || []).map((c) => ({
          ...c,
          id: String(c.id || ('lib:' + c.lemmaId)),
          setId: s.id,
          originSetId: '__library__',
          originSetTitle: s.title,
          isLibraryCard: true,
          lemmaId: c.lemmaId,
        })))
      : [];
    return [...personal, ...library];
  }

  computeBaseList() {
    if (this.scope === 'due') {
      const sets = this.setId === '__global_due__' ? (this.sets || []) : (this.sets || [{ ...this.options.set, id: this.setId, cards: this.allCards }]);
      const libSets = this.options?.set?.isLibrarySet && !this.enrolledLibrarySets.some((s) => String(s.id) === String(this.setId))
        ? [...this.enrolledLibrarySets, { ...this.options.set, cards: this.allCards }]
        : this.enrolledLibrarySets;
      const due = getDailyStudyPlan(sets, this.todayStr, this.dailyNewLimit, { enrolledLibrarySets: libSets }).dueCards;
      if (this.setId === '__global_due__') return due;
      const cardMap = new Map(this.allCards.map(c => [String(c.id), c]));
      return due.filter(c => (String(c.originSetId) === String(this.setId) || String(c.setId) === String(this.setId)) && cardMap.has(String(c.id)))
        .map(c => ({ ...cardMap.get(String(c.id)), ...c }));
    }
    if (this.scope === 'starred') {
      return this.allCards.filter((c) => Boolean(c.isStarred));
    }
    if (this.scope === 'weak') {
      const sourceIds = (this.weakSessionCardIds && this.weakSessionCardIds.size > 0)
        ? this.weakSessionCardIds
        : this.forgottenIds;
      const weak = this.allCards.filter(
        (c) => sourceIds.has(this.cardKey(c)) || (!isCompositeVirtualSetId(this.setId) && sourceIds.has(c.id))
      );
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
      let saved = getSessionProgress(this.progressKey);
      // Progress keys became owner-scoped in v2. Recover a pre-migration
      // single-set session once; global decks are converted only when a raw
      // card id maps to one unambiguous origin set.
      if (!saved && this.userId != null && this.progressKey !== String(this.setId)) {
        const legacy = getSessionProgress(String(this.setId));
        const migrated = legacy ? this.migrateLegacyProgress(legacy) : null;
        if (migrated) {
          saveSessionProgress(this.progressKey, migrated);
          clearSessionProgress(String(this.setId));
          saved = migrated;
        }
      }
      if (
        saved &&
        typeof saved === 'object' &&
        (!saved.scope || saved.scope === this.scope) &&
        (this.scope !== 'due' || saved.date === this.todayStr) &&
        Array.isArray(saved.remainingCardIds) &&
        saved.remainingCardIds.length > 0
      ) {
        const eligibleIds = new Set(baseList.map(c => this.cardKey(c)));
        const restoreCards = this.setId === '__global_due__' && (this.sets || this.enrolledLibrarySets.length > 0)
          ? this._buildGlobalRawCards().map((c) => initCardSRS(c, this.todayStr))
          : this.allCards;
        const cardMap = new Map(restoreCards.map((c) => [this.cardKey(c), c]));
        const restored = [];
        const seenIds = new Set();
        for (const rawId of saved.remainingCardIds) {
          if (rawId === null || rawId === undefined) continue;
          const strId = String(rawId).trim();
          if (!strId || seenIds.has(strId)) continue;
          const found = cardMap.get(strId);
          if (found && (this.scope !== 'due' || eligibleIds.has(this.cardKey(found))
            || found.srs?.firstStudiedDate || found.srs?.lastReviewedDate || found.srs?.stage > 0)) {
            seenIds.add(strId);
            restored.push(found);
          }
        }

        if (restored.length > 0) {
          if (Array.isArray(saved.studiedCardIds)) {
            saved.studiedCardIds.forEach((id) => {
              if (id) this.learnedIds.add(String(id).trim());
            });
          }
          if (Array.isArray(saved.forgottenCardIds)) {
            saved.forgottenCardIds.forEach((id) => {
              if (id) this.forgottenIds.add(String(id).trim());
            });
          }
          if (saved.masteryFlagsById && typeof saved.masteryFlagsById === 'object') {
            Object.entries(saved.masteryFlagsById).forEach(([id, flags]) => {
              this.masteryFlagsById.set(id, Number(flags));
            });
          }
          this.activeQueue = restored.map((card) => {
            const savedFlags = this.masteryFlagsById.get(this.cardKey(card));
            return { ...card, masteryFlags: savedFlags !== undefined ? savedFlags : 0 };
          });
          this.totalCards = this.learnedIds.size + this.activeQueue.length;
          this.reviewedCount = this.learnedIds.size;
          if (this.scope === 'weak') {
            const restoredWeak = new Set();
            this.activeQueue.forEach((c) => c?.id && restoredWeak.add(this.cardKey(c)));
            this.learnedIds.forEach((id) => id && restoredWeak.add(String(id).trim()));
            this.forgottenIds.forEach((id) => id && restoredWeak.add(String(id).trim()));
            if (restoredWeak.size > 0) {
              this.weakSessionCardIds = restoredWeak;
            }
          }
          return;
        }
      }
    }

    this.activeQueue = [...baseList];
  }

  migrateLegacyProgress(progress) {
    if (!progress || !isCompositeVirtualSetId(this.setId)) return progress;
    const resolveId = (rawId) => {
      const value = String(rawId ?? '').trim();
      if (!value) return null;
      if (this.allCards.some((card) => this.cardKey(card) === value)) return value;
      const candidates = this.allCards.filter((card) => String(card.id).trim() === value);
      return candidates.length === 1 ? this.cardKey(candidates[0]) : null;
    };
    const mapIds = (ids) => (Array.isArray(ids) ? [...new Set(ids.map(resolveId).filter(Boolean))] : []);
    const migratedMastery = {};
    if (progress.masteryFlagsById && typeof progress.masteryFlagsById === 'object') {
      for (const [rawId, flags] of Object.entries(progress.masteryFlagsById)) {
        const key = resolveId(rawId);
        if (key) migratedMastery[key] = Number(flags);
      }
    }
    return {
      ...progress,
      remainingCardIds: mapIds(progress.remainingCardIds),
      studiedCardIds: mapIds(progress.studiedCardIds),
      forgottenCardIds: mapIds(progress.forgottenCardIds),
      masteryFlagsById: migratedMastery,
    };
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

  get canUndo() {
    return this.historyStack.length > 0;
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

  _reinsertCard(queue, cardToReinsert) {
    if (queue.length === 0) {
      queue.push(cardToReinsert);
      return;
    }
    const minOffset = Math.min(2, queue.length);
    const maxOffset = Math.min(10, queue.length);
    const randomOffset =
      Math.floor(Math.random() * (maxOffset - minOffset + 1)) + minOffset;
    queue.splice(randomOffset, 0, cardToReinsert);
  }

  cardKey(card) {
    return isCompositeVirtualSetId(this.setId)
      ? JSON.stringify([String(card.originSetId ?? card.setId), String(card.id)])
      : String(card.id);
  }

  updateSRS(card, srs, isKnown = null, clientOpId = null) {
    const key = this.cardKey(card);
    this.allCards = this.allCards.map(c => this.cardKey(c) === key ? { ...c, srs } : c);
    const isLibrary = Boolean(
      card?.isLibraryCard || card?.originSetId === '__library__' || this.options?.set?.isLibrarySet
    );
    if (isLibrary) {
      if (typeof this.onUpdateLibraryLemma === 'function') {
        this.onUpdateLibraryLemma(card, srs, isKnown);
      } else if (isKnown !== null && card?.lemmaId) {
        const rawSetId = !isCompositeVirtualSetId(this.setId) ? this.setId : (card.setId || null);
        const isTopicSet = Boolean(
          !rawSetId || String(rawSetId).startsWith('lib-topic-') || this.options?.set?.isTopicView
        );
        let targetLibSetId = rawSetId;
        let lastPosition = null;
        if (!isTopicSet) {
          const enrolledSet = this.enrolledLibrarySets.find((set) => String(set.id) === String(rawSetId));
          const sourceCards = enrolledSet?.cards
            || (String(this.setId) === String(rawSetId) ? this.allCards : []);
          const index = sourceCards.findIndex((sourceCard) => (
            (card.lemmaId && sourceCard.lemmaId === card.lemmaId) || String(sourceCard.id) === String(card.id)
          ));
          lastPosition = index >= 0 ? index : null;
        } else {
          targetLibSetId = null;
        }
        recordLemmaReview({
          userId: this.userId ?? 'guest',
          lemmaId: card.lemmaId,
          isKnown,
          todayStr: this.todayStr,
          currentSrs: card.srs,
          setId: targetLibSetId,
          clientOpId,
          lastPosition,
        }).catch(() => {});
      }
      return;
    }
    if (Array.isArray(this.sets)) {
      const targetSetId = card.originSetId ?? card.setId ?? this.setId;
      this.sets = this.sets.map(s => String(s.id) !== String(targetSetId) ? s : {
        ...s, cards: s.cards.map(c => String(c.id) === String(card.id) ? { ...c, srs } : c),
      });
      this.onUpdateSets?.(this.sets);
    }
  }

  recordAnswer(isKnown) {
    if (!this.currentCard) return;
    const card = this.currentCard;
    const stateId = isCompositeVirtualSetId(this.setId) ? this.cardKey(card) : card.id;

    // Chặn double-rate trên cùng 1 card instance
    if (this.lastRatedCard === card) return;
    this.lastRatedCard = card;

    // Lưu snapshot phục vụ nút Hoàn tác (Undo)
    const isLibraryCard = Boolean(card.isLibraryCard || card.originSetId === '__library__' || this.options?.set?.isLibrarySet);
    const clientOpId = isLibraryCard ? generateOpId() : null;
    this.historyStack.push({
      clientOpId,
      activeQueue: this.activeQueue.map((c) => ({
        ...c,
        srs: c.srs ? { ...c.srs } : undefined,
      })),
      learnedIds: new Set(this.learnedIds),
      forgottenIds: new Set(this.forgottenIds),
      masteryFlagsById: new Map(this.masteryFlagsById),
      sessionLearnedCards: this.sessionLearnedCards.map((c) => ({ ...c })),
      reviewedCount: this.reviewedCount,
      cardId: card.id,
      lemmaId: card.lemmaId || null,
      isLibraryCard,
      originSetId: card.originSetId || card.setId || this.setId,
      previousSRS: card.srs ? { ...card.srs } : null,
      hadPreviousSRS: Boolean(card.srs && (card.srs.stage > 0 || card.srs.lastReviewedDate || card.srs.firstStudiedDate)),
    });
    if (this.historyStack.length > 20) {
      this.historyStack.shift();
    }

    this.reviewedCount += 1;
    this.isFlipped = false;

    const wasForgotten = this.forgottenIds.has(stateId) || this.forgottenIds.has(String(stateId));
    const prevFlags = this.masteryFlagsById.get(String(stateId).trim()) ?? card.masteryFlags ?? 0;

    // Nếu là thẻ đang học lại (wasForgotten) và mới bấm Thuộc lần 1 (prevFlags < 1),
    // chưa nâng cấp SRS lên ngày mới cho tới khi hoàn thành cờ thứ 2 (hoặc vẫn tính SRS ở lần hoàn tất).
    const shouldAdvanceSRS = Boolean(isKnown) && (!wasForgotten || prevFlags + 1 >= 2);
    const nextSRS = calculateNextReviewIPU(card.srs, shouldAdvanceSRS, this.todayStr);

    // Cập nhật sets (hoặc libraryStore nếu là thẻ thư viện)
    this.updateSRS(card, nextSRS, shouldAdvanceSRS, clientOpId);

    const nextQ = this.activeQueue.slice(1);

    if (isKnown) {
      if (wasForgotten) {
        // Cơ chế 2 Cờ (Two-Flag Relearning): Thẻ từng quên phải bấm Thuộc 2 lần liên tiếp (2/2)
        const nextFlags = prevFlags + 1;
        this.masteryFlagsById.set(String(stateId).trim(), nextFlags);

        if (nextFlags < 2) {
          // Mới đạt 1/2 cờ -> chèn lại vào hàng đợi sau 2-10 vị trí để kiểm tra lần 2
          const attempts = (this.relearnAttemptsById.get(card.id) || 0) + 1;
          this.relearnAttemptsById.set(card.id, attempts);
          this.relearnAttempts += 1;
          const cardToReinsert = { ...card, srs: nextSRS, masteryFlags: nextFlags };
          this._reinsertCard(nextQ, cardToReinsert);
        } else {
          // Đạt 2/2 cờ -> hoàn thành thẻ trong phiên (vẫn giữ id trong forgottenIds để hiện nút "Học lại các từ còn yếu" cuối phiên)
          this.learnedIds.add(stateId);
          if (!this.sessionLearnedCards.some((c) => this.cardKey(c) === this.cardKey(card))) {
            this.sessionLearnedCards.push({ ...card, srs: nextSRS, masteryFlags: 2 });
            if (this.onSaveRecentLearned) {
              this.onSaveRecentLearned([...this.sessionLearnedCards]);
            }
          }
        }
      } else {
        this.learnedIds.add(stateId);
        if (!this.sessionLearnedCards.some((c) => this.cardKey(c) === this.cardKey(card))) {
          this.sessionLearnedCards.push({ ...card, srs: nextSRS });
          if (this.onSaveRecentLearned) {
            this.onSaveRecentLearned([...this.sessionLearnedCards]);
          }
        }
      }
    } else {
      // ❌ Chưa thuộc: giữ nguyên cấp độ SRS, đánh dấu forgottenIds và reset cờ về 0/2
      // Theo AGENTS 2.14: thẻ chưa thuộc BẮT BUỘC chèn lại hàng đợi cho đến khi học thuộc
      this.forgottenIds.add(stateId);
      this.masteryFlagsById.set(String(stateId).trim(), 0);
      const attempts = (this.relearnAttemptsById.get(card.id) || 0) + 1;
      this.relearnAttemptsById.set(card.id, attempts);
      this.relearnAttempts += 1;
      const cardToReinsert = { ...card, srs: nextSRS, masteryFlags: 0 };
      this._reinsertCard(nextQ, cardToReinsert);
    }

    this.activeQueue = nextQ;

    // Session persistence trong localStorage
    if (this.setId) {
      if (nextQ.length === 0) {
        clearSessionProgress(this.progressKey);
      } else {
        saveSessionProgress(this.progressKey, {
          remainingCardIds: nextQ.map((c) => this.cardKey(c)),
          studiedCardIds: Array.from(this.learnedIds),
          forgottenCardIds: Array.from(this.forgottenIds),
          masteryFlagsById: Object.fromEntries(this.masteryFlagsById),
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

  undoLastAnswer() {
    if (this.historyStack.length === 0) return null;
    const snapshot = this.historyStack.pop();

    this.activeQueue = snapshot.activeQueue;
    this.learnedIds = snapshot.learnedIds;
    this.forgottenIds = snapshot.forgottenIds;
    this.masteryFlagsById = snapshot.masteryFlagsById;
    this.sessionLearnedCards = snapshot.sessionLearnedCards;
    this.reviewedCount = snapshot.reviewedCount;
    this.isFlipped = false;
    this.lastRatedCard = null;

    if (snapshot.isLibraryCard && snapshot.lemmaId) {
      const restoredSrs = snapshot.hadPreviousSRS ? snapshot.previousSRS : null;
      const cardStub = {
        id: snapshot.cardId,
        lemmaId: snapshot.lemmaId,
        originSetId: snapshot.originSetId || '__library__',
        isLibraryCard: true,
      };
      const key = this.cardKey(cardStub);
      this.allCards = this.allCards.map((c) => this.cardKey(c) === key ? { ...c, srs: restoredSrs || initCardSRS({ ...c, srs: undefined }, this.todayStr).srs } : c);
      if (typeof this.onUpdateLibraryLemma === 'function') {
        this.onUpdateLibraryLemma(cardStub, restoredSrs, null);
      } else {
        revertLemmaReview({
          userId: this.userId ?? 'guest',
          lemmaId: snapshot.lemmaId,
          previousSrs: restoredSrs,
          targetClientOpId: snapshot.clientOpId,
        }).catch(() => {});
      }
    } else {
      const restoredPersonalSrs =
        snapshot.previousSRS || initCardSRS({ id: snapshot.cardId }, this.todayStr).srs;
      this.updateSRS({ id: snapshot.cardId, originSetId: snapshot.originSetId }, restoredPersonalSrs);
    }

    if (this.onSaveRecentLearned) {
      this.onSaveRecentLearned([...this.sessionLearnedCards]);
    }

    if (this.setId) {
      if (this.activeQueue.length === 0) {
        clearSessionProgress(this.progressKey);
      } else {
        saveSessionProgress(this.progressKey, {
          remainingCardIds: this.activeQueue.map((c) => this.cardKey(c)),
          studiedCardIds: Array.from(this.learnedIds),
          forgottenCardIds: Array.from(this.forgottenIds),
          masteryFlagsById: Object.fromEntries(this.masteryFlagsById),
          scope: this.scope,
          date: this.todayStr,
        });
      }
    }

    this.notify();
    return this.currentCard;
  }

  resetSession(options = {}) {
    const { preserveWeak = false } = options;
    if (this.setId) {
      clearSessionProgress(this.progressKey);
    }
    if (!preserveWeak && this.scope !== 'weak') {
      this.forgottenIds.clear();
    }
    this.learnedIds.clear();
    this.masteryFlagsById.clear();
    this.historyStack = [];
    this.sessionLearnedCards = [];
    this.reviewedCount = 0;
    this.isFlipped = false;
    this.lastRatedCard = null;

    const baseList = this.computeBaseList();
    this.activeQueue = [...baseList];
    this.totalCards = baseList.length;
    if (preserveWeak) {
      this.forgottenIds.clear();
    }
    this.notify();
  }

  setStudyScope(scope) {
    this.scope = scope;
    if (scope === 'weak') {
      this.weakSessionCardIds = new Set(this.forgottenIds);
    } else {
      this.weakSessionCardIds = null;
    }
    this.resetSession({ preserveWeak: scope === 'weak' });
  }

  shuffle() {
    const arr = [...this.activeQueue];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    this.activeQueue = arr;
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
    if (this.scope === 'due') {
      this.allCards = (this.setId === '__global_due__' && (this.sets || this.enrolledLibrarySets.length > 0)
        ? this._buildGlobalRawCards()
        : liveCards).map(c => initCardSRS(c, this.todayStr));
      if (this.sets && this.setId !== '__global_due__') {
        this.sets = this.sets.map(s => String(s.id) === String(this.setId) ? { ...s, cards: this.allCards } : s);
      }
      const eligible = this.computeBaseList();
      const eligibleMap = new Map(eligible.map(c => [this.cardKey(c), c]));
      const live = this.setId === '__global_due__' && (this.sets || this.enrolledLibrarySets.length > 0)
        ? this._buildGlobalRawCards().map((c) => initCardSRS(c, this.todayStr))
        : this.allCards;
      const liveMap = new Map(live.map(c => [this.cardKey(c), c]));
      this.activeQueue = this.activeQueue.filter(c => liveMap.has(this.cardKey(c))
        && (eligibleMap.has(this.cardKey(c)) || this.forgottenIds.has(this.cardKey(c)) || this.forgottenIds.has(c.id)
          || c.srs?.firstStudiedDate || c.srs?.lastReviewedDate || c.srs?.stage > 0))
        .map(c => ({ ...c, ...liveMap.get(this.cardKey(c)), masteryFlags: c.masteryFlags }));
      const queued = new Set(this.activeQueue.map(c => this.cardKey(c)));
      for (const card of eligible) {
        const stateId = isCompositeVirtualSetId(this.setId) ? this.cardKey(card) : card.id;
        if (!queued.has(this.cardKey(card)) && !this.learnedIds.has(stateId) && !this.learnedIds.has(String(stateId))) {
          this.activeQueue.push(card);
        }
      }
      this.totalCards = this.activeQueue.length + this.learnedIds.size;
      this.notify();
      return;
    }
    const normalizedLiveCards = liveCards.map((c) => initCardSRS(c, this.todayStr));
    const cardMap = new Map(normalizedLiveCards.map((c) => [this.cardKey(c), c]));
    const knownIds = new Set(this.allCards.map((c) => this.cardKey(c)));
    const newCards = normalizedLiveCards.filter((c) => !knownIds.has(this.cardKey(c)));

    this.activeQueue = this.activeQueue
      .filter((c) => cardMap.has(this.cardKey(c)))
      .map((c) => ({ ...c, ...cardMap.get(this.cardKey(c)), masteryFlags: c.masteryFlags }));

    if (newCards.length > 0) {
      const initializedNew = newCards
        .filter((c) => matchesStudyScope(c, this.scope, this.todayStr, this));
      if (initializedNew.length > 0) {
        this.activeQueue = [...this.activeQueue, ...initializedNew];
      }
    }
    this.allCards = normalizedLiveCards;
    this.totalCards = this.activeQueue.length + this.learnedIds.size;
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
    get canUndo() {
      return session.canUndo;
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
    get weakSessionCardIds() {
      return session.weakSessionCardIds;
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
    get relearnAttempts() {
      return session.relearnAttempts;
    },
    flip: () => session.flip(),
    recordAnswer: (isKnown) => session.recordAnswer(isKnown),
    undoLastAnswer: () => session.undoLastAnswer(),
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
    React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?.H ||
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
  const currentOwner = options.userId ?? null;
  const currentDate = options.todayStr || getTodayDateString();
  const hasCards = Boolean(
    (options.cards && options.cards.length > 0) ||
    (options.set?.cards && options.set.cards.length > 0)
  );

  const prevMeta = sessionRef.current?._initMeta;
  const isNewSet = !prevMeta || currentSetId !== prevMeta.setId;
  const isNewScope = !prevMeta || currentScope !== prevMeta.scope;
  const isNewOwner = !prevMeta || currentOwner !== prevMeta.owner;
  const isNewDate = !prevMeta || currentDate !== prevMeta.date;
  const isFirstCardLoad = Boolean(
    sessionRef.current && !prevMeta?.hadCards && hasCards
  );

  if (
    !sessionRef.current ||
    isNewSet ||
    isNewScope ||
    isNewOwner ||
    isNewDate ||
    isFirstCardLoad
  ) {
    const nextSession = new StudySession(options);
    nextSession._initMeta = {
      setId: currentSetId,
      scope: currentScope,
      owner: currentOwner,
      date: currentDate,
      hadCards: hasCards,
    };
    sessionRef.current = nextSession;
  } else {
    sessionRef.current.options = options;
    sessionRef.current.dailyNewLimit = options.dailyNewLimit ?? 20;
    sessionRef.current.onUpdateSets = options.onUpdateSets || null;
    sessionRef.current.onUpdateLibraryLemma = options.onUpdateLibraryLemma || null;
    sessionRef.current.sets = options.sets || null;
    sessionRef.current.enrolledLibrarySets = Array.isArray(options.enrolledLibrarySets) ? options.enrolledLibrarySets : [];
    sessionRef.current.onSaveRecentLearned = options.onSaveRecentLearned || null;
    sessionRef.current.onFinish = options.onFinish || null;
    sessionRef.current.todayStr = options.todayStr || getTodayDateString();
  }

  // L2: Subscribe directly to the active sessionRef.current instance so React 19 StrictMode
  // double-renders never drop subscriptions when cards load asynchronously.
  const activeSession = sessionRef.current;
  useEffect(() => {
    const session = activeSession;
    if (!session) return;
    const unsubscribe = session.subscribe(() => {
      setTick((t) => t + 1);
    });
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, [activeSession]);

  useEffect(() => {
    if (sessionRef.current && (options.cards || options.set?.cards)) {
      sessionRef.current.syncWithCards(options.cards || options.set?.cards);
    }
  }, [options.cards, options.set?.cards, options.sets, options.enrolledLibrarySets, options.dailyNewLimit, currentOwner, currentDate]);

  return useMemo(
    () => createSessionView(sessionRef.current),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessionRef.current, tick]
  );
}
