import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  getGlobalDueCards,
  getDailyStudyPlan,
} from '../src/services/srsEngine.js';
import { StudySession } from '../src/hooks/useStudySession.js';
import {
  resolveLibrarySetForStudy,
  recordLemmaReview,
  flushLemmaProgressQueue,
  toggleLemmaStar,
  getCachedLemmaStars,
  clearLibraryUserCache,
  getPendingQueueSize,
  getCachedLemmaProgressMap,
  fetchLibrarySetDetail,
  revertLemmaReview,
  fetchLibraryManifest,
  fetchLibraryTopicView,
  saveCachedLemmaStars,
  resetLibraryStoreMemoryForTests,
} from '../src/services/libraryStore.js';

function installMockBrowser({ online = true, token = 'tok-123', fetchImpl = null } = {}) {
  const ls = new Map();
  globalThis.localStorage = {
    getItem: (k) => (ls.has(k) ? ls.get(k) : null),
    setItem: (k, v) => ls.set(k, String(v)),
    removeItem: (k) => ls.delete(k),
    clear: () => ls.clear(),
  };
  if (token) ls.set('quizfast_token_v1', token);
  Object.defineProperty(globalThis, 'navigator', {
    value: { onLine: online },
    configurable: true,
  });
  if (fetchImpl) {
    globalThis.fetch = fetchImpl;
  }
  return ls;
}

function createFakeIndexedDB() {
  const databases = new Map();
  const transactions = [];
  return {
    _databases: databases,
    _transactions: transactions,
    open(name) {
      const req = {};
      setTimeout(() => {
        let db = databases.get(name);
        const isNew = !db;
        if (!db) {
          const stores = new Map();
          db = {
            stores,
            objectStoreNames: { contains: (store) => stores.has(store) },
            createObjectStore(store, { keyPath }) { stores.set(store, { keyPath, records: new Map() }); },
            transaction(names, mode) {
              const scope = Array.isArray(names) ? names : [names];
              transactions.push({ scope, mode });
              let pending = 0;
              let completionQueued = false;
              const maybeComplete = () => {
                if (pending || completionQueued) return;
                completionQueued = true;
                queueMicrotask(() => { if (!pending) tx.oncomplete?.(); else completionQueued = false; });
              };
              const schedule = (fn) => {
                pending += 1;
                setTimeout(() => { fn(); pending -= 1; maybeComplete(); }, 0);
              };
              const tx = { oncomplete: null, onerror: null, onabort: null,
                objectStore(storeName) {
                  const store = stores.get(storeName);
                  return {
                    put(value) { store.records.set(value[store.keyPath], value); schedule(() => {}); },
                    get(key) {
                      const req = { result: undefined, onsuccess: null, onerror: null };
                      schedule(() => { req.result = store.records.get(key); req.onsuccess?.({ target: req }); });
                      return req;
                    },
                    getAll() {
                      const req = { result: undefined, onsuccess: null, onerror: null };
                      schedule(() => { req.result = Array.from(store.records.values()); req.onsuccess?.({ target: req }); });
                      return req;
                    },
                    delete(key) { store.records.delete(key); schedule(() => {}); },
                    openCursor() {
                      const req = { result: undefined, onsuccess: null, onerror: null };
                      const keys = Array.from(store.records.keys());
                      let index = 0;
                      const emit = () => {
                        if (index >= keys.length) { req.result = null; req.onsuccess?.({ target: req }); return; }
                        const key = keys[index];
                        req.result = { key, value: store.records.get(key), delete: () => store.records.delete(key), continue: () => { index += 1; schedule(emit); } };
                        req.onsuccess?.({ target: req });
                      };
                      schedule(emit);
                      return req;
                    },
                  };
                },
              };
              return tx;
            },
          };
          databases.set(name, db);
        }
        req.result = db;
        if (isNew) req.onupgradeneeded?.({ target: req });
        req.onsuccess?.({ target: req });
      }, 0);
      return req;
    },
  };
}

