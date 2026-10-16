import { parseCardTerm, cleanExampleForTTS } from './termParser.js';

/**
 * Trả về danh sách chuỗi sẽ gửi lên /api/tts/prefetch cho MỘT thẻ.
 *
 * BẮT BUỘC trùng với text mà playAudio thật sự phát:
 * - mặt trước phát parsed.cleanWord (LearnMode.jsx)
 * - câu ví dụ phát cleanExampleForTTS(example)
 */
export function buildPrefetchWords(card) {
  if (!card || typeof card.term !== 'string' || !card.term.trim()) return [];
  const parsed = parseCardTerm(card.term);
  const out = [];
  const push = (value) => {
    const v = (value || '').trim();
    if (v && !out.includes(v)) out.push(v);
  };
  push(parsed.cleanWord);

  const rawExamples = [parsed.exampleText, card.example];
  for (const ex of rawExamples) {
    if (ex && typeof ex === 'string') {
      const cleanEx = cleanExampleForTTS(ex);
      if (cleanEx) push(cleanEx);
    }
  }

  return out;
}

/**
 * Gộp words của nhiều thẻ, loại trùng toàn cục.
 * Trả về tối đa 1 phần tử/thẻ * số thẻ (cửa sổ prefetch là 10 thẻ).
 */
export function buildPrefetchWordsForCards(cards) {
  const out = [];
  if (!Array.isArray(cards)) return out;
  for (const card of cards) {
    for (const word of buildPrefetchWords(card)) {
      if (!out.includes(word)) out.push(word);
    }
  }
  return out;
}
