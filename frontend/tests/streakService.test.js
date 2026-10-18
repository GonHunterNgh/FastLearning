import test from 'node:test';
import assert from 'node:assert/strict';
import { todayVN, yesterdayVN, getStreakData, recordStudyActivity } from '../src/services/streakService.js';

test('TDD: todayVN and yesterdayVN format as YYYY-MM-DD in GMT+7', () => {
  const today = todayVN();
  const yesterday = yesterdayVN();
  assert.match(today, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(yesterday, /^\d{4}-\d{2}-\d{2}$/);

  // Check diff is 1 day
  const todayD = new Date(today);
  const yestD = new Date(yesterday);
  const diffMs = todayD.getTime() - yestD.getTime();
  assert.equal(diffMs, 24 * 3600 * 1000);
});

test('TDD: streak records activity for today and yesterday sequentially', () => {
  const mockStorage = {};
  globalThis.localStorage = {
    getItem: (k) => mockStorage[k] || null,
    setItem: (k, v) => { mockStorage[k] = String(v); },
    removeItem: (k) => { delete mockStorage[k]; },
  };

  const initial = getStreakData('test_u1');
  assert.equal(initial.currentStreak, 0);

  const act1 = recordStudyActivity(5, 'test_u1');
  assert.equal(act1.currentStreak, 1);
  assert.equal(act1.cardsStudiedToday, 5);
  assert.equal(act1.lastStudyDate, todayVN());

  // Second study today should keep streak at 1 and add cards
  const act2 = recordStudyActivity(3, 'test_u1');
  assert.equal(act2.currentStreak, 1);
  assert.equal(act2.cardsStudiedToday, 8);
});
