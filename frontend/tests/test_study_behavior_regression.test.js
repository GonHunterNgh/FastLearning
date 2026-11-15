import test from 'node:test';
import assert from 'node:assert/strict';
import { createStudySession } from '../src/hooks/useStudySession.js';
import {
  calculateNextReviewIPU,
  addDays,
  getTodayDateString,
} from '../src/services/srsEngine.js';
import {
  recordCrashAndCheckSafeMode,
  clearCrashGuard,
  CRASH_GUARD_KEY,
  SAFE_MODE_KEY,
} from '../src/services/crashRecovery.js';
import {
  generateQuiz,
  checkAnswer,
  explainWrongAnswer,
  normalizeQuizText,
} from '../src/services/quizEngine.js';
import { maskTargetWordInSentence } from '../src/services/spellingEngine.js';
import {
  generateMatchTiles,
  saveSetHighScore,
  getSetHighScore,
} from '../src/services/matchEngine.js';
import { fetchBatchPhonetics } from '../src/services/api.js';
import { runBatchFillExamples } from '../src/services/batchExampleRunner.js';

// Setup mock storage for Node test environment
const mockStorage = new Map();
globalThis.localStorage = {
  getItem: (k) => (mockStorage.has(k) ? mockStorage.get(k) : null),
  setItem: (k, v) => mockStorage.set(k, String(v)),
  removeItem: (k) => mockStorage.delete(k),
  clear: () => mockStorage.clear(),
  get length() {
    return mockStorage.size;
  },
  key: (i) => Array.from(mockStorage.keys())[i] || null,
};

// -------------------------------------------------------------
// B29: useStudySession reinsertion & nonpunitive mastery
// -------------------------------------------------------------
test('B29: 8 unknown answers keep card in queue, progress < 100, then two known answers complete it', () => {
  mockStorage.clear();
  const card = { id: 'card-1', term: 'perseverance', definition: 'sự kiên trì' };
  const session = createStudySession([card], { setId: 'set-b29' });

  assert.equal(session.totalCards, 1);
  assert.equal(session.isFinished, false);

  // User answers "Chưa thuộc" (unknown) 8 consecutive times
  for (let i = 1; i <= 8; i++) {
    session.recordAnswer(false);
    assert.equal(session.isFinished, false, `Must NOT finish after ${i} unknown answers`);
    assert.equal(session.activeQueue.length, 1, `Card must remain in queue after ${i} unknown answers`);
    assert.equal(session.learnedIds.size, 0, `Learned set must remain 0 after ${i} unknown answers`);
    assert.equal(session.progressPercentage, 0, `Progress must be < 100 after ${i} unknown answers`);
    assert.ok(session.forgottenIds.has('card-1'), 'Card must be tracked in forgottenIds');
  }

  assert.equal(session.relearnAttempts, 8);

  // Now user answers "Thuộc" (known) first time -> mastery flag becomes 1/2, still in queue
  session.recordAnswer(true);
  assert.equal(session.isFinished, false, 'Must NOT finish with only 1/2 mastery flags');
  assert.equal(session.learnedIds.size, 0, 'Must NOT mark learned with only 1/2 mastery flags');
  assert.equal(session.activeQueue.length, 1);

  // User answers "Thuộc" (known) second consecutive time -> mastery flag 2/2 -> completed!
  session.recordAnswer(true);
  assert.equal(session.isFinished, true, 'Session must finish when card achieves 2/2 mastery flags');
  assert.equal(session.learnedIds.size, 1);
  assert.equal(session.progressPercentage, 100);

  // Undo works: reverting the last answer restores card back to 1/2 flag and not finished
  session.undoLastAnswer();
  assert.equal(session.isFinished, false, 'Undo must un-finish session');
  assert.equal(session.learnedIds.size, 0);
  assert.equal(session.activeQueue.length, 1);
});

