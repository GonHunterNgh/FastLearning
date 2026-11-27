import { test } from 'node:test';
import assert from 'node:assert/strict';

const fetchCalls = [];

// suggestWord đọc api key từ app settings (localStorage) — test đổi key qua đây
let appSettings = {};

Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key) => (key === 'quizlet_jenny_settings_v1' ? JSON.stringify(appSettings) : null),
    setItem: () => {},
    removeItem: () => {},
  },
});

Object.defineProperty(globalThis, 'fetch', {
  configurable: true,
  writable: true,
  value: async (url, opts = {}) => {
    fetchCalls.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
    if (url === '/api/ai/suggest') {
      return {
        ok: true,
        json: async () => ({
          success: true,
          suggestion: {
            term: 'dog', pos: 'n', ipa: '/dɒɡ/', definition: 'con chó',
            definitions: ['con chó'], example: 'a dog', example_vi: 'con chó',
            examples: [{ en: 'a dog', vi: 'con chó' }], images: [],
          },
        }),
      };
    }
    return {
      ok: true,
      json: async () => ({ success: true, cards: [{ term: 'cat', ipa: '/kæt/', definition: 'mèo', example: 'a cat', example_vi: 'con mèo' }] }),
    };
  },
});

const { suggestWord } = await import('../src/services/api.js');

test('suggestWord: cùng từ (khác hoa/thường, thừa space) chỉ fetch 1 lần', async () => {
  fetchCalls.length = 0;
  const first = await suggestWord('dog');
  const second = await suggestWord('  DOG  ');
  assert.equal(fetchCalls.length, 1);
  assert.equal(first.term, 'dog');
  assert.equal(second.term, 'dog');
});

test('suggestWord: từ khác nhau vẫn fetch riêng, từ đã memo thì không fetch lại', async () => {
  await suggestWord('dog'); // đảm bảo 'dog' đã memo (test tự chứa, không phụ thuộc test chạy trước)
  fetchCalls.length = 0;
  await suggestWord('dog'); // đã memo -> 0 fetch
  await suggestWord('cat'); // mới -> 1 fetch
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].body.word, 'cat');
});

test('suggestWord: từ rỗng trả về null không fetch', async () => {
  fetchCalls.length = 0;
  assert.equal(await suggestWord('   '), null);
  assert.equal(fetchCalls.length, 0);
});

test('suggestWord: memo key gồm api key — đổi key là fetch lại', async () => {
  fetchCalls.length = 0;
  appSettings = { groqApiKey: 'key-a' };
  await suggestWord('lion'); // mới -> 1
  await suggestWord('lion'); // cùng key -> memo
  assert.equal(fetchCalls.length, 1);

  appSettings = { groqApiKey: 'key-b' }; // đổi key -> fetch mới
  await suggestWord('lion');
  assert.equal(fetchCalls.length, 2);

  fetchCalls.length = 0;
  await suggestWord('lion'); // cùng key -> memo
  assert.equal(fetchCalls.length, 0);
  appSettings = {};
});
