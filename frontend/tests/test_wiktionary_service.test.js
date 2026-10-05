import test from 'node:test';
import assert from 'node:assert/strict';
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