// -------------------------------------------------------------
// B32: weak scope preserves snapshot through resetSession
// -------------------------------------------------------------
test('B32: weak session preserves weak subset snapshot on resetSession, switches on studyAll', () => {
  mockStorage.clear();
  const cards = [
    { id: 'w1', term: 'fragile', definition: 'dễ vỡ' },
    { id: 'w2', term: 'robust', definition: 'vững chắc' },
    { id: 'w3', term: 'resilient', definition: 'kiên cường' },
  ];
  const session = createStudySession(cards, { setId: 'set-b32' });

  // Mark w1 unknown, w2 known, w3 known
  session.recordAnswer(false); // w1 unknown
  session.recordAnswer(true);  // w2 known
  session.recordAnswer(true);  // w3 known

  assert.ok(session.forgottenIds.has('w1'));
  assert.equal(session.forgottenIds.size, 1);

  // Switch to studyWeak
  session.studyWeak();
  assert.equal(session.studyScope, 'weak');
  assert.equal(session.totalCards, 1, 'Initial weak scope must only contain forgotten cards (w1)');
  assert.equal(session.activeQueue[0].id, 'w1');

  // Edge case repro: Calling resetSession inside weak scope must NOT fall back to whole deck
  session.resetSession();
  assert.equal(session.studyScope, 'weak');
  assert.equal(session.totalCards, 1, 'Resetting within weak scope must preserve weak subset (w1), not 3 cards');
  assert.equal(session.activeQueue[0].id, 'w1');

  // Switching back to all restores full deck
  session.studyAll();
  assert.equal(session.studyScope, 'all');
  assert.equal(session.totalCards, 3, 'studyAll must restore full deck of 3 cards');
});

// -------------------------------------------------------------
// B45: srsEngine spreads currentSRS in advance branch
// -------------------------------------------------------------
test('B45: calculateNextReviewIPU spreads currentSRS in advance branch while keeping nonpunitive mastered', () => {
  const customSRS = {
    stage: 1,
    dueDate: '2026-11-15',
    lastAdvancedDate: '2026-11-10',
    repetition: 4,
    easeFactor: 2.6,
    lapses: 1,
    customField: 'preserved_tag',
  };

  const next = calculateNextReviewIPU(customSRS, true, '2026-11-15');
  assert.equal(next.stage, 2);
  assert.equal(next.interval, 2);
  assert.equal(next.repetition, 4, 'Legacy repetition must be preserved via spread');
  assert.equal(next.easeFactor, 2.6, 'Legacy easeFactor must be preserved via spread');
  assert.equal(next.lapses, 1, 'Legacy lapses must be preserved via spread');
  assert.equal(next.customField, 'preserved_tag', 'Custom fields must survive advancement');

  // Nonpunitive: stage >= 5 unknown answer does NOT demote stage and keeps state mastered
  const masterSRS = { stage: 5, dueDate: '2026-11-15', state: 'mastered' };
  const unknownNext = calculateNextReviewIPU(masterSRS, false, '2026-11-15');
  assert.equal(unknownNext.stage, 5, 'Unknown answer must never demote stage (nonpunitive)');
  assert.equal(unknownNext.state, 'mastered', 'Stage 5 remains mastered');
});

// -------------------------------------------------------------
// B46: crashRecovery compares fingerprint in 60s window
// -------------------------------------------------------------
test('B46: distinct errors in 60s window do NOT trigger SafeMode; repeating the same error does', () => {
  clearCrashGuard();

  const err1 = new TypeError('Cannot read properties of null');
  const err2 = new RangeError('Invalid array length');

  // 1st error: Quiz scope
  const r1 = recordCrashAndCheckSafeMode(err1, 'Quiz', 'setA');
  assert.equal(r1.count, 1);
  assert.equal(r1.safeModeTriggered, false);
  assert.equal(localStorage.getItem(SAFE_MODE_KEY), null);

  // 2nd error within 60s: Match scope with different error -> distinct fingerprint!
  const r2 = recordCrashAndCheckSafeMode(err2, 'Match', 'setB');
  assert.equal(r2.count, 1, 'Different fingerprint must start a new window count (1)');
  assert.equal(r2.safeModeTriggered, false, 'Distinct errors must not trigger safe mode');
  assert.equal(localStorage.getItem(SAFE_MODE_KEY), null);

  // 3rd error: Same error in Match scope with same fingerprint -> repeats!
  const r3 = recordCrashAndCheckSafeMode(err2, 'Match', 'setB');
  assert.equal(r3.count, 2, 'Matching fingerprint within window must increment count to 2');
  assert.equal(r3.safeModeTriggered, true, 'Repeating the same crash must trigger SafeMode');
  assert.equal(localStorage.getItem(SAFE_MODE_KEY), '1');
  assert.equal(localStorage.getItem('quizlet_study_mode_v1'), 'learn');

  clearCrashGuard();
});

