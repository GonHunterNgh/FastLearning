import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import React from 'react';
import { createRequire } from 'node:module';
import { renderToStaticMarkup } from 'react-dom/server';
import { moduleRunnerTransform, transformWithOxc } from 'vite';
import { readCssWithImports, readModuleGraph, readOwnedSource } from './helpers/readSource.js';

const require = createRequire(import.meta.url);
const appSource = readOwnedSource('src/App.jsx');
const quotaSource = readOwnedSource('src/hooks/useDailyQuotaPlan.js');
assert.ok(
  readModuleGraph('src/App.jsx').orderedPaths.some((p) => p.endsWith('/useDailyQuotaPlan.js')),
  'App.jsx must import useDailyQuotaPlan'
);
const { getDailyStudyPlan, getTodayDateString } = await import('../src/services/srsEngine.js');

const slice = (start, end, src = appSource) => {
  const from = src.indexOf(start);
  const to = src.indexOf(end, from + start.length);
  assert.notEqual(from, -1, `missing start marker: ${start}`);
  assert.notEqual(to, -1, `missing end marker: ${end}`);
  return src.slice(from, to + end.length);
};

const storage = new Map();
const memoryLocalStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}
const flush = () => new Promise((resolve) => setImmediate(resolve));
const entries = (writes) => writes.map((entry) => [entry.owner, entry.dailyNewLimit]);

test('account-scoped limit load: late account A response never updates account B', async () => {
  const loadSource = slice(
    '  useEffect(() => {\n    dailyOwnerRef.current = dailyOwner;',
    '  }, [dailyOwner]);',
    quotaSource
  );
  const pending = new Map();
  const preferenceWrites = [];
  const dailyOwnerRef = { current: 'a' };
  const loadStudyPreferences = (owner) => {
    const d = deferred();
    pending.set(owner, d);
    return d.promise;
  };
  const runEffect = (owner) => {
    vm.runInNewContext(loadSource, {
      dailyOwner: owner,
      dailyOwnerRef,
      setDailyPreference: (value) => preferenceWrites.push(value),
      getDailyNewLimit: (id) => (id === 'b' ? 12 : 20),
      loadStudyPreferences,
      useEffect: (callback) => { callback(); },
    });
  };

  runEffect('a');
  dailyOwnerRef.current = 'b';
  runEffect('b');
  assert.deepEqual(entries(preferenceWrites), [['a', 20], ['b', 12]]);

  pending.get('a').resolve({ dailyNewLimit: 55 });
  await flush();
  assert.equal(preferenceWrites.length, 2, 'late A must not overwrite B');
  assert.ok(!preferenceWrites.some((entry) => entry.dailyNewLimit === 55));

  pending.get('b').resolve({ dailyNewLimit: 30 });
  await flush();
  assert.deepEqual(entries(preferenceWrites).at(-1), ['b', 30]);
});

