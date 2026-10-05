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
