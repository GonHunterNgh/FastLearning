import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateQuiz,
  checkAnswer,
  evaluateQuizResults,
  explainWrongAnswer,
  getAvailableQuizTypes,
  parseWordFamilyEntry,
} from '../src/services/quizEngine.js';

const mockCards = [
  {
    id: 'c1',
    term: 'abandon (v)\nThey abandoned the burning ship.',
    definition: 'từ bỏ, ruồng bỏ',
    example: 'They abandoned the burning ship.',
  },
  {
    id: 'c2',
    term: 'collaborate (v)\nWe collaborated with international partners.',
    definition: 'hợp tác, cộng tác',
    example: 'We collaborated with international partners.',
  },
  {
    id: 'c3',
    term: 'diligent (adj)\nHe is a diligent worker.',
    definition: 'chăm chỉ, cần cù',
    example: 'He is a diligent worker.',
  },
  {
    id: 'c4',
    term: 'evaluate (v)\nWe need to evaluate the results carefully.',
    definition: 'đánh giá, định giá',
    example: 'We need to evaluate the results carefully.',
  },
  {
    id: 'c5',
    term: 'feasible (adj)\nIt is not feasible to complete it today.',
    definition: 'khả thi, có thể thực hiện được',
    example: 'It is not feasible to complete it today.',
  },
];

test('TDD: generateQuiz returns empty array for empty cards or invalid input', () => {
  assert.deepEqual(generateQuiz([]), []);
  assert.deepEqual(generateQuiz(null), []);
  assert.deepEqual(generateQuiz([{ foo: 'bar' }]), []);
});

test('TDD: generateQuiz produces specified number of questions', () => {
  const quiz = generateQuiz(mockCards, { count: 8 });
  assert.equal(quiz.length, 8);
});

test('TDD: generateQuiz multiple_choice produces 4 distinct options with 1 correct option', () => {
  const quiz = generateQuiz(mockCards, { count: 5, includeTypes: ['multiple_choice'] });
  assert.equal(quiz.length, 5);

  for (const q of quiz) {
    assert.equal(q.type, 'multiple_choice');
    assert.equal(q.options.length, 4);

    // Kiểm tra 4 đáp án phân biệt (distinct)
    const texts = q.options.map((o) => o.text);
    const uniqueTexts = new Set(texts);
    assert.equal(uniqueTexts.size, 4, 'Options must be 4 distinct choices');

    // Đúng 1 đáp án được đánh dấu isCorrect = true
    const correctOptions = q.options.filter((o) => o.isCorrect);
    assert.equal(correctOptions.length, 1);
    assert.equal(correctOptions[0].text, q.correctAnswer);
  }
});

test('TDD: generateQuiz fallback distractor safely when cards count < 4', () => {
  const tinyCards = [
    { id: 't1', term: 'explore (v)', definition: 'khám phá' },
    { id: 't2', term: 'innovate (v)', definition: 'đổi mới sáng tạo' },
  ];

  const quiz = generateQuiz(tinyCards, { count: 4, includeTypes: ['multiple_choice', 'fill_blank'] });
  assert.equal(quiz.length, 4);

  for (const q of quiz) {
    assert.equal(q.options.length, 4);
    const texts = q.options.map((o) => o.text);
    const uniqueTexts = new Set(texts);
    assert.equal(uniqueTexts.size, 4, 'Must have 4 distinct options even with small deck');

    const correctOptions = q.options.filter((o) => o.isCorrect);
    assert.equal(correctOptions.length, 1);
  }
});

test('TDD: generateQuiz true_false handles 50/50 swap logic', () => {
  const quiz = generateQuiz(mockCards, { count: 20, includeTypes: ['true_false'] });
  assert.equal(quiz.length, 20);

  let trueCount = 0;
  let falseCount = 0;

  for (const q of quiz) {
    assert.equal(q.type, 'true_false');
    assert.ok(q.options.length === 2);
    if (q.isStatementTrue) {
      trueCount++;
      assert.equal(q.correctAnswer, 'Đúng');
    } else {
      falseCount++;
      assert.equal(q.correctAnswer, 'Sai');
    }
  }

  // Cả hai loại đều phải xuất hiện với 20 mẫu
  assert.ok(trueCount > 0, 'True questions should exist');
  assert.ok(falseCount > 0, 'False questions should exist');
});