test('B first render already uses B cache; stale A resolve/event in the render→effect window is rejected', async () => {
  const noop = () => {};
  const stateSource = slice(
    '  // Account-scoped daily new-card limit:',
    '  // Today (VN) must roll over',
    quotaSource
  );
  const renderContext = {
    currentUser: { id: 'b' },
    // Persisted owner-tag from account A's last render.
    useState: () => [{ owner: 'a', dailyNewLimit: 55 }, noop],
    useRef: (value) => ({ current: value }),
    getDailyNewLimit: (owner) => (owner === 'b' ? 12 : 55),
  };
  vm.runInNewContext(
    `${stateSource}\nglobalThis.__out = { dailyOwner, dailyNewLimit, dailyOwnerRef };`,
    renderContext
  );
  assert.equal(renderContext.__out.dailyOwner, 'b');
  assert.equal(renderContext.__out.dailyNewLimit, 12, 'B cache is used synchronously before effects');
  assert.equal(renderContext.__out.dailyOwnerRef.current, 'b', 'owner ref is updated during render');

  const loadSource = slice(
    '  useEffect(() => {\n    dailyOwnerRef.current = dailyOwner;',
    '  }, [dailyOwner]);',
    quotaSource
  );
  const pending = deferred();
  const writes = [];
  const dailyOwnerRef = renderContext.__out.dailyOwnerRef;
  dailyOwnerRef.current = 'a';
  vm.runInNewContext(loadSource, {
    dailyOwner: 'a',
    dailyOwnerRef,
    setDailyPreference: (value) => writes.push(value),
    getDailyNewLimit: () => 20,
    loadStudyPreferences: () => pending.promise,
    useEffect: (callback) => { callback(); },
  });
  dailyOwnerRef.current = 'b'; // B render happened, B effect not yet run
  pending.resolve({ dailyNewLimit: 55 });
  await flush();
  assert.deepEqual(entries(writes), [['a', 20]], 'stale A resolve ignored in window');

  const listenerSource = slice(
    '  useEffect(() => {\n    const applyPreference =',
    '  }, []);',
    quotaSource
  );
  const listeners = {};
  vm.runInNewContext(listenerSource, {
    dailyOwnerRef,
    setDailyPreference: (value) => writes.push(value),
    getDailyNewLimit: () => 20,
    getCurrentUser: () => ({ id: 'b' }),
    window: {
      addEventListener: (type, fn) => { listeners[type] = fn; },
      removeEventListener: () => {},
    },
    document: {},
    useEffect: (callback) => { callback(); },
  });
  listeners['study:preferences']({ detail: { userId: 'a', dailyNewLimit: 55 } });
  listeners.storage({ key: 'quizfast_daily_new_limit__a', newValue: '55' });
  assert.equal(writes.length, 1, 'stale A event/storage rejected before B effect');
  listeners['study:preferences']({ detail: { userId: 'b', dailyNewLimit: 30 } });
  assert.deepEqual(entries(writes).at(-1), ['b', 30]);
});

test('preference events: same owner only, live-auth guard, stale A ignored after switch', () => {
  const listenerSource = slice(
    '  useEffect(() => {\n    const applyPreference =',
    '  }, []);',
    quotaSource
  );
  const listeners = {};
  const values = [];
  const secret = new Map([['quizfast_daily_new_limit__b', '33']]);
  const dailyOwnerRef = { current: 'a' };
  let liveOwner = 'a';
  vm.runInNewContext(listenerSource, {
    dailyOwnerRef,
    setDailyPreference: (value) => values.push(value),
    getDailyNewLimit: (owner) => Number(secret.get(`quizfast_daily_new_limit__${owner}`) ?? 20),
    getCurrentUser: () => ({ id: liveOwner }),
    window: {
      addEventListener: (type, fn) => { listeners[type] = fn; },
      removeEventListener: () => {},
    },
    document: {},
    useEffect: (callback) => { callback(); },
  });

  listeners['study:preferences']({ detail: { userId: 'a', dailyNewLimit: 45 } });
  listeners.storage({ key: 'quizfast_daily_new_limit__a', newValue: '50' });
  listeners.storage({ key: 'quizfast_daily_new_limit__b', newValue: '99' });
  assert.deepEqual(entries(values), [['a', 45], ['a', 50]], 'owner A applies; other-owner storage is ignored');

  dailyOwnerRef.current = 'b';
  liveOwner = 'b';
  listeners['study:preferences']({ detail: { userId: 'a', dailyNewLimit: 60 } });
  listeners.storage({ key: 'quizfast_daily_new_limit__a', newValue: '70' });
  assert.equal(values.length, 2, 'stale A event/storage window cannot touch B');

  listeners['study:preferences']({ detail: { userId: 'b', dailyNewLimit: 35 } });
  listeners.storage({ key: 'quizfast_daily_new_limit__b', newValue: '40' });
  listeners.storage({ key: 'quizfast_daily_new_limit__b', newValue: null });
  listeners['study:preferences']({ detail: { userId: 'b', dailyNewLimit: 201 } });
  assert.deepEqual(entries(values.slice(2)), [['b', 35], ['b', 40], ['b', 33]], 'B applies valid values, null falls back, invalid ignored');

  // Render lag: auth already switched to B while App still renders A.
  dailyOwnerRef.current = 'a';
  liveOwner = 'b';
  listeners['study:preferences']({ detail: { userId: 'a', dailyNewLimit: 66 } });
  listeners['study:preferences']({ detail: { userId: 'b', dailyNewLimit: 36 } });
  assert.equal(values.length, 5, 'live auth mismatch rejects both stale/mismatched events');
});

