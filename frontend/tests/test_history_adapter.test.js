import test from 'node:test';
import assert from 'node:assert/strict';

// Setup Mock Window History
let historyStack = [];
let currentIndex = -1;
let popStateHandlers = [];

globalThis.window = {
  location: { pathname: '/' },
  history: {
    get state() {
      return currentIndex >= 0 ? historyStack[currentIndex] : null;
    },
    pushState(state, title, url) {
      historyStack = historyStack.slice(0, currentIndex + 1);
      historyStack.push(state);
      currentIndex = historyStack.length - 1;
    },
    replaceState(state, title, url) {
      if (currentIndex >= 0) {
        historyStack[currentIndex] = state;
      } else {
        historyStack.push(state);
        currentIndex = 0;
      }
    },
    back() {
      if (currentIndex > 0) {
        currentIndex -= 1;
        const event = { state: historyStack[currentIndex] };
        popStateHandlers.forEach((h) => h(event));
      }
    },
  },
  addEventListener(event, handler) {
    if (event === 'popstate') popStateHandlers.push(handler);
  },
  removeEventListener(event, handler) {
    if (event === 'popstate') {
      popStateHandlers = popStateHandlers.filter((h) => h !== handler);
    }
  },
};

const { historyAdapter } = await import('../src/navigation/historyAdapter.js');

test('historyAdapter - Native SPA Navigation Suite', async (t) => {
  t.beforeEach(() => {
    historyStack = [];
    currentIndex = -1;
    popStateHandlers = [];
    historyAdapter._reset();
  });

  await t.test('1. navigateToLibrary pushes state with qfView: library', () => {
    historyAdapter.navigateToLibrary();
    assert.deepEqual(historyAdapter.getState(), { qfView: 'library' });
  });

  await t.test('2. navigateToStudy pushes state with qfView: study, setId, and mode', () => {
    historyAdapter.navigateToStudy('set-123', 'due');
    assert.deepEqual(historyAdapter.getState(), {
      qfView: 'study',
      setId: 'set-123',
      mode: 'due',
    });
  });

  await t.test('3. pushModalSentinel adds isModalSentinel flag and modalId to current state', () => {
    historyAdapter.navigateToStudy('set-456', 'learn');
    historyAdapter.pushModalSentinel('help');

    const state = historyAdapter.getState();
    assert.equal(state.qfView, 'study');
    assert.equal(state.setId, 'set-456');
    assert.equal(state.isModalSentinel, true);
    assert.equal(state.modalId, 'help');
  });

  await t.test('4. consumeModalSentinel triggers history.back() and suppresses duplicate popstate emission', () => {
    let emittedStates = [];
    historyAdapter.subscribe((state) => {
      emittedStates.push(state);
    });

    historyAdapter.navigateToLibrary();
    historyAdapter.pushModalSentinel('settings');

    assert.equal(historyAdapter.getState().isModalSentinel, true);

    // Consume sentinel: calls history.back() and suppresses the popstate callback once
    historyAdapter.consumeModalSentinel();

    assert.equal(emittedStates.length, 0, 'PopState handler must be suppressed during consumeModalSentinel');
    assert.deepEqual(historyAdapter.getState(), { qfView: 'library' });
  });

  await t.test('5. subscribe receives unsuppressed popstate events on back navigation', () => {
    let received = null;
    historyAdapter.subscribe((state) => {
      received = state;
    });

    historyAdapter.navigateToLibrary();
    historyAdapter.navigateToStudy('deck-789', 'test');

    // User presses back button directly (not via consumeModalSentinel)
    window.history.back();

    assert.deepEqual(received, { qfView: 'library' });
  });
});
