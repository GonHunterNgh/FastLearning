import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCardTerm } from '../src/services/termParser.js';

test('TDD: inline term có POS tách đúng headword + câu ví dụ', () => {
  const r1 = parseCardTerm('conversion (n) The conversion of sunlight into energy is how solar panels work.');
  assert.equal(r1.cleanWord, 'conversion');
  assert.ok(r1.exampleText.startsWith('The conversion'));

  const r2 = parseCardTerm('adapt (v) This movie was adapted from a famous novel.');
  assert.equal(r2.cleanWord, 'adapt');
  assert.equal(r2.pos.tag, 'v');
});

test('TDD: term 2 từ KHÔNG có POS không bị split oan (New York phải là trọn vẹn)', () => {
  const r = parseCardTerm('New York');
  assert.equal(r.cleanWord, 'New York');
  assert.equal(r.exampleText, '');
});

test('TDD: term nhiều dòng giữ nguyên hành vi cũ', () => {
  const r = parseCardTerm('state-of-the-art (adj)\nThis is a state-of-the-art machine.');
  assert.equal(r.cleanWord, 'state-of-the-art');
  assert.ok(r.exampleText.includes('state-of-the-art machine'));
});
