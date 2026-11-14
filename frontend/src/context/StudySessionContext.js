import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import { flushPendingSets, getSessionProgress, saveSessionProgress } from '../services/storage.js';
import { updateCardSRSAsync } from '../services/storageAdapter.js';
import { calculateNextReviewIPU, getTodayDateString } from '../services/srsEngine.js';

export const StudySessionContext = createContext(null);

/**
 * Pure Coordinator Logic for Study Session & SRS Persistence
 */
export function createStudySessionCoordinator(options = {}) {
  let currentSet = options.currentSet || options.set || null;
  let activeMode = options.activeMode || 'learn';
  let sessionStats = options.sessionStats || { reviewedCount: 0, learnedCount: 0, forgottenCount: 0 };
  let currentCard = options.currentCard || (currentSet?.cards?.[0] || null);
  const userId = options.userId || null;
  const sets = options.sets || (currentSet ? [currentSet] : []);
  const onUpdateSets = options.onUpdateSets || null;
  const sessionInstance = options.sessionInstance || null;
  const listeners = new Set();

  const notify = () => {
    listeners.forEach((fn) => {
      try {
        fn({
          currentSet,
          activeMode,
          currentCard,
          sessionStats,
        });
      } catch (err) {
        console.error('StudySession listener error:', err);
      }
    });
  };

  return {
    getCurrentSet: () => currentSet,
    setCurrentSet: (s) => {
      currentSet = s;
      if (!currentCard && s?.cards?.[0]) currentCard = s.cards[0];
      notify();
    },
    getActiveMode: () => activeMode,
    setActiveMode: (m) => {
      activeMode = m;
      notify();
    },
    getCurrentCard: () => currentCard,
    setCurrentCard: (c) => {
      currentCard = c;
      notify();
    },
    getSessionStats: () => ({ ...sessionStats }),
    setSessionStats: (stats) => {
      sessionStats = { ...stats };
      notify();
    },

    /**
     * Record Answer with Write-Through to storage
     */
    async recordAnswer(isKnown, cardId = null) {
      const targetCardId = cardId || currentCard?.id;
      if (sessionInstance && typeof sessionInstance.recordAnswer === 'function') {
        sessionInstance.recordAnswer(isKnown);
      }

      if (isKnown) {
        sessionStats.learnedCount = (sessionStats.learnedCount || 0) + 1;
      } else {
        sessionStats.forgottenCount = (sessionStats.forgottenCount || 0) + 1;
      }
      sessionStats.reviewedCount = (sessionStats.reviewedCount || 0) + 1;

      // Write-Through to SRS storage if target card exists
      if (currentSet && targetCardId) {
        const card = (currentSet.cards || []).find((c) => c.id === targetCardId);
        if (card) {
          const nextSrs = calculateNextReviewIPU(card.srs, isKnown, getTodayDateString());
          try {
            await updateCardSRSAsync(sets, currentSet.id, targetCardId, nextSrs, userId);
            if (typeof onUpdateSets === 'function') {
              const updatedCards = currentSet.cards.map((c) => (c.id === targetCardId ? { ...c, srs: nextSrs } : c));
              const updatedSet = { ...currentSet, cards: updatedCards };
              onUpdateSets(sets.map((s) => (s.id === currentSet.id ? updatedSet : s)));
            }
          } catch (e) {
            console.warn('[StudySessionContext] Write-through SRS write failed:', e);
          }
        }
      }

      notify();
      return true;
    },

    /**
     * Flush all pending SRS mutations with timeout protection
     */
    async flushPendingSrs(timeoutMs = 3000) {
      try {
        const flushAction = async () => {
          flushPendingSets();
          return true;
        };

        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error('flushPendingSrs timed out')), timeoutMs)
        );

        await Promise.race([flushAction(), timeoutPromise]);
        return true;
      } catch (err) {
        console.error('[StudySessionContext] flushPendingSrs failed:', err);
        return false;
      }
    },

    /**
     * Restore session state following page refresh (F5)
     */
    restoreSession(setId, mode = 'learn') {
      if (!setId) return null;
      try {
        const savedProgress = getSessionProgress(setId, userId);
        if (savedProgress) {
          activeMode = mode;
          notify();
          return savedProgress;
        }
      } catch (err) {
        console.warn('[StudySessionContext] restoreSession failed:', err);
      }
      return null;
    },

    subscribe(fn) {
      if (typeof fn === 'function') {
        listeners.add(fn);
        return () => listeners.delete(fn);
      }
      return () => {};
    },
  };
}

/**
 * Hook to consume StudySessionContext
 */
export function useStudySessionContext() {
  const context = useContext(StudySessionContext);
  if (!context) {
    throw new Error('useStudySessionContext must be used within a StudySessionProvider');
  }
  return context;
}

/**
 * StudySessionProvider Component
 */
export function StudySessionProvider({
  children,
  currentSet,
  activeMode = 'learn',
  sets = [],
  userId = null,
  onUpdateSets = null,
  sessionInstance = null,
  coordinator = null,
}) {
  const coordinatorRef = useRef(null);
  if (!coordinatorRef.current) {
    coordinatorRef.current = coordinator || createStudySessionCoordinator({
      currentSet,
      activeMode,
      sets,
      userId,
      onUpdateSets,
      sessionInstance,
    });
  }
  const inst = coordinatorRef.current;

  const [state, setState] = useState(() => ({
    currentSet: inst.getCurrentSet(),
    activeMode: inst.getActiveMode(),
    currentCard: inst.getCurrentCard(),
    sessionStats: inst.getSessionStats(),
  }));

  useEffect(() => {
    return inst.subscribe((next) => {
      setState(next);
    });
  }, [inst]);

  useEffect(() => {
    if (currentSet) inst.setCurrentSet(currentSet);
  }, [currentSet, inst]);

  useEffect(() => {
    if (activeMode) inst.setActiveMode(activeMode);
  }, [activeMode, inst]);

  const value = {
    ...state,
    recordAnswer: inst.recordAnswer,
    flushPendingSrs: inst.flushPendingSrs,
    restoreSession: inst.restoreSession,
  };

  return React.createElement(StudySessionContext.Provider, { value }, children);
}

export default StudySessionContext;
