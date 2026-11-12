import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getTargetSpellingWord,
  checkSpelling,
  diffSpelling,
  getHintMask,
  maskTargetWordInSentence,
  shouldRecordAttempt,
} from '../src/services/spellingEngine.js';

test('TDD: getTargetSpellingWord extracts clean headword without POS or example sentence', () => {
  // Case 1: Term with POS tag and newline example
  const term1 = 'adapt (v)\nThis movie was adapted from a famous novel.';
  assert.equal(getTargetSpellingWord(term1), 'adapt');

  // Case 2: Term with POS tag only
  const term2 = 'amusement (n)';
  assert.equal(getTargetSpellingWord(term2), 'amusement');

  // Case 3: Phrasal verb or idiom
  const term3 = 'be inclined to do something\nShe is inclined to believe his excuses.';
  assert.equal(getTargetSpellingWord(term3), 'be inclined to do something');

  // Case 4: Multiple words without POS
  const term4 = 'straight away';
  assert.equal(getTargetSpellingWord(term4), 'straight away');

  // Case 5: Clean single word
  const term5 = 'campaigning';
  assert.equal(getTargetSpellingWord(term5), 'campaigning');
});

test('TDD: getTargetSpellingWord LUÔN trùng parseCardTerm().cleanWord (khớp key prefetch)', async () => {
  const { parseCardTerm } = await import('../src/services/termParser.js');
  const cases = [
    'adapt (v) This movie was adapted from a famous novel.',
    'conversion (n) The conversion of sunlight into energy is how solar panels work.',
    'amusement (n)',
    'adapt (v)\nThis movie was adapted from a famous novel.',
    'straight away',
    'state-of-the-art (adj)\nThis is a state-of-the-art machine.',
    'New York',
  ];
  for (const term of cases) {
    assert.equal(getTargetSpellingWord(term), parseCardTerm(term).cleanWord, `Term: ${term}`);
  }
});

test('TDD: checkSpelling handles case insensitivity and trims whitespace', () => {
  assert.equal(checkSpelling('adapt', 'adapt'), true);
  assert.equal(checkSpelling('  ADAPT  ', 'adapt'), true);
  assert.equal(checkSpelling('Adapt', 'ADAPT'), true);
  assert.equal(checkSpelling('be inclined to do something', 'Be Inclined to Do Something'), true);

  // Incorrect spellings
  assert.equal(checkSpelling('adap', 'adapt'), false);
  assert.equal(checkSpelling('adappt', 'adapt'), false);
  assert.equal(checkSpelling('', 'adapt'), false);
  assert.equal(checkSpelling(null, 'adapt'), false);
});

test('TDD: diffSpelling accurately pinpoints correct, wrong, missing, and extra characters', () => {
  // 1. Perfect match
  const exact = diffSpelling('cat', 'cat');
  assert.equal(exact.length, 3);
  assert.ok(exact.every((t) => t.status === 'correct'));

  // 2. Single wrong character in middle: 'cot' vs 'cat'
  const wrongChar = diffSpelling('cot', 'cat');
  assert.equal(wrongChar[0].status, 'correct'); // 'c'
  assert.equal(wrongChar[1].status, 'wrong');   // 'o', expected 'a'
  assert.equal(wrongChar[1].char, 'o');
  assert.equal(wrongChar[1].expected, 'a');
  assert.equal(wrongChar[2].status, 'correct'); // 't'

  // 3. Missing character at end: 'ca' vs 'cat'
  const missingEnd = diffSpelling('ca', 'cat');
  assert.equal(missingEnd[0].status, 'correct');
  assert.equal(missingEnd[1].status, 'correct');
  assert.equal(missingEnd[2].status, 'missing');
  assert.equal(missingEnd[2].expected, 't');

  // 4. Extra character: 'cats' vs 'cat'
  const extraChar = diffSpelling('cats', 'cat');
  assert.equal(extraChar[0].status, 'correct');
  assert.equal(extraChar[1].status, 'correct');
  assert.equal(extraChar[2].status, 'correct');
  assert.equal(extraChar[3].status, 'extra');
  assert.equal(extraChar[3].char, 's');
});

test('TDD: getHintMask reveals prefix letters while keeping remaining masked', () => {
  // Reveal 1 letter of 'elephant'
  assert.equal(getHintMask('elephant', 1), 'e_______');

  // Reveal 3 letters of 'elephant'
  assert.equal(getHintMask('elephant', 3), 'ele_____');

  // Multi-word phrase preserves spaces
  assert.equal(getHintMask('be inclined', 3), 'be i_______');

  // Clamp hint to word length
  assert.equal(getHintMask('dog', 5), 'dog');
});

