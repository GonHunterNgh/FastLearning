import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import babelTraverse from '@babel/traverse';
import historyAdapter, { parseLocationQuery } from '../src/navigation/historyAdapter.js';
import { readModuleGraph } from './helpers/readSource.js';
import { parse } from '@babel/parser';
import { searchLibraryApi } from '../src/services/libraryStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '..');

function mockBrowserLocation(initialUrl = '/home?tab=catalog&track=toeic_lesson') {
  const u = new URL(initialUrl, 'https://quizfast.test');
  let state = null;
  const historyStack = [{ state: null, url: u.pathname + u.search }];
  let cursor = 0;
  const listeners = new Map();

  const updateLoc = (rawUrl) => {
    if (!rawUrl) return;
    const next = new URL(rawUrl, 'https://quizfast.test');
    globalThis.window.location.pathname = next.pathname;
    globalThis.window.location.search = next.search;
    globalThis.window.location.href = next.href;
  };

  globalThis.window = {
    location: { pathname: u.pathname, search: u.search, href: u.href, hash: '' },
    history: {
      get state() { return state; },
      replaceState(nextState, _title, url) {
        state = nextState;
        if (url) updateLoc(url);
        historyStack[cursor] = { state, url: globalThis.window.location.pathname + globalThis.window.location.search };
      },
      pushState(nextState, _title, url) {
        state = nextState;
        if (url) updateLoc(url);
        historyStack.splice(cursor + 1);
        historyStack.push({ state, url: globalThis.window.location.pathname + globalThis.window.location.search });
        cursor = historyStack.length - 1;
      },
      back() {
        if (cursor > 0) {
          cursor -= 1;
          state = historyStack[cursor].state;
          updateLoc(historyStack[cursor].url);
          const fns = listeners.get('popstate') || [];
          fns.forEach((fn) => fn({ state }));
        }
      },
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners.has(type)) return;
      listeners.set(type, listeners.get(type).filter((x) => x !== fn));
    },
  };
  return { historyStack };
}

test('historyAdapter preserves query params across ensureInitialState, pushModalSentinel, and navigateToLibrary', () => {
  historyAdapter._reset();
  mockBrowserLocation('/home?tab=catalog&track=toeic_lesson');

  historyAdapter.ensureInitialState('catalog');
  assert.equal(globalThis.window.location.search, '?tab=catalog&track=toeic_lesson');
  assert.equal(historyAdapter.getState().qfSubView, 'catalog');
  assert.equal(parseLocationQuery().track, 'toeic_lesson');

  // Opening a modal must NOT strip query parameters
  historyAdapter.pushModalSentinel('preview');
  assert.equal(globalThis.window.location.search, '?tab=catalog&track=toeic_lesson');
  assert.equal(historyAdapter.getState().isModalSentinel, true);

  // Closing modal returns to catalog with query intact
  historyAdapter.consumeModalSentinel('preview');
  assert.equal(globalThis.window.location.search, '?tab=catalog&track=toeic_lesson');
  assert.equal(historyAdapter.getState().qfSubView, 'catalog');

  // Switching to my_sets patches ?tab=my-sets while preserving other params
  historyAdapter.navigateToLibrary(false, 'my_sets', { tab: 'my-sets' });
  assert.equal(historyAdapter.getState().qfSubView, 'my_sets');
  assert.equal(parseLocationQuery().tab, 'my-sets');
  assert.equal(parseLocationQuery().track, 'toeic_lesson');

  // Legacy default fallback when no ?tab= param omits qfSubView for backward compat
  historyAdapter._reset();
  mockBrowserLocation('/home');
  historyAdapter.ensureInitialState();
  assert.deepEqual(historyAdapter.getState(), { qfView: 'library' });
});