test('TDD: generateQuiz fill_blank masks the target word in example sentence', () => {
  const quiz = generateQuiz(mockCards, { count: 5, includeTypes: ['fill_blank'] });
  for (const q of quiz) {
    assert.equal(q.type, 'fill_blank');
    assert.ok(q.prompt.includes('[ _____ ]'), 'Sentence must mask target word');
    assert.equal(q.options.length, 4);
    assert.ok(q.options.some((o) => o.text.toLowerCase() === q.correctAnswer.toLowerCase() && o.isCorrect));
  }
});

test('TDD: checkAnswer handles case insensitivity and whitespace for multiple_choice and fill_blank', () => {
  const mcQuestion = {
    type: 'multiple_choice',
    correctAnswer: 'từ bỏ, ruồng bỏ',
  };

  assert.equal(checkAnswer(mcQuestion, 'từ bỏ, ruồng bỏ').isCorrect, true);
  assert.equal(checkAnswer(mcQuestion, '  TỪ BỎ, RUỒNG BỎ  ').isCorrect, true);
  assert.equal(checkAnswer(mcQuestion, 'khác hoàn toàn').isCorrect, false);

  const fbQuestion = {
    type: 'fill_blank',
    correctAnswer: 'collaborate',
  };

  assert.equal(checkAnswer(fbQuestion, 'collaborate').isCorrect, true);
  assert.equal(checkAnswer(fbQuestion, 'COLLABORATE').isCorrect, true);
  assert.equal(checkAnswer(fbQuestion, '  Collaborate ').isCorrect, true);
  assert.equal(checkAnswer(fbQuestion, 'collaboration').isCorrect, false);
});

test('TDD: checkAnswer correctly parses true/false across boolean and string inputs', () => {
  const tfTrueQuestion = {
    type: 'true_false',
    correctAnswer: 'Đúng',
  };

  assert.equal(checkAnswer(tfTrueQuestion, true).isCorrect, true);
  assert.equal(checkAnswer(tfTrueQuestion, 'Đúng').isCorrect, true);
  assert.equal(checkAnswer(tfTrueQuestion, 'dung').isCorrect, true);
  assert.equal(checkAnswer(tfTrueQuestion, 'true').isCorrect, true);
  assert.equal(checkAnswer(tfTrueQuestion, false).isCorrect, false);
  assert.equal(checkAnswer(tfTrueQuestion, 'Sai').isCorrect, false);

  const tfFalseQuestion = {
    type: 'true_false',
    correctAnswer: 'Sai',
  };

  assert.equal(checkAnswer(tfFalseQuestion, false).isCorrect, true);
  assert.equal(checkAnswer(tfFalseQuestion, 'Sai').isCorrect, true);
  assert.equal(checkAnswer(tfFalseQuestion, 'sai').isCorrect, true);
  assert.equal(checkAnswer(tfFalseQuestion, 'false').isCorrect, true);
  assert.equal(checkAnswer(tfFalseQuestion, true).isCorrect, false);
  assert.equal(checkAnswer(tfFalseQuestion, 'Đúng').isCorrect, false);
});

test('TDD: generateQuiz pages without repeat when count exceeds deck size', () => {
  const tinyCards = [
    { id: 't1', term: 'explore (v)', definition: 'khám phá' },
    { id: 't2', term: 'innovate (v)', definition: 'đổi mới sáng tạo' },
  ];

  const quiz = generateQuiz(tinyCards, { count: 6, includeTypes: ['multiple_choice'] });
  assert.equal(quiz.length, 6);

  // Mỗi trang đủ deck (2 câu) phải phủ đủ 2 thẻ, không lặp trong trang
  for (let start = 0; start < 6; start += 2) {
    const pageIds = quiz.slice(start, start + 2).map((q) => q.card.id);
    assert.equal(new Set(pageIds).size, 2, `Page starting at ${start} must cover both cards without repeat`);
  }

  // Không lặp thẻ liên tiếp ở biên trang
  for (let i = 1; i < quiz.length; i++) {
    assert.notEqual(quiz[i].card.id, quiz[i - 1].card.id, `No immediate repeat at index ${i}`);
  }
});