test('libraryStore: offline reviews queue in memory/IDB without touching localStorage quizfast_sets_u_* and flush cleanly when online', async () => {
  resetLibraryStoreMemoryForTests();
  const ls = installMockBrowser({ online: false });

  const today = '2026-11-28';
  const nextSrs = await recordLemmaReview({
    userId: 'u42',
    lemmaId: 'contract__n',
    isKnown: true,
    todayStr: today,
    setId: 'lib-e1000-01',
  });
  assert.equal(nextSrs.stage, 1);
  assert.equal(ls.has('quizfast_sets_u_u42'), false, 'must NEVER write library data into localStorage sets key');
  assert.equal(await getPendingQueueSize('u42'), 1);

  // Come back online and flush
  let capturedBody = null;
  installMockBrowser({
    online: true,
    token: 'tok-123',
    fetchImpl: async (url, opts) => {
      assert.equal(url, '/api/library/progress/delta');
      capturedBody = JSON.parse(opts.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          ackedOpIds: capturedBody.ops.map((o) => o.client_op_id),
          droppedStaleOpIds: [],
          progress: {
            'contract__n': { stage: 1, state: 'learning', dueDate: '2026-11-29', lastAdvancedDate: today, lastReviewedDate: today, firstStudiedDate: today },
          },
        }),
      };
    },
  });

  const flushed = await flushLemmaProgressQueue('u42');
  assert.equal(flushed.flushed, 1);
  assert.equal(await getPendingQueueSize('u42'), 0);
  const cached = await getCachedLemmaProgressMap('u42');
  assert.equal(cached['contract__n'].stage, 1);
});

test('StudySession: library card write-back routes to onUpdateLibraryLemma and NEVER mutates personal sets', () => {
  const personalSets = [
    { id: 's-personal', title: 'My Set', cards: [{ id: 'p1', term: 'apple (n)', definition: 'táo' }] },
  ];
  const libSet = resolveLibrarySetForStudy(
    {
      id: 'lib-e1000-01',
      title: 'Essential 1000 · Bộ 01',
      track: 'essential_1000',
      cards: [
        { id: 'lib:contract__n', lemmaId: 'contract__n', term: 'contract (n)', definition: 'hợp đồng', isLibraryCard: true },
      ],
    },
    {},
    new Set()
  );

  let personalUpdates = 0;
  let libraryUpdates = [];
  const session = new StudySession({
    setId: libSet.id,
    set: libSet,
    cards: libSet.cards,
    sets: personalSets,
    todayStr: '2026-11-28',
    userId: 'u42',
    onUpdateSets: () => { personalUpdates += 1; },
    onUpdateLibraryLemma: (card, srs, isKnown) => { libraryUpdates.push({ lemmaId: card.lemmaId, stage: srs.stage, isKnown }); },
  });

  session.recordAnswer(true);
  assert.equal(personalUpdates, 0, 'personal sets callback must NOT be called for library cards');
  assert.equal(libraryUpdates.length, 1);
  assert.equal(libraryUpdates[0].lemmaId, 'contract__n');
  assert.equal(libraryUpdates[0].stage, 1);
});