test('Catalog UI components and AdminVocabReviewTab are reachable in main/admin module graphs with clean JSX', () => {
  const mainGraph = readModuleGraph('src/main.jsx');
  const adminGraph = readModuleGraph('src/components/AdminWorkspace.jsx');

  assert.ok(mainGraph.orderedPaths.some((p) => p.endsWith('/CatalogWorkspace.jsx')), 'CatalogWorkspace must be reachable from main.jsx');
  assert.ok(mainGraph.orderedPaths.some((p) => p.endsWith('/CatalogPreviewModal.jsx')), 'CatalogPreviewModal must be reachable from main.jsx');
  assert.ok(mainGraph.orderedPaths.some((p) => p.endsWith('/AttributionPanel.jsx')), 'AttributionPanel must be reachable from main.jsx');
  assert.ok(adminGraph.orderedPaths.some((p) => p.endsWith('/AdminVocabReviewTab.jsx')), 'AdminVocabReviewTab must be reachable from AdminWorkspace.jsx');

  const catalogSrc = fs.readFileSync(path.join(frontendRoot, 'src/components/catalog/CatalogWorkspace.jsx'), 'utf8');
  const headerSrc = fs.readFileSync(path.join(frontendRoot, 'src/components/Header.jsx'), 'utf8');
  assert.ok(catalogSrc.includes('Kho từ vựng'), 'Must expose Built-In Catalog tab');
  assert.ok(catalogSrc.includes('Bộ từ của tôi'), 'Must preserve My Sets tab');
  assert.ok(headerSrc.includes('Nhập từ Quizlet / Sheet'), 'Must keep normal import workflow accessible from Header Create menu');
  assert.ok(catalogSrc.includes('Xem thử 5 thẻ'), 'Must display 5-card guest preview CTA');
  assert.ok(catalogSrc.includes('catalog-lemma-set-tag'), 'Lemma search hits must render clickable set preview links');
});

test('searchLibraryApi forwards AbortSignal without changing filters or auth headers', async (t) => {
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: { getItem: () => 'test-token' },
  });
  t.after(() => {
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
    else delete globalThis.localStorage;
  });
  const controller = new AbortController();
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, options });
    return { ok: true, json: async () => ({ lemmas: [] }) };
  });

  await searchLibraryApi({ q: 'contract', track: 'ielts_topic', topic: 'education', limit: 20, signal: controller.signal });
  assert.equal(requests[0].options.signal, controller.signal);
  assert.equal(requests[0].options.headers.Authorization, 'Bearer test-token');
  const params = new URL(requests[0].url, 'https://quizfast.test').searchParams;
  assert.deepEqual(Object.fromEntries(params), { q: 'contract', track: 'ielts_topic', topic: 'education', limit: '20' });

  await searchLibraryApi({ q: 'contract' });
  assert.equal(Object.hasOwn(requests[1].options, 'signal'), false);
});

function createSearchEffectHarness() {
  const source = fs.readFileSync(path.join(frontendRoot, 'src/components/catalog/CatalogWorkspace.jsx'), 'utf8');
  const ast = parse(source, { sourceType: 'module', plugins: ['jsx'] });
  const component = ast.program.body.find((node) => node.type === 'ExportDefaultDeclaration').declaration;
  const effect = component.body.body.find((node) => node.type === 'ExpressionStatement'
    && node.expression.callee?.name === 'useEffect'
    && node.expression.arguments[1]?.elements?.some((dep) => dep.name === 'searchQuery')).expression;
  const callback = effect.arguments[0];
  assert.deepEqual(effect.arguments[1].elements.map((dep) => dep.name), ['searchQuery', 'selectedTrack', 'selectedIeltsTopic']);
  assert.ok(/const searchSeqRef = useRef\(0\)/.test(source), 'search sequence must persist in useRef(0)');
  assert.ok(ast.program.body.find((node) => node.source?.value === 'react')
    .specifiers.some((specifier) => specifier.imported?.name === 'useRef'));
  // Execute the actual effect body with controlled timers and deferred requests.
  const runEffect = new Function('searchQuery', 'selectedTrack', 'selectedIeltsTopic', 'searchSeqRef',
    'searchLibraryApi', 'setLemmaHits', 'setTimeout', 'clearTimeout',
    `return (${source.slice(callback.start, callback.end)})();`);
  const searchSeqRef = { current: 0 };
  const timers = new Map();
  const requests = [];
  let hits = [];
  let timerId = 0;
  return {
    get hits() { return hits; },
    get sequence() { return searchSeqRef.current; },
    requests,
    run(q, track = 'all', topic = 'all') {
      return runEffect(q, track, topic, searchSeqRef, (options) => new Promise((resolve, reject) => {
        requests.push({ options, resolve, reject });
      }), (next) => { hits = next; }, (fn) => {
        timers.set(++timerId, fn);
        return timerId;
      }, (id) => timers.delete(id));
    },
    fireTimers() {
      const pending = [...timers.values()];
      timers.clear();
      pending.forEach((fn) => fn());
    },
  };
}

