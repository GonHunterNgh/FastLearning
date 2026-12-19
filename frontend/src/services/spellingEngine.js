/**
 * Dictation & Spelling Mode Engine
 * Quản lý bóc tách từ mục tiêu, so khớp chính tả, diff ký tự và gợi ý chữ cái (Hint).
 */

import { parseCardTerm } from './termParser.js';

/**
 * Trích xuất từ vựng chính (Headword) từ chuỗi term có chứa POS tag và ví dụ.
 * BẮT BUỘC đi qua parseCardTerm để key phát âm trùng key prefetch (xem prefetchWords.js).
 */
export function getTargetSpellingWord(term = '') {
  if (!term) return '';
  return parseCardTerm(term).cleanWord || '';
}

/**
 * So sánh chính tả giữa văn bản người dùng gõ và từ mục tiêu
 * Bỏ qua khoảng trắng thừa và không phân biệt chữ hoa / chữ thường.
 */
function normalizeSpelling(text = '') {
  if (!text) return '';
  return String(text)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ');
}

export function checkSpelling(userInput, targetWord, strictOrOptions = false) {
  if (!userInput || !targetWord) return false;
  const strict = strictOrOptions === true || (strictOrOptions && strictOrOptions.strict === true);
  if (strict) {
    return userInput.trim().toLowerCase() === targetWord.trim().toLowerCase();
  }
  return normalizeSpelling(userInput) === normalizeSpelling(targetWord);
}

/**
 * Guard chống ghi nhận lần thử rỗng hoặc khi không ở trạng thái 'answering' (Chống lỗi sai ma A1)
 */
export function shouldRecordAttempt(evalState, userInput) {
  if (evalState !== 'answering') return false;
  if (!userInput || !String(userInput).trim()) return false;
  return true;
}

/**
 * So khớp từng ký tự để phân tích lỗi chính tả (Diff Tokens)
 * Phân loại: 'correct' (đúng), 'wrong' (sai ký tự), 'missing' (thiếu), 'extra' (thừa).
 */
export function diffSpelling(userInput = '', targetWord = '') {
  const user = normalizeSpelling(userInput || '');
  const target = normalizeSpelling(targetWord || '');

  const tokens = [];
  const minLen = Math.min(user.length, target.length);

  // So sánh các vị trí tương ứng
  for (let i = 0; i < minLen; i++) {
    const uChar = user[i];
    const tChar = target[i];

    if (uChar === tChar) {
      tokens.push({
        char: uChar,
        status: 'correct',
      });
    } else {
      tokens.push({
        char: uChar,
        expected: tChar,
        status: 'wrong',
      });
    }
  }

  // Ký tự bị thiếu (người dùng gõ ngắn hơn từ mục tiêu)
  if (user.length < target.length) {
    for (let i = user.length; i < target.length; i++) {
      tokens.push({
        char: '',
        expected: target[i],
        status: 'missing',
      });
    }
  }

  // Ký tự bị thừa (người dùng gõ dài hơn từ mục tiêu)
  if (user.length > target.length) {
    for (let i = target.length; i < user.length; i++) {
      tokens.push({
        char: user[i],
        status: 'extra',
      });
    }
  }

  return tokens;
}

/**
 * Sinh mặt nạ gợi ý (Hint Mask) mở dần N chữ cái đầu tiên
 * Ví dụ: target = "elephant", hintLevel = 2 -> "el______"
 */
export function getHintMask(targetWord = '', hintLevel = 0) {
  if (!targetWord) return '';

  let letterCount = 0;
  let result = '';

  for (let i = 0; i < targetWord.length; i++) {
    const char = targetWord[i];

    // Giữ nguyên khoảng trắng hoặc dấu gạch nối
    if (char === ' ' || char === '-' || char === "'") {
      result += char;
      continue;
    }

    if (letterCount < hintLevel) {
      result += char;
      letterCount++;
    } else {
      result += '_';
    }
  }

  return result;
}

/**
 * Che từ vựng mục tiêu trong câu ví dụ ngữ cảnh bằng [ _____ ]
 */
