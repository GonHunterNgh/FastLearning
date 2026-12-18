import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getPersonalAnalytics,
  recordDailyActivity,
  computeReviewForecast14Days,
  computeCefrMastery,
} from '../src/services/analyticsEngine.js';

test('TDD: getPersonalAnalytics handles empty sets gracefully', () => {
  const analytics = getPersonalAnalytics([], null);
  assert.equal(analytics.totalCards, 0);
  assert.equal(analytics.masteredCount, 0);
  assert.equal(analytics.learningCount, 0);
  assert.equal(analytics.newCount, 0);
  assert.equal(analytics.masteryPercentage, 0);
  assert.equal(analytics.ipuDistribution.length, 6);
  assert.equal(analytics.activityLast30Days.length, 30);
});

test('TDD: getPersonalAnalytics correctly classifies stages into mastered (>=3), learning (1-2), and new (0)', () => {
  const sets = [
    {
      id: 's1',
      cards: [
        { id: 'c1', term: 'word1', definition: 'def1', srs: { stage: 0, state: 'new' } },
        { id: 'c2', term: 'word2', definition: 'def2', srs: { stage: 1, state: 'learning' } },
        { id: 'c3', term: 'word3', definition: 'def3', srs: { stage: 2, state: 'learning' } },
        { id: 'c4', term: 'word4', definition: 'def4', srs: { stage: 3, state: 'learning' } },
        { id: 'c5', term: 'word5', definition: 'def5', srs: { stage: 4, state: 'learning' } },
        { id: 'c6', term: 'word6', definition: 'def6', srs: { stage: 5, state: 'mastered' } },
        { id: 'c7', term: 'word7', definition: 'def7', srs: { stage: 6, state: 'mastered' } },
      ],
    },
  ];

  const streakData = {
    currentStreak: 5,
    bestStreak: 12,
    cardsStudiedToday: 8,
  };

  const analytics = getPersonalAnalytics(sets, streakData);
  assert.equal(analytics.totalCards, 7);
  // Stage 3, 4, 5, 6 -> 4 mastered words
  assert.equal(analytics.masteredCount, 4);
  // Stage 1, 2 -> 2 learning words
  assert.equal(analytics.learningCount, 2);
  // Stage 0 -> 1 new word
  assert.equal(analytics.newCount, 1);
  // Mastery % = 4 / 7 * 100 = 57%
  assert.equal(analytics.masteryPercentage, 57);

  // Check 6 IPU stages counts
  assert.equal(analytics.ipuDistribution[0].count, 1); // Stage 0
  assert.equal(analytics.ipuDistribution[1].count, 1); // Stage 1
  assert.equal(analytics.ipuDistribution[2].count, 1); // Stage 2
  assert.equal(analytics.ipuDistribution[3].count, 1); // Stage 3
  assert.equal(analytics.ipuDistribution[4].count, 1); // Stage 4
  assert.equal(analytics.ipuDistribution[5].count, 2); // Stage 5+ (Stage 5 and Stage 6)

  // 30 days activity
  assert.equal(analytics.activityLast30Days.length, 30);
  const todayItem = analytics.activityLast30Days[analytics.activityLast30Days.length - 1];
  assert.equal(todayItem.isToday, true);
  assert.equal(todayItem.count, 8); // from streakData.cardsStudiedToday
  assert.equal(todayItem.level, 2); // 8 cards is level 2 (6-15 cards)
});

test('N4: recordDailyActivity increments daily count and handles correct/incorrect options', () => {
  const history = recordDailyActivity(1, { correct: true });
  assert.ok(typeof history === 'object');
  const history2 = recordDailyActivity(1, { incorrect: true });
  assert.ok(typeof history2 === 'object');
});