test('TDD: evaluateQuizResults grades accurately and assigns correct ranks', () => {
  const questions = [
    { id: 'q_1', type: 'multiple_choice', correctAnswer: 'A' },
    { id: 'q_2', type: 'multiple_choice', correctAnswer: 'B' },
    { id: 'q_3', type: 'multiple_choice', correctAnswer: 'C' },
    { id: 'q_4', type: 'multiple_choice', correctAnswer: 'D' },
    { id: 'q_5', type: 'multiple_choice', correctAnswer: 'E' },
    { id: 'q_6', type: 'multiple_choice', correctAnswer: 'F' },
    { id: 'q_7', type: 'multiple_choice', correctAnswer: 'G' },
    { id: 'q_8', type: 'multiple_choice', correctAnswer: 'H' },
    { id: 'q_9', type: 'multiple_choice', correctAnswer: 'I' },
    { id: 'q_10', type: 'multiple_choice', correctAnswer: 'K' },
  ];

  // 1. 10/10 -> 100% -> Xuất sắc
  const perfectAnswers = {
    q_1: 'A', q_2: 'B', q_3: 'C', q_4: 'D', q_5: 'E',
    q_6: 'F', q_7: 'G', q_8: 'H', q_9: 'I', q_10: 'K',
  };
  const res1 = evaluateQuizResults(questions, perfectAnswers);
  assert.equal(res1.total, 10);
  assert.equal(res1.correctCount, 10);
  assert.equal(res1.incorrectCount, 0);
  assert.equal(res1.percentage, 100);
  assert.equal(res1.rank, 'Xuất sắc');

  // 2. 8/10 -> 80% -> Giỏi
  const goodAnswers = {
    q_1: 'A', q_2: 'B', q_3: 'C', q_4: 'D', q_5: 'E',
    q_6: 'F', q_7: 'G', q_8: 'H', q_9: 'WRONG', q_10: 'WRONG',
  };
  const res2 = evaluateQuizResults(questions, goodAnswers);
  assert.equal(res2.correctCount, 8);
  assert.equal(res2.percentage, 80);
  assert.equal(res2.rank, 'Giỏi');

  // 3. 6/10 -> 60% -> Đạt
  const passAnswers = {
    q_1: 'A', q_2: 'B', q_3: 'C', q_4: 'D', q_5: 'E',
    q_6: 'F', q_7: 'WRONG', q_8: 'WRONG', q_9: 'WRONG', q_10: 'WRONG',
  };
  const res3 = evaluateQuizResults(questions, passAnswers);
  assert.equal(res3.correctCount, 6);
  assert.equal(res3.percentage, 60);
  assert.equal(res3.rank, 'Đạt');

  // 4. 4/10 -> 40% -> Cần cố gắng
  const failAnswers = {
    q_1: 'A', q_2: 'B', q_3: 'C', q_4: 'D',
  };
  const res4 = evaluateQuizResults(questions, failAnswers);
  assert.equal(res4.correctCount, 4);
  assert.equal(res4.percentage, 40);
  assert.equal(res4.rank, 'Cần cố gắng');
});

test('TDD: distractor options carry cardId for meaning lookup', () => {
  const quiz = generateQuiz(mockCards, { count: 5, includeTypes: ['multiple_choice'] });
  assert.equal(quiz.length, 5);
  for (const q of quiz) {
    assert.equal(q.options.length, 4);
    for (const o of q.options) {
      if (o.isCorrect) {
        assert.equal(o.cardId, q.card.id);
      } else if (o.cardId) {
        assert.ok(mockCards.some((c) => c.id === o.cardId));
      }
    }
  }
});

