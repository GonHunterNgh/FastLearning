import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import historyAdapter, { parseLocationQuery } from '../src/navigation/historyAdapter.js';
import { readModuleGraph } from './helpers/readSource.js';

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
  assert.ok(catalogSrc.includes('Kho từ vựng có sẵn'), 'Must expose Built-In Catalog tab');
  assert.ok(catalogSrc.includes('Bộ từ của tôi'), 'Must preserve My Sets tab');
  assert.ok(catalogSrc.includes('Nhập Quizlet / Sheet'), 'Must keep normal import workflow accessible');
  assert.ok(catalogSrc.includes('Xem thử 5 thẻ'), 'Must display 5-card guest preview CTA');
  assert.ok(catalogSrc.includes('catalog-lemma-set-tag'), 'Lemma search hits must render clickable set preview links');
});
