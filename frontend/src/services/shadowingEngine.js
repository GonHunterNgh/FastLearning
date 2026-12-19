import { cleanTextForTTS, parseCardTerm, parseDefinitionContent, sanitizeDisplayIpa } from './termParser.js';
import { getPrimaryCardMeaning } from './cardMeaningResolver.js';

const CONTRACTIONS = new Map([
  ["aren't", 'are not'],
  ["can't", 'cannot'],
  ["couldn't", 'could not'],
  ["didn't", 'did not'],
  ["doesn't", 'does not'],
  ["don't", 'do not'],
  ["hadn't", 'had not'],
  ["hasn't", 'has not'],
  ["haven't", 'have not'],
  ["he'd", 'he would'],
  ["he'll", 'he will'],
  ["he's", 'he is'],
  ["i'd", 'i would'],
  ["i'll", 'i will'],
  ["i'm", 'i am'],
  ["i've", 'i have'],
  ["isn't", 'is not'],
  ["it's", 'it is'],
  ["let's", 'let us'],
  ["mustn't", 'must not'],
  ["she'd", 'she would'],
  ["she'll", 'she will'],
  ["she's", 'she is'],
  ["shouldn't", 'should not'],
  ["that's", 'that is'],
  ["there's", 'there is'],
  ["they'd", 'they would'],
  ["they'll", 'they will'],
  ["they're", 'they are'],
  ["they've", 'they have'],
  ["wasn't", 'was not'],
  ["we'd", 'we would'],
  ["we'll", 'we will'],
  ["we're", 'we are'],
  ["we've", 'we have'],
  ["weren't", 'were not'],
  ["what's", 'what is'],
  ["where's", 'where is'],
  ["who's", 'who is'],
  ["won't", 'will not'],
  ["wouldn't", 'would not'],
  ["you'd", 'you would'],
  ["you'll", 'you will'],
  ["you're", 'you are'],
  ["you've", 'you have'],
]);

/**
 * Trả về SpeechRecognition constructor gốc của trình duyệt (hoặc null nếu không hỗ trợ).
 */