test('TDD: true_false tracks displayedDefinition owner card', () => {
  const quiz = generateQuiz(mockCards, { count: 10, includeTypes: ['true_false'] });
  for (const q of quiz) {
    assert.ok('displayedCardId' in q);
    if (!q.isStatementTrue && q.displayedCardId) {
      assert.ok(mockCards.some((c) => c.id === q.displayedCardId));
    }
  }
});

test('TDD: explainWrongAnswer annotates wrong choice with owner meaning', () => {
  const quiz = generateQuiz(mockCards, { count: 5, includeTypes: ['multiple_choice'] });
  const q = quiz[0];
  const wrong = q.options.find((o) => !o.isCorrect && o.cardId);
  assert.ok(wrong, 'needs a card-backed distractor');
  const info = explainWrongAnswer(q, wrong.text, mockCards);
  assert.ok(info.userExtra.length > 0, 'wrong definition must map to its headword');

  const tfq = {
    type: 'true_false',
    card: mockCards[0],
    headword: 'abandon',
    displayedDefinition: mockCards[1].definition,
    displayedCardId: 'c2',
    isStatementTrue: false,
    correctAnswer: 'Sai',
    options: [{ text: 'Đúng' }, { text: 'Sai' }],
  };
  const tfInfo = explainWrongAnswer(tfq, 'Đúng', mockCards);
  assert.ok(tfInfo.tfNote.includes('collaborate'), 'false statement must name owner word');
});

test('Sprint 1 (A2): Quiz options must have unique id and isSelected strictly matches option id', async () => {
  const quiz = generateQuiz(mockCards, { count: 3, includeTypes: ['multiple_choice', 'fill_blank', 'true_false'] });
  for (const q of quiz) {
    const ids = q.options.map((o) => o.id);
    const uniqueIds = new Set(ids);
    assert.equal(uniqueIds.size, q.options.length, 'Every option in quiz question must have a unique id');

    // Simulate user selecting option 0
    const selected = q.options[0];
    const isSelectedChecks = q.options.map((opt) => Boolean(selected && selected.id === opt.id));
    assert.equal(isSelectedChecks.filter(Boolean).length, 1, 'Only exactly 1 option must evaluate to isSelected === true');
  }

  // Regression check QuizMode.jsx source: isSelected so theo opt.id, advancedForQuestionRef idempotent
  const fs = await import('node:fs');
  const path = await import('node:path');
  const compPath = fs.existsSync(path.resolve('src/components/QuizMode.jsx'))
    ? path.resolve('src/components/QuizMode.jsx')
    : path.resolve('frontend/src/components/QuizMode.jsx');
  const src = fs.readFileSync(compPath, 'utf-8');
  assert.ok(src.includes('selectedOption.id === opt.id'), 'QuizMode.jsx must compare selectedOption by id');
  assert.ok(src.includes('advancedForQuestionRef'), 'QuizMode.jsx must have advancedForQuestionRef for idempotency');
  assert.ok(src.includes('sticky'), 'QuizMode.jsx action button row must be sticky');
});

test('Phase 4: multiple_choice prioritizes confusables and same-POS distractors', () => {
  const posDeck = [
    {
      id: 'v1',
      term: 'affect (v)',
      pos: 'v',
      shortMeaningVi: 'ảnh hưởng đến',
      confusables: ['effect'],
    },
    { id: 'conf1', term: 'effect (n)', pos: 'n', shortMeaningVi: 'hiệu quả, tác động' },
    { id: 'v2', term: 'abolish (v)', pos: 'v', shortMeaningVi: 'bãi bỏ' },
    { id: 'v3', term: 'absorb (v)', pos: 'v', shortMeaningVi: 'hấp thụ' },
    { id: 'n1', term: 'table (n)', pos: 'n', shortMeaningVi: 'cái bàn' },
    { id: 'n2', term: 'chair (n)', pos: 'n', shortMeaningVi: 'cái ghế' },
    { id: 'adv1', term: 'quickly (adv)', pos: 'adv', shortMeaningVi: 'nhanh chóng' },
  ];
  const quiz = generateQuiz(posDeck, { count: 7, includeTypes: ['multiple_choice'] });
  const qAffect = quiz.find((q) => q.card.id === 'v1');
  assert.ok(qAffect);
  const wrongIds = new Set(qAffect.options.filter((o) => !o.isCorrect).map((o) => o.cardId));
  // Expected: confusable 'effect' + same-POS verbs 'abolish' & 'absorb', NOT random nouns/adverbs!
  assert.ok(wrongIds.has('conf1'), 'Confusable card must be prioritized as distractor');
  assert.ok(wrongIds.has('v2') && wrongIds.has('v3'), 'Same-POS verb distractors must be prioritized over random nouns');
});

