import test from 'node:test';
import assert from 'node:assert/strict';
import {
  initCardSRS,
  isCardDue,
  getDueCards,
  calculateNextReviewIPU,
  getIPUIntervalPreview,
  getSRSStats,
  addDays,
  formatDate,
  IPU_STAGES,
} from '../src/services/srsEngine.js';

test('TDD: initCardSRS initializes default IPU SRS metadata', () => {
  const cardWithoutSRS = { id: 'c1', term: 'apple', definition: 'quả táo' };
  const today = '2026-09-19';

  const initialized = initCardSRS(cardWithoutSRS, today);

  assert.ok(initialized.srs, 'Card must have an srs object');
  assert.equal(initialized.srs.stage, 0, 'Initial stage must be 0 (new)');
  assert.equal(initialized.srs.dueDate, today);
  assert.equal(initialized.srs.lastAdvancedDate, null);
  assert.equal(initialized.srs.state, 'new');

  // Preserves existing stage if already present
  const cardWithSRS = {
    id: 'c2',
    term: 'banana',
    srs: { stage: 3, dueDate: '2026-09-25', lastAdvancedDate: '2026-09-18', state: 'learning' },
  };
  const preserved = initCardSRS(cardWithSRS, today);
  assert.equal(preserved.srs.stage, 3);
  assert.equal(preserved.srs.dueDate, '2026-09-25');
  assert.equal(preserved.srs.lastAdvancedDate, '2026-09-18');
});

test('TDD: isCardDue and getDueCards correctly identify due cards for IPU schedule', () => {
  const today = '2026-09-19';

  const dueCardOverdue = { id: 'c1', srs: { dueDate: '2026-09-15', stage: 2 } };
  const dueCardToday = { id: 'c2', srs: { dueDate: '2026-09-19', stage: 1 } };
  const futureCard = { id: 'c3', srs: { dueDate: '2026-09-20', stage: 1 } };
  const uninitializedCard = { id: 'c4' }; // New card without SRS

  assert.equal(isCardDue(dueCardOverdue, today), true, 'Overdue card must be due');
  assert.equal(isCardDue(dueCardToday, today), true, 'Card due today must be due');
  assert.equal(isCardDue(futureCard, today), false, 'Future card must NOT be due');
  assert.equal(isCardDue(uninitializedCard, today), true, 'New uninitialized card must be due');

  const dueList = getDueCards([dueCardOverdue, dueCardToday, futureCard, uninitializedCard], today);
  assert.equal(dueList.length, 3);
  assert.deepEqual(dueList.map((c) => c.id), ['c1', 'c2', 'c4']);
});

test('TDD: IPU Schedule Progression - 1d -> 2d -> 4d -> 7d -> 14d -> 28d', () => {
  const day0 = '2026-09-19';

  // Lần 1: Ngày đầu (Ngày 0) -> Bấm Thuộc -> lên Stage 1, dueDate = Ngày 0 + 1 ngày = 2026-09-20
  const card0 = { stage: 0, dueDate: day0, lastAdvancedDate: null, state: 'new' };
  const res1 = calculateNextReviewIPU(card0, true, day0);
  assert.equal(res1.stage, 1, 'Stage advances to 1');
  assert.equal(res1.dueDate, addDays(day0, 1), 'Due date is +1 day (2026-09-20)');
  assert.equal(res1.lastAdvancedDate, day0);
  assert.equal(res1.state, 'learning');

  // Lần 2: Ngày 1 (2026-09-20) -> Bấm Thuộc -> lên Stage 2, dueDate = Ngày 1 + 2 ngày = Ngày 3 (2026-09-22)
  const day1 = '2026-09-20';
  const res2 = calculateNextReviewIPU(res1, true, day1);
  assert.equal(res2.stage, 2, 'Stage advances to 2');
  assert.equal(res2.dueDate, addDays(day1, 2), 'Due date is +2 days (Ngày 3)');
  assert.equal(res2.lastAdvancedDate, day1);

  // Lần 3: Ngày 3 (2026-09-22) -> Bấm Thuộc -> lên Stage 3, dueDate = Ngày 3 + 4 ngày = Ngày 7 (2026-09-26)
  const day3 = '2026-09-22';
  const res3 = calculateNextReviewIPU(res2, true, day3);
  assert.equal(res3.stage, 3, 'Stage advances to 3');
  assert.equal(res3.dueDate, addDays(day3, 4), 'Due date is +4 days (Ngày 7)');

  // Lần 4: Ngày 7 (2026-09-26) -> Bấm Thuộc -> lên Stage 4, dueDate = Ngày 7 + 7 ngày = Ngày 14 (2026-10-03)
  const day7 = '2026-09-26';
  const res4 = calculateNextReviewIPU(res3, true, day7);
  assert.equal(res4.stage, 4, 'Stage advances to 4');
  assert.equal(res4.dueDate, addDays(day7, 7), 'Due date is +7 days (Ngày 14)');

  // Lần 5: Ngày 14 (2026-10-03) -> Bấm Thuộc -> lên Stage 5, dueDate = Ngày 14 + 14 ngày = Ngày 28 (2026-10-17)
  const day14 = '2026-10-03';
  const res5 = calculateNextReviewIPU(res4, true, day14);
  assert.equal(res5.stage, 5, 'Stage advances to 5');
  assert.equal(res5.dueDate, addDays(day14, 14), 'Due date is +14 days (Ngày 28)');
  assert.equal(res5.state, 'mastered', 'Stage 5+ is mastered');
});

