import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveCardMeanings, getPrimaryCardMeaning } from '../src/services/cardMeaningResolver.js';
import { generateQuiz, explainWrongAnswer } from '../src/services/quizEngine.js';

test('resolveCardMeanings separates shortMeaningVi, detailVi, and detailEn cleanly', () => {
  const card = {
    id: 'lib:client__n',
    term: 'client (n)',
    shortMeaningVi: 'khách hàng',
    meaningVi: 'Một người trả tiền cho các dịch vụ chuyên nghiệp.',
    definition: 'Một người trả tiền cho các dịch vụ chuyên nghiệp.',
    meaningEn: 'someone who pays for professional services',
  };
  const resolved = resolveCardMeanings(card);
  assert.equal(resolved.mainMeaning, 'khách hàng');
  assert.equal(resolved.showDetailVi, true);
  assert.equal(resolved.detailVi, 'Một người trả tiền cho các dịch vụ chuyên nghiệp.');
  assert.equal(resolved.showDetailEn, true);
  assert.equal(resolved.detailEn, 'someone who pays for professional services');
});

test('resolveCardMeanings hides detailVi when shortMeaningVi is missing (legacy user card)', () => {
  const legacyCard = {
    id: 'c-1',
    term: 'client',
    definition: 'khách hàng',
  };
  const resolved = resolveCardMeanings(legacyCard);
  assert.equal(resolved.mainMeaning, 'khách hàng');
  assert.equal(resolved.showDetailVi, false);
  assert.equal(resolved.detailVi, '');
  assert.equal(resolved.showDetailEn, false);
});

test('resolveCardMeanings hides detailVi when normalized detailVi equals shortMeaningVi', () => {
  const card = {
    id: 'lib:cat__n',
    term: 'cat',
    shortMeaningVi: 'Con mèo',
    meaningVi: 'con mèo.',
    meaningEn: 'a small furry mammal',
  };
  const resolved = resolveCardMeanings(card);
  assert.equal(resolved.mainMeaning, 'Con mèo');
  assert.equal(resolved.showDetailVi, false);
  assert.equal(resolved.detailVi, '');
  assert.equal(resolved.showDetailEn, true);
});

test('QuizMode (quizEngine) uses the same resolved mainMeaning as Flashcard/Spelling', () => {
  const cards = [
    {
      id: '1',
      term: 'client (n)',
      shortMeaningVi: 'khách hàng',
      definition: 'một người trả tiền cho các dịch vụ chuyên nghiệp',
      example: 'She met a new client.',
    },
    {
      id: '2',
      term: 'positive (adj)',
      shortMeaningVi: 'tích cực',
      definition: 'tốt hoặc có ích; mang lại tác dụng tốt',
      example: 'Stay positive every day.',
    },
    {
      id: '3',
      term: 'afraid (adj)',
      shortMeaningVi: 'sợ hãi',
      definition: 'cảm thấy sợ hoặc lo lắng',
      example: 'She is afraid of spiders.',
    },
    {
      id: '4',
      term: 'abandon (v)',
      shortMeaningVi: 'từ bỏ',
      definition: 'để lại ai đó mà không có ý định quay lại',
      example: 'Never abandon hope.',
    },
  ];
  const mcQuestions = generateQuiz(cards, { count: 4, includeTypes: ['multiple_choice'] });
  assert.equal(mcQuestions.length, 4);
  for (const q of mcQuestions) {
    assert.equal(q.correctAnswer, getPrimaryCardMeaning(q.card));
    assert.ok(q.options.some((o) => o.isCorrect && o.text === getPrimaryCardMeaning(q.card)));
  }

  const q0 = mcQuestions[0];
  const wrongOpt = q0.options.find((o) => !o.isCorrect);
  const explanation = explainWrongAnswer(q0, wrongOpt.text, cards);
  assert.ok(explanation.reason.includes(getPrimaryCardMeaning(q0.card)));
});


test('Finding #1: English-only sentence definition is preserved verbatim instead of falling back to headword', () => {
  const enCard = {
    id: 'en-1',
    term: 'cat',
    definition: 'A small domesticated animal.',
  };
  const resolved = resolveCardMeanings(enCard);
  assert.equal(resolved.mainMeaning, 'A small domesticated animal.');
  assert.equal(getPrimaryCardMeaning(enCard), 'A small domesticated animal.');

  const mc = generateQuiz(
    [
      enCard,
      { id: 'en-2', term: 'dog', definition: 'A loyal domesticated canine.' },
      { id: 'en-3', term: 'bird', definition: 'A feathered animal with wings.' },
      { id: 'en-4', term: 'fish', definition: 'An aquatic animal with gills.' },
    ],
    { count: 4, includeTypes: ['multiple_choice'] }
  );
  const catQ = mc.find((q) => q.card.id === 'en-1');
  assert.ok(catQ);
  assert.equal(catQ.correctAnswer, 'A small domesticated animal.');
  assert.notEqual(catQ.correctAnswer, 'cat');
});

test('Finding #2: Editing definition on a forked personal card overrides stale shortMeaningVi and meaningVi', () => {
  // Case A: forked card had shortMeaningVi + meaningVi, user edited definition to 'bờ sông'
  const forkedEditedWithShort = {
    id: 'c-fork-0-bank__n',
    term: 'bank (n)',
    definition: 'bờ sông',
    shortMeaningVi: 'ngân hàng',
    meaningVi: 'tổ chức tài chính nhận tiền gửi',
    meaningEn: 'a financial institution',
  };
  assert.equal(resolveCardMeanings(forkedEditedWithShort).mainMeaning, 'bờ sông');
  assert.equal(resolveCardMeanings(forkedEditedWithShort).showDetailVi, false);

  // Case B: forked card had empty shortMeaningVi + stale meaningVi, user edited definition to 'bờ sông'
  const forkedEditedNoShort = {
    id: 'c-fork-1-bank__n',
    term: 'bank (n)',
    definition: 'bờ sông',
    shortMeaningVi: '',
    meaningVi: 'ngân hàng',
  };
  assert.equal(resolveCardMeanings(forkedEditedNoShort).mainMeaning, 'bờ sông');

  const mc = generateQuiz(
    [
      forkedEditedWithShort,
      { id: '2', term: 'river', definition: 'dòng sông' },
      { id: '3', term: 'lake', definition: 'cái hồ' },
      { id: '4', term: 'ocean', definition: 'đại dương' },
    ],
    { count: 4, includeTypes: ['multiple_choice'] }
  );
  const bankQ = mc.find((q) => q.card.id === 'c-fork-0-bank__n');
  assert.ok(bankQ);
  assert.equal(bankQ.correctAnswer, 'bờ sông');
});
