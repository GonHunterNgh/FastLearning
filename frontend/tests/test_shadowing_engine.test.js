import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import {
  getSpeechRecognitionCtor,
  isSpeechRecognitionSupported,
  normalizeSpeechText,
  tokenizeSpeechText,
  evaluateShadowing,
  getShadowingPrompt,
} from '../src/services/shadowingEngine.js';
import { StudySession, useStudySession } from '../src/hooks/useStudySession.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.resolve(__dirname, '../src');
const readSrc = (rel) => fs.readFileSync(path.join(SRC_DIR, rel), 'utf8');

test('Feature 4 (shadowingEngine): detects standard and webkit SpeechRecognition safely', () => {
  class MockSpeechRecognition {}
  assert.equal(isSpeechRecognitionSupported(null), false);
  assert.equal(isSpeechRecognitionSupported({}), false);
  assert.equal(isSpeechRecognitionSupported({ SpeechRecognition: MockSpeechRecognition }), true);
  assert.equal(getSpeechRecognitionCtor({ webkitSpeechRecognition: MockSpeechRecognition }), MockSpeechRecognition);
});

test('Feature 4 (shadowingEngine): normalizeSpeechText handles punctuation, case, and contractions', () => {
  assert.equal(normalizeSpeechText("I don't know, really!"), 'i do not know really');
  assert.equal(normalizeSpeechText("She's can't-miss — won't stop."), 'she is cannot miss will not stop');
  assert.deepEqual(tokenizeSpeechText("Let's abandon hope!"), ['let', 'us', 'abandon', 'hope']);
});

test('Feature 4 (shadowingEngine): evaluateShadowing computes exact accuracy and LCS word match/miss diff tokens', () => {
  // Exact match including contraction equivalence
  const exact = evaluateShadowing("They don't abandon hope.", 'they do not abandon hope');
  assert.equal(exact.accuracy, 100);
  assert.equal(exact.passed, true);
  assert.equal(exact.grade, 'excellent');
  assert.equal(exact.tokens.every((t) => t.status === 'match'), true);

  // Partial sentence: skipped 1 of 4 words -> 75% and exact miss token
  const partial = evaluateShadowing('We abandon the ship', 'we the ship');
  assert.equal(partial.accuracy, 75);
  assert.equal(partial.matchedCount, 3);
  assert.equal(partial.totalTargetWords, 4);
  assert.equal(partial.passed, false);
  assert.equal(partial.grade, 'good');
  assert.deepEqual(
    partial.tokens.map((t) => [t.normalized, t.status]),
    [
      ['we', 'match'],
      ['abandon', 'miss'],
      ['the', 'match'],
      ['ship', 'match'],
    ]
  );

  // Extra spurious words lower precision below 100%
  const noisy = evaluateShadowing('abandon', 'um well abandon okay');
  assert.ok(noisy.accuracy < 100 && noisy.accuracy > 0);
  assert.deepEqual(noisy.extraWords, ['um', 'well', 'okay']);

  // Empty spoken transcript -> 0% and all miss
  const empty = evaluateShadowing('abandon hope', '');
  assert.equal(empty.accuracy, 0);
  assert.equal(empty.passed, false);
  assert.equal(empty.tokens.every((t) => t.status === 'miss'), true);
});

test('Feature 4 (shadowingEngine): getShadowingPrompt cleans POS tags and supports word vs sentence mode', () => {
  const card = {
    id: 'c1',
    term: 'abandon (v)',
    definition: 'từ bỏ',
    ipa: '/əˈbæn.dən/',
    example: 'They abandoned the plan.',
  };

  const wordPrompt = getShadowingPrompt(card, 'word');
  assert.equal(wordPrompt.word, 'abandon');
  assert.equal(wordPrompt.targetText, 'abandon');
  assert.equal(wordPrompt.ipa, '/əˈbæn.dən/');
  assert.equal(wordPrompt.hasExample, true);

  const sentencePrompt = getShadowingPrompt(card, 'sentence');
  assert.equal(sentencePrompt.targetText, 'They abandoned the plan.');
});