test('TDD: Non-punitive policy - "Chưa thuộc" NEVER demotes stage', () => {
  const today = '2026-09-19';
  const cardAtStage3 = {
    stage: 3,
    dueDate: today,
    lastAdvancedDate: '2026-09-15',
    state: 'learning',
  };

  // Người dùng bấm "Chưa thuộc"
  const res = calculateNextReviewIPU(cardAtStage3, false, today);

  assert.equal(res.stage, 3, 'Stage must NOT decrease');
  assert.equal(res.dueDate, today, 'DueDate remains due today for session practice');
  assert.equal(res.lastAdvancedDate, '2026-09-15', 'lastAdvancedDate is unchanged');
  assert.equal(res.state, 'learning');
});

test('TDD: Rate-Guarding Lock - Prevents consecutive advancements on the same day', () => {
  const day0 = '2026-09-19';
  const card = { stage: 0, dueDate: day0, lastAdvancedDate: null, state: 'new' };

  // Lần đầu bấm Thuộc trong ngày -> thăng lên Stage 1
  const afterFirstReview = calculateNextReviewIPU(card, true, day0);
  assert.equal(afterFirstReview.stage, 1);
  assert.equal(afterFirstReview.dueDate, '2026-09-20');
  assert.equal(afterFirstReview.lastAdvancedDate, day0);

  // Người dùng học lại từ đó LẦN 2 ngay trong ngày day0 (chưa tới dueDate 2026-09-20 và đã advance hôm nay)
  const afterSecondReview = calculateNextReviewIPU(afterFirstReview, true, day0);
  assert.equal(afterSecondReview.stage, 1, 'Stage must NOT advance again on the same day');
  assert.equal(afterSecondReview.dueDate, '2026-09-20', 'DueDate must NOT change');
  assert.equal(afterSecondReview.lastAdvancedDate, day0);
  assert.equal(afterSecondReview.alreadyAdvancedToday, true, 'Flag indicates already advanced today');

  // Ngày hôm sau (day1: 2026-09-20) -> đã tới dueDate -> được phép thăng lên Stage 2
  const day1 = '2026-09-20';
  const afterNextDayReview = calculateNextReviewIPU(afterSecondReview, true, day1);
  assert.equal(afterNextDayReview.stage, 2, 'Stage now advances to 2');
  assert.equal(afterNextDayReview.dueDate, addDays(day1, 2));
  assert.equal(afterNextDayReview.lastAdvancedDate, day1);
});

test('TDD: getIPUIntervalPreview shows accurate next intervals on buttons', () => {
  const today = '2026-09-19';

  // Thẻ mới (Stage 0): bấm Thuộc -> +1 ngày (Lần 1)
  const card0 = { stage: 0, dueDate: today, lastAdvancedDate: null };
  assert.equal(getIPUIntervalPreview(card0, today), '+1 ngày');

  // Thẻ Stage 1: bấm Thuộc -> +2 ngày (Lần 2)
  const card1 = { stage: 1, dueDate: today, lastAdvancedDate: '2026-09-18' };
  assert.equal(getIPUIntervalPreview(card1, today), '+2 ngày');

  // Thẻ Stage 2: bấm Thuộc -> +4 ngày (Lần 3)
  const card2 = { stage: 2, dueDate: today, lastAdvancedDate: '2026-09-16' };
  assert.equal(getIPUIntervalPreview(card2, today), '+4 ngày');

  // Thẻ đã thăng cấp hôm nay:
  const cardAdvancedToday = { stage: 2, dueDate: '2026-09-23', lastAdvancedDate: today };
  assert.equal(getIPUIntervalPreview(cardAdvancedToday, today), 'Đã ôn hôm nay');
});

test('TDD: getSRSStats computes breakdown of IPU deck states', () => {
  const today = '2026-09-19';
  const cards = [
    { id: '1', srs: { stage: 0, dueDate: '2026-09-19', state: 'new' } },
    { id: '2', srs: { stage: 2, dueDate: '2026-09-19', state: 'learning' } },
    { id: '3', srs: { stage: 3, dueDate: '2026-09-18', state: 'learning' } }, // overdue -> due
    { id: '4', srs: { stage: 3, dueDate: '2026-09-25', state: 'learning' } }, // future -> not due
    { id: '5', srs: { stage: 5, dueDate: '2026-09-19', state: 'mastered' } }, // due review of mastered
    { id: '6' }, // no SRS -> new & due
  ];

  const stats = getSRSStats(cards, today);

  assert.equal(stats.totalCards, 6);
  assert.equal(stats.dueCount, 5, 'Cards 1, 2, 3, 5, 6 are due');
  assert.equal(stats.newCount, 2, 'Cards 1, 6');
  assert.equal(stats.learningCount, 3, 'Cards 2, 3, 4');
  assert.equal(stats.masteredCount, 1, 'Card 5');
});


test('TDD: getSRSStats stage3PlusCount does not double-count stage >= 5 and getGlobalDueCards attaches originSetTitle', async () => {
  const { getGlobalDueCards } = await import('../src/services/srsEngine.js');
  const today = '2026-09-19';
  const cards = [
    { id: 'c3', term: 't3', srs: { stage: 3, dueDate: today, state: 'learning' } },
    { id: 'c4', term: 't4', srs: { stage: 4, dueDate: today, state: 'learning' } },
    { id: 'c5', term: 't5', srs: { stage: 5, dueDate: today, state: 'mastered' } },
  ];
  const stats = getSRSStats(cards, today);
  assert.equal(stats.stage5Count, 1);
  assert.equal(stats.masteredCount, 1);
  assert.equal(stats.stage3PlusCount, 3, 'stage 3 + stage 4 + stage 5+ must equal 3 without double counting');

  const globalDue = getGlobalDueCards([{ id: 'set-a', title: 'Bộ A', cards }], today);
  assert.equal(globalDue.length, 3);
  assert.equal(globalDue[0].originSetId, 'set-a');
  assert.equal(globalDue[0].originSetTitle, 'Bộ A');
});
