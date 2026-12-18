import test from 'node:test';
import assert from 'node:assert/strict';
import * as srsEngine from '../src/services/srsEngine.js';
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

const planDay = '2026-11-15';
const newCards = (count) => Array.from({ length: count }, (_, i) => ({ id: String(i).padStart(2, '0') }));
const dailyPlan = (...args) => srsEngine.getDailyStudyPlan(...args);

test('daily plan allocates 20 globally stable slots across sets without mutating inputs or free study', () => {
  const sets = [{ id: 'b', title: 'B', cards: newCards(15).reverse() }, { id: 'a', title: 'A', cards: newCards(15).reverse() }];
  const before = structuredClone(sets);
  const plan = dailyPlan(sets, planDay);
  const identities = (p) => p.dueCards.map(c => [c.originSetId, c.id]);
  assert.deepEqual(identities(plan), [
    ...Array.from({ length: 10 }, (_, i) => [
      ['a', String(i).padStart(2, '0')],
      ['b', String(i).padStart(2, '0')],
    ]).flat(),
  ]);
  assert.deepEqual(identities(dailyPlan([...sets].reverse(), planDay)), identities(plan));
  assert.equal(plan.dueCards[0].originSetTitle, 'A');
  assert.equal(plan.totalDueCards, 20);
  assert.equal(plan.introducedToday, 0);
  assert.equal(plan.remainingNew, 20);
  assert.equal(plan.dailyNewLimit, 20);
  assert.deepEqual(sets, before);
  assert.equal(srsEngine.getGlobalDueCards(sets, planDay).length, 30);
  assert.equal(getDueCards(newCards(30), planDay).length, 30);
});

test('daily plan persists quota across sessions including unknown answers and resets next day', () => {
  const sets = [{ id: 'a', cards: newCards(15) }, { id: 'b', cards: newCards(15) }];
  const initial = dailyPlan(sets, planDay);
  for (const card of initial.dueCards) {
    const original = sets.find(s => s.id === card.originSetId).cards.find(c => c.id === card.id);
    original.srs = calculateNextReviewIPU(card.srs, card.id !== '00', planDay);
  }
  const nextSession = dailyPlan(sets, planDay);
  assert.equal(nextSession.introducedToday, 20);
  assert.equal(nextSession.remainingNew, 0);
  assert.deepEqual(nextSession.dueCards.map(c => [c.originSetId, c.id]), [['a', '00'], ['b', '00']]);
  assert.equal(dailyPlan(sets, planDay, 10).totalDueCards, 2);
  assert.equal(dailyPlan(sets, planDay, 25).totalDueCards, 7);
  const tomorrow = dailyPlan(sets, '2026-11-16');
  assert.equal(tomorrow.introducedToday, 0);
  assert.equal(tomorrow.remainingNew, 20);
  assert.equal(tomorrow.totalDueCards, 30);
});

test('daily plan retains all due reviews with zero quota and reuses filtered urgency summaries', () => {
  const cards = newCards(25).map(c => ({ ...c, srs: { stage: 2, dueDate: '2026-11-12', lastReviewedDate: '2026-11-10' } }));
  cards.push({ id: 'unknown', srs: { stage: 0, dueDate: planDay, firstStudiedDate: planDay } });
  cards.push({ id: 'future', srs: { stage: 3, dueDate: '2026-11-20' } }, { id: 'untouched' });
  const sets = [{ id: 'a', title: 'Reviews', cards }];
  const plan = dailyPlan(sets, planDay, 0);
  assert.equal(plan.totalDueCards, 26);
  assert.equal(plan.remainingNew, 0);
  assert.equal(plan.introducedToday, 1);
  const expected = srsEngine.getSetsWithDueSummary([{ ...sets[0], cards: cards.slice(0, 26) }], planDay);
  // Preserve source set totalCards (28) rather than filtered due subset count (26)
  assert.equal(plan.dueSets[0].totalCards, cards.length);
  assert.deepEqual(
    plan.dueSets.map((s) => ({ ...s, totalCards: s.dueCount })),
    expected.dueSets
  );
  assert.deepEqual({ ...plan.topDueSet, totalCards: plan.topDueSet.dueCount }, expected.topDueSet);
  assert.equal(dailyPlan([{ id: 'future-only', cards: [cards[26]] }], planDay).totalDueCards, 0);
});

