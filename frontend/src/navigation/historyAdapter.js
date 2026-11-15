/**
 * History Adapter for QuizFast Native SPA Navigation
 * Zero dependencies, root URL + history.state controller.
 * Tracks entry identities, source/destination transitions, and reconciles modal sentinels.
 */

let sentinelSeq = 0;
let sentinelStack = []; // Array<{ sentinelId: string, modalId: string, closed: boolean, underlyingState: any }>
let closedSentinels = new Map(); // sentinelId -> record
let pendingProgrammaticBack = null; // { fromSentinelId, expectedDestination, modalId }
let popCleanupTimer = null;
let isPhysicalBackInProgress = false;
let modalCloseHandler = null;

const listeners = new Set();
let isInitialized = false;

function onPopState(event) {
  const destState = event?.state || null;
  const destSentinelId = destState?.sentinelId || null;

  // Case 1: Programmatic consumeModalSentinel initiated this popstate
  if (pendingProgrammaticBack) {
    const { expectedDestination } = pendingProgrammaticBack;
    let isMatchingDestination = false;

    if (expectedDestination) {
      if (expectedDestination.sentinelId) {
        isMatchingDestination = Boolean(destSentinelId && destSentinelId === expectedDestination.sentinelId);
      } else {
        // Expected landing on underlying view (non-sentinel)
        isMatchingDestination = Boolean(!destState?.isModalSentinel);
      }
    }

    if (isMatchingDestination) {
      if (popCleanupTimer) {
        clearTimeout(popCleanupTimer);
        popCleanupTimer = null;
      }
      pendingProgrammaticBack = null;

      // If destination happens to be a closed/stale sentinel from prior non-top closure, continue back
      if (
        destSentinelId &&
        (closedSentinels.has(destSentinelId) ||
          !sentinelStack.some((s) => s.sentinelId === destSentinelId && !s.closed))
      ) {
        if (typeof window !== 'undefined' && window.history) {
          window.history.back();
        }
        return;
      }

      // Matching programmatic close: suppress notification to normal view navigation subscribers
      return;
    }

    // Unrelated popstate arrived while programmatic back was pending:
    // Clear pending flag and do NOT swallow this real navigation event!
    if (popCleanupTimer) {
      clearTimeout(popCleanupTimer);
      popCleanupTimer = null;
    }
    pendingProgrammaticBack = null;
  }

  // Case 2: Destination landed on a sentinel that was already marked closed (e.g. non-top modal closed earlier)
  if (
    destSentinelId &&
    (closedSentinels.has(destSentinelId) ||
      !sentinelStack.some((s) => s.sentinelId === destSentinelId && !s.closed))
  ) {
    if (typeof window !== 'undefined' && window.history) {
      window.history.back();
    }
    return;
  }

  // Case 3: Re-entering a stale modal sentinel via forward navigation
  if (destState?.isModalSentinel) {
    const activeInStack = sentinelStack.find((s) => s.sentinelId === destSentinelId && !s.closed);
    if (!activeInStack) {
      // Stale sentinel re-entered via Forward: immediately step back to stay on valid view
      if (typeof window !== 'undefined' && window.history) {
        window.history.back();
      }
      return;
    }
  }

  // Case 4: Physical Back on an active Modal Sentinel
  if (sentinelStack.length > 0) {
    const topSentinel = sentinelStack[sentinelStack.length - 1];

    if (destSentinelId && sentinelStack.some((s) => s.sentinelId === destSentinelId && !s.closed)) {
      // Back went from top modal to previous active modal in stack
      sentinelStack.pop();
      isPhysicalBackInProgress = true;
      try {
        if (typeof modalCloseHandler === 'function') {
          modalCloseHandler(topSentinel.modalId);
        }
      } catch (err) {
        console.error('[historyAdapter] Error closing modal on physical Back:', err);
      } finally {
        isPhysicalBackInProgress = false;
      }
      return;
    }

    // Back went from modal sentinel directly to underlying view (non-sentinel)
    const poppedModalId = topSentinel.modalId;
    sentinelStack = [];
    isPhysicalBackInProgress = true;
    try {
      if (typeof modalCloseHandler === 'function') {
        modalCloseHandler(poppedModalId);
      }
    } catch (err) {
      console.error('[historyAdapter] Error closing modal on physical Back to view:', err);
    } finally {
      isPhysicalBackInProgress = false;
    }
    // Modal dismissed to reveal underlying view; do not emit redundant view navigation
    return;
  }

  // Case 5: Normal View Navigation
  listeners.forEach((fn) => {
    try {
      fn(destState, event);
    } catch (err) {
      console.error('[historyAdapter] PopState listener error:', err);
    }
  });
}