test('getGlobalDueCards & getDailyStudyPlan: deduplicate shared library lemma across 2 sets and share dailyNewLimit round-robin', () => {
  const today = '2026-11-28';
  const personalSets = [
    {
      id: 'p-set',
      title: 'Personal Set',
      cards: [
        { id: 'p1', term: 'alpha', definition: 'a' },
        { id: 'p2', term: 'beta', definition: 'b' },
      ],
    },
  ];
  const enrolledLibrarySets = [
    {
      id: 'lib-1',
      title: 'Essential 1000 · Bộ 01',
      enrolledAt: '2026-11-28T10:00:00Z',
      cards: [
        { id: 'lib:contract__n', lemmaId: 'contract__n', term: 'contract (n)', definition: 'hợp đồng' },
        { id: 'lib:budget__n', lemmaId: 'budget__n', term: 'budget (n)', definition: 'ngân sách' },
      ],
    },
    {
      id: 'lib-2',
      title: 'TOEIC Bài 01: Contracts',
      enrolledAt: '2026-11-27T10:00:00Z',
      cards: [
        // Duplicate lemma_id shared with lib-1 -> must be deduplicated!
        { id: 'lib:contract__n', lemmaId: 'contract__n', term: 'contract (n)', definition: 'hợp đồng' },
        { id: 'lib:invoice__n', lemmaId: 'invoice__n', term: 'invoice (n)', definition: 'hóa đơn' },
      ],
    },
  ];

  const allDue = getGlobalDueCards(personalSets, today, { enrolledLibrarySets });
  const contractEntries = allDue.filter((c) => c.lemmaId === 'contract__n');
  assert.equal(contractEntries.length, 1, 'contract__n must appear only ONCE across 2 enrolled library sets');
  assert.equal(contractEntries[0].originSetId, '__library__');
  assert.equal(contractEntries[0].originSetTitle, 'Essential 1000 · Bộ 01');

  // Round-robin dailyNewLimit = 3 across 3 sets (lib-1, lib-2, p-set) -> 1 new card from each set!
  const plan = getDailyStudyPlan(personalSets, today, 3, { enrolledLibrarySets });
  assert.equal(plan.dueCards.length, 3);
  const setIds = new Set(plan.dueCards.map((c) => c.setId));
  assert.deepEqual(setIds, new Set(['lib-1', 'lib-2', 'p-set']));
});

test('StudySession: due scope works on a library set and undoLastAnswer reverts library rating cleanly', async () => {
  resetLibraryStoreMemoryForTests();
  let putCalledWith = null;
  installMockBrowser({
    online: true,
    token: 'tok-123',
    fetchImpl: async (url, opts) => {
      if (opts?.method === 'PUT' && url.includes('/api/library/progress/')) {
        putCalledWith = { url, body: JSON.parse(opts.body) };
        return { ok: true, status: 200, json: async () => ({ ok: true, srs: null }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true, ackedOpIds: [], progress: {} }) };
    },
  });

  const libSet = resolveLibrarySetForStudy(
    {
      id: 'lib-e1000-01',
      title: '1000 Thiết Yếu — Bộ 01',
      track: 'essential_1000',
      cards: [
        { id: 'lib:contract__n', lemmaId: 'contract__n', term: 'contract (n)', definition: 'hợp đồng', isLibraryCard: true },
      ],
    },
    {},
    new Set()
  );

  const session = new StudySession({
    setId: libSet.id,
    set: libSet,
    cards: libSet.cards,
    sets: [],
    enrolledLibrarySets: [libSet],
    initialScope: 'due',
    todayStr: '2026-11-28',
    userId: 'u42',
  });
  assert.equal(session.totalCards, 1, 'Due scope on library set must include its due cards');

  session.recordAnswer(true);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await getCachedLemmaProgressMap('u42'))['contract__n']?.stage, 1);

  session.undoLastAnswer();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await getCachedLemmaProgressMap('u42'))['contract__n'], undefined, 'Undo must remove brand-new rating from progressMap');
  assert.equal(await getPendingQueueSize('u42'), 0, 'Undo must remove un-flushed queue op');
  assert.ok(putCalledWith && putCalledWith.body.previous_srs === null, 'Undo online must call PUT /api/library/progress/{lemma_id}');
});

test('StudySession: global due sync and reload retain enrolled library cards, queue order, and two-flag state', () => {
  const today = '2026-11-28';
  const librarySet = {
    id: 'lib-global',
    title: 'Library',
    cards: [
      { id: 'lib:one', lemmaId: 'one', term: 'one', definition: '1', srs: { stage: 1, state: 'learning', dueDate: today }, masteryFlags: 1 },
      { id: 'lib:two', lemmaId: 'two', term: 'two', definition: '2', srs: { stage: 1, state: 'learning', dueDate: today } },
    ],
  };
  const options = {
    setId: '__global_due__',
    sets: [],
    enrolledLibrarySets: [librarySet],
    initialScope: 'due',
    todayStr: today,
    userId: 'u-global',
    onUpdateLibraryLemma: () => {},
  };
  const session = new StudySession(options);
  assert.equal(session.activeQueue.length, 2);
  session.activeQueue = [session.activeQueue[1], { ...session.activeQueue[0], masteryFlags: 1 }];
  const expectedOrder = session.activeQueue.map((card) => session.cardKey(card));
  session.syncWithCards([]);
  assert.deepEqual(session.activeQueue.map((card) => session.cardKey(card)), expectedOrder);
  assert.equal(session.activeQueue[1].masteryFlags, 1);
  assert.ok(session.activeQueue.every((card) => card.isLibraryCard));

  session.recordAnswer(false);
  const reloaded = new StudySession(options);
  assert.equal(reloaded.activeQueue.length, 2);
  assert.ok(reloaded.activeQueue.every((card) => card.isLibraryCard));
});