export function maskTargetWordInSentence(sentence = '', targetWord = '') {
  if (!sentence || !targetWord) return sentence;

  const cleanTarget = targetWord.toLowerCase().trim();
  if (!cleanTarget) return sentence;

  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  try {
    // 1. Khớp chính xác target với word boundary an toàn cho ký tự đặc biệt (dấu câu/ngoặc/ký hiệu)
    const exactRegex = new RegExp(`(?<![a-zA-Z0-9])${esc(cleanTarget)}(?![a-zA-Z0-9])`, 'gi');
    if (exactRegex.test(sentence)) {
      return sentence.replace(exactRegex, '[ _____ ]');
    }

    // 2. Với từ đơn dài > 4 ký tự, thử các dạng biến thể thì tiếng Anh chuẩn (s, es, ed, ing, d)
    const firstWord = cleanTarget.split(' ')[0];
    if (firstWord.length > 4) {
      const inflectedRegex = new RegExp(`(?<![a-zA-Z0-9])${esc(firstWord)}(?:s|es|ed|ing|d)?(?![a-zA-Z0-9])`, 'gi');
      if (inflectedRegex.test(sentence)) {
        return sentence.replace(inflectedRegex, '[ _____ ]');
      }
    }
  } catch (e) {
    // Fallback nếu regex lỗi ký tự đặc biệt
  }

  return sentence;
}

const DICTATION_CONTRACTIONS = new Map([
  ["aren't", 'are not'], ["can't", 'cannot'], ["couldn't", 'could not'],
  ["didn't", 'did not'], ["doesn't", 'does not'], ["don't", 'do not'],
  ["hadn't", 'had not'], ["hasn't", 'has not'], ["haven't", 'have not'],
  ["he'd", 'he would'], ["he'll", 'he will'], ["he's", 'he is'],
  ["i'd", 'i would'], ["i'll", 'i will'], ["i'm", 'i am'], ["i've", 'i have'],
  ["isn't", 'is not'], ["it's", 'it is'], ["let's", 'let us'],
  ["mustn't", 'must not'], ["she'd", 'she would'], ["she'll", 'she will'],
  ["she's", 'she is'], ["shouldn't", 'should not'], ["that's", 'that is'],
  ["there's", 'there is'], ["they'd", 'they would'], ["they'll", 'they will'],
  ["they're", 'they are'], ["they've", 'they have'], ["wasn't", 'was not'],
  ["we'd", 'we would'], ["we'll", 'we will'], ["we're", 'we are'],
  ["we've", 'we have'], ["weren't", 'were not'], ["what's", 'what is'],
  ["where's", 'where is'], ["who's", 'who is'], ["won't", 'will not'],
  ["wouldn't", 'would not'], ["you'd", 'you would'], ["you'll", 'you will'],
  ["you're", 'you are'], ["you've", 'you have'],
]);

