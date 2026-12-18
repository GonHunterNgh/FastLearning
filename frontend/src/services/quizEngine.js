import { getTargetSpellingWord, maskTargetWordInSentence } from './spellingEngine.js';
import { cleanTextForTTS, parseCardTerm } from './termParser.js';
import { getPrimaryCardMeaning } from './cardMeaningResolver.js';
import { highlightExample } from './highlightExample.js';

// Safe fallback distractors when cards count < 4
const FALLBACK_DISTRACTORS = [
  'khả năng thích nghi',
  'sự kiên trì',
  'phân tích dữ liệu',
  'kết quả tối ưu',
  'mối liên hệ',
  'giao tiếp hiệu quả',
  'đổi mới sáng tạo',
  'giải pháp khả thi',
];

const FALLBACK_WORD_DISTRACTORS = [
  'enhance',
  'maintain',
  'acquire',
  'evaluate',
  'implement',
  'indicate',
  'generate',
  'identify',
];

const FALLBACK_FAMILY_DISTRACTORS = [
  'acquisition',
  'evaluation',
  'persistence',
  'adaptation',
  'collaborative',
  'implementation',
  'reliability',
  'significance',
];

const WORD_FAMILY_POS_LABELS = {
  n: 'Danh từ (n)',
  v: 'Động từ (v)',
  adj: 'Tính từ (adj)',
  adv: 'Trạng từ (adv)',
  prep: 'Giới từ (prep)',
  conj: 'Liên từ (conj)',
  pron: 'Đại từ (pron)',
};

/**
 * Chuẩn hóa chuỗi dùng chung cho dedupe nhiễu, chấm điểm và tra cứu giải thích sai
 */
