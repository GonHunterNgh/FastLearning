import test from 'node:test';
import assert from 'node:assert/strict';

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
        popStateHandlers.forEach((h) => h(event));
      }
    },
    forward() {
      if (currentIndex < historyStack.length - 1) {
        currentIndex += 1;
        const event = { state: historyStack[currentIndex] };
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

const mockStorage = {
  session: new Map(),
  local: new Map(),
};

globalThis.sessionStorage = {
  getItem: (k) => mockStorage.session.get(k) || null,
  setItem: (k, v) => mockStorage.session.set(k, String(v)),
  removeItem: (k) => mockStorage.session.delete(k),
  clear: () => mockStorage.session.clear(),
};

globalThis.localStorage = {
  getItem: (k) => mockStorage.local.get(k) || null,
  setItem: (k, v) => mockStorage.local.set(k, String(v)),
  removeItem: (k) => mockStorage.local.delete(k),
  clear: () => mockStorage.local.clear(),
};

let standaloneElementPresent = false;
globalThis.document = {
  body: { style: {} },
  querySelector: (sel) => {
    if (standaloneElementPresent && (sel.includes('confirm-dialog') || sel.includes('alertdialog'))) {
      return { className: 'confirm-dialog-overlay' };
    }
    return null;
  },
};

const { historyAdapter } = await import('../src/navigation/historyAdapter.js');
const {
  createModalStack,
  registerModalLifecycleResolver,
  resolveModalLifecycleCallback,
} = await import('../src/components/modals/useModal.js');
const { pushGuard, popGuard, hasStandaloneGuard } = await import('../src/hooks/useModalGuards.js');

function resetEnv() {
  historyStack = [];
  currentIndex = -1;
  popStateHandlers = [];
  keydownCaptureHandlers = [];
  keydownBubbleHandlers = [];
  mockStorage.session.clear();
  mockStorage.local.clear();
  standaloneElementPresent = false;
  historyAdapter._reset();
  registerModalLifecycleResolver(null);
}

test('Follow-up Test Suite: Ticket 16 Modal Lifecycle & Browser History', async (t) => {
  t.beforeEach(() => {
    resetEnv();
  });

  await t.test('1. nestedA/B closeA then closeB/back no extra pop', () => {
    const stack = createModalStack();

    historyAdapter.navigateToLibrary();
    assert.deepEqual(historyAdapter.getState(), { qfView: 'library' });

    // Open Modal A, then Modal B (nested)
    stack.open('modalA');
    historyAdapter.pushModalSentinel('modalA');
    stack.open('modalB');
    historyAdapter.pushModalSentinel('modalB');

    assert.equal(stack.getActiveModals().length, 2);
    assert.equal(historyAdapter.getSentinelCount(), 2);

    // Close non-top modal A while B is open
    const resA = stack.close('modalA');
    assert.equal(resA, true, 'modalA was non-top in stack');
    historyAdapter.removeNonTopSentinel('modalA');

    assert.equal(stack.getActiveModals().length, 1);
    assert.equal(stack.getActiveModals()[0].id, 'modalB');
    assert.equal(historyAdapter.getSentinelCount(), 1);

    // Now close B via consumeModalSentinel
    const resB = stack.close('modalB');
    assert.equal(resB, 'top');
    historyAdapter.consumeModalSentinel('modalB');

    // Should automatically skip the closed sentinel of modalA and land on Library in 1 step
    assert.deepEqual(historyAdapter.getState(), { qfView: 'library' });
    assert.equal(historyAdapter.getSentinelCount(), 0);
  });

  await t.test('2. reopenA moves top consistent', () => {
    const stack = createModalStack();

    historyAdapter.navigateToLibrary();

    stack.open('modalA');
    historyAdapter.pushModalSentinel('modalA');
    stack.open('modalB');
    historyAdapter.pushModalSentinel('modalB');

    // Reopen modal A -> moves to top of stack
    const resReopen = stack.open('modalA');
    assert.equal(resReopen, 'reordered');
    historyAdapter.reorderModalSentinel('modalA');

    // Stack is now [modalB, modalA]
    const active = stack.getActiveModals();
    assert.equal(active.length, 2);
    assert.equal(active[0].id, 'modalB');
    assert.equal(active[1].id, 'modalA');

    // Physical Back closes top modalA first
    let closedId = null;
    historyAdapter.setModalHandler((id) => {
      closedId = id;
      stack.close(id);
    });

    window.history.back();

    assert.equal(closedId, 'modalA', 'Physical Back must close topmost reordered modalA');
    assert.equal(stack.getActiveModals().length, 1);
    assert.equal(stack.getActiveModals()[0].id, 'modalB');

    // Next physical Back closes modalB
    window.history.back();
    assert.equal(closedId, 'modalB');
    assert.equal(stack.getActiveModals().length, 0);
    assert.deepEqual(historyAdapter.getState(), { qfView: 'library' });
  });

  await t.test('3. unrelated pop during pending close isn\'t swallowed', () => {
    historyAdapter.navigateToStudy('set-1', 'learn');
    historyAdapter.pushModalSentinel('settings');

    let receivedEvents = [];
    historyAdapter.subscribe((state) => {
      receivedEvents.push(state);
    });

    // Programmatic close started for settings
    historyAdapter.consumeModalSentinel('settings');

    // An unrelated popstate event arrives directly (e.g. user rapid double navigation or external route)
    // Destination is different from expected view
    const unrelatedEvent = { state: { qfView: 'study', setId: 'set-external', mode: 'quiz' } };
    popStateHandlers.forEach((h) => h(unrelatedEvent));

    assert.equal(receivedEvents.length, 1, 'Unrelated popstate event must NOT be swallowed');
    assert.deepEqual(receivedEvents[0], { qfView: 'study', setId: 'set-external', mode: 'quiz' });
  });

  await t.test('4. close/open rapidly without sentinel corruption', () => {
    const stack = createModalStack();
    historyAdapter.navigateToLibrary();

    // Rapid opens and closes in sequence
    stack.open('modal1');
    historyAdapter.pushModalSentinel('modal1');

    stack.close('modal1');
    historyAdapter.consumeModalSentinel('modal1');

    stack.open('modal2');
    historyAdapter.pushModalSentinel('modal2');

    stack.close('modal2');
    historyAdapter.consumeModalSentinel('modal2');

    stack.open('modal3');
    historyAdapter.pushModalSentinel('modal3');

    assert.equal(stack.getActiveModals().length, 1);
    assert.equal(stack.getActiveModals()[0].id, 'modal3');
    assert.equal(historyAdapter.getSentinelCount(), 1);

    // Close modal3 cleanly
    stack.close('modal3');
    historyAdapter.consumeModalSentinel('modal3');

    assert.equal(stack.getActiveModals().length, 0);
    assert.equal(historyAdapter.getSentinelCount(), 0);
    assert.deepEqual(historyAdapter.getState(), { qfView: 'library' });
  });

  await t.test('5. repeatedBack/Forward rejects stale sentinels and avoids trapping user', () => {
    const stack = createModalStack();
    historyAdapter.navigateToLibrary();

    stack.open('settings');
    historyAdapter.pushModalSentinel('settings');

    historyAdapter.setModalHandler((id) => {
      stack.close(id);
    });

    // User presses Back: settings modal closed
    window.history.back();
    assert.equal(stack.getActiveModals().length, 0);
    assert.deepEqual(historyAdapter.getState(), { qfView: 'library' });

    // User now navigates Forward in browser history into the stale sentinel entry
    window.history.forward();

    // historyAdapter must automatically step back to avoid trapping user on dead sentinel
    assert.deepEqual(historyAdapter.getState(), { qfView: 'library' });
  });

  await t.test('6. greeting physicalBack doesn\'t reopen', () => {
    const stack = createModalStack();
    historyAdapter.navigateToLibrary();

    let greetingDismissedWritten = false;
    registerModalLifecycleResolver((modalId) => {
      if (modalId === 'daily_due_greeting') {
        return () => {
          sessionStorage.setItem('quizfast_greeting_dismissed', 'true');
          greetingDismissedWritten = true;
          stack.close('daily_due_greeting');
        };
      }
      return null;
    });

    historyAdapter.setModalHandler((modalId) => {
      const cb = resolveModalLifecycleCallback(modalId, stack.getActiveModals());
      if (typeof cb === 'function') cb();
      stack.close(modalId);
    });

    stack.open('daily_due_greeting');
    historyAdapter.pushModalSentinel('daily_due_greeting');

    assert.equal(sessionStorage.getItem('quizfast_greeting_dismissed'), null);

    // User presses physical Back
    window.history.back();

    assert.equal(greetingDismissedWritten, true);
    assert.equal(sessionStorage.getItem('quizfast_greeting_dismissed'), 'true');
    assert.equal(stack.getActiveModals().length, 0);

    // Simulate startup check: dismissed flag prevents reopening
    const shouldOpen = !sessionStorage.getItem('quizfast_greeting_dismissed');
    assert.equal(shouldOpen, false, 'Greeting must not reopen after dismissal via physical Back');
  });

  await t.test('7. voice selection opens following greeting once', () => {
    const stack = createModalStack();
    historyAdapter.navigateToLibrary();

    let voiceOpenedCount = 0;
    registerModalLifecycleResolver((modalId) => {
      if (modalId === 'daily_due_greeting') {
        return () => {
          sessionStorage.setItem('quizfast_greeting_dismissed', 'true');
          stack.close('daily_due_greeting');
          if (!localStorage.getItem('quizfast_user_voice_selected')) {
            voiceOpenedCount += 1;
            stack.open('voice_onboarding');
            historyAdapter.pushModalSentinel('voice_onboarding');
          }
        };
      }
      if (modalId === 'voice_onboarding') {
        return () => {
          localStorage.setItem('quizfast_user_voice_selected', 'dismissed');
          stack.close('voice_onboarding');
        };
      }
      return null;
    });

    historyAdapter.setModalHandler((modalId) => {
      const cb = resolveModalLifecycleCallback(modalId, stack.getActiveModals());
      if (typeof cb === 'function') cb();
      stack.close(modalId);
    });

    // Open greeting
    stack.open('daily_due_greeting');
    historyAdapter.pushModalSentinel('daily_due_greeting');

    // Physical Back closes greeting and triggers voice onboarding
    window.history.back();

    assert.equal(voiceOpenedCount, 1, 'Voice onboarding must open once following greeting dismissal');
    assert.equal(stack.getActiveModals().length, 1);
    assert.equal(stack.getActiveModals()[0].id, 'voice_onboarding');

    // User closes voice onboarding
    const voiceCb = resolveModalLifecycleCallback('voice_onboarding', stack.getActiveModals());
    voiceCb();
    historyAdapter.consumeModalSentinel('voice_onboarding');

    assert.equal(localStorage.getItem('quizfast_user_voice_selected'), 'dismissed');
    assert.equal(stack.getActiveModals().length, 0);

    // Reopen greeting and close again: voice onboarding does NOT open second time
    stack.open('daily_due_greeting');
    historyAdapter.pushModalSentinel('daily_due_greeting');
    window.history.back();

    assert.equal(voiceOpenedCount, 1, 'Voice onboarding must not repeat after stored selection/dismissal');
  });

  await t.test('8. nested confirm ESC only closes confirm', () => {
    const stack = createModalStack();
    stack.open('settings');
    historyAdapter.pushModalSentinel('settings');

    assert.equal(hasStandaloneGuard(), false);

    // Standalone confirm dialog appears on top
    standaloneElementPresent = true;
    let confirmSettled = false;
    const confirmGuard = {
      onClose: () => {
        confirmSettled = true;
        standaloneElementPresent = false;
      },
      isStandalone: true,
    };
    pushGuard(confirmGuard);

    assert.equal(hasStandaloneGuard(), true);

    // First ESC key press: Standalone guard intercepts, stack modal is preserved
    if (hasStandaloneGuard()) {
      confirmGuard.onClose();
      popGuard(confirmGuard);
    } else {
      stack.closeTop();
    }

    assert.equal(confirmSettled, true, 'Confirm dialog was settled and closed');
    assert.equal(stack.getActiveModals().length, 1, 'Underlying settings modal remains open');
    assert.equal(stack.getActiveModals()[0].id, 'settings');
    assert.equal(hasStandaloneGuard(), false);

    // Second ESC key press: Now closes settings modal
    if (hasStandaloneGuard()) {
      // not standalone anymore
    } else {
      stack.closeTop();
      historyAdapter.consumeModalSentinel('settings');
    }

    assert.equal(stack.getActiveModals().length, 0, 'Settings modal closed on second ESC');
  });
});
