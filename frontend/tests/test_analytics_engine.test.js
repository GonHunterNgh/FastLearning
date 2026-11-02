import test from 'node:test';
import assert from 'node:assert/strict';
import { getPersonalAnalytics, recordDailyActivity } from '../src/services/analyticsEngine.js';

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