test('catalog search aborts pending work and invalidates in-flight hits when query is cleared', async () => {
  const harness = createSearchEffectHarness();
  const cancelDebounce = harness.run('con');
  cancelDebounce();
  harness.fireTimers();
  assert.equal(harness.requests.length, 0, 'cleanup cancels the debounce timer');

  const cleanup = harness.run('contract');
  harness.fireTimers();
  const request = harness.requests[0];
  assert.ok(request.options.signal instanceof AbortSignal);
  cleanup();
  assert.equal(request.options.signal.aborted, true);
  const previousSequence = harness.sequence;
  harness.run('');
  assert.equal(harness.sequence, previousSequence + 1, 'clearing must invalidate before the early return');
  request.resolve({ lemmas: [{ word: 'stale' }] });
  await new Promise(setImmediate);
  assert.deepEqual(harness.hits, []);
});

test('catalog search ignores stale success and failure after filters change and handles current results', async () => {
  const harness = createSearchEffectHarness();
  // Leave these requests un-aborted to exercise the sequence guard independently.
  harness.run('contract');
  harness.fireTimers();
  const firstSequence = harness.sequence;
  harness.run('contract', 'ielts_topic', 'education');
  harness.fireTimers();
  assert.equal(harness.sequence, firstSequence + 1);
  assert.equal(harness.requests[1].options.track, 'ielts_topic');
  assert.equal(harness.requests[1].options.topic, 'education');
  harness.requests[1].resolve({ lemmas: [{ word: 'current' }] });
  await new Promise(setImmediate);
  assert.deepEqual(harness.hits, [{ word: 'current' }]);
  harness.requests[0].resolve({ lemmas: [{ word: 'stale' }] });
  await new Promise(setImmediate);
  assert.deepEqual(harness.hits, [{ word: 'current' }]);

  harness.run('contract', 'ielts_topic', 'science');
  harness.fireTimers();
  harness.run('contract', 'toeic_lesson');
  harness.fireTimers();
  harness.requests[3].resolve({ lemmas: [{ word: 'latest' }] });
  await new Promise(setImmediate);
  harness.requests[2].reject(new Error('stale failure'));
  await new Promise(setImmediate);
  assert.deepEqual(harness.hits, [{ word: 'latest' }]);

  const cleanup = harness.run('budget');
  harness.fireTimers();
  cleanup();
  harness.requests[4].reject(new Error('aborted request'));
  await new Promise(setImmediate);
  assert.deepEqual(harness.hits, [{ word: 'latest' }]);
  harness.run('invoice');
  harness.fireTimers();
  harness.requests[5].reject(new Error('current failure'));
  await new Promise(setImmediate);
  assert.deepEqual(harness.hits, []);
});