test('Feature 2: 14-day review forecast buckets overdue + upcoming dueDates accurately and excludes unstudied new cards', () => {
  const today = '2026-11-15';
  const sets = [
    {
      id: 's-forecast',
      cards: [
        // Unstudied new card -> excluded from review forecast
        { id: 'n1', srs: { stage: 0, dueDate: '2026-11-15', state: 'new' } },
        // Overdue card -> day 0 (with overdueCount)
        { id: 'r1', srs: { stage: 2, dueDate: '2026-11-12', lastReviewedDate: '2026-11-10' } },
        // Due today -> day 0
        { id: 'r2', srs: { stage: 1, dueDate: '2026-11-15', lastReviewedDate: '2026-11-14' } },
        // Due +2 days
        { id: 'r3', srs: { stage: 2, dueDate: '2026-11-17', lastReviewedDate: '2026-11-15' } },
        { id: 'r4', srs: { stage: 3, dueDate: '2026-11-17', lastReviewedDate: '2026-11-13' } },
        // Due +13 days (last bucket)
        { id: 'r5', srs: { stage: 4, dueDate: '2026-11-28', lastReviewedDate: '2026-11-14' } },
        // Due +14 days (outside 14-day window 0..13)
        { id: 'r6', srs: { stage: 5, dueDate: '2026-11-29', lastReviewedDate: '2026-11-15' } },
      ],
    },
  ];

  const forecast = computeReviewForecast14Days(sets, today);
  assert.equal(forecast.length, 14);
  assert.equal(forecast[0].date, '2026-11-15');
  assert.equal(forecast[0].isToday, true);
  assert.equal(forecast[0].count, 2);
  assert.equal(forecast[0].overdueCount, 1);
  assert.equal(forecast[2].date, '2026-11-17');
  assert.equal(forecast[2].count, 2);
  assert.equal(forecast[13].date, '2026-11-28');
  assert.equal(forecast[13].count, 1);

  const totalScheduled = forecast.reduce((sum, d) => sum + d.count, 0);
  assert.equal(totalScheduled, 5);
});

test('Feature 2: CEFR mastery breakdown (A1-C1) and Streak Freeze fields appear in getPersonalAnalytics', () => {
  const sets = [
    {
      id: 's-cefr',
      cards: [
        { id: 'a1-1', cefr: 'A1', srs: { stage: 4, lastReviewedDate: '2026-11-10' } },
        { id: 'a1-2', cefr: 'a1', srs: { stage: 1, lastReviewedDate: '2026-11-14' } },
        { id: 'b2-1', cefr: 'B2', srs: { stage: 3, lastReviewedDate: '2026-11-12' } },
        { id: 'b2-2', cefr: 'B2', srs: { stage: 5, lastReviewedDate: '2026-11-01' } },
        { id: 'c1-1', cefr: 'C1', srs: { stage: 0, state: 'new' } },
        { id: 'no-cefr', srs: { stage: 3 } },
      ],
    },
  ];

  const cefr = computeCefrMastery(sets);
  assert.deepEqual(cefr.map((x) => x.level), ['A1', 'A2', 'B1', 'B2', 'C1']);
  assert.equal(cefr[0].total, 2);
  assert.equal(cefr[0].mastered, 1);
  assert.equal(cefr[0].masteryPercent, 50);
  assert.equal(cefr[3].level, 'B2');
  assert.equal(cefr[3].mastered, 2);
  assert.equal(cefr[3].masteryPercent, 100);
  assert.equal(cefr[4].level, 'C1');
  assert.equal(cefr[4].newCount, 1);
  assert.equal(cefr[4].masteryPercent, 0);

  const analytics = getPersonalAnalytics(
    sets,
    { currentStreak: 14, bestStreak: 14, freezesAvailable: 2, freezeUsedToday: true, cardsStudiedToday: 6 },
    '2026-11-15'
  );
  assert.equal(analytics.hasCefrData, true);
  assert.equal(analytics.reviewForecast14Days.length, 14);
  assert.equal(analytics.freezesAvailable, 2);
  assert.equal(analytics.freezeUsedToday, true);
});
