import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanTextForTTS } from '../src/services/termParser.js';
import {
  buildPrefetchWords,
  buildPrefetchWordsForCards,
} from '../src/services/prefetchWords.js';

test('term có ví dụ ở dòng 2 -> tách headword và example', () => {
  const words = buildPrefetchWords({
    term: 'adapt (v)\nThis movie was adapted from a famous novel.',
  });
  assert.deepEqual(words, ['adapt', 'This movie was adapted from a famous novel.']);
});

test('term chỉ có headword -> đúng 1 phần tử', () => {
  assert.deepEqual(buildPrefetchWords({ term: 'serendipity' }), ['serendipity']);
});

test('card có trường example riêng -> lấy cả 2', () => {
  const words = buildPrefetchWords({
    term: 'explore (v)',
    example: 'Let us explore the city.',
  });
  assert.deepEqual(words, ['explore', 'Let us explore the city.']);
});

test('example trùng lặp không bị đẩy 2 lần', () => {
  const words = buildPrefetchWords({
    term: 'cover (v)\nThe book covers many topics.',
    example: 'The book covers many topics.',
  });
  assert.equal(words.length, 2);
});

test('POS nhiều từ trong ngoặc vẫn parse được headword', () => {
  const words = buildPrefetchWords({
    term: 'touring (adj - đứng trước n)\nThe touring musicians will perform in five cities.',
  });
  assert.equal(words.length, 2);
  assert.equal(cleanTextForTTS(words[0]), 'touring');
  assert.ok(cleanTextForTTS(words[1]).startsWith('The touring musicians'));
});

test('input rỗng hoặc thiếu term -> []', () => {
  assert.deepEqual(buildPrefetchWords(null), []);
  assert.deepEqual(buildPrefetchWords({}), []);
  assert.deepEqual(buildPrefetchWords({ term: '   ' }), []);
});

test('buildPrefetchWordsForCards flatten nhiều thẻ và bỏ phần tử rỗng', () => {
  const words = buildPrefetchWordsForCards([
    { term: 'adapt (v)\nThis movie was adapted from a famous novel.' },
    { term: 'amusement (n)\nThe children watched the clown with great amusement.' },
    null,
    undefined,
  ]);
  assert.equal(words.length, 4);
  assert.ok(words.includes('adapt'));
  assert.ok(words.includes('amusement'));
  assert.deepEqual(buildPrefetchWordsForCards('not-an-array'), []);
});

test('cleanTextForTTS must strip unclosed parentheses, delimiter POS, and study symbols', () => {
  // Unclosed parentheses/brackets
  assert.equal(cleanTextForTTS('abandon (v'), 'abandon');
  assert.equal(cleanTextForTTS('adapt (v.'), 'adapt');
  assert.equal(cleanTextForTTS('flexible [adj'), 'flexible');

  // Hyphen / colon / comma POS
  assert.equal(cleanTextForTTS('abandon - v'), 'abandon');
  assert.equal(cleanTextForTTS('development, n.'), 'development');
  assert.equal(cleanTextForTTS('adapt: v'), 'adapt');

  // Study symbols
  assert.equal(cleanTextForTTS('look forward to ~ing'), 'look forward to ing');
});
