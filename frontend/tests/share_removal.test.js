import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { parseExtensionLaunch } from '../src/services/extensionLaunch.js';
import { readModuleGraph } from './helpers/readSource.js';

const source = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const SANITIZER_SNIPPET = ".replace(/([?&](?:token|share|share_set|invite)=)[^&\\s]+/gi, '$1[REDACTED]')";
const appGraph = readModuleGraph('src/App.jsx');
const appGraphWithoutSanitizer = appGraph.combined.replace(SANITIZER_SNIPPET, '');
// Execute the real App effect without mounting unrelated UI/audio components.
const start = source.indexOf('  // Open only sets in the hydrated account library');
const effect = source.slice(start, source.indexOf('  // Invite code URL', start));

function launch(query, overrides = {}) {
  const calls = [];
  const context = {
    URL, URLSearchParams, console,
    window: { location: new URL(`https://quizfast.test/home${query}`) },
    isHydrated: true, currentUser: { id: 7 }, libraryReadyUserId: 7,
    sets: [{ id: 'owned' }], handledOpenSetParamRef: { current: false },
    extensionLaunch: parseExtensionLaunch(query),
    useEffect: (callback) => callback(),
    historyAdapter: { replaceUrl: (url) => calls.push(['url', url]) },
    setActiveId: (id) => calls.push(['active', id]),
    setActiveSetId: (id) => calls.push(['persist', id]),
    setShowLibrary: (value) => calls.push(['library', value]),
    ...overrides,
  };
  vm.runInNewContext(effect, context);
  return { calls, context };
}

test('owned local links open only after account hydration, for all aliases', () => {
  for (const key of ['open_set', 'set', 'set_id']) {
    const query = `?${key}=owned&keep=1`;
    for (const state of [{ isHydrated: false }, { libraryReadyUserId: null }, { libraryReadyUserId: 8 }, { currentUser: null }]) {
      const { calls, context } = launch(query, state);
      assert.deepEqual(calls, []);
      assert.equal(context.handledOpenSetParamRef.current, false);
    }
    assert.deepEqual(launch(query).calls, [
      ['url', '/home?keep=1'], ['active', 'owned'], ['persist', 'owned'], ['library', false],
    ]);
  }
});

test('foreign IDs never import; share_set is ignored; extension retains its own path', () => {
  assert.deepEqual(launch('?open_set=foreign').calls, [['url', '/home'], ['library', true]]);
  assert.deepEqual(launch('?share_set=owned').calls, []);
  assert.deepEqual(launch('?open_set=owned&study=all&source=extension').calls, []);
  assert.doesNotMatch(appGraph.combined, /fetchSharedSet|handleShareSet|Share2/);
  assert.doesNotMatch(appGraphWithoutSanitizer, /share_set/);
  const auth = readFileSync(new URL('../src/services/auth.js', import.meta.url), 'utf8');
  assert.doesNotMatch(auth, /fetchSharedSet|shared-set/);
});
