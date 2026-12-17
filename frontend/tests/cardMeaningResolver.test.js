import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveCardMeanings, getPrimaryCardMeaning, getCompactCardMeaning, buildEditedCardPatch } from '../src/services/cardMeaningResolver.js';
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

test('Finding #1b: EN-only definition preserved when term has POS/IPA or definition is numbered', () => {
  const cases = [
    { id: 'en-pos', term: 'cat (n)', definition: 'A small domesticated animal.' },
    { id: 'en-ipa', term: 'cat /kæt/', definition: 'A small domesticated animal.' },
    { id: 'en-num', term: 'cat', definition: '1. A small domesticated animal.' },
  ];
  for (const card of cases) {
    const resolved = resolveCardMeanings(card);
    assert.equal(resolved.mainMeaning, card.definition);
    assert.equal(getPrimaryCardMeaning(card), card.definition);
  }
  const mc = generateQuiz(
    [
      ...cases,
      { id: 'en-dog', term: 'dog (n)', definition: 'A loyal domesticated canine.' },
    ],
    { count: 4, includeTypes: ['multiple_choice'] }
  );
  for (const card of cases) {
    const q = mc.find((item) => item.card.id === card.id);
    assert.ok(q);
    assert.equal(q.correctAnswer, card.definition);
  }
});

test('Finding #2b: buildEditedCardPatch preserves shortMeaningVi/meaningVi on no-op, IPA-only, example-only saves and clears only on actual definition edit', () => {
  const forkedCard = {
    id: 'c-fork-client',
    term: 'client (n)',
    definition: 'khách hàng sử dụng dịch vụ chuyên nghiệp',
    shortMeaningVi: 'khách hàng',
    meaningVi: 'khách hàng sử dụng dịch vụ chuyên nghiệp',
    ipa: '/ˈklaɪ.ənt/',
    example: 'We met the client yesterday.',
    example_vi: 'Chúng tôi gặp khách hàng hôm qua.',
  };

  // 1. No-op save
  const noopSaved = {
    ...forkedCard,
    ...buildEditedCardPatch(forkedCard, {
      term: 'client (n)',
      definition: 'khách hàng sử dụng dịch vụ chuyên nghiệp',
      ipa: '/ˈklaɪ.ənt/',
      example: 'We met the client yesterday.',
      example_vi: 'Chúng tôi gặp khách hàng hôm qua.',
    }),
  };
  assert.equal(noopSaved.shortMeaningVi, 'khách hàng');
  assert.equal(resolveCardMeanings(noopSaved).mainMeaning, 'khách hàng');

  // 2. IPA-only edit
  const ipaSaved = {
    ...forkedCard,
    ...buildEditedCardPatch(forkedCard, {
      term: 'client (n)',
      definition: forkedCard.definition,
      ipa: '/ˈklaɪənt/',
      example: forkedCard.example,
      example_vi: forkedCard.example_vi,
    }),
  };
  assert.equal(ipaSaved.shortMeaningVi, 'khách hàng');
  assert.equal(ipaSaved.ipa, '/ˈklaɪənt/');
  assert.equal(resolveCardMeanings(ipaSaved).mainMeaning, 'khách hàng');

  // 3. Example-only edit
  const exSaved = {
    ...forkedCard,
    ...buildEditedCardPatch(forkedCard, {
      term: 'client (n)',
      definition: forkedCard.definition,
      ipa: forkedCard.ipa,
      example: 'Our biggest client signed the contract.',
      example_vi: 'Khách hàng lớn nhất đã ký hợp đồng.',
    }),
  };
  assert.equal(exSaved.shortMeaningVi, 'khách hàng');
  assert.equal(resolveCardMeanings(exSaved).mainMeaning, 'khách hàng');

  // 4. Actual definition edit
  const meaningEdited = {
    ...forkedCard,
    ...buildEditedCardPatch(forkedCard, {
      term: 'client (n)',
      definition: 'thân chủ',
      ipa: forkedCard.ipa,
      example: forkedCard.example,
      example_vi: forkedCard.example_vi,
    }),
  };
  assert.equal(meaningEdited.shortMeaningVi, '');
  assert.equal(meaningEdited.meaningVi, '');
  assert.equal(resolveCardMeanings(meaningEdited).mainMeaning, 'thân chủ');
});