function normalizeDictationTokens(text = '') {
  if (!text) return [];
  let normalized = String(text)
    .toLowerCase()
    .replace(/[\u2018\u2019\u2032`]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014-]/g, ' ');

  normalized = normalized.replace(/\b[a-z]+'[a-z]+\b/g, (tok) => DICTATION_CONTRACTIONS.get(tok) || tok);

  return normalized
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

function buildDictationDisplayTokens(sentence = '') {
  const rawWords = String(sentence || '').trim().split(/\s+/).filter(Boolean);
  const out = [];
  for (const raw of rawWords) {
    const cleanDisplay = raw.replace(/^[^a-zA-Z0-9']+|[^a-zA-Z0-9']+$/g, '');
    const expanded = normalizeDictationTokens(raw);
    if (expanded.length === 0) continue;
    if (expanded.length === 1) {
      out.push({ display: cleanDisplay || expanded[0], norm: expanded[0] });
    } else {
      for (const piece of expanded) {
        out.push({ display: piece, norm: piece });
      }
    }
  }
  return out;
}

function levenshteinDistance(a, b) {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function isTypoMatch(expected, user) {
  if (!expected || !user) return false;
  if (expected === user) return false;
  const maxLen = Math.max(expected.length, user.length);
  if (maxLen <= 2) return false;
  const dist = levenshteinDistance(expected, user);
  if (maxLen <= 5) return dist === 1;
  return dist <= 2 && dist / maxLen <= 0.35;
}

/**
 * Chấm điểm chép chính tả cả câu (Sentence Dictation):
 * - Chuẩn hóa chữ hoa/thường, dấu câu và mở rộng contraction (don't → do not).
 * - Căn chỉnh từng từ bằng DP để gắn trạng thái 'exact' | 'typo' | 'miss'.
 * - Trả về accuracy 0..100, đạt chuẩn tại >= 85% (hoặc khớp hoàn toàn).
 */
export function evaluateSentenceDictation(expectedSentence = '', userInput = '') {
  const expItems = buildDictationDisplayTokens(expectedSentence);
  const userTokens = normalizeDictationTokens(userInput);
  const normalizedExpected = expItems.map((t) => t.norm).join(' ');
  const normalizedUser = userTokens.join(' ');

  if (expItems.length === 0) {
    return {
      accuracy: 0,
      passed: false,
      exactMatch: false,
      tokens: [],
      extraWords: userTokens,
      matchedCount: 0,
      typoCount: 0,
      totalWords: 0,
      normalizedExpected,
      normalizedUser,
    };
  }

  if (userTokens.length === 0) {
    return {
      accuracy: 0,
      passed: false,
      exactMatch: false,
      tokens: expItems.map((item) => ({ word: item.display, userWord: '', status: 'miss' })),
      extraWords: [],
      matchedCount: 0,
      typoCount: 0,
      totalWords: expItems.length,
      normalizedExpected,
      normalizedUser,
    };
  }

  const m = expItems.length;
  const n = userTokens.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 1; i <= m; i++) dp[i][0] = i;
  for (let j = 1; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const e = expItems[i - 1].norm;
      const u = userTokens[j - 1];
      const cost = e === u ? 0 : isTypoMatch(e, u) ? 0.5 : 1;
      dp[i][j] = Math.min(dp[i - 1][j - 1] + cost, dp[i - 1][j] + 1, dp[i][j - 1] + 1);
    }
  }

  const tokens = [];
  const extraWords = [];
  let i = m;
  let j = n;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0) {
      const e = expItems[i - 1].norm;
      const u = userTokens[j - 1];
      const cost = e === u ? 0 : isTypoMatch(e, u) ? 0.5 : 1;
      if (Math.abs(dp[i][j] - (dp[i - 1][j - 1] + cost)) < 1e-6) {
        const status = cost === 0 ? 'exact' : cost < 1 ? 'typo' : 'miss';
        tokens.push({ word: expItems[i - 1].display, userWord: u, status });
        i -= 1;
        j -= 1;
        continue;
      }
    }
    if (i > 0 && Math.abs(dp[i][j] - (dp[i - 1][j] + 1)) < 1e-6) {
      tokens.push({ word: expItems[i - 1].display, userWord: '', status: 'miss' });
      i -= 1;
    } else {
      extraWords.push(userTokens[j - 1]);
      j -= 1;
    }
  }

  tokens.reverse();
  extraWords.reverse();

  const matchedCount = tokens.filter((t) => t.status === 'exact').length;
  const typoCount = tokens.filter((t) => t.status === 'typo').length;
  const credit = matchedCount + typoCount * 0.5;
  const exactMatch = normalizedExpected === normalizedUser;

  let accuracy = 0;
  if (exactMatch) {
    accuracy = 100;
  } else if (credit > 0) {
    const recall = credit / m;
    if (extraWords.length === 0) {
      accuracy = Math.round(recall * 100);
    } else {
      const precision = credit / Math.max(credit, n);
      accuracy = Math.round(((2 * recall * precision) / (recall + precision)) * 100);
    }
  }
  accuracy = Math.max(0, Math.min(100, accuracy));

  return {
    accuracy,
    passed: exactMatch || accuracy >= 85,
    exactMatch,
    tokens,
    extraWords,
    matchedCount,
    typoCount,
    totalWords: m,
    normalizedExpected,
    normalizedUser,
  };
}
