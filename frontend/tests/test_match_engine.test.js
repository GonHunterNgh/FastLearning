import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateMatchTiles,
  generateMatchTilesPaged,
  checkMatch,
  formatTime,
  evaluateHighScore,
} from '../src/services/matchEngine.js';

test('TDD: generateMatchTiles produces 2x tiles with matching pairs and shuffled order', () => {
  const sampleCards = [
    { id: 'c1', term: 'apple (n)', definition: 'quả táo' },
    { id: 'c2', term: 'dog (n)', definition: 'con chó' },
    { id: 'c3', term: 'run (v)', definition: 'chạy' },
    { id: 'c4', term: 'beautiful (adj)', definition: 'xinh đẹp' },
    { id: 'c5', term: 'fast (adv)', definition: 'nhanh nhẹn' },
    { id: 'c6', term: 'book (n)', definition: 'quyển sách' },
    { id: 'c7', term: 'water (n)', definition: 'nước' },
  ];

  const tiles = generateMatchTiles(sampleCards, 6);

  assert.equal(tiles.length, 12, 'Must generate exactly 12 tiles (6 pairs)');

  const termTiles = tiles.filter((t) => t.type === 'term');
  const defTiles = tiles.filter((t) => t.type === 'def');

  assert.equal(termTiles.length, 6, 'Must have 6 term tiles');
  assert.equal(defTiles.length, 6, 'Must have 6 def tiles');

  // Verify all IDs are unique
  const uniqueIds = new Set(tiles.map((t) => t.id));
  assert.equal(uniqueIds.size, 12, 'All tile IDs must be unique');

  // Verify each term has a corresponding definition
  for (const termTile of termTiles) {
    const matchingDef = defTiles.find((d) => d.cardId === termTile.cardId);
    assert.ok(matchingDef, `Matching definition must exist for card ${termTile.cardId}`);
  }

  // Verify small deck handling (only 3 cards available)
  const smallDeck = sampleCards.slice(0, 3);
  const smallTiles = generateMatchTiles(smallDeck, 6);
  assert.equal(smallTiles.length, 6, 'Deck with 3 cards must produce 6 tiles');
});

test('TDD: paging covers full deck without overlap', () => {
  const cards = Array.from({ length: 10 }, (_, i) => ({ id: 'c' + i, term: 'w' + i, definition: 'd' + i }));
  const p1 = generateMatchTiles(cards.slice(0, 6), 6);
  assert.equal(p1.length, 12);

  const page1 = generateMatchTilesPaged(cards, 6, 0);
  const page2 = generateMatchTilesPaged(cards, 6, 6);
  assert.equal(page1.length, 12, 'First page must have 12 tiles (6 pairs)');
  assert.equal(page2.length, 8, 'Second page must have 8 tiles (4 remaining pairs)');

  const ids1 = new Set(page1.map((t) => t.cardId));
  const ids2 = new Set(page2.map((t) => t.cardId));
  assert.equal(ids1.size, 6);
  assert.equal(ids2.size, 4);
  for (const id of ids2) {
    assert.ok(!ids1.has(id), `Card ${id} must not overlap across pages`);
  }
  assert.equal(new Set([...ids1, ...ids2]).size, 10, 'Two pages must cover the full 10-card deck');
});

test('TDD: checkMatch correctly verifies matching term and definition', () => {
  const tileTerm1 = { id: 't-c1', cardId: 'c1', type: 'term', text: 'apple' };
  const tileDef1 = { id: 'd-c1', cardId: 'c1', type: 'def', text: 'quả táo' };
  const tileTerm2 = { id: 't-c2', cardId: 'c2', type: 'term', text: 'dog' };
  const tileDef2 = { id: 'd-c2', cardId: 'c2', type: 'def', text: 'con chó' };

  // Correct match: same cardId, different type
  assert.equal(checkMatch(tileTerm1, tileDef1), true, 'Same cardId and different type must match');
  assert.equal(checkMatch(tileDef1, tileTerm1), true, 'Order of arguments should not matter');

  // Mismatch: different cardId
  assert.equal(checkMatch(tileTerm1, tileDef2), false, 'Different cardIds must not match');

  // Same type: both terms
  assert.equal(checkMatch(tileTerm1, tileTerm2), false, 'Both terms must not match');

  // Same tile clicked twice
  assert.equal(checkMatch(tileTerm1, tileTerm1), false, 'Clicking same tile must not match');

  // Null / undefined safety
  assert.equal(checkMatch(null, tileDef1), false);
  assert.equal(checkMatch(tileTerm1, undefined), false);
});

test('TDD: formatTime converts milliseconds to readable seconds', () => {
  assert.equal(formatTime(0), '0.0s');
  assert.equal(formatTime(8500), '8.5s');
  assert.equal(formatTime(14230), '14.2s');
  assert.equal(formatTime(65800), '65.8s');
});

test('TDD: evaluateHighScore determines new personal records', () => {
  // First time ever playing
  const firstPlay = evaluateHighScore(null, 12500);
  assert.equal(firstPlay.isNewRecord, true);
  assert.equal(firstPlay.bestTime, 12500);

  // Faster run -> New record!
  const fasterPlay = evaluateHighScore(12500, 9800);
  assert.equal(fasterPlay.isNewRecord, true);
  assert.equal(fasterPlay.bestTime, 9800);

  // Slower run -> Keep existing record
  const slowerPlay = evaluateHighScore(9800, 15000);
  assert.equal(slowerPlay.isNewRecord, false);
  assert.equal(slowerPlay.bestTime, 9800);
});

test('TDD: generateMatchTiles uses shortMeaningVi and truncates overly long fallback definitions', () => {
  const cards = [
    {
      id: 'lib:abolish__v',
      term: 'abolish (v)',
      shortMeaningVi: 'bãi bỏ, xóa bỏ',
      definition: 'chính thức chấm dứt một đạo luật, hệ thống hoặc thực hành lâu đời',
    },
    {
      id: 'u-long',
      term: 'ephemeral (adj)',
      definition: 'chỉ tồn tại hoặc kéo dài trong một khoảng thời gian rất ngắn ngủi rồi nhanh chóng biến mất',
    },
  ];
  const tiles = generateMatchTiles(cards, 2);
  const defAbolish = tiles.find((t) => t.type === 'def' && t.cardId === 'lib:abolish__v');
  const defLong = tiles.find((t) => t.type === 'def' && t.cardId === 'u-long');
  assert.equal(defAbolish.text, 'bãi bỏ, xóa bỏ');
  assert.ok(defLong.text.length <= 53, `Expected compact tile text <= 53 chars, got ${defLong.text.length}`);
  assert.ok(defLong.text.endsWith('…'));
});