test('daily plan counts unique set/card pairs and recognizes legacy reviewed cards', () => {
  const todayCard = { id: 'same', srs: { stage: 1, dueDate: '2026-11-16', lastAdvancedDate: planDay } };
  const sets = [
    { id: 'a', cards: [todayCard, todayCard, { id: 'old', srs: { stage: 0, lastReviewedDate: '2026-11-14' } }] },
    { id: 'b', cards: [todayCard, { id: 'stage-only', srs: { stage: 2 } }, { id: 'reviewed-today', srs: { stage: 2, lastReviewedDate: planDay, lastAdvancedDate: planDay } }] },
  ];
  const plan = dailyPlan(sets, planDay, 0);
  assert.equal(plan.introducedToday, 2);
  assert.equal(plan.totalDueCards, 3);
  const duplicateDue = { id: 'x', srs: { stage: 0, firstStudiedDate: planDay } };
  assert.equal(dailyPlan([{ id: 'a', cards: [duplicateDue, duplicateDue] }], planDay, 0).totalDueCards, 1);
  assert.equal(dailyPlan([{ id: 'a', cards: [{ id: 'x' }, { id: 'x' }] }], planDay).totalDueCards, 1);
});

test('daily plan normalizes limits to integers from 0 through 200', () => {
  for (const [input, expected] of [[NaN, 20], [Infinity, 20], [-Infinity, 20], [-5, 0], [2.9, 2], [201, 200], [0, 0]]) {
    const plan = dailyPlan([{ id: 'a', cards: newCards(205) }], planDay, input);
    assert.equal(plan.dailyNewLimit, expected);
    assert.equal(plan.totalDueCards, expected);
  }
  assert.deepEqual(dailyPlan(), { dueCards: [], dueSets: [], totalDueCards: 0, topDueSet: null, introducedToday: 0, remainingNew: 20, dailyNewLimit: 20 });
  assert.equal(dailyPlan([{ id: 'a', cards: [{ id: 'today', srs: { stage: 0, firstStudiedDate: srsEngine.getTodayDateString() } }] }]).introducedToday, 1);
});

test('first answer records firstStudiedDate for known and unknown and preserves date/custom fields', () => {
  for (const known of [true, false]) {
    const original = { stage: 0, dueDate: planDay, custom: { legacy: true } };
    const first = calculateNextReviewIPU(original, known, planDay);
    assert.equal(first.firstStudiedDate, planDay);
    assert.deepEqual(first.custom, original.custom);
    assert.equal(original.firstStudiedDate, undefined);
    const repeated = calculateNextReviewIPU(first, true, '2026-11-16');
    assert.equal(repeated.firstStudiedDate, planDay);
    assert.deepEqual(repeated.custom, original.custom);
  }
  const locked = calculateNextReviewIPU({ stage: 1, dueDate: '2026-11-16', firstStudiedDate: '2026-11-14', lastAdvancedDate: planDay, custom: 42 }, true, planDay);
  assert.equal(locked.firstStudiedDate, '2026-11-14');
  assert.equal(locked.custom, 42);
  assert.equal(locked.alreadyAdvancedToday, true);
  const legacy = calculateNextReviewIPU({ stage: 2, lastReviewedDate: planDay, custom: 'legacy' }, false, planDay);
  assert.equal(dailyPlan([{ id: 'a', cards: [{ id: 'legacy', srs: legacy }] }], planDay).introducedToday, 0);
  assert.equal(legacy.custom, 'legacy');
});

