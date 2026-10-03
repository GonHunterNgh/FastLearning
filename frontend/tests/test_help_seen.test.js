import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  },
});

const { hasSeenHelp, markHelpSeen } = await import('../src/services/storage.js');

test('lần đầu chưa từng mở help -> false', () => {
  store.clear();
  assert.equal(hasSeenHelp(), false);
});

test('markHelpSeen() ghi localStorage và hasSeenHelp() trả true', () => {
  store.clear();
  markHelpSeen();
  assert.equal(store.get('quizfast_help_seen_v1'), 'true');
  assert.equal(hasSeenHelp(), true);
});
