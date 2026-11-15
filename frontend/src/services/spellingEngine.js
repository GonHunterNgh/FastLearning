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
