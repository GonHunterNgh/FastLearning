import test from 'node:test';
import assert from 'node:assert/strict';

import {
  initCardSRS,
  isCardDue,
  getDueCards,
  calculateNextReview,
  getSRSStats,
} from '../src/services/srsEngine.js';

import {
  generateMatchTiles,
  checkMatch,
  formatTime,
  evaluateHighScore,
} from '../src/services/matchEngine.js';

import {
  getTargetSpellingWord,
  checkSpelling,
  diffSpelling,
  getHintMask,
  maskTargetWordInSentence,
} from '../src/services/spellingEngine.js';

import {
  createFolder,
  updateFolder,
  deleteFolder,
  assignSetToFolder,
  removeSetFromFolder,
  exportToAnkiTSV,
  exportToCSV,
  exportToJSON,
  importFromJSON,
} from '../src/services/exportFolderEngine.js';

test('DEEP AUDIT [SRS SM-2]: Boundary conditions and floor limits', () => {
  // 1. Kiểm tra EaseFactor floor (sàn tối thiểu 1.30 không bao giờ bị tụt lùi)
  let card = initCardSRS({ id: 'c-stress' }, '2026-09-19');
  for (let i = 0; i < 20; i++) {
    const next = calculateNextReview(card.srs, 0, '2026-09-19'); // Rating 0 liên tục
    card.srs = next;
    assert.ok(card.srs.easeFactor >= 1.30, `EF must not drop below 1.30, got ${card.srs.easeFactor}`);
    assert.strictEqual(card.srs.interval, 1);
    assert.strictEqual(card.srs.repetition, 0);
  }

  // 2. Kiểm tra chu kỳ tăng trưởng liên tục qua các ngày không bị tràn số hoặc NaN
  let growingCard = initCardSRS({ id: 'c-growth' }, '2026-10-01');
  for (let i = 1; i <= 10; i++) {
    const simDate = `2026-10-${String(i * 3).padStart(2, '0')}`;
    const next = calculateNextReview(growingCard.srs, 2, simDate); // Rating 2 (Good/Thuộc) qua các ngày
    growingCard.srs = next;
    assert.ok(!Number.isNaN(growingCard.srs.interval));
    assert.ok(!Number.isNaN(growingCard.srs.easeFactor));
    assert.ok(growingCard.srs.interval > 0);
  }
  assert.strictEqual(growingCard.srs.state, 'mastered');
});

test('DEEP AUDIT [Match Game]: Unorthodox inputs and anti-cheat checks', () => {
  // 1. Thẻ ít hơn 6 thẻ vẫn tạo được bộ ghép mà không crash
  const smallDeck = [
    { id: '1', term: 'Apple', definition: 'Quả táo' },
    { id: '2', term: 'Banana', definition: 'Quả chuối' },
  ];
  const tiles = generateMatchTiles(smallDeck, 6);
  assert.strictEqual(tiles.length, 4); // 2 pairs * 2 = 4 tiles

  // 2. Chống double-click: Click 2 lần vào cùng 1 ô
  const tileA = tiles[0];
  assert.strictEqual(checkMatch(tileA, tileA), false);

  // 3. Click 2 ô cùng loại (2 thuật ngữ tiếng Anh)
  const tileTerm1 = { cardId: '1', type: 'term', content: 'Apple' };
  const tileTerm2 = { cardId: '2', type: 'term', content: 'Banana' };
  assert.strictEqual(checkMatch(tileTerm1, tileTerm2), false);

  // 4. Click 2 ô cùng loại (2 định nghĩa tiếng Việt)
  const tileDef1 = { cardId: '1', type: 'def', content: 'Quả táo' };
  const tileDef2 = { cardId: '2', type: 'def', content: 'Quả chuối' };
  assert.strictEqual(checkMatch(tileDef1, tileDef2), false);
});

test('DEEP AUDIT [Spelling Mode]: Complex terms, symbols, and token diffing', () => {
  // 1. Trích xuất headword phức tạp có phrasal verb, ký hiệu gạch ngang và câu dài
  const complexTerm = "state-of-the-art (adj)\nThis is a state-of-the-art machine.";
  const cleanWord = getTargetSpellingWord(complexTerm);
  assert.strictEqual(cleanWord, "state-of-the-art");

  // 2. So sánh gõ từ có khoảng trắng thừa và ký tự đặc biệt
  assert.strictEqual(checkSpelling("  state-of-the-art  ", "state-of-the-art"), true);

  // 3. Diffing: Người dùng gõ thừa ký tự ở cuối
  const diffTokens = diffSpelling("applepie", "apple");
  assert.ok(Array.isArray(diffTokens));
  const extraTokens = diffTokens.filter((t) => t.status === 'extra');
  assert.strictEqual(extraTokens.length, 3); // 'p', 'i', 'e' thừa

  // 4. Diffing: Người dùng gõ thiếu ký tự ở giữa
  const diffMissing = diffSpelling("aple", "apple");
  const missingTokens = diffMissing.filter((t) => t.status === 'missing');
  assert.strictEqual(missingTokens.length, 1);

  // 5. Mặt nạ che câu khi từ có dạng chia thì (e.g. was adapted from)
  const sentence = "This movie was adapted from a famous novel.";
  const masked = maskTargetWordInSentence(sentence, "adapt");
  assert.ok(masked.includes("[ _____ ]"), `Expected masked word in sentence, got: ${masked}`);
});

test('DEEP AUDIT [Export & Folders]: Injection resistance and RFC 4180 compliance', () => {
  // 1. Học phần chứa ký tự nguy hiểm: Tab, Dấu ngoặc kép, Dấu phẩy, HTML tag
  const dangerousSet = {
    title: 'Deck "Đặc biệt" & <script>alert(1)</script>',
    cards: [
      {
        id: 'c-danger',
        term: 'quote "hello" and tab \t here',
        definition: 'comma, "inner quote" and \n newline',
        ipa: '/test/',
        imageUrl: 'https://images.unsplash.com/photo-123.jpg',
      },
    ],
  };

  // 2. Anki TSV: Tuyệt đối không được chứa raw tab (\t) bên trong trường
  const ankiTsv = exportToAnkiTSV(dangerousSet);
  const [row] = ankiTsv.split('\n');
  const columns = row.split('\t');
  assert.strictEqual(columns.length, 2, 'Anki TSV must have strictly 2 columns separated by 1 tab');
  assert.ok(columns[0].includes('quote "hello" and tab   here'));
  assert.ok(columns[0].includes('<img src="https://images.unsplash.com/photo-123.jpg">'));
  assert.ok(columns[1].includes('comma, "inner quote" and <br> newline'));

  // 3. CSV RFC 4180: Bắt buộc escape "" và bọc trong quotes
  const csv = exportToCSV(dangerousSet);
  const csvLines = csv.split('\n');
  assert.ok(csvLines[0].startsWith('"Term","IPA"'));
  assert.ok(csv.includes('""hello""'));
  assert.ok(csv.includes('""inner quote""'));

  // 4. Khôi phục JSON độc hại / lỗi cú pháp: Bắt buộc ném Exception an toàn
  assert.throws(() => importFromJSON(''), /lỗi cú pháp/i);
  assert.throws(() => importFromJSON('{"not_sets": []}'), /Cấu trúc bản sao lưu không hợp lệ/i);
  assert.throws(() => importFromJSON('{"sets": "not_an_array"}'), /Cấu trúc bản sao lưu không hợp lệ/i);
});
