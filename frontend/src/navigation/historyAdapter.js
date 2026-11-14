/**
 * History Adapter for QuizFast Native SPA Navigation
 * Zero dependencies, root URL + history.state controller.
 */

let suppressNextPopState = false;
const listeners = new Set();
let isInitialized = false;

function onPopState(event) {
  if (suppressNextPopState) {
    suppressNextPopState = false;
    return;
  }
  const state = event?.state || null;
  listeners.forEach((fn) => {
    try {
      fn(state, event);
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
   * Navigate to Library view (root view)
   */
  navigateToLibrary(replace = false) {
    if (!this.isSupported()) return;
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
    const state = {
      qfView: 'study',
      setId: setId || null,
      mode: mode || 'learn',
    };
    if (replace) {
      window.history.replaceState(state, '', window.location.pathname);
    } else {
      window.history.pushState(state, '', window.location.pathname);
    }
  },

  /**
   * Push a Sentinel history entry when opening a modal
   */
  pushModalSentinel(modalId) {
    if (!this.isSupported()) return;
    const currentState = window.history.state || {};
    const state = {
      ...currentState,
      isModalSentinel: true,
      modalId: modalId || null,
    };
    window.history.pushState(state, '');
  },

  /**
   * Consume sentinel entry by calling history.back() with duplicate suppression
   */
  consumeModalSentinel() {
    if (!this.isSupported()) return;
    suppressNextPopState = true;
    window.history.back();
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
    suppressNextPopState = false;
    listeners.clear();
    if (isInitialized && typeof window !== 'undefined' && window.removeEventListener) {
      window.removeEventListener('popstate', onPopState);
      isInitialized = false;
    }
  },
};

export default historyAdapter;