test('today pipeline refreshes on minute/visibility but simulated date wins', () => {
  const todaySource = slice(
    '  const [actualToday, setActualToday]',
    '\n  // Declared before activeSet:',
    quotaSource
  );
  const timers = [];
  const visibility = [];
  const setters = [];
  let now = 30_000;
  let current = '2026-11-15';
  const run = (simulatedDate) => {
    const context = {
      simulatedDate,
      useState: (init) => [typeof init === 'function' ? init() : init, (value) => { setters.push(value); current = value; }],
      getTodayDateString: () => current,
      Date: { now: () => now },
      setTimeout: (fn, delay) => { timers.push({ fn, delay }); return timers.length; },
      clearTimeout: () => {},
      document: {
        visibilityState: 'hidden',
        addEventListener: (type, fn) => visibility.push(fn),
        removeEventListener: () => {},
      },
      useEffect: (callback) => { callback(); },
    };
    vm.runInNewContext(`${todaySource}\nglobalThis.__out = { todayStr, actualToday };`, context);
    return { out: context.__out, document: context.document };
  };

  let { out, document } = run('');
  assert.equal(out.todayStr, '2026-11-15');
  assert.equal(timers[0].delay, 30_050, 'timer waits until the next minute boundary (+50ms)');

  current = '2026-11-16';
  now = 61_000;
  timers[0].fn();
  assert.equal(setters.at(-1), '2026-11-16', 'minute boundary adopts the new VN date');
  assert.equal(timers.at(-1).delay, 60_000 - (61_000 % 60_000) + 50);

  visibility[0]();
  assert.equal(setters.length, 1, 'hidden document does not refresh');
  document.visibilityState = 'visible';
  visibility[0]();
  assert.equal(setters.length, 2, 'visible document refreshes');
  assert.equal(setters.at(-1), '2026-11-16', 'returning to the tab refreshes the date');

  ({ out } = run('2020-05-05'));
  assert.equal(out.todayStr, '2020-05-05', 'simulated date still overrides the real day');
});

test('real planner + extracted App pipeline runs without TDZ and keeps origin metadata', () => {
  const quotaStart = quotaSource.indexOf('  // Account-scoped daily new-card limit:');
  const quotaEnd = quotaSource.lastIndexOf('  }, []);') + '  }, []);'.length;
  const pipelineSource =
    quotaSource.slice(quotaStart, quotaEnd) +
    '\n' +
    slice('  // Active study set (supports', '  }, [filteredSets, activeSetId, sets, enrolledLibrarySets, dailyPlan]);', appSource);
  const sets = [
    { id: 'a', title: 'A', cards: [{ id: 'a1' }, { id: 'a2' }, { id: 'a3' }] },
    { id: 'b', title: 'B', cards: [{ id: 'b1' }, { id: 'b2' }, { id: 'b3' }] },
  ];
  const noop = () => {};
  const context = {
    sets,
    enrolledLibrarySets: [],
    currentUser: { id: 'alice' },
    simulatedDate: '',
    filteredSets: sets,
    activeSetId: '__global_due__',
    globalDueSessionCardsRef: { current: [] },
    getDailyNewLimit: () => 5,
    loadStudyPreferences: () => ({ then: () => ({ catch: noop }) }),
    getTodayDateString,
    getDailyStudyPlan,
    getDueCards: (cards) => cards,
    window: { addEventListener: noop, removeEventListener: noop },
    document: { visibilityState: 'visible', addEventListener: noop, removeEventListener: noop },
    clearTimeout: noop,
    setTimeout: () => 0,
    useState: (init) => [typeof init === 'function' ? init() : init, noop],
    useRef: (value) => ({ current: value }),
    useEffect: (callback) => { callback(); },
    useMemo: (callback) => callback(),
  };
  vm.runInNewContext(
    `${pipelineSource}\nglobalThis.__out = { dailyPlan, activeSet, dailyNewLimit, todayStr };`,
    context
  );
  const { dailyPlan, activeSet, dailyNewLimit } = context.__out;

  assert.equal(dailyNewLimit, 5);
  assert.equal(dailyPlan.dueCards.length, 5, 'global plan caps new cards account-wide');
  assert.equal(dailyPlan.dueSets.reduce((sum, set) => sum + set.newCount, 0), 5);
  assert.deepEqual(
    new Set(dailyPlan.dueCards.map((card) => card.originSetId)),
    new Set(['a', 'b']),
    'real planner keeps originSetId on the virtual deck'
  );
  assert.equal(activeSet.id, '__global_due__');
  assert.equal(activeSet.cards.length, 5);
  assert.ok(activeSet.cards.every((card) => card.originSetId && card.originSetTitle));
});