export function normalizeQuizText(s) {
  const base = String(s ?? '').trim().toLowerCase();
  const cleaned = base
    .replace(/[.,\/#!$%\^&\*;:{}=\-_`~()?]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || base;
}

/**
 * Trộn ngẫu nhiên mảng (Fisher-Yates shuffle)
 */
function shuffleArray(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function extractCardPos(card) {
  if (!card) return '';
  const direct = String(card.pos || '').trim().toLowerCase().replace(/[.()]/g, '');
  if (direct) return direct;
  const parsed = parseCardTerm(card.term || '');
  return String(parsed?.pos?.tag || '').trim().toLowerCase();
}

/**
 * Ưu tiên chọn đáp án nhiễu thông minh:
 * 1. Từ dễ nhầm lẫn (`confusables`) có mặt trong deck
 * 2. Từ cùng loại từ (`pos`) để tránh đoán mò qua cấu trúc tiếng Việt
 * 3. Các thẻ còn lại (trộn ngẫu nhiên trong từng nhóm)
 */
function rankDistractorCards(targetCard, candidates) {
  const confusableSet = new Set(
    (Array.isArray(targetCard?.confusables) ? targetCard.confusables : [])
      .map((c) => normalizeQuizText(c))
      .filter(Boolean)
  );
  const targetPos = extractCardPos(targetCard);
  const tierConfusable = [];
  const tierSamePos = [];
  const tierOther = [];

  for (const c of candidates) {
    const hw = normalizeQuizText(getTargetSpellingWord(c.term) || cleanTextForTTS(c.term));
    if (confusableSet.size > 0 && hw && confusableSet.has(hw)) {
      tierConfusable.push(c);
    } else if (targetPos && extractCardPos(c) === targetPos) {
      tierSamePos.push(c);
    } else {
      tierOther.push(c);
    }
  }

  return [
    ...shuffleArray(tierConfusable),
    ...shuffleArray(tierSamePos),
    ...shuffleArray(tierOther),
  ];
}

function maskInflectedTargetInSentence(sentence, headword) {
  const direct = maskTargetWordInSentence(sentence, headword);
  if (direct.includes('[ _____ ]')) {
    return { maskedSentence: direct, matchedForm: headword };
  }
  const segments = highlightExample(sentence, headword);
  if (!Array.isArray(segments) || !segments.some((s) => s.highlight)) {
    return { maskedSentence: direct, matchedForm: '' };
  }
  const firstMatch = segments.find((s) => s.highlight);
  return {
    maskedSentence: segments.map((s) => (s.highlight ? '[ _____ ]' : s.text)).join(''),
    matchedForm: String(firstMatch?.text || '').trim(),
  };
}

/**
 * Lấy câu ví dụ từ card hoặc term
 */
function extractExampleSentence(card) {
  if (card.example && card.example.trim()) {
    return card.example.trim();
  }
  if (card.term && card.term.includes('\n')) {
    const lines = card.term.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length > 1) {
      return lines.slice(1).join(' ');
    }
  }
  return '';
}

function getCardCollocations(card) {
  if (!card || !Array.isArray(card.collocations)) return [];
  return card.collocations
    .map((item) => String(item || '').trim())
    .filter((item) => item.split(/\s+/).length >= 2);
}

function getCardWordFamily(card) {
  const rawList = Array.isArray(card?.wordFamily)
    ? card.wordFamily
    : Array.isArray(card?.word_family)
      ? card.word_family
      : [];
  return rawList.map((item) => String(item || '').trim()).filter(Boolean);
}

export function parseWordFamilyEntry(raw) {
  const str = String(raw || '').trim();
  if (!str) return null;
  const match = str.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
  if (match) {
    const word = match[1].trim();
    const rawPos = match[2].trim().toLowerCase().replace(/\./g, '');
    return {
      raw: str,
      word,
      posTag: rawPos,
      posLabel: WORD_FAMILY_POS_LABELS[rawPos] || '',
    };
  }
  return {
    raw: str,
    word: str,
    posTag: '',
    posLabel: '',
  };
}

function getEligibleCollocationCandidates(card, headword) {
  const collocations = getCardCollocations(card);
  if (collocations.length === 0 || !headword) return [];
  const results = [];
  for (const col of collocations) {
    const masked = maskInflectedTargetInSentence(col, headword);
    if (masked.maskedSentence.includes('[ _____ ]')) {
      results.push({
        collocation: col,
        maskedCollocation: masked.maskedSentence.replace(/\[\s*_____\s*\]/g, '_____'),
        matchedForm: masked.matchedForm || headword,
      });
    }
  }
  return results;
}

function getEligibleWordFamilyEntries(card, headword) {
  const rawEntries = getCardWordFamily(card);
  if (rawEntries.length === 0 || !headword) return [];
  const normHead = normalizeQuizText(headword);
  const seen = new Set();
  const entries = [];
  for (const raw of rawEntries) {
    const parsed = parseWordFamilyEntry(raw);
    if (!parsed || !parsed.word) continue;
    const normWord = normalizeQuizText(parsed.word);
    if (!normWord || normWord === normHead || seen.has(normWord)) continue;
    seen.add(normWord);
    entries.push(parsed);
  }
  return entries;
}

/**
 * Kiểm tra bộ thẻ có đủ metadata để mở dạng bài Collocation Cloze và Word Family không.
 */
export function getAvailableQuizTypes(cards = []) {
  const validCards = Array.isArray(cards)
    ? cards.filter((c) => c && c.term && getPrimaryCardMeaning(c))
    : [];
  let collocationCount = 0;
  let wordFamilyCount = 0;

  for (const card of validCards) {
    const headword = getTargetSpellingWord(card.term) || cleanTextForTTS(card.term);
    if (getEligibleCollocationCandidates(card, headword).length > 0) {
      collocationCount += 1;
    }
    if (getEligibleWordFamilyEntries(card, headword).length > 0) {
      wordFamilyCount += 1;
    }
  }

  return {
    hasCollocationCloze: collocationCount > 0,
    hasWordFamily: wordFamilyCount > 0,
    collocationCount,
    wordFamilyCount,
  };
}

function buildWordDistractors(card, headword, validCards, excludeNormSet = new Set(), fallbackPool = FALLBACK_WORD_DISTRACTORS) {
  const rankedOtherCards = rankDistractorCards(
    card,
    validCards.filter((c) => c.id !== card.id)
  );
  const otherWords = rankedOtherCards
    .map((c) => ({ text: getTargetSpellingWord(c.term) || cleanTextForTTS(c.term), cardId: c.id }))
    .filter((w) => {
      const norm = normalizeQuizText(w.text);
      return w.text && norm !== normalizeQuizText(headword) && !excludeNormSet.has(norm);
    });

  const distractorWords = [];
  for (const w of otherWords) {
    if (!distractorWords.some((d) => normalizeQuizText(d.text) === normalizeQuizText(w.text))) {
      distractorWords.push(w);
    }
    if (distractorWords.length >= 3) break;
  }

  let fbWordIdx = 0;
  while (distractorWords.length < 3 && fbWordIdx < fallbackPool.length) {
    const cand = fallbackPool[fbWordIdx++];
    const normCand = normalizeQuizText(cand);
    if (
      normCand !== normalizeQuizText(headword) &&
      !excludeNormSet.has(normCand) &&
      !distractorWords.some((d) => normalizeQuizText(d.text) === normCand)
    ) {
      distractorWords.push({ text: cand, cardId: null });
    }
  }

  return distractorWords.slice(0, 3);
}

/**
 * Sinh bộ câu hỏi bài thi Quiz từ danh sách thẻ
 * @param {Array} cards - Danh sách thẻ từ vựng
 * @param {Object} options - { count: 10, includeTypes: ['multiple_choice', 'true_false', 'fill_blank', 'collocation_cloze', 'word_family'] }
 */
export function generateQuiz(cards = [], options = {}) {
  if (!Array.isArray(cards) || cards.length === 0) {
    return [];
  }

  const count = Math.max(1, options.count || 10);
  const validCards = cards.filter((c) => c && c.term && getPrimaryCardMeaning(c));
  if (validCards.length === 0) return [];

  const availability = getAvailableQuizTypes(validCards);
  let includeTypes;
  if (options.includeTypes && options.includeTypes.length > 0) {
    includeTypes = [...options.includeTypes];
  } else {
    includeTypes = ['multiple_choice', 'true_false', 'fill_blank'];
    if (availability.hasCollocationCloze) includeTypes.push('collocation_cloze');
    if (availability.hasWordFamily) includeTypes.push('word_family');
  }

  const collocationEligibleCards = validCards.filter((c) => {
    const hw = getTargetSpellingWord(c.term) || cleanTextForTTS(c.term);
    return getEligibleCollocationCandidates(c, hw).length > 0;
  });
  const wordFamilyEligibleCards = validCards.filter((c) => {
    const hw = getTargetSpellingWord(c.term) || cleanTextForTTS(c.term);
    return getEligibleWordFamilyEntries(c, hw).length > 0;
  });

  // If caller explicitly selected only collocation_cloze or word_family, focus the page deck on eligible cards
  const onlyCollocation = includeTypes.length === 1 && includeTypes[0] === 'collocation_cloze';
  const onlyWordFamily = includeTypes.length === 1 && includeTypes[0] === 'word_family';
  const basePool =
    onlyCollocation && collocationEligibleCards.length > 0
      ? collocationEligibleCards
      : onlyWordFamily && wordFamilyEligibleCards.length > 0
        ? wordFamilyEligibleCards
        : validCards;

  const questions = [];
  let collocationCursor = 0;
  let wordFamilyCursor = 0;
  const shuffledCollocationPool = shuffleArray(collocationEligibleCards);
  const shuffledWordFamilyPool = shuffleArray(wordFamilyEligibleCards);

  // Paging: mỗi trang deck trộn lại để tránh lặp thứ tự khi count > len,
  // và tránh lặp thẻ liên tiếp ở biên trang.
  let pageCards = [];
  const nextPage = () => {
    pageCards = shuffleArray(basePool);
    if (questions.length > 0 && pageCards.length > 1) {
      const lastCardId = questions[questions.length - 1].card?.id;
      if (lastCardId != null && pageCards[0]?.id === lastCardId) {
        [pageCards[0], pageCards[1]] = [pageCards[1], pageCards[0]];
      }
    }
  };
  nextPage();

  for (let i = 0; i < count; i++) {
    if (i > 0 && i % basePool.length === 0) nextPage();
    let card = pageCards[i % pageCards.length];
    let headword = getTargetSpellingWord(card.term) || cleanTextForTTS(card.term);
    let targetType = includeTypes[i % includeTypes.length];

    // Resolve eligibility for collocation_cloze / word_family
    if (targetType === 'collocation_cloze') {
      if (getEligibleCollocationCandidates(card, headword).length === 0) {
        if (shuffledCollocationPool.length > 0) {
          card = shuffledCollocationPool[collocationCursor % shuffledCollocationPool.length];
          collocationCursor += 1;
          headword = getTargetSpellingWord(card.term) || cleanTextForTTS(card.term);
        } else {
          targetType = 'fill_blank';
        }
      }
    } else if (targetType === 'word_family') {
      if (getEligibleWordFamilyEntries(card, headword).length === 0) {
        if (shuffledWordFamilyPool.length > 0) {
          card = shuffledWordFamilyPool[wordFamilyCursor % shuffledWordFamilyPool.length];
          wordFamilyCursor += 1;
          headword = getTargetSpellingWord(card.term) || cleanTextForTTS(card.term);
        } else {
          targetType = 'multiple_choice';
        }
      }
    }

    if (targetType === 'multiple_choice') {
      // 1. TRẮC NGHIỆM 4 ĐÁP ÁN: 1 ĐÁP ÁN ĐÚNG + 3 ĐÁP ÁN NHIỄU
      const correctDef = getPrimaryCardMeaning(card);
      const otherCards = validCards.filter(
        (c) => c.id !== card.id && normalizeQuizText(getPrimaryCardMeaning(c)) !== normalizeQuizText(correctDef)
      );
      const rankedOthers = rankDistractorCards(card, otherCards);

      const distractorDefs = [];
      for (const other of rankedOthers) {
        const t = getPrimaryCardMeaning(other);
        if (!distractorDefs.some((d) => normalizeQuizText(d.text) === normalizeQuizText(t))) {
          distractorDefs.push({ text: t, cardId: other.id });
        }
        if (distractorDefs.length >= 3) break;
      }

      // Nếu không đủ 3 distractor từ các thẻ khác, bổ sung từ FALLBACK_DISTRACTORS
      let fallbackIdx = 0;
      while (distractorDefs.length < 3 && fallbackIdx < FALLBACK_DISTRACTORS.length) {
        const candidate = FALLBACK_DISTRACTORS[fallbackIdx++];
        if (
          normalizeQuizText(candidate) !== normalizeQuizText(correctDef) &&
          !distractorDefs.some((d) => normalizeQuizText(d.text) === normalizeQuizText(candidate))
        ) {
          distractorDefs.push({ text: candidate, cardId: null });
        }
      }

      const allOptions = shuffleArray([
        { id: `opt_${i}_correct`, text: correctDef, isCorrect: true, cardId: card.id },
        ...distractorDefs.slice(0, 3).map((d, idx) => ({
          id: `opt_${i}_dist_${idx}`,
          text: d.text,
          isCorrect: false,
          cardId: d.cardId,
        })),
      ]);

      questions.push({
        id: `q_${i + 1}`,
        type: 'multiple_choice',
        card,
        headword,
        prompt: headword,
        subPrompt: 'Chọn định nghĩa chính xác nhất cho từ vựng này:',
        options: allOptions,
        correctAnswer: correctDef,
      });
    } else if (targetType === 'true_false') {
      // 2. ĐÚNG / SAI: 50% Đúng, 50% tráo định nghĩa khác
      const isStatementTrue = Math.random() < 0.5;
      const cardMeaning = getPrimaryCardMeaning(card);
      let displayedDefinition = cardMeaning;
      let displayedCardId = card.id;

      if (!isStatementTrue) {
        const otherCards = validCards.filter((c) => c.id !== card.id && getPrimaryCardMeaning(c) !== cardMeaning);
        if (otherCards.length > 0) {
          const ranked = rankDistractorCards(card, otherCards);
          const picked = ranked[0];
          displayedDefinition = getPrimaryCardMeaning(picked);
          displayedCardId = picked.id;
        } else {
          // Fallback distractor definition
          displayedDefinition = FALLBACK_DISTRACTORS[i % FALLBACK_DISTRACTORS.length];
          displayedCardId = null;
        }
      }

      questions.push({
        id: `q_${i + 1}`,
        type: 'true_false',
        card,
        headword,
        prompt: headword,
        displayedDefinition,
        displayedCardId,
        isStatementTrue,
        subPrompt: `Định nghĩa dưới đây có đúng với từ "${headword}" không?`,
        correctAnswer: isStatementTrue ? 'Đúng' : 'Sai',
        options: [
          { id: `opt_${i}_true`, text: 'Đúng', value: true, isCorrect: isStatementTrue },
          { id: `opt_${i}_false`, text: 'Sai', value: false, isCorrect: !isStatementTrue },
        ],
      });
    } else if (targetType === 'collocation_cloze') {
      // 4. COLLOCATION CLOZE: Điền từ đúng vào cụm từ kết hợp (e.g. "_____ hope" -> "abandon")
      const candidates = getEligibleCollocationCandidates(card, headword);
      const picked = candidates[Math.floor(Math.random() * candidates.length)] || candidates[0];
      const cardMeaning = getPrimaryCardMeaning(card);
      const distractorWords = buildWordDistractors(card, headword, validCards);

      const wordOptions = shuffleArray([
        { id: `opt_${i}_correct_col`, text: headword, isCorrect: true, cardId: card.id },
        ...distractorWords.map((w, idx) => ({
          id: `opt_${i}_dist_col_${idx}`,
          text: w.text,
          isCorrect: false,
          cardId: w.cardId,
        })),
      ]);

      questions.push({
        id: `q_${i + 1}`,
        type: 'collocation_cloze',
        card,
        headword,
        collocation: picked.collocation,
        matchedForm: picked.matchedForm,
        prompt: picked.maskedCollocation,
        hintVi: cardMeaning,
        subPrompt: `Hoàn thành cụm từ kết hợp (Collocation) cho nghĩa "${cardMeaning}":`,
        correctAnswer: headword,
        options: wordOptions,
      });
    } else if (targetType === 'word_family') {
      // 5. WORD FAMILY DRILL: Chọn dạng từ đúng thuộc họ từ của headword
      const entries = getEligibleWordFamilyEntries(card, headword);
      const picked = entries[Math.floor(Math.random() * entries.length)] || entries[0];
      const cardMeaning = getPrimaryCardMeaning(card);
      const ownFamilyNorms = new Set([
        normalizeQuizText(headword),
        ...entries.map((entry) => normalizeQuizText(entry.word)),
      ]);

      // Gather distractors first from OTHER cards' word families (authentic morphological distractors),
      // then from ranked deck cards, then fallback family pool.
      const distractorChoices = [];
      const otherFamilyCandidates = shuffleArray(
        validCards
          .filter((c) => c.id !== card.id)
          .flatMap((c) =>
            getEligibleWordFamilyEntries(c, getTargetSpellingWord(c.term) || cleanTextForTTS(c.term)).map(
              (entry) => ({ text: entry.word, cardId: c.id })
            )
          )
      );

      for (const cand of otherFamilyCandidates) {
        const norm = normalizeQuizText(cand.text);
        if (
          norm &&
          !ownFamilyNorms.has(norm) &&
          !distractorChoices.some((d) => normalizeQuizText(d.text) === norm)
        ) {
          distractorChoices.push(cand);
        }
        if (distractorChoices.length >= 3) break;
      }

      if (distractorChoices.length < 3) {
        const extraExclude = new Set([
          ...ownFamilyNorms,
          ...distractorChoices.map((d) => normalizeQuizText(d.text)),
        ]);
        const extra = buildWordDistractors(card, picked.word, validCards, extraExclude, FALLBACK_FAMILY_DISTRACTORS);
        for (const item of extra) {
          if (distractorChoices.length >= 3) break;
          distractorChoices.push(item);
        }
      }

      const familyOptions = shuffleArray([
        { id: `opt_${i}_correct_wf`, text: picked.word, isCorrect: true, cardId: card.id },
        ...distractorChoices.slice(0, 3).map((d, idx) => ({
          id: `opt_${i}_dist_wf_${idx}`,
          text: d.text,
          isCorrect: false,
          cardId: d.cardId,
        })),
      ]);

      questions.push({
        id: `q_${i + 1}`,
        type: 'word_family',
        card,
        headword,
        targetFamilyEntry: picked.raw,
        targetPosTag: picked.posTag,
        targetPosLabel: picked.posLabel,
        prompt: headword,
        subPrompt: picked.posLabel
          ? `Chọn dạng ${picked.posLabel} thuộc họ từ của "${headword}" (Nghĩa: "${cardMeaning}"):`
          : `Chọn từ thuộc cùng họ từ (Word Family) với "${headword}" (Nghĩa: "${cardMeaning}"):`,
        correctAnswer: picked.word,
        options: familyOptions,
      });
    } else if (targetType === 'fill_blank') {
      // 3. ĐIỀN TỪ VÀO CHỖ TRỐNG TRONG CÂU VÍ DỤ
      const exampleSentence = extractExampleSentence(card);
      let sentenceWithMask = '';
      let matchedForm = '';
      let hasRealExample = false;

      if (exampleSentence) {
        const maskedResult = maskInflectedTargetInSentence(exampleSentence, headword);
        if (maskedResult.maskedSentence.includes('[ _____ ]')) {
          sentenceWithMask = maskedResult.maskedSentence;
          matchedForm = maskedResult.matchedForm;
          hasRealExample = true;
        }
      }

      const cardMeaning = getPrimaryCardMeaning(card);
      const hintVi = String(card.example_vi || '').trim() || cardMeaning;
      const isInflectedMask =
        hasRealExample &&
        Boolean(matchedForm) &&
        normalizeQuizText(matchedForm) !== normalizeQuizText(headword);
      if (!hasRealExample) {
        sentenceWithMask = `Context: The word [ _____ ] means "${cardMeaning}".`;
      }

      // Tạo 4 phương án từ vựng (1 đúng + 3 nhiễu ưu tiên confusables / cùng POS)
      const distractorWords = buildWordDistractors(card, headword, validCards);

      const wordOptions = shuffleArray([
        { id: `opt_${i}_correct_word`, text: headword, isCorrect: true, cardId: card.id },
        ...distractorWords.map((w, idx) => ({
          id: `opt_${i}_dist_word_${idx}`,
          text: w.text,
          isCorrect: false,
          cardId: w.cardId,
        })),
      ]);

      questions.push({
        id: `q_${i + 1}`,
        type: 'fill_blank',
        card,
        headword,
        prompt: sentenceWithMask,
        matchedForm: matchedForm || headword,
        hintVi,
        subPrompt: isInflectedMask
          ? `Chọn từ vựng dạng gốc (nguyên mẫu) phù hợp với chỗ trống (Nghĩa: "${cardMeaning}"):`
          : `Điền từ thích hợp vào chỗ trống (Nghĩa: "${cardMeaning}"):`,
        correctAnswer: headword,
        options: wordOptions,
      });
    }
  }

  return questions;
}

/**
 * Kiểm tra câu trả lời của người dùng
 * So khớp không phân biệt hoa thường và khoảng trắng
 * @param {Object} question
 * @param {any} answer
 * @returns {Object} { isCorrect: boolean, correctAnswer: string }
 */
export function checkAnswer(question, answer) {
  if (!question) {
    return { isCorrect: false, correctAnswer: '' };
  }

  const { type, correctAnswer } = question;

  if (type === 'true_false') {
    const isUserTrue =
      answer === true ||
      String(answer).trim().toLowerCase() === 'đúng' ||
      String(answer).trim().toLowerCase() === 'dung' ||
      String(answer).trim().toLowerCase() === 'true';

    const isExpectedTrue =
      correctAnswer === true ||
      String(correctAnswer).trim().toLowerCase() === 'đúng' ||
      String(correctAnswer).trim().toLowerCase() === 'dung' ||
      String(correctAnswer).trim().toLowerCase() === 'true';

    const isCorrect = isUserTrue === isExpectedTrue;
    return {
      isCorrect,
      correctAnswer: isExpectedTrue ? 'Đúng' : 'Sai',
    };
  }

  // multiple_choice, fill_blank, collocation_cloze, word_family
  const normalizedUser = normalizeQuizText(answer);
  const normalizedExpected = normalizeQuizText(correctAnswer);
  const normalizedMatched =
    (type === 'fill_blank' || type === 'collocation_cloze') && question.matchedForm
      ? normalizeQuizText(question.matchedForm)
      : '';

  const isCorrect =
    normalizedUser === normalizedExpected ||
    (Boolean(normalizedMatched) && normalizedUser === normalizedMatched);

  return {
    isCorrect,
    correctAnswer: String(correctAnswer),
  };
}

/**
 * Tìm thẻ theo id trong deck (để tra nghĩa/từ của đáp án nhiễu).
 */
function findCardById(cards = [], id) {
  if (!id) return null;
  return (Array.isArray(cards) ? cards : []).find((c) => c && c.id === id) || null;
}

function ownerHeadword(owner) {
  if (!owner) return '';
  return getTargetSpellingWord(owner.term) || cleanTextForTTS(owner.term);
}

/**
 * Giải thích 1 câu sai: đáp án người dùng thuộc về từ nào + lý do trực tiếp.
 * Dùng chung cho giải thích ngay lúc sai và màn hình xem lại cuối bài.
 * @returns {{ userAns, correctAns, userExtra, tfNote, reason }}
 */
export function explainWrongAnswer(question = {}, userAnswer = '', cards = []) {
  const q = question || {};
  const userAns = String(userAnswer ?? '');
  const correctAns = String(q.correctAnswer ?? '');
  const myCardId = q.card && q.card.id;
  let userExtra = '';
  let tfNote = '';

  if (
    q.type === 'multiple_choice' ||
    q.type === 'fill_blank' ||
    q.type === 'collocation_cloze' ||
    q.type === 'word_family'
  ) {
    const opt = (q.options || []).find((o) => normalizeQuizText(o.text) === normalizeQuizText(userAns));
    const owner = findCardById(cards, opt && opt.cardId);
    if (owner && owner.id !== myCardId) {
      userExtra =
        q.type === 'multiple_choice'
          ? ` (= từ "${ownerHeadword(owner)}")`
          : ` (nghĩa: "${getPrimaryCardMeaning(owner)}")`;
    }
  } else if (q.type === 'true_false') {
    const owner = findCardById(cards, q.displayedCardId);
    if (owner && owner.id !== myCardId) {
      tfNote = `Định nghĩa trên là của từ "${ownerHeadword(owner)}", không phải "${q.headword}".`;
    }
  }

  if (q.type === 'collocation_cloze' && q.collocation) {
    tfNote = `Cụm từ đúng: "${q.collocation}".`;
  } else if (q.type === 'word_family' && q.targetFamilyEntry) {
    tfNote = `"${q.targetFamilyEntry}" là dạng từ thuộc họ từ của "${q.headword}".`;
  }

  const meaning = getPrimaryCardMeaning(q.card);
  const showMeaning = meaning && meaning !== correctAns ? ` (nghĩa: ${meaning})` : '';
  const userExtraText = userExtra ? ` ${userExtra.trim()}` : '';
  const reason = `Vì sao sai: bạn chọn ${userAns || '(Bỏ trống)'}${userExtraText}, đáp án đúng là ${correctAns}${showMeaning}`;
  return { userAns, correctAns, userExtra, tfNote, reason };
}

/**
 * Đánh giá và xếp loại kết quả bài thi Quiz
 * @param {Array} questions - Danh sách câu hỏi
 * @param {Object|Array} answers - Map question.id -> answer hoặc mảng câu trả lời
 * @returns {Object} { total, correctCount, incorrectCount, percentage, rank, details }
 */
export function evaluateQuizResults(questions = [], answers = {}) {
  const total = Array.isArray(questions) ? questions.length : 0;
  if (total === 0) {
    return {
      total: 0,
      correctCount: 0,
      incorrectCount: 0,
      percentage: 0,
      rank: 'Cần cố gắng',
      details: [],
    };
  }

  let correctCount = 0;
  const details = [];

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    const rawAnswer = Array.isArray(answers) ? answers[i] : (answers[q.id] ?? answers[i]);
    const { isCorrect, correctAnswer } = checkAnswer(q, rawAnswer);

    if (isCorrect) {
      correctCount++;
    }

    details.push({
      question: q,
      userAnswer: rawAnswer,
      isCorrect,
      correctAnswer,
    });
  }

  const incorrectCount = total - correctCount;
  const percentage = Math.round((correctCount / total) * 100);

  let rank = 'Cần cố gắng';
  if (percentage >= 90) {
    rank = 'Xuất sắc';
  } else if (percentage >= 80) {
    rank = 'Giỏi';
  } else if (percentage >= 60) {
    rank = 'Đạt';
  }

  return {
    total,
    correctCount,
    incorrectCount,
    percentage,
    rank,
    details,
  };
}