export function getSpeechRecognitionCtor(win = typeof window !== 'undefined' ? window : null) {
  if (!win) return null;
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

/**
 * Kiểm tra trình duyệt có hỗ trợ Web Speech API SpeechRecognition không.
 */
export function isSpeechRecognitionSupported(win = typeof window !== 'undefined' ? window : null) {
  return Boolean(getSpeechRecognitionCtor(win));
}

/**
 * Chuẩn hóa chuỗi tiếng Anh cho so khớp phát âm:
 * - Chuyển chữ thường
 * - Chuẩn hóa dấu nháy cong & mở rộng contraction phổ biến (don't -> do not)
 * - Loại bỏ dấu câu và khoảng trắng thừa
 */
export function normalizeSpeechText(text) {
  if (!text) return '';
  let normalized = String(text)
    .toLowerCase()
    .replace(/[\u2018\u2019\u2032`]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014-]/g, ' ');

  // Expand English contractions before stripping remaining apostrophes/punctuation
  normalized = normalized.replace(/\b[a-z]+'[a-z]+\b/g, (token) => CONTRACTIONS.get(token) || token);

  return normalized
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Tách văn bản thành các token chuẩn hóa để so khớp từng từ.
 */
export function tokenizeSpeechText(text) {
  const norm = normalizeSpeechText(text);
  return norm ? norm.split(' ').filter(Boolean) : [];
}

/**
 * Tách các từ gốc để hiển thị kèm bản chuẩn hóa tương ứng (giữ nguyên viết hoa/dấu gọn).
 */
function buildDisplayTargetTokens(targetText) {
  const rawWords = String(targetText || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const displayTokens = [];

  for (const rawWord of rawWords) {
    const cleanDisplay = rawWord.replace(/^[^a-zA-Z0-9']+|[^a-zA-Z0-9']+$/g, '');
    const expanded = tokenizeSpeechText(rawWord);
    if (expanded.length === 0) continue;
    if (expanded.length === 1) {
      displayTokens.push({
        word: cleanDisplay || expanded[0],
        normalized: expanded[0],
      });
    } else {
      // Contraction expanded to multiple tokens (e.g. "don't" -> ["do", "not"])
      for (const piece of expanded) {
        displayTokens.push({
          word: piece,
          normalized: piece,
        });
      }
    }
  }
  return displayTokens;
}

/**
 * Đánh giá phát âm / shadowing theo từng từ bằng thuật toán LCS (Longest Common Subsequence).
 * Trả về điểm chính xác 0–100% cùng mảng token match/miss để tô màu xanh/đỏ.
 */
export function evaluateShadowing(targetText, spokenTranscript) {
  const targetItems = buildDisplayTargetTokens(targetText);
  const spokenTokens = tokenizeSpeechText(spokenTranscript);
  const normalizedTarget = targetItems.map((t) => t.normalized).join(' ');
  const normalizedSpoken = spokenTokens.join(' ');

  if (targetItems.length === 0) {
    return {
      accuracy: 0,
      passed: false,
      grade: 'retry',
      matchedCount: 0,
      totalTargetWords: 0,
      tokens: [],
      extraWords: spokenTokens,
      normalizedTarget,
      normalizedSpoken,
    };
  }

  if (spokenTokens.length === 0) {
    return {
      accuracy: 0,
      passed: false,
      grade: 'retry',
      matchedCount: 0,
      totalTargetWords: targetItems.length,
      tokens: targetItems.map((item) => ({
        word: item.word,
        normalized: item.normalized,
        status: 'miss',
      })),
      extraWords: [],
      normalizedTarget,
      normalizedSpoken,
    };
  }

  const m = targetItems.length;
  const n = spokenTokens.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (targetItems[i - 1].normalized === spokenTokens[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
  }

  const matchedTargetIndices = new Set();
  const matchedSpokenIndices = new Set();
  let i = m;
  let j = n;
  while (i > 0 && j > 0) {
    if (targetItems[i - 1].normalized === spokenTokens[j - 1]) {
      matchedTargetIndices.add(i - 1);
      matchedSpokenIndices.add(j - 1);
      i--;
      j--;
    } else if (dp[i - 1][j] >= dp[i][j - 1]) {
      i--;
    } else {
      j--;
    }
  }

  const matchedCount = matchedTargetIndices.size;
  const tokens = targetItems.map((item, idx) => ({
    word: item.word,
    normalized: item.normalized,
    status: matchedTargetIndices.has(idx) ? 'match' : 'miss',
  }));
  const extraWords = spokenTokens.filter((_, idx) => !matchedSpokenIndices.has(idx));

  let accuracy = 0;
  if (matchedCount > 0) {
    const recall = matchedCount / m;
    if (extraWords.length === 0) {
      accuracy = Math.round(recall * 100);
    } else {
      const precision = matchedCount / n;
      accuracy = Math.round(((2 * recall * precision) / (recall + precision)) * 100);
    }
  }

  const passed = accuracy >= 80;
  const grade = accuracy >= 90 ? 'excellent' : accuracy >= 70 ? 'good' : 'retry';

  return {
    accuracy,
    passed,
    grade,
    matchedCount,
    totalTargetWords: m,
    tokens,
    extraWords,
    normalizedTarget,
    normalizedSpoken,
  };
}

/**
 * Trích xuất nội dung chuẩn sạch (từ, câu ví dụ, IPA, nghĩa) cho 1 thẻ Shadowing.
 */
export function getShadowingPrompt(card, mode = 'word') {
  if (!card) {
    return {
      word: '',
      sentence: '',
      ipa: '',
      meaning: '',
      posTag: '',
      targetText: '',
      hasExample: false,
    };
  }
  const parsed = parseCardTerm(card.term || '');
  const parsedDef = parseDefinitionContent(card.definition || '', card.term || '');
  const word = cleanTextForTTS(parsed?.cleanWord || card.word || card.term || '');
  const rawSentence = String(card.example || parsed?.exampleText || parsedDef?.exampleText || '').trim();
  const sentence = rawSentence ? cleanTextForTTS(rawSentence) : '';
  const rawIpa = card.ipa || parsed?.inlineIpa || parsedDef?.ipa || '';
  const ipa = sanitizeDisplayIpa(rawIpa, word);
  const meaning = getPrimaryCardMeaning(card) || parsedDef?.cleanDef || card.definition || '';
  const posTag = parsed?.pos?.tag || card.pos || '';
  const hasExample = Boolean(sentence);
  const targetText = mode === 'sentence' && hasExample ? sentence : word;

  return {
    word,
    sentence,
    ipa,
    meaning,
    posTag,
    targetText,
    hasExample,
  };
}

/**
 * Chuẩn hóa mã giọng từ Web Speech locale ('en-GB' / 'en-US') sang API accent ('uk' / 'us').
 */
export function normalizeAccentCode(speechLang = 'en-US') {
  return String(speechLang || '').toLowerCase().includes('gb') || String(speechLang || '').toLowerCase() === 'uk'
    ? 'uk'
    : 'us';
}
