/**
 * Dictation & Spelling Mode Engine
 * Quản lý bóc tách từ mục tiêu, so khớp chính tả, diff ký tự và gợi ý chữ cái (Hint).
 */

/**
 * Trích xuất từ vựng chính (Headword) từ chuỗi term có chứa POS tag và ví dụ
 * Ví dụ: "adapt (v)\nThis movie was adapted from a novel." -> "adapt"
 */
export function getTargetSpellingWord(term = '') {
  if (!term) return '';

  // Lấy dòng đầu tiên trước dấu xuống dòng
  const firstLine = term.split('\n')[0].trim();

  // Bóc tách nhãn loại từ trong ngoặc đơn ở cuối chuỗi
  const cleaned = firstLine.replace(/\s*\([^)]*\)\s*$/, '').trim();

  return cleaned;
}

/**
 * So sánh chính tả giữa văn bản người dùng gõ và từ mục tiêu
 * Bỏ qua khoảng trắng thừa và không phân biệt chữ hoa / chữ thường.
 */
export function checkSpelling(userInput, targetWord) {
  if (!userInput || !targetWord) return false;
  return userInput.trim().toLowerCase() === targetWord.trim().toLowerCase();
}

/**
 * So khớp từng ký tự để phân tích lỗi chính tả (Diff Tokens)
 * Phân loại: 'correct' (đúng), 'wrong' (sai ký tự), 'missing' (thiếu), 'extra' (thừa).
 */
export function diffSpelling(userInput = '', targetWord = '') {
  const user = (userInput || '').trim().toLowerCase();
  const target = (targetWord || '').trim().toLowerCase();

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

  try {
    // 1. Ưu tiên khớp chính xác nguyên mẫu hoặc cụm từ (Word Boundary)
    const exactRegex = new RegExp(`\\b${cleanTarget}\\b`, 'gi');
    if (exactRegex.test(sentence)) {
      return sentence.replace(exactRegex, '[ _____ ]');
    }

    // 2. Với từ đơn dài > 4 ký tự, thử các dạng biến thể thì tiếng Anh chuẩn (s, es, ed, ing, d)
    const firstWord = cleanTarget.split(' ')[0];
    if (firstWord.length > 4) {
      const inflectedRegex = new RegExp(`\\b${firstWord}(?:s|es|ed|ing|d)?\\b`, 'gi');
      if (inflectedRegex.test(sentence)) {
        return sentence.replace(inflectedRegex, '[ _____ ]');
      }
    }
  } catch (e) {
    // Fallback nếu regex lỗi ký tự đặc biệt
  }

  return sentence;
}
