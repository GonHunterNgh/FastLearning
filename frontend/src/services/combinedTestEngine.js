import { parseCardTerm, parseDefinitionContent } from './termParser.js';

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function normalizeAnswer(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[.,!?;:'"“”‘’]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getCardPair(card) {
  const parsedTerm = parseCardTerm(card.term || '');
  const parsedDef = parseDefinitionContent(card.definition || '');
  return {
    id: String(card.id ?? `${parsedTerm.cleanWord}_${Math.random()}`),
    term: (parsedTerm.cleanWord || card.term || '').trim(),
    definition: (parsedDef.meaning || card.definition || '').trim(),
  };
}

/**
 * Generates a 4-in-1 Quizlet-style combined test paper across enabled question types:
 * - trueFalse: Đúng/Sai
 * - multipleChoice: Trắc nghiệm (4 đáp án)
 * - matching: Ghép thẻ (khối ghép cặp)
 * - written: Tự luận (gõ đáp án)
 *
 * @param {Array} cards
 * @param {{
 *   questionCount?: number,
 *   answerWith?: 'both' | 'term' | 'definition',
 *   types?: { trueFalse?: boolean, multipleChoice?: boolean, matching?: boolean, written?: boolean }
 * }} options
 */
export function generateCombinedTest(cards = [], options = {}) {
  const validPairs = (cards || [])
    .map(getCardPair)
    .filter((p) => p.term && p.definition);

  if (validPairs.length === 0) {
    return { totalQuestions: 0, sections: { trueFalse: [], multipleChoice: [], matching: [], written: [] } };
  }

  const types = {
    trueFalse: Boolean(options.types?.trueFalse),
    multipleChoice: Boolean(options.types?.multipleChoice),
    matching: Boolean(options.types?.matching),
    written: Boolean(options.types?.written),
  };
  const enabledKeys = Object.keys(types).filter((k) => types[k]);
  if (enabledKeys.length === 0) {
    enabledKeys.push('multipleChoice');
  }

  const maxCount = validPairs.length;
  const requested = Math.max(1, Math.min(Number(options.questionCount) || Math.min(20, maxCount), maxCount));
  const answerWith = options.answerWith || 'both';
  const pool = shuffleArray(validPairs).slice(0, requested);

  // Distribute pool evenly across enabled types
  const buckets = { trueFalse: [], multipleChoice: [], matching: [], written: [] };
  const basePerType = Math.floor(pool.length / enabledKeys.length);
  let remainder = pool.length % enabledKeys.length;
  let cursor = 0;
  for (const key of enabledKeys) {
    const take = basePerType + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder--;
    buckets[key] = pool.slice(cursor, cursor + take);
    cursor += take;
  }

  const pickDirection = (idx) => {
    if (answerWith === 'term') return 'def_to_term';
    if (answerWith === 'definition') return 'term_to_def';
    return idx % 2 === 0 ? 'term_to_def' : 'def_to_term';
  };

  let qNumber = 1;

  // 1. Đúng / Sai
  const trueFalse = buckets.trueFalse.map((item, idx) => {
    const isTrue = validPairs.length < 2 ? true : (idx % 2 === 0);
    let shownDef = item.definition;
    if (!isTrue) {
      const others = validPairs.filter((p) => p.id !== item.id && p.definition !== item.definition);
      shownDef = others.length > 0 ? others[Math.floor(Math.random() * others.length)].definition : item.definition;
    }
    const actualIsTrue = shownDef === item.definition;
    return {
      id: `tf_${item.id}_${idx}`,
      number: qNumber++,
      type: 'trueFalse',
      prompt: item.term,
      shownAnswer: shownDef,
      correctAnswer: actualIsTrue,
      expectedText: item.definition,
    };
  });

  // 2. Trắc nghiệm
  const multipleChoice = buckets.multipleChoice.map((item, idx) => {
    const dir = pickDirection(idx);
    const askTerm = dir === 'term_to_def';
    const promptText = askTerm ? item.term : item.definition;
    const correctText = askTerm ? item.definition : item.term;
    const distractorPool = shuffleArray(
      validPairs
        .filter((p) => p.id !== item.id)
        .map((p) => (askTerm ? p.definition : p.term))
        .filter((val) => val && val !== correctText)
    );
    const uniqueDistractors = Array.from(new Set(distractorPool)).slice(0, 3);
    const optionsList = shuffleArray([correctText, ...uniqueDistractors]);
    return {
      id: `mc_${item.id}_${idx}`,
      number: qNumber++,
      type: 'multipleChoice',
      direction: dir,
      prompt: promptText,
      options: optionsList,
      correctAnswer: correctText,
    };
  });

  // 3. Ghép thẻ (1 block of matching pairs, each pair counts as 1 question)
  const matchingItems = buckets.matching;
  const matchingChoices = shuffleArray(
    matchingItems.map((it, idx) => ({
      letter: String.fromCharCode(65 + (idx % 26)),
      choiceId: it.id,
      text: it.definition,
    }))
  );
  const matching = matchingItems.map((item, idx) => ({
    id: `match_${item.id}_${idx}`,
    number: qNumber++,
    type: 'matching',
    prompt: item.term,
    correctChoiceId: item.id,
    expectedText: item.definition,
    choices: matchingChoices,
  }));

  // 4. Tự luận
  const written = buckets.written.map((item, idx) => {
    const dir = pickDirection(idx);
    const askTerm = dir === 'term_to_def';
    return {
      id: `wr_${item.id}_${idx}`,
      number: qNumber++,
      type: 'written',
      direction: dir,
      prompt: askTerm ? item.term : item.definition,
      correctAnswer: askTerm ? item.definition : item.term,
      placeholder: askTerm ? 'Nhập nghĩa tiếng Việt...' : 'Nhập từ tiếng Anh...',
    };
  });

  return {
    totalQuestions: qNumber - 1,
    matchingChoices,
    sections: { trueFalse, multipleChoice, matching, written },
  };
}

/**
 * Grades a combined test paper against user answers map: { [questionId]: value }.
 */
export function gradeCombinedTest(paper, answers = {}) {
  const details = [];
  let correctCount = 0;

  for (const q of paper.sections.trueFalse) {
    const userVal = answers[q.id];
    const isCorrect = typeof userVal === 'boolean' && userVal === q.correctAnswer;
    if (isCorrect) correctCount++;
    details.push({ id: q.id, type: 'trueFalse', isCorrect, userVal, expected: q.correctAnswer ? 'Đúng' : 'Sai' });
  }

  for (const q of paper.sections.multipleChoice) {
    const userVal = answers[q.id] ?? '';
    const isCorrect = userVal === q.correctAnswer;
    if (isCorrect) correctCount++;
    details.push({ id: q.id, type: 'multipleChoice', isCorrect, userVal, expected: q.correctAnswer });
  }

  for (const q of paper.sections.matching) {
    const userVal = answers[q.id] ?? '';
    const isCorrect = String(userVal) === String(q.correctChoiceId);
    if (isCorrect) correctCount++;
    details.push({ id: q.id, type: 'matching', isCorrect, userVal, expected: q.expectedText });
  }

  for (const q of paper.sections.written) {
    const rawUser = String(answers[q.id] || '').trim();
    const normUser = normalizeAnswer(rawUser);
    const acceptedParts = String(q.correctAnswer || '')
      .split(/[,;/]+/)
      .map(normalizeAnswer)
      .filter(Boolean);
    const normFull = normalizeAnswer(q.correctAnswer);
    const isCorrect = Boolean(normUser) && (normUser === normFull || acceptedParts.includes(normUser));
    if (isCorrect) correctCount++;
    details.push({ id: q.id, type: 'written', isCorrect, userVal: rawUser, expected: q.correctAnswer });
  }

  const total = details.length;
  const scorePercent = total > 0 ? Math.round((correctCount / total) * 100) : 0;
  return { total, correctCount, wrongCount: total - correctCount, scorePercent, details };
}
