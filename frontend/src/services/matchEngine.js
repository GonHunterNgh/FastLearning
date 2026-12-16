import { getCompactCardMeaning } from './cardMeaningResolver.js';

/**
 * Match Game (Ghép Thẻ Nối Từ) Engine
 * Quản lý sinh thẻ, xáo trộn, kiểm tra cặp trùng khớp và tính điểm kỷ lục.
 */

const STORAGE_KEY_MATCH_HIGHSCORES = 'quizlet_match_highscores_v1';

/**
 * Thuật toán xáo trộn Fisher-Yates
 */
function shuffleArray(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Sinh danh sách các ô ghép cặp (Tiles) từ danh sách từ vựng.
 * Mỗi từ vựng sinh 2 ô: 1 ô Thuật ngữ tiếng Anh và 1 ô Định nghĩa.
 * @param {Array} cards - Danh sách thẻ từ vựng
 * @param {number} pairCount - Số cặp từ cần ghép (mặc định 6 cặp = 12 ô)
 */
export function generateMatchTiles(cards = [], pairCount = 6) {
  if (!Array.isArray(cards) || cards.length === 0) {
    return [];
  }

  // Dedup card ids and filter out blank/missing terms or definitions
  const seen = new Set();
  const uniqueCards = cards.filter((c) => {
    if (!c || !c.id || seen.has(c.id)) return false;
    const hasTerm = typeof c.term === 'string' ? c.term.trim().length > 0 : Boolean(c.term);
    const hasDef = getCompactCardMeaning(c, 52).length > 0;
    if (!hasTerm || !hasDef) return false;
    seen.add(c.id);
    return true;
  });

  if (uniqueCards.length === 0) return [];

  // Chọn ngẫu nhiên pairCount thẻ từ bộ từ
  const shuffledCards = shuffleArray(uniqueCards);
  const selectedCards = shuffledCards.slice(0, Math.min(uniqueCards.length, pairCount));

  const tiles = [];

  for (const card of selectedCards) {
    // Ô Thuật ngữ tiếng Anh
    tiles.push({
      id: `term-${card.id}`,
      cardId: card.id,
      type: 'term',
      text: card.term,
      ipa: card.ipa || '',
      pos: card.pos || null,
    });

    // Ô Định nghĩa tiếng Việt (ưu tiên nghĩa ngắn shortMeaningVi, tự cắt gọn khi quá dài)
    tiles.push({
      id: `def-${card.id}`,
      cardId: card.id,
      type: 'def',
      text: getCompactCardMeaning(card, 52) || card.definition,
      imageUrl: card.imageUrl || null,
    });
  }

  // Xáo trộn ngẫu nhiên toàn bộ 12 ô
  return shuffleArray(tiles);
}

/**
 * Sinh tiles theo trang (paging) để phủ hết deck qua nhiều ván.
 * Cắt lát deterministic `cards.slice(offset, offset + pairCount)` rồi mới
 * xáo trộn trong trang → các trang không overlap, phủ kín full deck.
 * @param {Array} cards - Danh sách thẻ từ vựng
 * @param {number} pairCount - Số cặp mỗi ván
 * @param {number} offset - Vị trí bắt đầu trang
 */
export function generateMatchTilesPaged(cards = [], pairCount = 6, offset = 0) {
  if (!Array.isArray(cards) || cards.length === 0) {
    return [];
  }
  const page = cards.slice(offset, offset + pairCount);
  return generateMatchTiles(page, pairCount);
}

/**
 * Kiểm tra xem 2 ô được chọn có phải là 1 cặp chính xác hay không.
 * Điều kiện: Cùng cardId, khác type, và không phải cùng 1 ô bấm 2 lần.
 */
export function checkMatch(tileA, tileB) {
  if (!tileA || !tileB) return false;
  if (tileA.id === tileB.id) return false;
  return tileA.cardId === tileB.cardId && tileA.type !== tileB.type;
}

/**
 * Định dạng mili-giây sang chuỗi thời gian hiển thị (ví dụ: 14250 -> '14.2s')
 */
export function formatTime(ms = 0) {
  const seconds = (Math.max(0, ms) / 1000).toFixed(1);
  return `${seconds}s`;
}

/**
 * So sánh thời gian vừa hoàn thành với kỷ lục trước đó.
 */
export function evaluateHighScore(currentBest, newTime) {
  if (currentBest === null || currentBest === undefined || currentBest === 0) {
    return { isNewRecord: true, bestTime: newTime };
  }

  if (newTime < currentBest) {
    return { isNewRecord: true, bestTime: newTime };
  }

  return { isNewRecord: false, bestTime: currentBest };
}

/**
 * Lấy kỷ lục thời gian ngắn nhất của học phần từ localStorage
 */
export function getSetHighScore(setId) {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_MATCH_HIGHSCORES);
    if (!raw) return null;
    const scores = JSON.parse(raw);
    return scores[setId] || null;
  } catch (e) {
    return null;
  }
}

/**
 * Lưu kỷ lục thời gian của học phần vào localStorage nếu đạt kỷ lục mới
 */
export function saveSetHighScore(setId, newTimeMs) {
  try {
    const currentBest = getSetHighScore(setId);
    const evaluation = evaluateHighScore(currentBest, newTimeMs);

    if (evaluation.isNewRecord) {
      const raw = localStorage.getItem(STORAGE_KEY_MATCH_HIGHSCORES);
      const scores = raw ? JSON.parse(raw) : {};
      scores[setId] = newTimeMs;
      localStorage.setItem(STORAGE_KEY_MATCH_HIGHSCORES, JSON.stringify(scores));
    }

    return evaluation;
  } catch (e) {
    console.error('Error saving match high score', e);
    const persistedBest = getSetHighScore(setId);
    return { isNewRecord: false, bestTime: persistedBest !== undefined ? persistedBest : null };
  }
}