function createCatalogNavigationHarness(t, { legacyScroll = false } = {}) {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  historyAdapter._reset();
  const { historyStack } = mockBrowserLocation('/home?tab=catalog&track=toeic_lesson');
  historyAdapter.ensureInitialState('catalog');
  const scrollCalls = [];
  globalThis.document = { documentElement: { scrollTop: 2400 }, body: { scrollTop: 2400 } };
  window.scrollTo = (...args) => {
    scrollCalls.push(args);
    if (legacyScroll && typeof args[0] === 'object') throw new TypeError('Options unsupported');
  };
  const source = fs.readFileSync(path.join(frontendRoot, 'src/components/catalog/CatalogWorkspace.jsx'), 'utf8');
  const ast = parse(source, { sourceType: 'module', plugins: ['jsx'] });
  const component = ast.program.body.find((node) => node.type === 'ExportDefaultDeclaration').declaration;
  const switchTab = component.body.body.flatMap((node) => node.declarations || [])
    .find((node) => node.id.name === 'switchTab').init;
  const effects = component.body.body.filter((node) => node.type === 'ExpressionStatement'
    && node.expression.callee?.name === 'useEffect');
  const viewEffects = effects.filter((node) => node.expression.arguments[1]?.elements?.some((dep) => dep.name === 'subView'));
  const subscription = effects.find((node) => source.slice(node.start, node.end).includes('historyAdapter.subscribe'));
  // Execute trusted repository source only: the production callback/effects, not copied logic or user input.
  const bindSwitchTab = new Function('subView', 'isGuest', 'onOpenAuth', 'userId', 'setSubView', 'saveHomeTab',
    'historyAdapter', 'useCallback', `return ${source.slice(switchTab.start, switchTab.end)};`);
  const flushEffects = new Function('subView', 'useEffect', viewEffects.map((node) => source.slice(node.start, node.end)).join('\n'));
  let view = 'catalog';
  let pendingView = view;
  const setSubView = (next) => { pendingView = next; };
  const unsubscribe = new Function('historyAdapter', 'setSubView', 'useEffect',
    `return ${source.slice(subscription.start, subscription.end)}`)(historyAdapter, setSubView, (fn) => fn());
  const savedTabs = [];
  let memoizedCallback;
  let previousDeps;
  const useCallback = (fn, deps) => {
    if (!previousDeps || deps.some((dep, i) => !Object.is(dep, previousDeps[i]))) memoizedCallback = fn;
    previousDeps = deps;
    return memoizedCallback;
  };
  t.after(() => {
    unsubscribe();
    historyAdapter._reset();
    globalThis.window = previousWindow;
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  });
  return {
    historyStack, scrollCalls, savedTabs,
    get view() { return view; },
    switchTo(next, { isGuest = false, onOpenAuth } = {}) {
      return bindSwitchTab(view, isGuest, onOpenAuth, 'learner', setSubView,
        (...args) => savedTabs.push(args), historyAdapter, useCallback)(next);
    },
    commit() {
      if (pendingView === view) return;
      view = pendingView;
      flushEffects(view, (fn) => fn());
    },
  };
}

for (const legacyScroll of [false, true]) {
  test(`catalog footer opens attribution at the top after render${legacyScroll ? ' with legacy scroll fallback' : ''}`, (t) => {
    const harness = createCatalogNavigationHarness(t, { legacyScroll });
    harness.switchTo('attribution');
    assert.equal(harness.view, 'catalog', 'view has not committed yet');
    assert.deepEqual(harness.scrollCalls, [], 'do not scroll the old catalog before the new view renders');
    harness.commit();
    assert.equal(harness.view, 'attribution');
    assert.deepEqual(harness.scrollCalls[0], [{ top: 0, left: 0, behavior: 'instant' }], 'scroll after committing attribution');
    if (legacyScroll) assert.deepEqual(harness.scrollCalls[1], [0, 0]);
    assert.equal(document.documentElement.scrollTop, 0);
    assert.equal(document.body.scrollTop, 0);
  });
}

test('catalog repeated attribution clicks do not grow history or trap Back', (t) => {
  const harness = createCatalogNavigationHarness(t);
  harness.switchTo('attribution');
  harness.commit();
  const entryCount = harness.historyStack.length;
  for (let i = 0; i < 3; i += 1) {
    harness.switchTo('attribution');
    harness.commit();
  }
  assert.equal(harness.historyStack.length, entryCount, 'same active view must not push duplicate history');
  assert.equal(parseLocationQuery().tab, 'attribution');
  assert.equal(parseLocationQuery().track, 'toeic_lesson');
  assert.deepEqual(harness.savedTabs, [], 'attribution must not replace the preferred learning tab');
  window.history.back();
  harness.commit();
  assert.equal(harness.view, 'catalog', 'a single Back returns to the prior learning view');
  assert.equal(parseLocationQuery().tab, 'catalog');
});