// -------------------------------------------------------------
// B48: quizEngine single normalize for distractor dedupe & checkAnswer
// -------------------------------------------------------------
test('B48: normalizeQuizText dedupes distractors differing by case/space/punctuation and aligns with checkAnswer', () => {
  // Test normalizer helper
  assert.equal(normalizeQuizText('Enhance the quality.'), normalizeQuizText('enhance the quality'));
  assert.equal(normalizeQuizText('  a.m.  '), normalizeQuizText('am'));
  assert.equal(normalizeQuizText('maintain, preserve!'), normalizeQuizText('maintain preserve'));

  // Deck where 2 cards have definitions differing only by case and trailing punctuation
  const trickyCards = [
    { id: 'c1', term: 'boost', definition: 'Enhance the quality.' },
    { id: 'c2', term: 'elevate', definition: 'enhance the quality' },
    { id: 'c3', term: 'diminish', definition: 'giảm sút' },
    { id: 'c4', term: 'destroy', definition: 'phá hủy hoàn toàn' },
    { id: 'c5', term: 'create', definition: 'tạo ra cái mới' },
  ];

  const quiz = generateQuiz(trickyCards, { count: 5, includeTypes: ['multiple_choice'] });
  for (const q of quiz) {
    if (q.card.id === 'c1' || q.card.id === 'c2') {
      // In the options for c1, 'enhance the quality' must NOT appear as a distractor option
      // Check that only exactly 1 option is evaluated as correct by checkAnswer!
      const correctEvaluations = q.options.filter((opt) => checkAnswer(q, opt.text).isCorrect);
      assert.equal(
        correctEvaluations.length,
        1,
        'Multiple choice must never have 2 options that checkAnswer judges as correct'
      );
    }
  }

  // explainWrongAnswer finds the option even if user selected answer with different casing/spacing
  const qSample = {
    type: 'multiple_choice',
    card: trickyCards[0],
    correctAnswer: trickyCards[0].definition,
    options: [
      { text: trickyCards[0].definition, isCorrect: true, cardId: 'c1' },
      { text: trickyCards[2].definition, isCorrect: false, cardId: 'c2' },
    ],
  };
  const explanation = explainWrongAnswer(qSample, 'GIẢM SÚT.', trickyCards);
  assert.ok(explanation.userAns.length > 0);
  assert.ok(explanation.reason.includes('bạn chọn'));
});

// -------------------------------------------------------------
// B49: spellingEngine regex escaping and punctuation boundaries
// -------------------------------------------------------------
test('B49: maskTargetWordInSentence safely handles punctuation targets (a.m., C++, (test)) without masking lookalikes', () => {
  // a.m. matches literal a.m., not aXmY
  const maskedAm = maskTargetWordInSentence('I wake at 6 a.m. every day', 'a.m.');
  assert.equal(maskedAm, 'I wake at 6 [ _____ ] every day');

  const maskedLookalike = maskTargetWordInSentence('I wake at 6 aXmY every day', 'a.m.');
  assert.equal(maskedLookalike, 'I wake at 6 aXmY every day', 'Must NOT mask aXmY');

  // C++ with plus characters
  const maskedCpp = maskTargetWordInSentence('I code in C++ daily', 'C++');
  assert.equal(maskedCpp, 'I code in [ _____ ] daily');

  // (test) with parentheses
  const maskedParens = maskTargetWordInSentence('The (test) passed', '(test)');
  assert.equal(maskedParens, 'The [ _____ ] passed');

  // Inflected form preservation
  const maskedInflected = maskTargetWordInSentence('He abandoned the ship', 'abandon (v)');
  assert.equal(maskedInflected, 'He [ _____ ] the ship');
});

// -------------------------------------------------------------
// B50: addDays timezone independence
// -------------------------------------------------------------
test('B50: addDays arithmetic is timezone invariant on date components', () => {
  const d1 = addDays('2026-11-15', 1);
  assert.equal(d1, '2026-11-16');

  const d2 = addDays('2026-02-28', 1);
  assert.equal(d2, '2026-03-01');

  const d3 = addDays('2026-12-31', 1);
  assert.equal(d3, '2027-01-01');
});