test('libraryStore: online review and immediate undo serialize POST then PUT and keep local progress reverted', async () => {
  resetLibraryStoreMemoryForTests();
  let releasePost;
  let markPostStarted;
  const postStarted = new Promise((resolve) => { markPostStarted = resolve; });
  const requestOrder = [];
  installMockBrowser({
    online: true,
    fetchImpl: async (url, opts) => {
      requestOrder.push(url);
      if (url === '/api/library/progress/delta') {
        const body = JSON.parse(opts.body);
        markPostStarted(body.ops[0].client_op_id);
        return new Promise((resolve) => { releasePost = () => resolve({
          ok: true, status: 200,
          json: async () => ({
            ackedOpIds: body.ops.map((op) => op.client_op_id),
            progress: { race: { stage: 1, state: 'learning', dueDate: '2026-11-29' } },
          }),
        }); });
      }
      if (url === '/api/library/progress/race') {
        return { ok: true, status: 200, json: async () => ({ ok: true, srs: null }) };
      }
      throw new Error('Unexpected URL: ' + url);
    },
  });
  const session = new StudySession({
    setId: 'lib-race', set: { id: 'lib-race', isLibrarySet: true },
    cards: [{ id: 'lib:race', lemmaId: 'race', isLibraryCard: true, originSetId: '__library__', term: 'race', definition: 'run' }],
    sets: [], userId: 'u-race', todayStr: '2026-11-28',
  });
  session.recordAnswer(true);
  const reviewOpId = await postStarted;
  session.undoLastAnswer();
  await new Promise((resolve) => setTimeout(resolve, 0));
  releasePost();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(requestOrder, ['/api/library/progress/delta', '/api/library/progress/race']);
  assert.equal((await getCachedLemmaProgressMap('u-race')).race, undefined);
  assert.equal(await getPendingQueueSize('u-race'), 0);
  assert.ok(reviewOpId);
});

test('libraryStore: offline review undo survives stale detail fetch and flushes on reconnect', async () => {
  resetLibraryStoreMemoryForTests();
  installMockBrowser({ online: false });
  const session = new StudySession({
    setId: 'lib-offline', set: { id: 'lib-offline', isLibrarySet: true },
    cards: [{ id: 'lib:offline', lemmaId: 'offline', isLibraryCard: true, originSetId: '__library__', term: 'offline', definition: 'not online' }],
    sets: [], userId: 'u-offline', todayStr: '2026-11-28',
  });
  session.recordAnswer(true);
  await new Promise((resolve) => setTimeout(resolve, 10));
  session.undoLastAnswer();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(await getPendingQueueSize('u-offline'), 1);
  globalThis.fetch = async (url, opts) => {
    if (url === '/api/library/sets/lib-offline') {
      return { ok: true, status: 200, json: async () => ({
        id: 'lib-offline', title: 'Offline', cards: [{ id: 'lib:offline', lemmaId: 'offline', srs: { stage: 4, state: 'mastered', dueDate: '2026-12-01' } }],
      }) };
    }
    if (url === '/api/library/progress/offline' && opts.method === 'PUT') {
      return { ok: true, status: 200, json: async () => ({ ok: true, srs: null }) };
    }
    throw new Error('Unexpected URL: ' + url);
  };
  await fetchLibrarySetDetail('lib-offline', { userId: 'u-offline' });
  assert.equal((await getCachedLemmaProgressMap('u-offline')).offline, undefined);
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
  const flushed = await flushLemmaProgressQueue('u-offline');
  assert.equal(flushed.flushed, 1);
  assert.equal(await getPendingQueueSize('u-offline'), 0);
});

