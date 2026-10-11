import test from 'node:test';
import assert from 'node:assert/strict';

// Mock localStorage in Node.js test environment if absent
if (typeof globalThis.localStorage === 'undefined') {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => store.get(key) || null,
    setItem: (key, val) => store.set(key, String(val)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
  };
}

const {
  saveSessionProgress,
  getSessionProgress,
  clearSessionProgress,
} = await import('../src/services/storage.js');

test('Session Progress: Lưu và phục hồi tiến trình phiên học đúng setId', () => {
  localStorage.clear();
  const setId = 'set-test-1';
  const remaining = ['c11', 'c12', 'c13'];
  const studied = ['c1', 'c2', 'c3', 'c4', 'c5'];

  saveSessionProgress(setId, {
    remainingCardIds: remaining,
    studiedCardIds: studied,
  });

  const restored = getSessionProgress(setId);
  assert.ok(restored, 'Phải lấy được session progress');
  assert.deepStrictEqual(restored.remainingCardIds, remaining);
  assert.deepStrictEqual(restored.studiedCardIds, studied);
});

test('Session Progress: Tiến trình ngày cũ khác hôm nay tự động bị xoá', () => {
  localStorage.clear();
  const setId = 'set-test-yesterday';

  saveSessionProgress(setId, {
    remainingCardIds: ['c5'],
    studiedCardIds: ['c1', 'c2'],
    date: '2020-01-01',
  });

  const restored = getSessionProgress(setId);
  assert.strictEqual(restored, null, 'Tiến trình ngày cũ phải trả về null');
});

test('Session Progress: clearSessionProgress xoá sạch tiến trình của set chỉ định', () => {
  localStorage.clear();
  const setA = 'set-a';
  const setB = 'set-b';

  saveSessionProgress(setA, { remainingCardIds: ['a2'], studiedCardIds: ['a1'] });
  saveSessionProgress(setB, { remainingCardIds: ['b2'], studiedCardIds: ['b1'] });

  clearSessionProgress(setA);

  assert.strictEqual(getSessionProgress(setA), null, 'setA phải bị xoá');
  assert.ok(getSessionProgress(setB), 'setB vẫn phải còn nguyên');
});

test('Session Progress: Xử lý an toàn khi setId không hợp lệ hoặc dữ liệu rỗng/null', () => {
  localStorage.clear();

  assert.strictEqual(getSessionProgress(null), null);
  assert.strictEqual(getSessionProgress(undefined), null);
  assert.strictEqual(getSessionProgress(''), null);

  // Không quăng ngoại lệ khi lưu với setId không hợp lệ
  saveSessionProgress(null, { remainingCardIds: ['c1'], studiedCardIds: [] });
  saveSessionProgress('', { remainingCardIds: ['c1'], studiedCardIds: [] });

  // Lọc sạch ID rác/null trong mảng
  saveSessionProgress('set-clean', {
    remainingCardIds: ['c1', null, undefined, '', 'c2'],
    studiedCardIds: [null, 'c0', '   '],
  });

  const res = getSessionProgress('set-clean');
  assert.ok(res);
  assert.deepStrictEqual(res.remainingCardIds, ['c1', 'c2']);
  assert.deepStrictEqual(res.studiedCardIds, ['c0']);
});
