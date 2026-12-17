import test from 'node:test';
import assert from 'node:assert/strict';
import {
  todayVN,
  yesterdayVN,
  getStreakData,
  getStreakInfo,
  recordStudyActivity,
  hydrateStreakFromServer,
} from '../src/services/streakService.js';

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

test('Feature 2: Streak Freeze auto-earns 1 per 7-day streak (cap 2), saves 1 missed day, and resets on 2 missed days', () => {
  const mockStorage = {};
  globalThis.localStorage = {
    getItem: (k) => mockStorage[k] || null,
    setItem: (k, v) => { mockStorage[k] = String(v); },
    removeItem: (k) => { delete mockStorage[k]; },
  };

  // Study 7 consecutive days: 2026-10-01 .. 2026-10-07
  for (let day = 1; day <= 7; day++) {
    const dateStr = `2026-10-${String(day).padStart(2, '0')}`;
    recordStudyActivity(5, 'u_freeze', dateStr);
  }
  const day7Info = getStreakInfo('u_freeze', '2026-10-07');
  assert.equal(day7Info.currentStreak, 7);
  assert.equal(day7Info.longestStreak, 7);
  assert.equal(day7Info.freezesAvailable, 1, 'Day 7 earns 1 Streak Freeze');
  assert.equal(day7Info.freezeUsedToday, false);
  assert.equal(day7Info.dailyCount, 5);
  assert.equal(day7Info.dailyGoal, 20);
  assert.equal(day7Info.goalProgress, 25);
  assert.equal(day7Info.isDoneToday, false);

  // Studying again on Day 7 must NOT double-earn a freeze
  recordStudyActivity(15, 'u_freeze', '2026-10-07');
  const day7After = getStreakInfo('u_freeze', '2026-10-07');
  assert.equal(day7After.freezesAvailable, 1);
  assert.equal(day7After.dailyCount, 20);
  assert.equal(day7After.goalProgress, 100);
  assert.equal(day7After.isDoneToday, true);

  // Study days 8..21 -> Day 14 earns 2nd freeze, Day 21 caps at 2
  for (let day = 8; day <= 21; day++) {
    const dateStr = `2026-10-${String(day).padStart(2, '0')}`;
    recordStudyActivity(5, 'u_freeze', dateStr);
  }
  assert.equal(getStreakInfo('u_freeze', '2026-10-21').freezesAvailable, 2, 'Freezes cap at 2');

  // Miss 1 day (skip 2026-10-22), return on 2026-10-23 -> freeze auto-saves streak!
  const beforeStudyOn23 = getStreakInfo('u_freeze', '2026-10-23');
  assert.equal(beforeStudyOn23.currentStreak, 21, 'Streak preserved before studying on return day');
  assert.equal(beforeStudyOn23.freezesAvailable, 1, '1 freeze reserved for missed day');
  assert.equal(beforeStudyOn23.freezeUsedToday, true);

  const on23 = recordStudyActivity(4, 'u_freeze', '2026-10-23');
  assert.equal(on23.currentStreak, 22, 'Streak continues to 22 instead of resetting');
  assert.equal(on23.freezesAvailable, 1);
  assert.equal(on23.freezeUsedToday, true);

  // Next day (2026-10-24), freezeUsedToday clears
  assert.equal(getStreakInfo('u_freeze', '2026-10-24').freezeUsedToday, false);

  // Miss 2 full days (skip 24 & 25), check on 2026-10-26 -> streak resets to 0
  const missedTwo = getStreakInfo('u_freeze', '2026-10-26');
  assert.equal(missedTwo.currentStreak, 0, 'Missing 2+ days resets streak');
  assert.equal(missedTwo.longestStreak, 22, 'Longest streak preserved');
});

test('Feature 2: hydrateStreakFromServer merges cross-device streak conservatively', () => {
  const mockStorage = {};
  globalThis.localStorage = {
    getItem: (k) => mockStorage[k] || null,
    setItem: (k, v) => { mockStorage[k] = String(v); },
    removeItem: (k) => { delete mockStorage[k]; },
  };

  recordStudyActivity(12, 'u_sync', '2026-10-10');
  const hydrated = hydrateStreakFromServer(
    {
      current_streak: 9,
      longest_streak: 15,
      freezes_available: 1,
      cards_studied_today: 8,
      daily_goal: 25,
      last_study_date: '2026-10-10',
    },
    'u_sync',
    '2026-10-10'
  );
  assert.equal(hydrated.currentStreak, 9);
  assert.equal(hydrated.longestStreak, 15);
  assert.equal(hydrated.freezesAvailable, 1);
  assert.equal(hydrated.dailyCount, 12, 'Preserves higher local daily count');
  assert.equal(hydrated.dailyGoal, 25);
  assert.equal(hydrated.goalProgress, 48);
});

test('Integration Wire 2: hydrateStreakFromServer derives dailyCount & lastStudyDate from /api/sync/stats/overview heatmap', () => {
  const mockStorage = {};
  globalThis.localStorage = {
    getItem: (k) => mockStorage[k] || null,
    setItem: (k, v) => { mockStorage[k] = String(v); },
    removeItem: (k) => { delete mockStorage[k]; },
  };

  // Fresh device receives exact GET /api/sync/stats/overview?days=90 payload (studied yesterday, 0 today)
  const fromYesterday = hydrateStreakFromServer(
    {
      days: 90,
      heatmap: [
        { date: '2026-12-16', count: 10 },
        { date: '2026-12-17', count: 12 },
        { date: '2026-12-18', count: 0 },
      ],
      currentStreak: 7,
      longestStreak: 14,
      totalStudied: 120,
      totalMastered: 40,
      dueCount: 8,
    },
    'u_fresh_device',
    '2026-12-18'
  );
  assert.equal(fromYesterday.currentStreak, 7);
  assert.equal(fromYesterday.longestStreak, 14);
  assert.equal(fromYesterday.freezesAvailable, 1);
  assert.equal(fromYesterday.dailyCount, 0);

  // Studying today on fresh device must continue streak to 8 (not reset to 1)
  const afterStudy = recordStudyActivity(3, 'u_fresh_device', '2026-12-18');
  assert.equal(afterStudy.currentStreak, 8);
  assert.equal(afterStudy.cardsStudiedToday, 3);

  // Another fresh device where user already studied 14 cards today
  const fromToday = hydrateStreakFromServer(
    {
      days: 90,
      heatmap: [
        { date: '2026-12-17', count: 9 },
        { date: '2026-12-18', count: 14 },
      ],
      currentStreak: 6,
      longestStreak: 10,
      totalStudied: 80,
      totalMastered: 20,
      dueCount: 4,
    },
    'u_today_device',
    '2026-12-18'
  );
  assert.equal(fromToday.currentStreak, 6);
  assert.equal(fromToday.dailyCount, 14);
  assert.equal(fromToday.goalProgress, 70);
});