test('libraryStore: undoing the second rating removes only op2 and retains op1', async () => {
  resetLibraryStoreMemoryForTests();
  installMockBrowser({ online: false });
  await recordLemmaReview({ userId: 'u-twice', lemmaId: 'twice', isKnown: true, todayStr: '2026-11-28', clientOpId: 'op1' });
  const previousSrs = (await getCachedLemmaProgressMap('u-twice')).twice;
  await recordLemmaReview({ userId: 'u-twice', lemmaId: 'twice', isKnown: true, todayStr: '2026-11-28', currentSrs: previousSrs, clientOpId: 'op2' });
  await revertLemmaReview({ userId: 'u-twice', lemmaId: 'twice', previousSrs, targetClientOpId: 'op2' });
  assert.equal(await getPendingQueueSize('u-twice'), 2);
  const sent = [];
  installMockBrowser({
    online: true,
    fetchImpl: async (url, opts) => {
      sent.push({ url, body: JSON.parse(opts.body) });
      if (url.endsWith('/delta')) {
        return { ok: true, status: 200, json: async () => ({ ackedOpIds: sent.at(-1).body.ops.map((op) => op.client_op_id) }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    },
  });
  await flushLemmaProgressQueue('u-twice');
  assert.equal(sent[0].url, '/api/library/progress/delta');
  assert.deepEqual(sent[0].body.ops.map((op) => op.client_op_id), ['op1']);
  assert.match(sent[1].url, /\/api\/library\/progress\/twice$/);
  assert.equal(await getPendingQueueSize('u-twice'), 0);
});

test('libraryStore: toggleLemmaStar rolls back on server failure and clearLibraryUserCache wipes user data', async () => {
  resetLibraryStoreMemoryForTests();
  installMockBrowser({
    online: true,
    token: 'tok-123',
    fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({}) }),
  });

  await assert.rejects(
    () => toggleLemmaStar({ userId: 'u99', lemmaId: 'contract__n', starred: true }),
    /HTTP 500/
  );
  const starsAfterFail = await getCachedLemmaStars('u99');
  assert.equal(starsAfterFail.has('contract__n'), false, 'Failed star PUT must roll back local star');

  // Record offline review then clear cache on logout
  installMockBrowser({ online: false, token: 'tok-123' });
  await recordLemmaReview({ userId: 'u99', lemmaId: 'contract__n', isKnown: true, todayStr: '2026-11-28', setId: 'lib-1', lastPosition: 4 });
  assert.equal(await getPendingQueueSize('u99'), 1);

  await clearLibraryUserCache('u99');
  assert.equal(await getPendingQueueSize('u99'), 0, 'clearLibraryUserCache must wipe pending queue ops');
  assert.deepEqual(await getCachedLemmaProgressMap('u99'), {}, 'clearLibraryUserCache must wipe progress map');
});

test('library stars: cold topic view keeps server star and detail false persists an unstar override per lemma', async () => {
  resetLibraryStoreMemoryForTests();
  installMockBrowser({ online: false });
  const topicDetail = { id: 'lib-topic-grammar', isTopicView: true, cards: [{ id: 'lib:cold', lemmaId: 'cold', isStarred: true }] };
  const coldStars = await getCachedLemmaStars('u-cold');
  assert.equal(resolveLibrarySetForStudy(topicDetail, {}, coldStars).cards[0].isStarred, true);

  globalThis.fetch = async (url) => ({ ok: true, status: 200, json: async () => (
    url.endsWith('/lib-A')
      ? { id: 'lib-A', cards: [{ id: 'lib:shared', lemmaId: 'shared', isStarred: false }] }
      : { id: 'lib-B', cards: [{ id: 'lib:other', lemmaId: 'other', isStarred: true }] }
  ) });
  await fetchLibrarySetDetail('lib-A', { userId: 'u-stars' });
  const saved = await getCachedLemmaStars('u-stars');
  await saveCachedLemmaStars('u-stars', saved);
  const reloaded = await getCachedLemmaStars('u-stars');
  assert.equal(reloaded._unstarred.has('shared'), true);
  assert.equal(resolveLibrarySetForStudy({ id: 'lib-A', cards: [{ lemmaId: 'shared', isStarred: true }] }, {}, reloaded).cards[0].isStarred, false);
  const otherSet = await fetchLibrarySetDetail('lib-B', { userId: 'u-stars' });
  assert.equal(otherSet.cards[0].isStarred, true, 'other-set cards retain their source value');

  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ isPreview: false, cards: [{ lemmaId: 'topic-lemma', isStarred: false }] }) });
  const fetchedTopic = await fetchLibraryTopicView('track', 'topic', { userId: 'u-topic' });
  assert.equal(fetchedTopic.cards[0].lemmaId, 'topic-lemma');
  assert.equal((await getCachedLemmaStars('u-topic'))._unstarred.has('topic-lemma'), true);
});

