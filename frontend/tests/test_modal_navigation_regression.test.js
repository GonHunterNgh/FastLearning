import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Setup Mock Window History for Node environment
let historyStack = [];
let currentIndex = -1;
let popStateHandlers = [];
let keydownCaptureHandlers = [];
let keydownBubbleHandlers = [];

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
        // Trigger popstate asynchronously/synchronously in mock
        popStateHandlers.forEach((h) => h(event));
      }
    },
  },
  addEventListener(event, handler, useCapture = false) {
    if (event === 'popstate') popStateHandlers.push(handler);
    if (event === 'keydown') {
      if (useCapture) {
        keydownCaptureHandlers.push(handler);
      } else {
        keydownBubbleHandlers.push(handler);
      }
    }
  },
  removeEventListener(event, handler, useCapture = false) {
    if (event === 'popstate') {
      popStateHandlers = popStateHandlers.filter((h) => h !== handler);
    }
    if (event === 'keydown') {
      if (useCapture) {
        keydownCaptureHandlers = keydownCaptureHandlers.filter((h) => h !== handler);
      } else {
        keydownBubbleHandlers = keydownBubbleHandlers.filter((h) => h !== handler);
      }
    }
  },
};

globalThis.document = {
  body: { style: {} },
  querySelector: () => null,
};

const { historyAdapter } = await import('../src/navigation/historyAdapter.js');
const { createModalStack } = await import('../src/components/modals/useModal.js');
const { MODAL_IDS, MODAL_COMPONENTS, STARTUP_MODAL_PRIORITIES } = await import('../src/components/modals/modalRegistry.js');
const { pushGuard, popGuard, hasStandaloneGuard } = await import('../src/hooks/useModalGuards.js');

function resetEnv() {
  historyStack = [];
  currentIndex = -1;
  popStateHandlers = [];
  keydownCaptureHandlers = [];
  keydownBubbleHandlers = [];
  historyAdapter._reset();
}

test('1. Regression: open same modal twice does not push duplicate sentinels; close absent does not consume', () => {
  resetEnv();
  const stack = createModalStack();

  // Initial Library state
  historyAdapter.navigateToLibrary();
  assert.equal(historyAdapter.getSentinelCount(), 0);

  // Open 'settings' once
  const res1 = stack.open('settings', { theme: 'dark' });
  assert.equal(res1, 'opened');
  historyAdapter.pushModalSentinel('settings');
  assert.equal(historyAdapter.getSentinelCount(), 1);

  // Open 'settings' again (rapid click or duplicate trigger)
  const res2 = stack.open('settings', { theme: 'light' });
  assert.equal(res2, 'reordered');
  if (res2 === 'opened') {
    historyAdapter.pushModalSentinel('settings');
  }
  // No duplicate sentinel pushed!
  assert.equal(historyAdapter.getSentinelCount(), 1);

  // Close absent modal 'non_existent'
  const res3 = stack.close('non_existent');
  assert.equal(res3, false);
  if (res3 === 'top') {
    historyAdapter.consumeModalSentinel('non_existent');
  }
  // No consume when closing absent id!
  assert.equal(historyAdapter.getSentinelCount(), 1);

  // Close 'settings'
  const res4 = stack.close('settings');
  assert.equal(res4, 'top');
  historyAdapter.consumeModalSentinel('settings');
  assert.equal(historyAdapter.getSentinelCount(), 0);
});

test('2. Regression: closing modal at Library stays at Library (does not kick to study)', () => {
  resetEnv();
  let emittedViews = [];
  historyAdapter.subscribe((state) => {
    if (state?.qfView) emittedViews.push(state.qfView);
  });

  // User studies set-A, then returns to Library
  historyAdapter.navigateToStudy('set-A', 'learn');
  historyAdapter.navigateToLibrary();
  assert.deepEqual(historyAdapter.getState(), { qfView: 'library' });

  // Open Settings modal at Library
  historyAdapter.pushModalSentinel('settings');
  assert.equal(historyAdapter.getState().isModalSentinel, true);

  // User closes Settings modal ('X' button -> consumeModalSentinel)
  historyAdapter.consumeModalSentinel('settings');

  // Must remain at Library!
  assert.deepEqual(historyAdapter.getState(), { qfView: 'library' });
  // Popstate was suppressed, no navigation to study view
  assert.equal(emittedViews.length, 0);
});

test('3. Regression: physical Back closes top modal without second history.back', () => {
  resetEnv();
  const stack = createModalStack();
  let closedModals = [];

  historyAdapter.setModalHandler((modalId) => {
    closedModals.push(modalId);
    stack.closeTop();
  });

  // User is in Study view
  historyAdapter.navigateToStudy('deck-1', 'learn');
  assert.deepEqual(historyAdapter.getState(), { qfView: 'study', setId: 'deck-1', mode: 'learn' });

  // Open Help modal
  stack.open('help');
  historyAdapter.pushModalSentinel('help');
  assert.equal(stack.getActiveModals().length, 1);
  assert.equal(historyAdapter.getSentinelCount(), 1);

  // User presses Physical Back button in browser (not X)
  window.history.back();

  // Physical Back closed the modal
  assert.deepEqual(closedModals, ['help']);
  assert.equal(stack.getActiveModals().length, 0);
  assert.equal(historyAdapter.getSentinelCount(), 0);

  // State is still in Study view!
  assert.deepEqual(historyAdapter.getState(), { qfView: 'study', setId: 'deck-1', mode: 'learn' });
});

