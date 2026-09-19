import test from 'node:test';
import assert from 'node:assert/strict';
import {
  initCardSRS,
  isCardDue,
  getDueCards,
  calculateNextReview,
  getSRSStats,
  addDays,
  formatDate,
} from '../src/services/srsEngine.js';

test('TDD: initCardSRS initializes default SRS metadata if missing', () => {
  const cardWithoutSRS = { id: 'c1', term: 'apple', definition: 'quả táo' };
  const today = '2026-09-19';

  const initialized = initCardSRS(cardWithoutSRS, today);

  assert.ok(initialized.srs, 'Card must have an srs object');
  assert.equal(initialized.srs.interval, 0);
  assert.equal(initialized.srs.repetition, 0);
  assert.equal(initialized.srs.easeFactor, 2.5);
  assert.equal(initialized.srs.dueDate, today);
  assert.equal(initialized.srs.state, 'new');

  // Should preserve existing srs if already present
  const cardWithSRS = {
    id: 'c2',
    term: 'banana',
    srs: { interval: 5, repetition: 2, easeFactor: 2.3, dueDate: '2026-09-25', state: 'review' },
  };
  const preserved = initCardSRS(cardWithSRS, today);
  assert.equal(preserved.srs.interval, 5);
  assert.equal(preserved.srs.repetition, 2);
  assert.equal(preserved.srs.dueDate, '2026-09-25');
});

test('TDD: isCardDue and getDueCards correctly identify due cards', () => {
  const today = '2026-09-19';

  const dueCardOverdue = { id: 'c1', srs: { dueDate: '2026-09-15' } };
  const dueCardToday = { id: 'c2', srs: { dueDate: '2026-09-19' } };
  const futureCard = { id: 'c3', srs: { dueDate: '2026-09-20' } };
  const uninitializedCard = { id: 'c4' }; // No SRS yet, should be treated as due

  assert.equal(isCardDue(dueCardOverdue, today), true, 'Overdue card must be due');
  assert.equal(isCardDue(dueCardToday, today), true, 'Card due today must be due');
  assert.equal(isCardDue(futureCard, today), false, 'Future card must NOT be due');
  assert.equal(isCardDue(uninitializedCard, today), true, 'New uninitialized card must be due');

  const dueList = getDueCards([dueCardOverdue, dueCardToday, futureCard, uninitializedCard], today);
  assert.equal(dueList.length, 3);
  assert.deepEqual(dueList.map((c) => c.id), ['c1', 'c2', 'c4']);
});

test('TDD: calculateNextReview - AGAIN (rating 0) resets repetition and lowers easeFactor', () => {
  const today = '2026-09-19';
  const currentSRS = {
    interval: 10,
    repetition: 4,
    easeFactor: 2.5,
    dueDate: '2026-09-19',
    state: 'review',
  };

  const next = calculateNextReview(currentSRS, 0, today);

  assert.equal(next.repetition, 0, 'Repetition must reset to 0');
  assert.equal(next.interval, 1, 'Interval must drop to 1 day');
  assert.equal(next.easeFactor, 2.3, 'EaseFactor must decrease by 0.2');
  assert.equal(next.state, 'learning');
  assert.equal(next.dueDate, '2026-09-20', 'Due date must be tomorrow');

  // Test easeFactor lower bound (1.3)
  const lowEF = { ...currentSRS, easeFactor: 1.35 };
  const nextLow = calculateNextReview(lowEF, 0, today);
  assert.equal(nextLow.easeFactor, 1.3, 'EaseFactor must not drop below 1.3');
});

test('TDD: calculateNextReview - HARD (rating 1) increments repetition with slight interval bump', () => {
  const today = '2026-09-19';
  const currentSRS = {
    interval: 5,
    repetition: 2,
    easeFactor: 2.5,
    dueDate: '2026-09-19',
    state: 'review',
  };

  const next = calculateNextReview(currentSRS, 1, today);

  assert.equal(next.repetition, 3);
  assert.equal(next.interval, 6, '5 * 1.2 = 6 days');
  assert.equal(next.easeFactor, 2.35, 'EaseFactor should decrease by 0.15');
  assert.equal(next.dueDate, addDays(today, 6));
});

test('TDD: calculateNextReview - GOOD (rating 2) follows SuperMemo SM-2 progression', () => {
  const today = '2026-09-19';

  // Step 1: from repetition 0 -> 1 day
  const step0 = { interval: 0, repetition: 0, easeFactor: 2.5, dueDate: today, state: 'new' };
  const next1 = calculateNextReview(step0, 2, today);
  assert.equal(next1.repetition, 1);
  assert.equal(next1.interval, 1, 'First GOOD review interval is 1 day');
  assert.equal(next1.dueDate, addDays(today, 1));

  // Step 2: from repetition 1 -> 6 days
  const next2 = calculateNextReview(next1, 2, today);
  assert.equal(next2.repetition, 2);
  assert.equal(next2.interval, 6, 'Second GOOD review interval is 6 days');
  assert.equal(next2.dueDate, addDays(today, 6));

  // Step 3: from repetition 2 -> 6 * 2.5 = 15 days
  const next3 = calculateNextReview(next2, 2, today);
  assert.equal(next3.repetition, 3);
  assert.equal(next3.interval, 15, 'Third GOOD review interval is 6 * 2.5 = 15 days');
  assert.equal(next3.dueDate, addDays(today, 15));

  // Step 4: from repetition 3 -> 15 * 2.5 = 38 days -> state becomes 'mastered' (>= 21 days)
  const next4 = calculateNextReview(next3, 2, today);
  assert.equal(next4.interval, 38);
  assert.equal(next4.state, 'mastered');
});

test('TDD: calculateNextReview - EASY (rating 3) applies bonus multiplier and increases easeFactor', () => {
  const today = '2026-09-19';
  const currentSRS = {
    interval: 6,
    repetition: 2,
    easeFactor: 2.5,
    dueDate: today,
    state: 'review',
  };

  const next = calculateNextReview(currentSRS, 3, today);

  assert.equal(next.repetition, 3);
  // interval: Math.round(6 * 2.5 * 1.3) = Math.round(19.5) = 20
  assert.equal(next.interval, 20);
  assert.equal(next.easeFactor, 2.65, 'EaseFactor increases by +0.15');
  assert.equal(next.dueDate, addDays(today, 20));
});

test('TDD: getSRSStats computes breakdown of deck learning states', () => {
  const today = '2026-09-19';
  const cards = [
    { id: '1', srs: { state: 'new', dueDate: '2026-09-19' } },
    { id: '2', srs: { state: 'learning', dueDate: '2026-09-19' } },
    { id: '3', srs: { state: 'review', dueDate: '2026-09-18' } }, // overdue -> due
    { id: '4', srs: { state: 'review', dueDate: '2026-09-25' } }, // not due
    { id: '5', srs: { state: 'mastered', dueDate: '2026-09-19' } }, // due review of mastered
    { id: '6' }, // no SRS -> considered new & due
  ];

  const stats = getSRSStats(cards, today);

  assert.equal(stats.totalCards, 6);
  assert.equal(stats.dueCount, 5, 'Cards 1, 2, 3, 5, 6 are due');
  assert.equal(stats.newCount, 2, 'Cards 1, 6');
  assert.equal(stats.learningCount, 1, 'Card 2');
  assert.equal(stats.reviewCount, 2, 'Cards 3, 4');
  assert.equal(stats.masteredCount, 1, 'Card 5');
});