test('library stars: stale manifest and detail responses cannot overwrite a toggle in flight', async () => {
  resetLibraryStoreMemoryForTests();
  let releaseManifest;
  let releaseDetail;
  let markManifestStarted;
  let markDetailStarted;
  let markPutStarted;
  const manifestStarted = new Promise((resolve) => { markManifestStarted = resolve; });
  const detailStarted = new Promise((resolve) => { markDetailStarted = resolve; });
  const putStarted = new Promise((resolve) => { markPutStarted = resolve; });
  installMockBrowser({ online: true, fetchImpl: async (url) => {
    if (url === '/api/library/manifest') {
      markManifestStarted();
      return new Promise((resolve) => { releaseManifest = () => resolve({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({ starredLemmaIds: [] }) }); });
    }
    if (url === '/api/library/sets/lib-race') {
      markDetailStarted();
      return new Promise((resolve) => { releaseDetail = () => resolve({ ok: true, status: 200, json: async () => ({ id: 'lib-race', cards: [{ lemmaId: 'race', isStarred: false }] }) }); });
    }
    if (url.endsWith('/stars/race')) {
      markPutStarted();
      return new Promise((resolve) => { globalThis.releaseStarPut = () => resolve({ ok: true, status: 200 }); });
    }
    throw new Error(`Unexpected URL: ${url}`);
  } });
  const manifestPromise = fetchLibraryManifest({ userId: 'u-race', forceRefresh: true });
  const detailPromise = fetchLibrarySetDetail('lib-race', { userId: 'u-race' });
  await Promise.all([manifestStarted, detailStarted]);
  const togglePromise = toggleLemmaStar({ userId: 'u-race', lemmaId: 'race', starred: true });
  await putStarted;
  await new Promise((resolve) => setTimeout(resolve, 0));
  releaseManifest();
  releaseDetail();
  await Promise.all([manifestPromise, detailPromise]);
  assert.equal((await getCachedLemmaStars('u-race')).has('race'), true);
  globalThis.releaseStarPut();
  await togglePromise;
});