test('P1 Fix (useStudySession): React 19 StrictMode double-render preserves async session subscription & syncWithCards normalizes SRS for undo', () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };

  // Verify syncWithCards normalizes uninitialized liveCards so undoLastAnswer restores personal SRS cleanly
  const sets = [{ id: 's-undo', title: 'Undo', cards: [{ id: 'u1', term: 'abandon', definition: 'từ bỏ' }] }];
  const session = new StudySession({ set: sets[0], sets, initialScope: 'all', todayStr: '2026-11-15' });
  // Simulate liveCards arriving without .srs field
  session.syncWithCards([{ id: 'u1', term: 'abandon', definition: 'từ bỏ (edited)' }]);
  assert.ok(session.currentCard.srs, 'syncWithCards must normalize liveCards with initCardSRS');
  session.recordAnswer(true);
  assert.equal(session.sets[0].cards[0].srs.stage, 1);
  session.undoLastAnswer();
  assert.equal(session.sets[0].cards[0].srs.stage, 0, 'undoLastAnswer must restore stage 0 cleanly after syncWithCards');

  // Simulate React 19 StrictMode double-render when cards transition from [] -> [c1]
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const previous = internals.H;
  const slots = [];
  let cursor = 0;
  const effects = [];
  internals.H = {
    useRef(value) { const i = cursor++; return slots[i] ||= { current: value }; },
    useState(value) { const i = cursor++; slots[i] ??= value; return [slots[i], () => {}]; },
    useEffect(fn, deps) { effects.push({ fn, deps }); },
    useMemo(fn) { return fn(); },
  };
  try {
    const render = (cards) => {
      cursor = 0;
      effects.length = 0;
      return useStudySession({ set: { id: 'strict-set', cards }, cards, initialScope: 'all', todayStr: '2026-11-15' });
    };
    // Initial empty render (StrictMode 2 passes)
    render([]);
    render([]);
    const subEffect1 = effects[0];
    const initialSessionDep = subEffect1.deps[0];

    // Async cards arrive (StrictMode Pass 1 + Pass 2)
    render([{ id: 'c1', term: 'hello', definition: 'xin chào' }]);
    render([{ id: 'c1', term: 'hello', definition: 'xin chào' }]);
    const subEffect2 = effects[0];
    const loadedSessionDep = subEffect2.deps[0];

    assert.notEqual(
      loadedSessionDep,
      initialSessionDep,
      'StrictMode double-render must still produce a changed session dep so useEffect re-subscribes'
    );
  } finally {
    internals.H = previous;
  }
});

test('Component P1 & Feature contracts: Card3D, MatchMode, SpellingMode, LearnMode, DailyDue, Analytics, ModeNav, ShadowingMode', () => {
  const card3d = readSrc('components/Card3DContainer.jsx');
  assert.match(card3d, /\$\{currentCard\?\.originSetId \|\| ''\}:\$\{currentCard\.id\}/);
  assert.match(card3d, /data-testid="card-word-family"/);

  const matchSrc = readSrc('components/MatchMode.jsx');
  assert.match(matchSrc, /const MatchTimer = memo\(/);
  assert.match(matchSrc, /id="match-lobby-deck-select"/);
  assert.match(matchSrc, /tabIndex=\{isMatched \? -1 : 0\}/);
  assert.match(matchSrc, /aria-disabled=\{isMatched \? 'true' : undefined\}/);
  assert.doesNotMatch(matchSrc, /import confetti from 'canvas-confetti'/);
  assert.match(matchSrc, /import\('canvas-confetti'\)/);

  const spellingSrc = readSrc('components/SpellingMode.jsx');
  assert.match(spellingSrc, /requeuedSlotRef/);
  assert.match(spellingSrc, /stopAudio\(\)/);
  assert.match(spellingSrc, /focusTimerRef/);
  assert.doesNotMatch(spellingSrc, /import confetti from 'canvas-confetti'/);

  const learnSrc = readSrc('components/LearnMode.jsx');
  assert.match(learnSrc, /clearGestureTimers/);
  assert.doesNotMatch(learnSrc, /import confetti from 'canvas-confetti'/);

  const dailySrc = readSrc('components/DailyDueGreetingModal.jsx');
  assert.match(dailySrc, /onStartMicroSprint/);
  assert.match(dailySrc, /onStartWeakWords/);
  assert.match(dailySrc, /Ôn nhanh · \{microSprintCount\} từ/);
  assert.match(dailySrc, /Từ hay quên/);

  const analyticsSrc = readSrc('components/AnalyticsModal.jsx');
  assert.match(analyticsSrc, /data-testid="analytics-review-forecast"/);
  assert.match(analyticsSrc, /data-testid="analytics-cefr-mastery"/);
  assert.match(analyticsSrc, /data-testid="analytics-streak-freeze"/);

  const navSrc = readSrc('components/ModeNavigation.jsx');
  assert.match(navSrc, /mode:\s*'shadowing'/);
  assert.match(navSrc, /label:\s*'Luyện nói'/);

  const shadowSrc = readSrc('components/ShadowingMode.jsx');
  assert.match(shadowSrc, /data-testid="shadowing-fallback"/);
  assert.match(shadowSrc, /evaluateShadowing/);
  assert.match(shadowSrc, /LobbyDeckSelector/);
});