test('P1 SRS fixes: isCardNew aligns with introduced, future preview returns Chưa tới hạn, and UTC dates avoid DST drift', () => {
  const today = '2026-11-15';
  const failedStage0 = {
    id: 'failed0',
    srs: calculateNextReviewIPU({ stage: 0, dueDate: today, state: 'new' }, false, today),
  };
  assert.equal(failedStage0.srs.stage, 0);
  assert.equal(failedStage0.srs.lapseCount, 1);
  assert.equal(failedStage0.srs.lastFailedDate, today);
  assert.equal(srsEngine.isCardNew(failedStage0), false, 'Stage-0 card failed today is introduced, not new');
  assert.equal(srsEngine.isCardDueForReview(failedStage0, today), true, 'Stage-0 card failed today is due for review');

  const stats = getSRSStats([failedStage0, { id: 'brand-new' }], today);
  assert.equal(stats.newCount, 1);
  assert.equal(stats.learningCount, 1);
  assert.equal(stats.reviewDueCount, 1);
  assert.equal(stats.newDueCount, 1);

  // Future due card (advanced earlier, not today) must preview 'Chưa tới hạn'
  const futureCardSrs = { stage: 2, dueDate: '2026-11-20', lastAdvancedDate: '2026-11-14', lastReviewedDate: '2026-11-14' };
  assert.equal(getIPUIntervalPreview(futureCardSrs, today), 'Chưa tới hạn');
  assert.equal(getIPUIntervalPreview({ ...futureCardSrs, lastAdvancedDate: today }, today), 'Đã ôn hôm nay');

  // UTC date arithmetic across spring-forward (2026-03-08) and fall-back (2026-11-01)
  assert.equal(addDays('2026-03-07', 2), '2026-03-09');
  assert.equal(addDays('2026-10-31', 2), '2026-11-02');
  assert.equal(srsEngine.parseDate('2026-03-09').getTime() - srsEngine.parseDate('2026-03-07').getTime(), 2 * 24 * 3600 * 1000);
  assert.equal(srsEngine.parseDate('2026-11-02').getTime() - srsEngine.parseDate('2026-10-31').getTime(), 2 * 24 * 3600 * 1000);
});

test('Feature 1: lapseCount tracks struggles without stage penalty, getWeakCards sorts by lapses, buildMicroSprintCards prioritizes urgent cards', () => {
  const today = '2026-11-15';
  let srs = { stage: 3, dueDate: today, lastAdvancedDate: '2026-11-11', state: 'learning' };
  srs = calculateNextReviewIPU(srs, false, today);
  srs = calculateNextReviewIPU(srs, false, today);
  assert.equal(srs.stage, 3, 'AGENTS 2.14: no stage penalty on unknown');
  assert.equal(srs.lapseCount, 2);
  assert.equal(srs.lastFailedDate, today);

  const sets = [
    {
      id: 'set-1',
      title: 'IELTS Core',
      cards: [
        { id: 'c-ok', term: 'easy', srs: { stage: 2, dueDate: '2026-11-18', lapseCount: 1 } },
        { id: 'c-weak-2', term: 'hard', srs: { stage: 1, dueDate: '2026-11-14', lapseCount: 2, lastFailedDate: '2026-11-14' } },
      ],
    },
    {
      id: 'set-2',
      title: 'TOEIC Core',
      cards: [
        { id: 'c-weak-5', term: 'brutal', srs: { stage: 2, dueDate: '2026-11-10', lapseCount: 5, lastFailedDate: '2026-11-15' } },
        { id: 'c-weak-3', term: 'tricky', srs: { stage: 1, dueDate: '2026-11-15', lapseCount: 3, lastFailedDate: '2026-11-12' } },
      ],
    },
  ];

  const weak = srsEngine.getWeakCards(sets, 2);
  assert.deepEqual(weak.map((c) => c.id), ['c-weak-5', 'c-weak-3', 'c-weak-2']);
  assert.equal(weak[0].originSetId, 'set-2');
  assert.equal(weak[0].originSetTitle, 'TOEIC Core');

  const sprintPool = [
    { id: 'new-1', term: 'new1', srs: { stage: 0, dueDate: today, state: 'new' } },
    { id: 'future-1', term: 'fut1', srs: { stage: 4, dueDate: '2026-11-25', lastReviewedDate: '2026-11-11' } },
    { id: 'overdue-weak', term: 'ovw', srs: { stage: 1, dueDate: '2026-11-10', lastReviewedDate: '2026-11-09', lapseCount: 4 } },
    { id: 'overdue-only', term: 'ovo', srs: { stage: 2, dueDate: '2026-11-05', lastReviewedDate: '2026-11-03', lapseCount: 0 } },
    { id: 'due-today', term: 'dt', srs: { stage: 1, dueDate: today, lastReviewedDate: '2026-11-14', lapseCount: 1 } },
  ];
  const sprint = srsEngine.buildMicroSprintCards(sprintPool, 3, today);
  assert.equal(sprint.length, 3);
  assert.equal(sprint[0].id, 'overdue-weak', 'Overdue + high lapse card must be #1 in Micro-Sprint');
  assert.equal(sprint[1].id, 'overdue-only', 'Deeply overdue card must be #2');
  assert.equal(sprint[2].id, 'due-today', 'Due review with lapse beats brand-new and future cards');
});
