import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCardTerm, cleanTextForTTS, cleanExampleForTTS, resolvePos, sanitizeDisplayIpa } from '../src/services/termParser.js';
import { getCardHeadword, getCardExampleSentence } from '../src/services/audioPlayerEngine.js';

test('TDD: cleanExampleForTTS preserves multi-line example sentences without dropping line 2', () => {
  const multiLine = 'The first line of example.\nThe second line of example.';
  const cleaned = cleanExampleForTTS(multiLine);
  assert.equal(cleaned, 'The first line of example. The second line of example.');
});

test('TDD: audioPlayerEngine separates headword and inline example correctly', () => {
  const card = { term: 'conversion (n) The conversion of sunlight into electricity.', definition: 'sự chuyển đổi' };
  assert.equal(getCardHeadword(card), 'conversion');
  assert.equal(getCardExampleSentence(card), 'The conversion of sunlight into electricity.');
});

test('TDD: audioPlayerEngine preserves multi-line card.example in getCardExampleSentence', () => {
  const card = { term: 'abandon', example: 'Line 1 of sentence.\nLine 2 of sentence.' };
  assert.equal(getCardExampleSentence(card), 'Line 1 of sentence. Line 2 of sentence.');
});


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

test('TDD: resolvePos chuẩn hóa các định dạng card.pos', () => {
  assert.deepEqual(resolvePos('n'), { tag: 'n', label: 'danh từ', full: 'noun' });
  assert.deepEqual(resolvePos('v'), { tag: 'v', label: 'động từ', full: 'verb' });
  assert.deepEqual(resolvePos('(adj)'), { tag: 'adj', label: 'tính từ', full: 'adjective' });
  assert.deepEqual(resolvePos('danh từ'), { tag: 'n', label: 'danh từ', full: 'noun' });
  assert.equal(resolvePos(''), null);
  assert.equal(resolvePos(null), null);
  assert.equal(resolvePos(undefined), null);
});

test('TDD: sanitizeDisplayIpa cắt bỏ IPA câu ví dụ bị leak', () => {
  // Case 1: 1 từ đơn với IPA nguyên cả câu ví dụ
  const bloatedIpa = "/'bæləns aɪ tʃɛkt maɪ bæŋk 'bæləns 'ɔn,laɪn/";
  const cleaned = sanitizeDisplayIpa(bloatedIpa, 'balance');
  assert.equal(cleaned, "/'bæləns/");

  // Case 2: Cụm từ nhiều từ hợp lệ không bị cắt oan
  const phraseIpa = '/teɪk ɔf/';
  assert.equal(sanitizeDisplayIpa(phraseIpa, 'take off'), '/teɪk ɔf/');

  // Case 3: Rỗng hoặc không có rawIpa
  assert.equal(sanitizeDisplayIpa('', 'test'), '');
  assert.equal(sanitizeDisplayIpa(null, 'test'), '');
});

test('TDD: parseCardTerm bóc tách ví dụ trong dấu ngoặc kép', () => {
  const r = parseCardTerm('balance (n) "I checked my bank balance online."');
  assert.equal(r.cleanWord, 'balance');
  assert.equal(r.pos?.tag, 'n');
  assert.equal(r.exampleText, 'I checked my bank balance online.');
});

test('TDD: parseCardTerm extracts bracketed inlineIpa and cleans cleanWord', () => {
  const r1 = parseCardTerm('phenomenon [fəˈnɑməˌnɑn] (n)');
  assert.equal(r1.cleanWord, 'phenomenon');
  assert.equal(r1.pos?.tag, 'n');
  assert.equal(r1.inlineIpa, '/fəˈnɑməˌnɑn/');

  const r2 = parseCardTerm('aquatic (adj) [/əkˈwɑtɪk/]');
  assert.equal(r2.cleanWord, 'aquatic');
  assert.equal(r2.pos?.tag, 'adj');
  assert.equal(r2.inlineIpa, '/əkˈwɑtɪk/');

  const r3 = parseCardTerm('amphibious [æmˈfɪbiəs]\nLiving on land and water.');
  assert.equal(r3.cleanWord, 'amphibious');
  assert.equal(r3.inlineIpa, '/æmˈfɪbiəs/');
  assert.equal(r3.exampleText, 'Living on land and water.');
});

test('cleanTextForTTS must strip unclosed parentheses, delimiter POS, and study symbols', () => {
  assert.equal(cleanTextForTTS('abandon (v'), 'abandon');
  assert.equal(cleanTextForTTS('adapt (v.'), 'adapt');
  assert.equal(cleanTextForTTS('flexible [adj'), 'flexible');
  assert.equal(cleanTextForTTS('abandon - v'), 'abandon');
  assert.equal(cleanTextForTTS('development, n.'), 'development');
  assert.equal(cleanTextForTTS('adapt: v'), 'adapt');
  assert.equal(cleanTextForTTS('look forward to ~ing'), 'look forward to ing');
});