test('Phase 4: fill_blank masks irregular inflected forms via highlightExample and provides hintVi', () => {
  const cards = [
    {
      id: 'irr1',
      term: 'go (v)',
      pos: 'v',
      shortMeaningVi: 'đi',
      example: 'She went to London last week.',
      example_vi: 'Cô ấy đã đi London tuần trước.',
    },
    {
      id: 'irr2',
      term: 'take (v)',
      pos: 'v',
      shortMeaningVi: 'lấy, mang',
      example: 'He took the train home.',
      example_vi: 'Anh ấy đi tàu về nhà.',
    },
    { id: 'irr3', term: 'make (v)', pos: 'v', shortMeaningVi: 'làm', example: 'They made a cake.' },
    { id: 'irr4', term: 'give (v)', pos: 'v', shortMeaningVi: 'cho', example: 'She gave him a book.' },
  ];
  const quiz = generateQuiz(cards, { count: 4, includeTypes: ['fill_blank'] });
  const expectedMatched = {
    irr1: { base: 'go', form: 'went' },
    irr2: { base: 'take', form: 'took' },
    irr3: { base: 'make', form: 'made' },
    irr4: { base: 'give', form: 'gave' },
  };
  for (const [id, spec] of Object.entries(expectedMatched)) {
    const q = quiz.find((item) => item.card.id === id);
    assert.ok(q, `Missing fill_blank question for ${id}`);
    assert.ok(q.prompt.includes('[ _____ ]'), `Expected masked sentence for ${spec.base}, got: ${q.prompt}`);
    assert.ok(!q.prompt.startsWith('Context:'), `Should mask real example '${spec.form}', not generic fallback: ${q.prompt}`);
    assert.equal(q.correctAnswer, spec.base);
    assert.equal(q.matchedForm, spec.form);
    assert.match(q.subPrompt, /dạng gốc|nguyên mẫu/i);
    assert.ok(q.options.some((o) => o.isCorrect && o.text === spec.base));
    assert.equal(checkAnswer(q, spec.base).isCorrect, true);
    assert.equal(checkAnswer(q, spec.form).isCorrect, true);
  }
  const qGo = quiz.find((q) => q.card.id === 'irr1');
  assert.equal(qGo.hintVi, 'Cô ấy đã đi London tuần trước.');
});