test('active set due badge uses the same account allocation; free study stays unrestricted', () => {
  const sets = [
    { id: 'a', title: 'A', cards: [{ id: 'a1' }, { id: 'a2' }, { id: 'a3' }] },
    { id: 'b', title: 'B', cards: [{ id: 'b1' }, { id: 'b2' }, { id: 'b3' }] },
  ];
  const todayStr = getTodayDateString();
  const dailyPlan = getDailyStudyPlan(sets, todayStr, 2);
  const badgeSource = slice(
    '  // Active set due cards also follow the account-wide new-card allocation.',
    '  }, [effectiveStudySet, todayStr, dailyPlan]);'
  );
  const runBadge = (activeSet) => {
    const context = {
      activeSet,
      effectiveStudySet: activeSet,
      dailyPlan,
      todayStr,
      getDueCards: (cards) => cards,
      useMemo: (callback) => callback(),
    };
    vm.runInNewContext(`${badgeSource}\nglobalThis.__out = activeSetDueCards;`, context);
    return context.__out;
  };

  assert.equal(runBadge(sets[0]).length, 1);
  assert.equal(runBadge(sets[1]).length, 1);
  assert.equal(runBadge({ id: '__global_due__', cards: [{ id: 'x' }] }).length, 1);
  const stageSource = readFileSync(new URL('../src/components/StudyModeStage.jsx', import.meta.url), 'utf8');
  assert.match(stageSource, /initialScope=\{activeMode === 'due' \? 'due' : 'all'\}/, 'free study remains unrestricted');
});

test('LearnMode receives owner-scoped limit/userId and legacy contexts are gone', () => {
  assert.doesNotMatch(appSource, /SyncProvider|StudySessionProvider|SyncContext|StudySessionContext/);
  const stageSource = readFileSync(new URL('../src/components/StudyModeStage.jsx', import.meta.url), 'utf8');
  const startIdx = stageSource.indexOf('<LearnMode');
  const endIdx = stageSource.indexOf('/>', startIdx);
  const learn = stageSource.slice(startIdx, endIdx + 2);
  assert.match(learn, /key=\{`\$\{dailyOwner\}-\$\{activeSet\?\.id \|\| 'set'\}-\$\{activeMode\}`\}/);
  assert.match(learn, /dailyNewLimit=\{dailyNewLimit\}/);
  assert.match(learn, /userId=\{currentUser\?\.id \?\? 'guest'\}/);
  assert.ok(
    appSource.indexOf('useDailyQuotaPlan(') < appSource.indexOf('const activeSet = useMemo('),
    'daily plan must be declared before activeSet (no TDZ)'
  );
  assert.match(appSource, /introducedToday: dailyPlan\.introducedToday/);
});

test('greeting dismissal is per owner', () => {
  const line = appSource.match(/const greetingDismissedKey = .*;/)[0];
  const key = vm.runInNewContext(`${line}\ngreetingDismissedKey`, {});
  assert.equal(key('alice'), 'quizfast_greeting_dismissed__alice');
  assert.notEqual(key('alice'), key('bob'));
  assert.equal(key(undefined), 'quizfast_greeting_dismissed__guest');
  assert.match(appSource, /sessionStorage\.getItem\(greetingDismissedKey\(currentUser\.id\)\)/);
});

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;