test('StudySession: global due uses zero-based per-set positions, preserves null, and skips topic virtual sets', async () => {
  resetLibraryStoreMemoryForTests();
  installMockBrowser({ online: false });
  const setA = { id: 'lib-A', cards: Array.from({ length: 15 }, (_, idx) => ({ id: `a${idx}`, lemmaId: `a${idx}` })) };
  const setB = { id: 'lib-B', cards: Array.from({ length: 3 }, (_, idx) => ({ id: `b${idx}`, lemmaId: `b${idx}` })) };
  const session = new StudySession({ setId: '__global_due__', sets: [], enrolledLibrarySets: [setA, setB], userId: 'u-pos', todayStr: '2026-11-28' });
  for (let idx = 0; idx < 15; idx += 1) session.updateSRS({ id: `a${idx}`, lemmaId: `a${idx}`, isLibraryCard: true, setId: 'lib-A' }, null, true);
  session.updateSRS({ id: 'b1', lemmaId: 'b1', isLibraryCard: true, setId: 'lib-B' }, null, true);
  session.updateSRS({ id: 'b-missing', lemmaId: 'missing', isLibraryCard: true, setId: 'lib-B' }, null, true);
  await new Promise((resolve) => setTimeout(resolve, 10));
  let sent = null;
  installMockBrowser({ online: true, fetchImpl: async (_url, opts) => {
    sent = JSON.parse(opts.body);
    return { ok: true, status: 200, json: async () => ({ ackedOpIds: sent.ops.map((op) => op.client_op_id) }) };
  } });
  await flushLemmaProgressQueue('u-pos');
  assert.equal(sent.set_positions['lib-B'], 1);
  assert.ok(sent.set_positions['lib-A'] >= 0 && sent.set_positions['lib-A'] <= 14);

  installMockBrowser({ online: false });
  await recordLemmaReview({ userId: 'u-pos', lemmaId: 'topic', isKnown: true, todayStr: '2026-11-28', setId: null, lastPosition: null });
  installMockBrowser({ online: true, fetchImpl: async (_url, opts) => {
    sent = JSON.parse(opts.body);
    return { ok: true, status: 200, json: async () => ({ ackedOpIds: sent.ops.map((op) => op.client_op_id) }) };
  } });
  await flushLemmaProgressQueue('u-pos');
  assert.equal(sent.set_id, null);
  assert.equal(sent.last_position, null);

  installMockBrowser({ online: false });
  const topicSession = new StudySession({ setId: 'lib-topic-grammar', set: { isLibrarySet: true, isTopicView: true }, cards: [], sets: [], userId: 'u-topic-pos' });
  topicSession.updateSRS({ id: 'topic-card', lemmaId: 'topic-card', isLibraryCard: true }, null, true);
  await new Promise((resolve) => setTimeout(resolve, 10));
  installMockBrowser({ online: true, fetchImpl: async (_url, opts) => {
    sent = JSON.parse(opts.body);
    return { ok: true, status: 200, json: async () => ({ ackedOpIds: sent.ops.map((op) => op.client_op_id) }) };
  } });
  await flushLemmaProgressQueue('u-topic-pos');
  assert.equal(sent.set_id, null);
  assert.equal(sent.last_position, null);
  assert.deepEqual(sent.set_positions, {});
});

test('clearLibraryUserCache uses one IDB transaction, preserves other users, and fences late details', async () => {
  const previousIndexedDB = globalThis.indexedDB;
  globalThis.indexedDB = createFakeIndexedDB();
  resetLibraryStoreMemoryForTests();
  installMockBrowser({ online: false, fetchImpl: async (url) => {
    if (url === '/api/library/manifest') return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ starredLemmaIds: [] }) };
    if (url.endsWith('/lib-clear') || url.endsWith('/lib-other')) {
      const id = url.endsWith('/lib-clear') ? 'lib-clear' : 'lib-other';
      return { ok: true, status: 200, json: async () => ({ id, cards: [] }) };
    }
    if (url.endsWith('/lib-late')) return new Promise((resolve) => { globalThis.releaseLateDetail = () => resolve({ ok: true, status: 200, json: async () => ({ id: 'lib-late', cards: [] }) }); });
    throw new Error(`Unexpected URL: ${url}`);
  } });
  try {
    await fetchLibraryManifest({ userId: 'u-clear', forceRefresh: true });
    await fetchLibraryManifest({ userId: 'u-other', forceRefresh: true });
    await fetchLibrarySetDetail('lib-clear', { userId: 'u-clear' });
    await fetchLibrarySetDetail('lib-other', { userId: 'u-other' });
    await saveCachedLemmaStars('u-clear', new Set(['clear-star']));
    await saveCachedLemmaStars('u-other', new Set(['other-star']));
    await recordLemmaReview({ userId: 'u-clear', lemmaId: 'clear-progress', isKnown: true, todayStr: '2026-11-28', setId: 'lib-clear' });
    await recordLemmaReview({ userId: 'u-other', lemmaId: 'other-progress', isKnown: true, todayStr: '2026-11-28', setId: 'lib-other' });

    let markLateStarted;
    const lateStarted = new Promise((resolve) => { markLateStarted = resolve; });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
      if (url.endsWith('/lib-late')) markLateStarted();
      return originalFetch(url, opts);
    };
    const lateFetch = fetchLibrarySetDetail('lib-late', { userId: 'u-clear' });
    await lateStarted;
    await clearLibraryUserCache('u-clear');
    globalThis.releaseLateDetail();
    assert.equal(await lateFetch, null);

    const db = globalThis.indexedDB._databases.get('quizfast_library_v1');
    const kv = db.stores.get('kv').records;
    const sets = db.stores.get('sets').records;
    const queue = db.stores.get('queue').records;
    for (const key of ['manifest:u-clear', 'progress:u-clear', 'stars:u-clear']) assert.equal(kv.has(key), false);
    assert.equal(Array.from(sets.keys()).some((key) => key.startsWith('u-clear:')), false);
    assert.equal(Array.from(sets.keys()).some((key) => key.startsWith('u-other:')), true);
    assert.equal(Array.from(queue.values()).some((op) => String(op.user_id) === 'u-clear'), false);
    assert.equal(Array.from(queue.values()).filter((op) => String(op.user_id) === 'u-other').length, 1);
    assert.equal((await getCachedLemmaStars('u-clear')).has('clear-star'), false);
    assert.equal((await getCachedLemmaStars('u-other')).has('other-star'), true);
    assert.deepEqual(globalThis.indexedDB._transactions.findLast((tx) => tx.mode === 'readwrite' && tx.scope.length === 3), { scope: ['kv', 'sets', 'queue'], mode: 'readwrite' });
  } finally {
    resetLibraryStoreMemoryForTests();
    if (previousIndexedDB === undefined) delete globalThis.indexedDB;
    else globalThis.indexedDB = previousIndexedDB;
  }
});

