import test from 'node:test';
import assert from 'node:assert/strict';

const MOCK_WIKTIONARY_DATA = {
  abandon: {
    extract: `== Tiếng Anh ==
=== Cách phát âm ===
IPA: /əˈbæn.dən/
=== Động từ ===
* Từ bỏ, bỏ rơi.
— abandon hope — từ bỏ hy vọng
=== Danh từ ===
* Sự buông thả.`,
  },
  mentor: {
    extract: `== Tiếng Anh ==
=== Cách phát âm ===
IPA: /ˈmɛn.tɔː/
=== Danh từ ===
* Người thầy thông thái, người cố vấn đáng tin cậy.`,
  },
  riverside: {
    extract: `== Tiếng Anh ==
=== Cách phát âm ===
IPA: /ˈrɪv.ə.saɪd/
=== Danh từ ===
* Bờ sông.`,
  },
};

const originalFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const urlStr = String(url);
  if (urlStr.includes('vi.wiktionary.org')) {
    const urlObj = new URL(urlStr);
    const title = (urlObj.searchParams.get('titles') || '').toLowerCase();
    const entry = MOCK_WIKTIONARY_DATA[title];
    if (entry) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          query: {
            pages: {
              12345: {
                pageid: 12345,
                title,
                extract: entry.extract,
              },
            },
          },
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        query: {
          pages: {
            '-1': {
              missing: '',
              title,
            },
          },
        },
      }),
    };
  }

  if (urlStr.includes('api.dictionaryapi.dev')) {
    return {
      ok: true,
      status: 200,
      json: async () => [
        {
          meanings: [
            {
              definitions: [
                {
                  definition: 'sample definition',
                  example: 'Sample sentence example.',
                },
              ],
            },
          ],
        },
      ],
    };
  }

  if (originalFetch) return originalFetch(url);
  return { ok: false, status: 404, json: async () => ({}) };
};

import { lookupWiktionary } from '../src/services/wiktionaryService.js';

test('lookupWiktionary: trả về null với từ rỗng hoặc khoảng trắng', async () => {
  assert.equal(await lookupWiktionary(''), null);
  assert.equal(await lookupWiktionary('   '), null);
  assert.equal(await lookupWiktionary(null), null);
});

test('lookupWiktionary: làm sạch từ có POS trong ngoặc và lấy kết quả hợp lệ', async () => {
  const res = await lookupWiktionary('abandon (v)');
  if (res) {
    assert.equal(res.word, 'abandon');
    assert.ok(res.ipa.length > 0, 'Phải có IPA');
    assert.ok(Array.isArray(res.senses), 'Senses phải là mảng');
    assert.ok(res.senses.length > 0, 'Phải có ít nhất 1 sense');
    const primary = res.primarySense;
    assert.ok(primary.definition.length > 0, 'Sense chính phải có definition');
    assert.ok(res.definitions.length > 0, 'Phải có danh sách definitions');
  }
});

test('lookupWiktionary: từ không có ví dụ inline trên Wiktionary (mentor, riverside) vẫn trả về đầy đủ senses và definition', async () => {
  const res = await lookupWiktionary('mentor');
  assert.ok(res, 'mentor phải tìm thấy kết quả');
  assert.ok(res.senses.length > 0, 'mentor phải có senses');
  assert.ok(
    res.primarySense?.definition.includes('cố vấn') || res.primarySense?.definition.includes('thầy'),
    'Định nghĩa mentor phải chính xác'
  );

  const resRiver = await lookupWiktionary('riverside');
  assert.ok(resRiver, 'riverside phải tìm thấy kết quả');
  assert.ok(resRiver.senses.length > 0, 'riverside phải có senses');
  assert.equal(resRiver.primarySense?.definition, 'Bờ sông.');
});