async function loadGreetingModal({ useStateHook } = {}) {
  const modalPath = new URL('../src/components/DailyDueGreetingModal.jsx', import.meta.url);
  const source = readFileSync(modalPath, 'utf8');
  const jsxResult = await transformWithOxc(source, modalPath.pathname, {
    lang: 'jsx',
    jsx: { runtime: 'automatic' },
  });
  const ssrResult = await moduleRunnerTransform(jsxResult.code, null, modalPath.pathname, source);
  const baseReact = require('react');
  const reactModule = { ...baseReact, ...(useStateHook ? { useState: useStateHook } : {}) };
  reactModule.default = reactModule;
  const stubs = {
    'react': reactModule,
    'react/jsx-runtime': require('react/jsx-runtime'),
    'lucide-react': new Proxy(
      {},
      { get: (_target, prop) => (prop === 'then' || typeof prop === 'symbol' ? undefined : (props) => React.createElement('span', props)) }
    ),
    '../services/notificationService': {
      isNotificationSupported: () => false,
      getNotificationPermission: () => 'default',
      requestNotificationPermission: async () => false,
    },
    '../services/pushNotification': { isMobileDevice: () => false, requestAndSubscribePush: async () => {} },
    '../hooks/useModalGuards': { useModalGuards: () => {} },
  };
  const exportsObj = {};
  await new AsyncFunction('__vite_ssr_import__', '__vite_ssr_exportName__', ssrResult.code)(
    async (name) => {
      if (!(name in stubs)) throw new Error(`unexpected import: ${name}`);
      return stubs[name];
    },
    (name, getter) => Object.defineProperty(exportsObj, name, { get: getter, enumerable: true })
  );
  return exportsObj.default;
}

function findButtonByText(node, text) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findButtonByText(child, text);
      if (found) return found;
    }
    return null;
  }
  if (node.type === 'button' && renderToStaticMarkup(node).includes(text)) {
    return node;
  }
  return findButtonByText(node.props?.children, text);
}

test('greeting renders actual filtered counts, no hardcoded cap, honest empty state', async () => {
  globalThis.localStorage = memoryLocalStorage;
  const Modal = await loadGreetingModal();
  const render = (props) => renderToStaticMarkup(React.createElement(Modal, {
    isOpen: true,
    onClose: () => {},
    streakData: { currentStreak: 0 },
    ...props,
  }));

  const capped = render({
    dueSets: [
      { id: 'a', title: 'A', newCount: 37, reviewDueCount: 5, dueCount: 42, totalCards: 42 },
      { id: 'b', title: 'B', newCount: 3, reviewDueCount: 0, dueCount: 3, totalCards: 3 },
    ],
    topDueSet: { id: 'a', title: 'A', newCount: 37, reviewDueCount: 5, dueCount: 42, totalCards: 42 },
    totalDueCount: 45,
    dailyNewLimit: 40,
    introducedToday: 0,
    onStartGlobalDue: () => {},
  });
  assert.match(capped, /37 từ mới/, 'already-filtered allocation is shown as-is');
  assert.match(capped, /5 từ cần ôn/);
  assert.doesNotMatch(capped, />20 từ mới</, 'hardcoded 20 cap removed');
  assert.match(capped, /40\/40/);

  const empty = render({ dueSets: [], totalDueCount: 0, dailyNewLimit: 20 });
  assert.match(empty, /không còn từ cần ôn và chưa có từ mới nào được phân bổ/);
  assert.doesNotMatch(empty, /hoàn thành toàn bộ/);
});