test('Finding #2c: Multiline term preserves EN-only definition while Vietnamese control still strips inline example', () => {
  const multilineEnCard = {
    id: 'en-multiline',
    term: 'cat (n)\nThe cat sleeps.',
    definition: 'A small domesticated animal.',
  };
  const resolvedEn = resolveCardMeanings(multilineEnCard);
  assert.equal(resolvedEn.mainMeaning, 'A small domesticated animal.');
  assert.equal(getPrimaryCardMeaning(multilineEnCard), 'A small domesticated animal.');

  const mc = generateQuiz(
    [
      multilineEnCard,
      { id: 'en-2', term: 'dog (n)', definition: 'A loyal domesticated canine.' },
      { id: 'en-3', term: 'bird (n)', definition: 'A feathered animal.' },
      { id: 'en-4', term: 'fish (n)', definition: 'An aquatic animal.' },
    ],
    { count: 4, includeTypes: ['multiple_choice'] }
  );
  const q = mc.find((item) => item.card.id === 'en-multiline');
  assert.ok(q);
  assert.equal(q.correctAnswer, 'A small domesticated animal.');

  // Control: Vietnamese meaning + inline example must still isolate 'con mèo'
  const viControlCard = {
    id: 'vi-control',
    term: 'cat (n)\nThe cat sleeps.',
    definition: 'con mèo | ví dụ: The cat sleeps.',
  };
  assert.equal(resolveCardMeanings(viControlCard).mainMeaning, 'con mèo');
});

test('Phase 3: isLongMainMeaning distinguishes short lexical meanings from long explanations', () => {
  const shortLibCard = {
    id: 'lib:abolish__v',
    term: 'abolish (v)',
    shortMeaningVi: 'bãi bỏ, xóa bỏ',
    meaningVi: 'Chính thức chấm dứt hiệu lực của một đạo luật hoặc chế độ.',
  };
  const rShort = resolveCardMeanings(shortLibCard);
  assert.equal(rShort.isLongMainMeaning, false);

  const shortUserCard = {
    id: 'u-1',
    term: 'happy',
    definition: 'vui vẻ, hạnh phúc',
  };
  assert.equal(resolveCardMeanings(shortUserCard).isLongMainMeaning, false);

  const longImportCard = {
    id: 'u-2',
    term: 'abolish',
    definition: 'chính thức chấm dứt một luật, hệ thống hoặc thực hành đã tồn tại lâu dài',
  };
  const rLong = resolveCardMeanings(longImportCard);
  assert.equal(rLong.isLongMainMeaning, true);
  assert.equal(rLong.showDetailVi, false);
});

test('Phase 3: colon/semicolon/dash split extracts concise mainMeaning + detailVi on legacy cards', () => {
  const splitCard = {
    id: 'u-split-1',
    term: 'abolish',
    definition: 'bãi bỏ: chính thức chấm dứt hiệu lực của một đạo luật hay chế độ',
  };
  const r = resolveCardMeanings(splitCard);
  assert.equal(r.mainMeaning, 'bãi bỏ');
  assert.equal(r.showDetailVi, true);
  assert.equal(r.detailVi, 'chính thức chấm dứt hiệu lực của một đạo luật hay chế độ');
  assert.equal(r.isLongMainMeaning, false);
});

test('Phase 3: getCompactCardMeaning returns shortMeaningVi or clean word-boundary truncation', () => {
  const libCard = {
    id: 'lib:client__n',
    term: 'client (n)',
    shortMeaningVi: 'khách hàng',
    definition: 'một người trả tiền cho các dịch vụ chuyên nghiệp trong thời gian dài',
  };
  assert.equal(getCompactCardMeaning(libCard, 52), 'khách hàng');

  const longCard = {
    id: 'u-long',
    term: 'abolish',
    definition: 'chính thức chấm dứt một đạo luật, hệ thống hoặc tập quán lâu đời trong xã hội',
  };
  const compact = getCompactCardMeaning(longCard, 40);
  assert.ok(compact.length <= 41, `Expected <= 41 chars, got ${compact.length}: ${compact}`);
  assert.ok(compact.endsWith('…'));
});
