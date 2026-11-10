import test from 'node:test';
import assert from 'node:assert/strict';
import { getSetsWithDueSummary } from '../src/services/srsEngine.js';

test('G21: Thẻ mới hoàn toàn với dueDate cũ không bao giờ bị tính oldestOverdueDays > 0', () => {
  const today = '2026-11-10';
  const sets = [
    {
      id: 'set-new-imported',
      title: 'Học phần mới nhập 29 ngày trước',
      cards: [
        {
          id: 'card-1',
          term: 'abandon',
          srs: { stage: 0, dueDate: '2026-10-12', lastReviewedDate: null, state: 'new' },
        },
        {
          id: 'card-2',
          term: 'ability',
          srs: { stage: 0, dueDate: '2026-10-12', lastReviewedDate: null, state: 'new' },
        },
      ],
    },
  ];

  const result = getSetsWithDueSummary(sets, today);
  assert.equal(result.dueSets.length, 1);
  const dueSet = result.dueSets[0];
  assert.equal(dueSet.newCount, 2, 'Cả 2 thẻ là thẻ mới');
  assert.equal(dueSet.reviewDueCount, 0, 'Không có thẻ nào cần ôn');
  assert.equal(dueSet.oldestOverdueDays, 0, 'Thẻ mới tuyệt đối không bị tính quá hạn 29 ngày');
  assert.equal(dueSet.urgencyScore, 2, 'Urgency score chỉ bằng số lượng thẻ, không bị thổi phồng');
});

test('G22: Bộ từ có thẻ đã học quá hạn được tính đúng oldestOverdueDays', () => {
  const today = '2026-11-10';
  const sets = [
    {
      id: 'set-reviewed',
      title: 'Học phần đã học cần ôn lại',
      cards: [
        {
          id: 'card-reviewed-late',
          term: 'cat',
          srs: { stage: 2, dueDate: '2026-11-07', lastReviewedDate: '2026-11-04', state: 'learning' },
        },
        {
          id: 'card-new',
          term: 'dog',
          srs: { stage: 0, dueDate: '2026-10-01', lastReviewedDate: null, state: 'new' },
        },
      ],
    },
  ];

  const result = getSetsWithDueSummary(sets, today);
  assert.equal(result.dueSets.length, 1);
  const dueSet = result.dueSets[0];
  assert.equal(dueSet.newCount, 1);
  assert.equal(dueSet.reviewDueCount, 1);
  assert.equal(dueSet.oldestOverdueDays, 3, 'Chỉ tính trễ 3 ngày theo thẻ đã học (07/11 -> 10/11)');
  assert.equal(dueSet.urgencyScore, 3 * 100 + 2, 'Urgency score = 302');
});

test('G23: Bộ từ rỗng trả về kết quả an toàn', () => {
  const result = getSetsWithDueSummary([], '2026-11-10');
  assert.deepEqual(result, { dueSets: [], totalDueCards: 0, topDueSet: null });
});