function ensureListener() {
  if (!isInitialized && typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('popstate', onPopState);
    isInitialized = true;
  }
}

export const historyAdapter = {
  /**
   * Check if history API is supported in current environment
   */
  isSupported() {
    return typeof window !== 'undefined' && Boolean(window.history);
  },

  /**
   * Ensure initial library history state exists
   */
  ensureInitialState() {
    if (!this.isSupported()) return;
    ensureListener();
    const currentState = window.history.state;
    if (!currentState || (!currentState.qfView && !currentState.isModalSentinel)) {
      const state = { qfView: 'library' };
      window.history.replaceState(state, '', window.location.pathname);
    }
  },

  /**
   * Set callback invoked when browser Back pops a modal sentinel
   * @param {(modalId: string | null) => void} handler
   */
  setModalHandler(handler) {
    ensureListener();
    modalCloseHandler = handler;
  },

  /**
   * Navigate to Library view (root view)
   */
  navigateToLibrary(replace = false) {
    if (!this.isSupported()) return;
    ensureListener();
    const currentState = this.getState();
    if (!replace && currentState && currentState.qfView === 'library' && !currentState.isModalSentinel) {
      return;
    }
    const state = { qfView: 'library' };
    if (replace) {
      window.history.replaceState(state, '', window.location.pathname);
    } else {
      window.history.pushState(state, '', window.location.pathname);
    }
  },

  /**
   * Navigate to Study view with specific set and mode
   */
  navigateToStudy(setId, mode = 'learn', replace = false) {
    if (!this.isSupported()) return;
    ensureListener();
    const currentState = this.getState();
    const targetSetId = setId || null;
    const targetMode = mode || 'learn';
    if (
      !replace &&
      currentState &&
      currentState.qfView === 'study' &&
      currentState.setId === targetSetId &&
      currentState.mode === targetMode &&
      !currentState.isModalSentinel
    ) {
      return;
    }
    const state = {
      qfView: 'study',
      setId: targetSetId,
      mode: targetMode,
    };
    if (replace) {
      window.history.replaceState(state, '', window.location.pathname);
    } else {
      window.history.pushState(state, '', window.location.pathname);
    }
  },

  /**
   * Replace URL without losing current state (for query param cleanups)
   */
  replaceUrl(url, state = null) {
    if (!this.isSupported()) return;
    const targetState = state !== null ? state : (window.history.state || {});
    window.history.replaceState(targetState, '', url);
  },

  /**
   * Replace history state
   */
  replaceState(state, title = '', url = null) {
    if (!this.isSupported()) return;
    const targetUrl = url !== null ? url : window.location.pathname;
    window.history.replaceState(state, title || '', targetUrl);
  },

  /**
   * Push a Sentinel history entry when opening a modal
   */
  pushModalSentinel(modalId) {
    if (!this.isSupported()) return;
    ensureListener();
    const currentState = window.history.state || {};

    // If modalId already in sentinelStack (reordering), mark old sentinel as closed and remove from stack
    const existingIdx = sentinelStack.findIndex((s) => s.modalId === modalId);
    if (existingIdx >= 0) {
      const existing = sentinelStack[existingIdx];
      existing.closed = true;
      closedSentinels.set(existing.sentinelId, existing);
      sentinelStack.splice(existingIdx, 1);
    }

    sentinelSeq += 1;
    const sentinelId = `sentinel_${sentinelSeq}_${Date.now()}`;
    const state = {
      ...currentState,
      isModalSentinel: true,
      modalId: modalId || null,
      sentinelId,
    };

    const sentinelRecord = {
      sentinelId,
      modalId: modalId || null,
      closed: false,
      underlyingState: currentState,
    };

    sentinelStack.push(sentinelRecord);
    window.history.pushState(state, '');
  },

  /**
   * Remove a non-top sentinel from tracking when closed while covered by another modal
   */
  removeNonTopSentinel(modalId) {
    if (!modalId) return;
    const idx = sentinelStack.findIndex((s) => s.modalId === modalId);
    if (idx >= 0) {
      const item = sentinelStack[idx];
      item.closed = true;
      closedSentinels.set(item.sentinelId, item);
      sentinelStack.splice(idx, 1);
    }
  },

  /**
   * Reorder an existing modal to top of stack and history
   */
  reorderModalSentinel(modalId) {
    this.pushModalSentinel(modalId);
  },

  /**
   * Consume sentinel entry by calling history.back() with verified destination matching
   */
  consumeModalSentinel(modalId = null) {
    if (!this.isSupported()) return;
    if (isPhysicalBackInProgress) {
      // Browser Back already consumed the entry; do not execute history.back()
      return;
    }
    if (sentinelStack.length === 0) return;

    const top = sentinelStack[sentinelStack.length - 1];
    if (modalId && top.modalId && top.modalId !== modalId) {
      // Modal closed is not the top modal; mark non-top sentinel as closed without popping history
      this.removeNonTopSentinel(modalId);
      return;
    }

    sentinelStack.pop();

    // Determine expected destination
    const nextActive = sentinelStack.length > 0 ? sentinelStack[sentinelStack.length - 1] : null;
    const expectedDestination = nextActive
      ? { sentinelId: nextActive.sentinelId }
      : { isModalSentinel: false };

    pendingProgrammaticBack = {
      fromSentinelId: top.sentinelId,
      expectedDestination,
      modalId: top.modalId,
    };

    if (popCleanupTimer) clearTimeout(popCleanupTimer);
    popCleanupTimer = setTimeout(() => {
      pendingProgrammaticBack = null;
      popCleanupTimer = null;
    }, 150);

    window.history.back();
  },

  /**
   * Get count of active tracked sentinels
   */
  getSentinelCount() {
    return sentinelStack.filter((s) => !s.closed).length;
  },

  /**
   * Check if physical back is currently executing
   */
  isPhysicalBackActive() {
    return isPhysicalBackInProgress;
  },

  /**
   * Subscribe to popstate transitions
   * @param {(state: any, event: PopStateEvent) => void} handler
   * @returns {() => void} Unsubscribe function
   */
  subscribe(handler) {
    ensureListener();
    if (typeof handler === 'function') {
      listeners.add(handler);
      return () => {
        listeners.delete(handler);
      };
    }
    return () => {};
  },

  /**
   * Current history state snapshot
   */
  getState() {
    return this.isSupported() ? window.history.state : null;
  },

  /**
   * Reset internal adapter state (for testing)
   */
  _reset() {
    sentinelSeq = 0;
    sentinelStack = [];
    closedSentinels.clear();
    pendingProgrammaticBack = null;
    if (popCleanupTimer) {
      clearTimeout(popCleanupTimer);
      popCleanupTimer = null;
    }
    isPhysicalBackInProgress = false;
    modalCloseHandler = null;
    listeners.clear();
    if (isInitialized && typeof window !== 'undefined' && window.removeEventListener) {
      window.removeEventListener('popstate', onPopState);
      isInitialized = false;
    }
  },
};

export default historyAdapter;