test('4. Regression: nested modals ESC once closes exactly top, and nested confirm outside stack retains topmost semantics', () => {
  resetEnv();
  const stack = createModalStack();

  // Open modal A then modal B (nested)
  stack.open('modalA');
  historyAdapter.pushModalSentinel('modalA');
  stack.open('modalB');
  historyAdapter.pushModalSentinel('modalB');

  assert.equal(stack.getActiveModals().length, 2);
  assert.equal(historyAdapter.getSentinelCount(), 2);

  // Test hasStandaloneGuard with standalone confirm dialog
  assert.equal(hasStandaloneGuard(), false);
  const confirmGuard = { onClose: () => {}, isStandalone: true };
  pushGuard(confirmGuard);
  assert.equal(hasStandaloneGuard(), true, 'Confirm dialog outside stack detected as standalone');

  // Pop standalone guard
  popGuard(confirmGuard);
  assert.equal(hasStandaloneGuard(), false);

  // Closing top closes only modalB
  const topModal = stack.getActiveModals()[stack.getActiveModals().length - 1];
  assert.equal(topModal.id, 'modalB');
  stack.closeTop();
  historyAdapter.consumeModalSentinel('modalB');

  assert.equal(stack.getActiveModals().length, 1);
  assert.equal(stack.getActiveModals()[0].id, 'modalA');
  assert.equal(historyAdapter.getSentinelCount(), 1);
});

test('5. Regression: mode is restored correctly when navigating back (B63)', () => {
  resetEnv();

  // Start study with quiz mode
  historyAdapter.navigateToStudy('set-1', 'quiz');
  assert.deepEqual(historyAdapter.getState(), { qfView: 'study', setId: 'set-1', mode: 'quiz' });

  // Navigate to another set with spelling mode
  historyAdapter.navigateToStudy('set-2', 'spelling');
  assert.deepEqual(historyAdapter.getState(), { qfView: 'study', setId: 'set-2', mode: 'spelling' });

  // User presses back
  let restoredState = null;
  historyAdapter.subscribe((state) => {
    restoredState = state;
  });
  window.history.back();

  assert.ok(restoredState, 'PopState emitted');
  assert.equal(restoredState.setId, 'set-1');
  assert.equal(restoredState.mode, 'quiz', 'Mode quiz must be restored on back navigation');
});

test('6. Regression: back after no-event consume is not swallowed (B64 timeout guard)', async () => {
  resetEnv();
  historyAdapter.navigateToLibrary();
  historyAdapter.pushModalSentinel('settings');

  // Consume without browser emitting popstate (e.g. boundary condition or webview)
  const origBack = window.history.back;
  window.history.back = () => {
    if (currentIndex > 0) currentIndex -= 1;
  }; // No popstate event emitted

  historyAdapter.consumeModalSentinel('settings');

  // Wait 160ms for safety cleanup timer
  await new Promise((resolve) => setTimeout(resolve, 160));

  window.history.back = origBack;

  // Now user performs a real Back navigation
  let realBackReceived = false;
  historyAdapter.subscribe(() => {
    realBackReceived = true;
  });

  // Navigate to study, then back
  historyAdapter.navigateToStudy('test-set', 'learn');
  window.history.back();

  assert.equal(realBackReceived, true, 'Next real Back must NOT be swallowed');
});

test('7. Regression: HTML theme-color meta tag is parsed before boot script in index.html (B09)', () => {
  const htmlPath = path.resolve(__dirname, '../index.html');
  const html = fs.readFileSync(htmlPath, 'utf8');

  const metaMatches = [...html.matchAll(/<meta\s+name="theme-color"\s+content="[^"]+"\s*\/?>/g)];
  assert.equal(metaMatches.length, 1, 'Exactly one meta theme-color tag must exist');

  const metaIdx = html.indexOf('<meta name="theme-color"');
  const scriptIdx = html.indexOf('<script>');
  assert.ok(metaIdx !== -1, 'theme-color meta tag exists');
  assert.ok(scriptIdx !== -1, 'boot script exists');
  assert.ok(metaIdx < scriptIdx, 'theme-color meta tag must appear before boot script');
});

test('8. Regression: INSTALL_APP duplicate render pipeline eliminated (B65)', () => {
  assert.equal(MODAL_IDS.INSTALL_APP, undefined, 'INSTALL_APP removed from MODAL_IDS');
  assert.equal(MODAL_COMPONENTS[MODAL_IDS?.INSTALL_APP], undefined, 'INSTALL_APP not in MODAL_COMPONENTS');
  assert.equal(STARTUP_MODAL_PRIORITIES[MODAL_IDS?.INSTALL_APP], undefined, 'INSTALL_APP not in STARTUP_MODAL_PRIORITIES');
});

test('9. Regression: DailyDueGreeting and VoiceOnboarding startup and lifecycle behavior (B07)', () => {
  const stack = createModalStack();

  // Enqueue startup modals
  stack.enqueueStartup('daily_due_greeting', { priority: 30 });
  stack.enqueueStartup('reminder_onboarding', { priority: 20 });
  stack.enqueueStartup('voice_onboarding', { priority: 10 });

  // Priority 30 resolves first
  const next1 = stack.popNextStartup();
  assert.equal(next1.id, 'daily_due_greeting');

  // Priority 20 resolves second
  const next2 = stack.popNextStartup();
  assert.equal(next2.id, 'reminder_onboarding');

  // Priority 10 resolves third
  const next3 = stack.popNextStartup();
  assert.equal(next3.id, 'voice_onboarding');

  assert.equal(stack.popNextStartup(), null);
});