test('logout flushes pending queue before revoking token/clearing cache, and multi-chunk flush preserves setPositions', async () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const appSrc = fs.readFileSync(path.join(__dirname, '../src/App.jsx'), 'utf8');
  const flushIdx = appSrc.indexOf('flushLemmaProgressQueue(String(capturedUserId))');
  const logoutCallIdx = appSrc.indexOf("logout().catch((e) => console.error('Logout failed:'", flushIdx >= 0 ? flushIdx : 0);
  const clearCacheIdx = appSrc.indexOf('clearLibraryUserCache(String(capturedUserId))', flushIdx >= 0 ? flushIdx : 0);
  assert.equal(flushIdx > 0 && logoutCallIdx > flushIdx && clearCacheIdx > logoutCallIdx, true);

  resetLibraryStoreMemoryForTests();
  const postedChunks = [];
  installMockBrowser({
    online: false,
    fetchImpl: async (url, opts = {}) => {
      if (url === '/api/library/progress/delta' && opts.method === 'POST') {
        const body = JSON.parse(opts.body);
        postedChunks.push(body);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ackedOpIds: body.ops.map((o) => o.client_op_id),
            progress: {},
          }),
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });

  // Queue 105 ops offline: first 100 advance setA 0..99, last 5 are Global Due null-position ops for setA
  for (let i = 0; i < 100; i += 1) {
    await recordLemmaReview({
      userId: 'u-logout',
      lemmaId: `lm-${i}`,
      isKnown: true,
      todayStr: '2026-11-28',
      setId: 'setA',
      lastPosition: i,
    });
  }
  for (let i = 100; i < 105; i += 1) {
    await recordLemmaReview({
      userId: 'u-logout',
      lemmaId: `lm-${i}`,
      isKnown: true,
      todayStr: '2026-11-28',
      setId: 'setA',
      lastPosition: null,
    });
  }
  assert.equal(await getPendingQueueSize('u-logout'), 105);

  // Go online and simulate voluntary handleLogout order: flush(String(uid)) -> clearLibraryUserCache(String(uid))
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
  await flushLemmaProgressQueue('u-logout');
  await clearLibraryUserCache('u-logout');

  assert.equal(postedChunks.length, 2);
  assert.equal(postedChunks[0].ops.length, 100);
  assert.deepEqual(postedChunks[0].set_positions, { setA: 99 });
  assert.equal(postedChunks[1].ops.length, 5);
  assert.deepEqual(postedChunks[1].set_positions, { setA: null });
  assert.equal(await getPendingQueueSize('u-logout'), 0);
});