// -------------------------------------------------------------
// B52: api fetchBatchPhonetics progress reports completed chunks
// -------------------------------------------------------------
test('B52: fetchBatchPhonetics reports completed chunks monotonically and reaches 100 only after final chunk settles', async () => {
  // Generate 60 terms -> 2 chunks of 50 (50, 10)
  const terms = Array.from({ length: 60 }, (_, i) => `word${i}`);

  const progressHistory = [];
  const onProgress = (pct) => progressHistory.push(pct);

  // Mock fetch to simulate async chunk settling
  const originalFetch = globalThis.fetch;
  let chunkCallCount = 0;
  globalThis.fetch = async (url, options) => {
    chunkCallCount++;
    const body = JSON.parse(options.body);
    const phonetics = {};
    body.terms.forEach((t) => {
      phonetics[t] = `/${t}/`;
    });
    // Delay first chunk slightly
    if (chunkCallCount === 1) {
      await new Promise((r) => setTimeout(r, 20));
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ phonetics }),
    };
  };

  try {
    const res = await fetchBatchPhonetics(terms, null, { onProgress });
    assert.equal(Object.keys(res).length, 60);

    // Progress history must be monotonically non-decreasing
    for (let i = 1; i < progressHistory.length; i++) {
      assert.ok(
        progressHistory[i] >= progressHistory[i - 1],
        `Progress must be monotonic: ${progressHistory[i]} >= ${progressHistory[i - 1]}`
      );
    }

    // Must finish at 100
    assert.equal(progressHistory[progressHistory.length - 1], 100);
    // With 2 chunks, progress history should record 50 then 100
    assert.deepEqual(progressHistory, [50, 100]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// -------------------------------------------------------------
// B54: matchEngine filters empty/blank terms and defs, quota safe
// -------------------------------------------------------------
test('B54: generateMatchTiles filters blank terms/defs; saveSetHighScore quota error returns persisted record', () => {
  mockStorage.clear();

  const dirtyCards = [
    { id: 'm1', term: 'apple', definition: 'quả táo' },
    { id: 'm2', term: '', definition: 'không có thuật ngữ' },
    { id: 'm3', term: 'banana', definition: '   ' },
    { id: 'm4', term: 'cat', definition: undefined },
    { id: 'm5', term: 'dog', definition: 'con chó' },
  ];

  const tiles = generateMatchTiles(dirtyCards, 6);
  // Only m1 and m5 are valid -> exactly 4 tiles (2 terms + 2 defs)
  assert.equal(tiles.length, 4);
  for (const t of tiles) {
    assert.ok(t.text && t.text.trim().length > 0, `Tile text must not be empty or undefined: ${t.id}`);
  }

  // High score quota error handling
  // 1. Establish valid persisted score first
  const initialSave = saveSetHighScore('set-match-1', 15000);
  assert.equal(initialSave.isNewRecord, true);
  assert.equal(initialSave.bestTime, 15000);
  assert.equal(getSetHighScore('set-match-1'), 15000);

  // 2. Mock setItem to throw QuotaExceededError
  const originalSetItem = globalThis.localStorage.setItem;
  globalThis.localStorage.setItem = () => {
    throw new Error('QuotaExceededError: storage is full');
  };

  try {
    // Better time 9000ms attempted while quota exceeded
    const quotaResult = saveSetHighScore('set-match-1', 9000);
    assert.equal(quotaResult.isNewRecord, false, 'Must not claim new record if saving failed');
    assert.equal(quotaResult.bestTime, 15000, 'Must return actual persisted record, not unpersisted 9000');

    // For a set with no previous record when quota exceeded
    const noRecordResult = saveSetHighScore('set-unrecorded', 8000);
    assert.equal(noRecordResult.isNewRecord, false);
    assert.equal(noRecordResult.bestTime, null, 'Must return null when no record was persisted');
  } finally {
    globalThis.localStorage.setItem = originalSetItem;
  }
});

// -------------------------------------------------------------
// B57: batchExampleRunner failures Map lookup & updatedCount accuracy
// -------------------------------------------------------------
test('B57: batchExampleRunner uses Map lookup for failures and updatedCount ignores foreign ids', async () => {
  const cards = [
    { id: 'b1', term: 'apple', definition: 'quả táo' },
    { id: 'b2', term: 'banana', definition: 'quả chuối' },
  ];

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    return {
      ok: true,
      status: 200,
      json: async () => ({
        results: [
          { id: 'b1', example: 'I like apple.', example_vi: 'Tôi thích táo.' },
          // Server returns an extra foreign id not in our cards
          { id: 'foreign_999', example: 'Foreign example', example_vi: 'Ví dụ lạ' },
        ],
        failures: [
          { id: 'b2', error: 'ai_failed', ipa: '/bəˈnæn.ə/' },
        ],
      }),
    };
  };

  try {
    const result = await runBatchFillExamples(cards, {
      chunkSize: 10,
    });

    // updatedCount must only count cards from our deck that were updated (b1) -> 1
    assert.equal(result.updatedCount, 1, 'updatedCount must ignore foreign card ids');

    // b2 was in failures with ipa -> IPA must be patched via failures Map
    const patchedB2 = result.patchedCards.find((c) => c.id === 'b2');
    assert.equal(patchedB2.ipa, '/bəˈnæn.ə/', 'IPA from failure must be applied to b2');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