test('TDD: maskTargetWordInSentence masks root or inflected occurrence in example', () => {
  const sentence1 = 'This movie was adapted from a famous novel.';
  const masked1 = maskTargetWordInSentence(sentence1, 'adapt');
  assert.ok(masked1.includes('[ _____ ]'), 'Should replace adapted with [ _____ ]');

  const sentence2 = 'I fell asleep while watching TV.';
  const masked2 = maskTargetWordInSentence(sentence2, 'fall asleep');
  assert.ok(masked2.includes('[ _____ ]') || masked2.includes('asleep'));

  // Non-greedy guard: 'pen' must not mask 'pencil'
  const sentence3 = 'Please write with a pen, not a pencil.';
  const masked3 = maskTargetWordInSentence(sentence3, 'pen');
  assert.ok(masked3.includes('pencil'), 'Should keep pencil intact');
  assert.ok(masked3.includes('[ _____ ]'), 'Should mask pen');

  // 'car' must not mask 'careful'
  const sentence4 = 'Drive the car and be careful.';
  const masked4 = maskTargetWordInSentence(sentence4, 'car');
  assert.ok(masked4.includes('careful'), 'Should keep careful intact');
});

test('Sprint 0 (A1): shouldRecordAttempt chỉ cho phép khi evalState là answering và input không rỗng', () => {
  // Input rỗng -> KHÔNG được ghi nhận lần thử (chặn 100% bug sai ma)
  assert.equal(shouldRecordAttempt('answering', ''), false);
  assert.equal(shouldRecordAttempt('answering', '   '), false);
  assert.equal(shouldRecordAttempt('answering', null), false);
  assert.equal(shouldRecordAttempt('answering', undefined), false);

  // Trạng thái khác answering (correct / wrong) -> KHÔNG phải submit câu trả lời mới
  assert.equal(shouldRecordAttempt('correct', 'explore'), false);
  assert.equal(shouldRecordAttempt('wrong', 'explore'), false);
  assert.equal(shouldRecordAttempt('correct', ''), false);

  // Chỉ khi answering và có ký tự gõ thật -> HỢP LỆ
  assert.equal(shouldRecordAttempt('answering', 'explore'), true);
  assert.equal(shouldRecordAttempt('answering', 'e'), true);
});

test('Sprint 0 (A1): SpellingMode.jsx có đầy đủ 4 lớp phòng vệ chống sai ma', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const compPath = fs.existsSync(path.resolve('src/components/SpellingMode.jsx'))
    ? path.resolve('src/components/SpellingMode.jsx')
    : path.resolve('frontend/src/components/SpellingMode.jsx');
  const src = fs.readFileSync(compPath, 'utf-8');

  // Lớp 1: Nút Từ tiếp theo trong banner đúng + disabled submit khi không answering
  assert.ok(src.includes('Từ tiếp theo →'), 'Phải có nút Từ tiếp theo trong banner đúng');
  assert.ok(src.includes("disabled={evalState !== 'answering'}"), 'Nút submit phải bị disabled khi không ở answering');

  // Lớp 2: Idempotent advance bằng ref
  assert.ok(src.includes('advancedForRef'), 'Phải có advancedForRef để chống timer + Enter đè nhau');

  // Lớp 3: Guard rỗng trong handleSubmit
  assert.ok(src.includes('!userInput.trim()') || src.includes('shouldRecordAttempt'), 'Phải có guard chặn input rỗng');

  // Lớp 4: Phase an toàn bằng ref
  assert.ok(src.includes('evalStateRef'), 'Phải có evalStateRef để đọc state đồng bộ');
});

test('Audit U1 & U2: handleRestart reset evalStateRef, advancedForRef, advanceTimerRef và advanceKey có currentIndex', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const compPath = fs.existsSync(path.resolve('src/components/SpellingMode.jsx'))
    ? path.resolve('src/components/SpellingMode.jsx')
    : path.resolve('frontend/src/components/SpellingMode.jsx');
  const src = fs.readFileSync(compPath, 'utf-8');

  // Kiểm tra handleRestart có reset cả 2 ref và advanceTimerRef
  const restartStart = src.indexOf('const handleRestart =');
  const restartSection = src.slice(restartStart, restartStart + 600);
  assert.ok(restartSection.includes("evalStateRef.current = 'answering'"), 'handleRestart phải reset evalStateRef về answering');
  assert.ok(restartSection.includes('advancedForRef.current = null'), 'handleRestart phải reset advancedForRef về null');
  assert.ok(restartSection.includes('clearTimeout(advanceTimerRef.current)'), 'handleRestart phải clear advanceTimerRef');

  // Kiểm tra U2: advanceKey bao gồm cả currentIndex và currentId
  assert.ok(src.includes('${currentIndex}:${currentId}'), 'advancedForRef phải khóa theo ${currentIndex}:${currentId} để không kẹt thẻ trùng');
});

