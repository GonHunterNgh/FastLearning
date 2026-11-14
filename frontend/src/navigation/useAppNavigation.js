import { useState, useEffect, useCallback } from 'react';
import historyAdapter from './historyAdapter.js';

/**
 * React Hook for SPA navigation using historyAdapter
 */
export function useAppNavigation({
  initialView = 'library',
  initialSetId = null,
  initialMode = 'learn',
  onNavigate = null,
} = {}) {
  const [currentView, setCurrentView] = useState(() => {
    const state = historyAdapter.getState();
    return state?.qfView || initialView;
  });
  const [activeSetId, setActiveSetId] = useState(() => {
    const state = historyAdapter.getState();
    return state?.setId || initialSetId;
  });
  const [activeMode, setActiveMode] = useState(() => {
    const state = historyAdapter.getState();
    return state?.mode || initialMode;
  });

  useEffect(() => {
    const unsubscribe = historyAdapter.subscribe((state) => {
      if (!state) return;
      if (state.qfView) setCurrentView(state.qfView);
      if (state.setId !== undefined) setActiveSetId(state.setId);
      if (state.mode) setActiveMode(state.mode);
      if (typeof onNavigate === 'function') {
        onNavigate(state);
      }
    });

    return () => {
      unsubscribe();
    };
  }, [onNavigate]);

  const goToLibrary = useCallback((replace = false) => {
    historyAdapter.navigateToLibrary(replace);
    setCurrentView('library');
  }, []);

  const goToStudy = useCallback((setId, mode = 'learn', replace = false) => {
    historyAdapter.navigateToStudy(setId, mode, replace);
    setCurrentView('study');
    setActiveSetId(setId);
    setActiveMode(mode);
  }, []);

  const pushModalSentinel = useCallback((modalId) => {
    historyAdapter.pushModalSentinel(modalId);
  }, []);

  const consumeModalSentinel = useCallback(() => {
    historyAdapter.consumeModalSentinel();
  }, []);

  return {
    currentView,
    activeSetId,
    activeMode,
    goToLibrary,
    goToStudy,
    pushModalSentinel,
    consumeModalSentinel,
    adapter: historyAdapter,
  };
}

export default useAppNavigation;
