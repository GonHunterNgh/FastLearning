import { parseCardTerm } from './termParser.js';

/**
 * Trả về danh sách chuỗi sẽ gửi lên /api/tts/prefetch cho MỘT thẻ.
 *
 * BẮT BUỘC trùng với text mà playAudio thật sự phát:
 * - mặt trước phát parsed.cleanWord (FlashcardViewer.jsx / LearnMode.jsx)
 * - nút ví dụ phát parsed.exampleText hoặc card.example
 * Nếu lệch thì cache key phía server (md5 của text) sẽ khác nhau và
 * toàn bộ file prefetch thành rác (xem báo cáo audit BUG-1).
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
  push(parsed.exampleText);
  push(card.example);
  return out;
}

/**
 * Gộp words của nhiều thẻ, loại trùng toàn cục.
 * Trả về tối đa 3 phần tử/thẻ * số thẻ (cửa sổ prefetch là 10 thẻ).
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