test('DailyDueGreetingModal reduces pressure: calm colors and collapsed extra sets (>3)', async () => {
  globalThis.localStorage = memoryLocalStorage;
  const slots = [];
  let cursor = 0;
  const useStateHook = (init) => {
    const idx = cursor++;
    if (!(idx in slots)) {
      slots[idx] = typeof init === 'function' ? init() : init;
    }
    return [
      slots[idx],
      (next) => {
        slots[idx] = typeof next === 'function' ? next(slots[idx]) : next;
      },
    ];
  };

  const Modal = await loadGreetingModal();
  const StatefulModal = await loadGreetingModal({ useStateHook });
  const dueSets = [
    { id: 's0', title: 'Top Set', newCount: 2, reviewDueCount: 1, dueCount: 3, totalCards: 10 },
    { id: 's1', title: 'Other Set 1', newCount: 1, reviewDueCount: 0, dueCount: 1, totalCards: 5 },
    { id: 's2', title: 'Other Set 2', newCount: 1, reviewDueCount: 0, dueCount: 1, totalCards: 5 },
    { id: 's3', title: 'Other Set 3', newCount: 1, reviewDueCount: 0, dueCount: 1, totalCards: 5 },
    { id: 's4', title: 'Other Set 4', newCount: 1, reviewDueCount: 0, dueCount: 1, totalCards: 5 },
    { id: 's5', title: 'Other Set 5', newCount: 1, reviewDueCount: 0, dueCount: 1, totalCards: 5 },
  ];
  const props = {
    isOpen: true,
    onClose: () => {},
    dueSets,
    topDueSet: dueSets[0],
    totalDueCount: 8,
    dailyNewLimit: 20,
    introducedToday: 0,
    streakData: { currentStreak: 0 },
    onStartGlobalDue: () => {},
    onStartSetDue: () => {},
  };

  const html = renderToStaticMarkup(React.createElement(Modal, props));
  assert.doesNotMatch(html, /var\(--accent-red\)/, 'stats tile must not use red pressure color');
  assert.doesNotMatch(html, /Học phần tới hạn|bộ tới hạn/, 'stats tile must use calm copy');

  const cssSource = readCssWithImports('src/index.css');
  const featuredBadgeBlock = cssSource.match(/\.daily-featured-badge\s*\{[^}]+\}/)?.[0] || '';
  const otherBadgeBlock = cssSource.match(/\.daily-other-set-badge\s*\{[^}]+\}/)?.[0] || '';
  assert.doesNotMatch(featuredBadgeBlock, /var\(--accent-red\)/, '.daily-featured-badge must not use var(--accent-red)');
  assert.doesNotMatch(otherBadgeBlock, /var\(--accent-red\)|255,\s*114,\s*91/, '.daily-other-set-badge must use calm neutral tone');

  assert.match(html, /Other Set 1/);
  assert.match(html, /Other Set 2/);
  assert.match(html, /Other Set 3/);
  assert.doesNotMatch(html, /Other Set 4/);
  assert.doesNotMatch(html, /Other Set 5/);
  assert.match(html, /Xem thêm 2 bộ khác/);

  // Clicking toggle expands all sets and switches label to "Thu gọn danh sách", then collapses back
  cursor = 0;
  const collapsedTree = StatefulModal(props);
  const expandBtn = findButtonByText(collapsedTree, 'Xem thêm 2 bộ khác');
  assert.ok(expandBtn, 'must render expand toggle button');
  expandBtn.props.onClick();

  cursor = 0;
  const expandedTree = StatefulModal(props);
  const expandedHtml = renderToStaticMarkup(expandedTree);
  assert.match(expandedHtml, /Other Set 4/);
  assert.match(expandedHtml, /Other Set 5/);
  assert.match(expandedHtml, /Thu gọn danh sách/);

  const collapseBtn = findButtonByText(expandedTree, 'Thu gọn danh sách');
  assert.ok(collapseBtn, 'must render collapse toggle button');
  collapseBtn.props.onClick();

  cursor = 0;
  const recollapsedHtml = renderToStaticMarkup(StatefulModal(props));
  assert.doesNotMatch(recollapsedHtml, /Other Set 4/);
  assert.match(recollapsedHtml, /Xem thêm 2 bộ khác/);

  // With <= 3 other sets (4 total), toggle button must not appear
  const fourSetsHtml = renderToStaticMarkup(React.createElement(Modal, {
    ...props,
    dueSets: dueSets.slice(0, 4),
  }));
  assert.doesNotMatch(fourSetsHtml, /Xem thêm|Thu gọn danh sách/);
});
