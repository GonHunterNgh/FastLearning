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

test('TDD: streak progression using simulatedDate across multiple consecutive days', () => {
  const mockStorage = {};
  globalThis.localStorage = {
    getItem: (k) => mockStorage[k] || null,
    setItem: (k, v) => { mockStorage[k] = String(v); },
    removeItem: (k) => { delete mockStorage[k]; },
  };

  // Day 1
  const d1 = recordStudyActivity(10, 'u_sim', '2026-10-01');
  assert.equal(d1.currentStreak, 1);
  assert.equal(d1.lastStudyDate, '2026-10-01');

  // Day 2 (Consecutive)
  const d2 = recordStudyActivity(15, 'u_sim', '2026-10-02');
  assert.equal(d2.currentStreak, 2);
  assert.equal(d2.bestStreak, 2);

  // Day 4 (Missed Day 3 -> Streak resets to 1)
  const d4 = recordStudyActivity(5, 'u_sim', '2026-10-04');
  assert.equal(d4.currentStreak, 1);
  assert.equal(d4.bestStreak, 2, 'Best streak remains 2');
});
