import test from 'node:test';
import assert from 'node:assert/strict';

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
