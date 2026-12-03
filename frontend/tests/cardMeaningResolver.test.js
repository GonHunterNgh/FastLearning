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