test('catalog regular tabs preserve query/history and guest my-sets auth routing', (t) => {
  const harness = createCatalogNavigationHarness(t);
  harness.switchTo('catalog');
  harness.commit();
  assert.equal(harness.historyStack.length, 1, 'reselecting the catalog is also a no-op');
  harness.switchTo('my_sets');
  harness.commit();
  assert.equal(harness.view, 'my_sets');
  assert.equal(parseLocationQuery().tab, 'my-sets');
  assert.equal(parseLocationQuery().track, 'toeic_lesson');
  assert.deepEqual(harness.savedTabs, [['learner', 'my_sets']]);
  harness.switchTo('catalog');
  harness.commit();
  assert.equal(harness.view, 'catalog', 'callback must use the latest subView, not a stale closure');
  assert.equal(harness.historyStack.length, 3);
  const authRequests = [];
  harness.switchTo('my_sets', { isGuest: true, onOpenAuth: (target) => authRequests.push(target) });
  harness.commit();
  assert.deepEqual(authRequests, ['/home?tab=my-sets']);
  assert.equal(harness.view, 'catalog');
  assert.equal(harness.historyStack.length, 3);
});

test('Catalog attribution entry is a secondary footer after main content', () => {
  const traverse = babelTraverse.default;
  const source = fs.readFileSync(path.join(frontendRoot, 'src/components/catalog/CatalogWorkspace.jsx'), 'utf8');
  const ast = parse(source, { sourceType: 'module', plugins: ['jsx'] });
  const entries = [];
  traverse(ast, {
    JSXElement(p) {
      if (p.node.openingElement.name.name === 'button' &&
          source.slice(p.node.start, p.node.end).includes('Nguồn &amp; Giấy phép')) entries.push(p);
    },
  });

  assert.equal(entries.length, 1, 'Keep exactly one attribution entry');
  const entry = entries[0];
  const footer = entry.findParent((p) => p.isJSXElement() && p.node.openingElement.name.name === 'footer');
  assert.ok(footer, 'Attribution entry must be in a secondary footer, not the primary tab row');
  const workspace = footer.parentPath.node;
  assert.ok(workspace.openingElement.attributes.some((a) => a.name?.name === 'className' && (a.value?.value === 'catalog-workspace-main' || a.value?.value === 'catalog-workspace')));
  const contentIndex = workspace.children.findIndex((n) => n.type === 'JSXExpressionContainer' && n.expression.type === 'ConditionalExpression');
  assert.ok(contentIndex >= 0 && workspace.children.indexOf(footer.node) > contentIndex,
    'Footer must follow the complete catalog/my-sets/attribution content, not just the top navigation');
  assert.equal(entry.findParent((p) => p.isJSXElement() && p.node.openingElement.attributes.some((a) => a.name?.name === 'role' && a.value?.value === 'tablist')), null);
  const attributes = entry.node.openingElement.attributes;
  assert.ok(!attributes.some((a) => ['role', 'aria-selected'].includes(a.name?.name)),
    'A footer button must not retain tab-only semantics');
  const footerClass = attributes.find((a) => a.name?.name === 'className').value.value;
  assert.equal(footerClass, 'catalog-footer-link', 'Use a dedicated class, outside the global .btn nowrap rule');
  const current = attributes.find((a) => a.name?.name === 'aria-current');
  assert.ok(current, 'Footer entry must expose when attribution is the current page');
  const currentExpression = current.value.expression;
  // Only evaluate the trusted JSX attribute read from the repository, never user input.
  const currentFor = new Function('subView', `return ${source.slice(currentExpression.start, currentExpression.end)};`);
  assert.equal(currentFor('attribution'), 'page');
  assert.equal(currentFor('catalog'), undefined);
  assert.equal(currentFor('my_sets'), undefined);
  assert.match(source.slice(entry.node.start, entry.node.end), /onClick=\{\(\) => switchTab\('attribution'\)\}/,
    'Preserve attribution navigation and query/history behavior');
});
