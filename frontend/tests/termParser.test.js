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

test('TDD: term 2 từ KHÔNG có POS không bị split oan (New York, Good Morning phải là trọn vẹn)', () => {
  const r1 = parseCardTerm('New York');
  assert.equal(r1.cleanWord, 'New York');
  assert.equal(r1.exampleText, '');

  const r2 = parseCardTerm('Good Morning');
  assert.equal(r2.cleanWord, 'Good Morning');
  assert.equal(r2.exampleText, '');

  const r3 = parseCardTerm('United States of America');
  assert.equal(r3.cleanWord, 'United States of America');
  assert.equal(r3.exampleText, '');
});

test('TDD: term nhiều dòng hoặc HTML break phân tách đúng từ và ví dụ', () => {
  const r1 = parseCardTerm('state-of-the-art (adj)\nThis is a state-of-the-art machine.');
  assert.equal(r1.cleanWord, 'state-of-the-art');
  assert.ok(r1.exampleText.includes('state-of-the-art machine'));

  const r2 = parseCardTerm('at present\nAt present, we don\'t have any available rooms.');
  assert.equal(r2.cleanWord, 'at present');
  assert.equal(r2.exampleText, "At present, we don't have any available rooms.");

  const r3 = parseCardTerm('at present<br>At present, we don\'t have any available rooms.');
  assert.equal(r3.cleanWord, 'at present');
  assert.equal(r3.exampleText, "At present, we don't have any available rooms.");
});

test('TDD: cụm từ 2 từ kèm câu ví dụ viết liền không POS (Bug Image 1 & Image 2)', () => {
  // Image 1: at all He didn't help me at all.
  const r1 = parseCardTerm("at all He didn't help me at all.");
  assert.equal(r1.cleanWord, 'at all');
  assert.equal(r1.exampleText, "He didn't help me at all.");

  // Image 2: at present At present, we don't have any available rooms.
  const r2 = parseCardTerm("at present At present, we don't have any available rooms.");
  assert.equal(r2.cleanWord, 'at present');
  assert.equal(r2.exampleText, "At present, we don't have any available rooms.");
});