test('Feature 3: collocation_cloze masks target word in collocation, uses smart distractors, and explains full collocation', () => {
  const richDeck = [
    {
      id: 'r1',
      term: 'abandon (v)',
      pos: 'v',
      shortMeaningVi: 'từ bỏ',
      collocations: ['abandon hope', 'abandon a plan'],
      wordFamily: ['abandoned (adj.)', 'abandonment (n.)'],
    },
    {
      id: 'r2',
      term: 'acquire (v)',
      pos: 'v',
      shortMeaningVi: 'đạt được',
      collocations: ['acquire skills', 'acquire knowledge'],
      wordFamily: ['acquisition (n.)'],
    },
    {
      id: 'r3',
      term: 'ability (n)',
      pos: 'n',
      shortMeaningVi: 'khả năng',
      collocations: ['natural ability', 'develop an ability'],
      wordFamily: ['able (adj.)', 'unable (adj.)', 'inability (n.)'],
    },
    {
      id: 'r4',
      term: 'adapt (v)',
      pos: 'v',
      shortMeaningVi: 'thích nghi',
      collocations: ['adapt to change'],
      wordFamily: ['adaptation (n.)', 'adaptable (adj.)'],
    },
  ];

  const avail = getAvailableQuizTypes(richDeck);
  assert.equal(avail.hasCollocationCloze, true);
  assert.equal(avail.hasWordFamily, true);
  assert.equal(avail.collocationCount, 4);
  assert.equal(avail.wordFamilyCount, 4);

  const colQuiz = generateQuiz(richDeck, { count: 4, includeTypes: ['collocation_cloze'] });
  assert.equal(colQuiz.length, 4);
  for (const q of colQuiz) {
    assert.equal(q.type, 'collocation_cloze');
    assert.ok(q.prompt.includes('_____'), `Expected _____ mask in collocation prompt, got: ${q.prompt}`);
    assert.equal(q.options.length, 4);
    assert.equal(new Set(q.options.map((o) => o.text)).size, 4);
    assert.equal(q.options.filter((o) => o.isCorrect).length, 1);
    assert.equal(checkAnswer(q, q.correctAnswer).isCorrect, true);

    const wrongOpt = q.options.find((o) => !o.isCorrect);
    const info = explainWrongAnswer(q, wrongOpt.text, richDeck);
    assert.ok(info.tfNote.includes(q.collocation), 'Wrong explanation must reveal full collocation');
  }
});

test('Feature 3: word_family drills parse POS labels, select non-family distractors, and auto-join mixed quiz', () => {
  const parsed = parseWordFamilyEntry('abandonment (n.)');
  assert.equal(parsed.word, 'abandonment');
  assert.equal(parsed.posTag, 'n');
  assert.equal(parsed.posLabel, 'Danh từ (n)');

  const richDeck = [
    {
      id: 'w1',
      term: 'abandon (v)',
      pos: 'v',
      shortMeaningVi: 'từ bỏ',
      collocations: ['abandon hope'],
      wordFamily: ['abandoned (adj.)', 'abandonment (n.)'],
    },
    {
      id: 'w2',
      term: 'ability (n)',
      pos: 'n',
      shortMeaningVi: 'khả năng',
      collocations: ['natural ability'],
      wordFamily: ['able (adj.)', 'inability (n.)'],
    },
    {
      id: 'w3',
      term: 'adapt (v)',
      pos: 'v',
      shortMeaningVi: 'thích nghi',
      collocations: ['adapt quickly'],
      wordFamily: ['adaptation (n.)', 'adaptable (adj.)'],
    },
    {
      id: 'w4',
      term: 'evaluate (v)',
      pos: 'v',
      shortMeaningVi: 'đánh giá',
      collocations: ['evaluate results'],
      wordFamily: ['evaluation (n.)'],
    },
  ];

  const wfQuiz = generateQuiz(richDeck, { count: 4, includeTypes: ['word_family'] });
  assert.equal(wfQuiz.length, 4);
  for (const q of wfQuiz) {
    assert.equal(q.type, 'word_family');
    assert.equal(q.options.length, 4);
    assert.equal(new Set(q.options.map((o) => o.text.toLowerCase())).size, 4);
    assert.equal(q.options.filter((o) => o.isCorrect).length, 1);
    assert.equal(checkAnswer(q, q.correctAnswer).isCorrect, true);
    const wrongOpt = q.options.find((o) => !o.isCorrect);
    const info = explainWrongAnswer(q, wrongOpt.text, richDeck);
    assert.ok(info.tfNote.includes(q.headword));
  }

  // Default Mixed Quiz automatically includes collocation_cloze and word_family when cards support them
  const mixed = generateQuiz(richDeck, { count: 10 });
  const typesSeen = new Set(mixed.map((q) => q.type));
  assert.ok(typesSeen.has('collocation_cloze'), 'Mixed quiz must auto-include collocation_cloze');
  assert.ok(typesSeen.has('word_family'), 'Mixed quiz must auto-include word_family');
});


