import test from 'node:test';
import assert from 'node:assert/strict';
import { parseImportText } from '../src/services/importParser.js';

test('parseImportText: dán 3 cột tab tách đúng Term, Definition, Example', () => {
  const input = 'environmental education\tgiáo dục môi trường\tMany IELTS essays examine environmental education.';
  const result = parseImportText(input, '\t', '\n');

  assert.equal(result.length, 1);
  const card = result[0];
  assert.equal(card.term, 'environmental education');
  assert.equal(card.definition, 'giáo dục môi trường');
  assert.equal(card.example, 'Many IELTS essays examine environmental education.');
  assert.equal(card.ipa, '');
  assert.equal(card.isStarred, false);
  assert.ok(typeof card.id === 'string' && card.id.length > 0);
});

test('parseImportText: dán 2 cột chuẩn tab có example là chuỗi rỗng', () => {
  const input = 'clean air\tkhông khí sạch';
  const result = parseImportText(input, '\t', '\n');

  assert.equal(result.length, 1);
  const card = result[0];
  assert.equal(card.term, 'clean air');
  assert.equal(card.definition, 'không khí sạch');
  assert.equal(card.example, '');
});

test('parseImportText: chế độ auto nhận diện tab và bóc tách 3 cột', () => {
  const input = 'sustainable energy\tnăng lượng bền vững\tSolar power is an example of sustainable energy.';
  const result = parseImportText(input, 'auto', '\n');

  assert.equal(result.length, 1);
  const card = result[0];
  assert.equal(card.term, 'sustainable energy');
  assert.equal(card.definition, 'năng lượng bền vững');
  assert.equal(card.example, 'Solar power is an example of sustainable energy.');
});

test('parseImportText: chế độ auto nhận diện dấu gạch ngang ( - ) 2 cột và 3 cột', () => {
  const input2Col = 'greenhouse effect - hiệu ứng nhà kính';
  const result2 = parseImportText(input2Col, 'auto', '\n');
  assert.equal(result2.length, 1);
  assert.equal(result2[0].term, 'greenhouse effect');
  assert.equal(result2[0].definition, 'hiệu ứng nhà kính');
  assert.equal(result2[0].example, '');

  const input3Col = 'carbon footprint - dấu chân carbon - We should reduce our carbon footprint.';
  const result3 = parseImportText(input3Col, 'auto', '\n');
  assert.equal(result3.length, 1);
  assert.equal(result3[0].term, 'carbon footprint');
  assert.equal(result3[0].definition, 'dấu chân carbon');
  assert.equal(result3[0].example, 'We should reduce our carbon footprint.');
});

test('parseImportText: làm sạch dấu ngoặc kép thừa khi copy từ Excel/CSV', () => {
  const input = '"environmental education"\t"giáo dục môi trường"\t"Many IELTS essays examine environmental education."';
  const result = parseImportText(input, '\t', '\n');

  assert.equal(result.length, 1);
  const card = result[0];
  assert.equal(card.term, 'environmental education');
  assert.equal(card.definition, 'giáo dục môi trường');
  assert.equal(card.example, 'Many IELTS essays examine environmental education.');
});

test('parseImportText: xử lý nhiều dòng và bỏ qua dòng trống', () => {
  const input = `
environmental education\tgiáo dục môi trường\tMany IELTS essays examine environmental education.

clean air\tkhông khí sạch\t

fossil fuel\tnhiên liệu hoá thạch\tBurning fossil fuels causes global warming.
`;
  const result = parseImportText(input, '\t', '\n');

  assert.equal(result.length, 3);
  assert.equal(result[0].term, 'environmental education');
  assert.equal(result[1].term, 'clean air');
  assert.equal(result[1].example, '');
  assert.equal(result[2].term, 'fossil fuel');
  assert.equal(result[2].example, 'Burning fossil fuels causes global warming.');
});

test('parseImportText: trả về mảng rỗng khi input rỗng', () => {
  assert.deepEqual(parseImportText('', '\t', '\n'), []);
  assert.deepEqual(parseImportText('   \n\n  ', '\t', '\n'), []);
  assert.deepEqual(parseImportText(null, '\t', '\n'), []);
});
