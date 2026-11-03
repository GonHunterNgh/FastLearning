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

test('parseImportText: bóc tách bảng Markdown từ ChatGPT (No., Vocabulary, Part of Speech, Vietnamese, Example) không bị dính pos vào nghĩa tiếng Việt', () => {
  const markdownTable = `
| No. | Vocabulary | Part of Speech | Vietnamese Meaning | Example Sentence |
|---|---|---|---|---|
| 1 | conservation | n. | bảo tồn thiên nhiên | Conservation of forests is essential to protect wildlife. |
| 2 | biodegradable | adj. | có thể phân hủy sinh học | Plastic bags are not biodegradable and pollute oceans. |
| 3 | emit | v. | phát ra, thải ra | Factories emit large amounts of harmful gases every day. |
`;

  const result = parseImportText(markdownTable, 'auto', '\n');
  assert.equal(result.length, 3);

  assert.equal(result[0].term, 'conservation');
  assert.equal(result[0].definition, 'bảo tồn thiên nhiên');
  assert.equal(result[0].pos, 'n.');
  assert.equal(result[0].example, 'Conservation of forests is essential to protect wildlife.');

  assert.equal(result[1].term, 'biodegradable');
  assert.equal(result[1].definition, 'có thể phân hủy sinh học');
  assert.equal(result[1].pos, 'adj.');
  assert.equal(result[1].example, 'Plastic bags are not biodegradable and pollute oceans.');

  assert.equal(result[2].term, 'emit');
  assert.equal(result[2].definition, 'phát ra, thải ra');
  assert.equal(result[2].pos, 'v.');
  assert.equal(result[2].example, 'Factories emit large amounts of harmful gases every day.');
});

test('parseImportText: bóc tách bảng Markdown 4 cột chuẩn ChatGPT mới (No., Vocabulary, Vietnamese Meaning, Example Sentence)', () => {
  const markdownTable = `
| No. | Vocabulary | Vietnamese Meaning | Example Sentence |
|---|---|---|---|
| 1 | pitch a tent | Dựng lều | We pitched a tent near the lake. |
| 2 | renewable energy | Năng lượng tái tạo | Renewable energy is the future of power. |
`;

  const result = parseImportText(markdownTable, 'auto', '\n');
  assert.equal(result.length, 2);

  assert.equal(result[0].term, 'pitch a tent');
  assert.equal(result[0].definition, 'Dựng lều');
  assert.equal(result[0].example, 'We pitched a tent near the lake.');
  assert.equal(result[0].example_vi, '');

  assert.equal(result[1].term, 'renewable energy');
  assert.equal(result[1].definition, 'Năng lượng tái tạo');
  assert.equal(result[1].example, 'Renewable energy is the future of power.');
});

test('parseImportText: bóc tách bảng ChatGPT với cụm từ (phr.) không bị dính vào nghĩa tiếng Việt', () => {
  const table = `
| No. | Vocabulary | Part of Speech | Vietnamese Meaning | Example Sentence |
|---|---|---|---|---|
| 1 | pitch a tent | (phr.) | Dựng lều | We pitched a tent near the lake. |
`;

  const result = parseImportText(table, 'auto', '\n');
  assert.equal(result.length, 1);
  assert.equal(result[0].term, 'pitch a tent');
  assert.equal(result[0].definition, 'Dựng lều');
  assert.equal(result[0].pos, 'phr.');
  assert.equal(result[0].example, 'We pitched a tent near the lake.');
});

test('parseImportText: bóc tách bảng 6 cột kèm dịch câu ví dụ (No., Vocabulary, POS, Meaning, Example, Example_VI)', () => {
  const table = `
| No. | Vocabulary | Part of Speech | Vietnamese Meaning | Example Sentence | Example Meaning |
|---|---|---|---|---|---|
| 1 | pitch a tent | phr. | Dựng lều | We pitched a tent near the lake. | Chúng tôi đã dựng lều gần hồ. |
`;

  const result = parseImportText(table, 'auto', '\n');
  assert.equal(result.length, 1);
  assert.equal(result[0].term, 'pitch a tent');
  assert.equal(result[0].definition, 'Dựng lều');
  assert.equal(result[0].pos, 'phr.');
  assert.equal(result[0].example, 'We pitched a tent near the lake.');
  assert.equal(result[0].example_vi, 'Chúng tôi đã dựng lều gần hồ.');
});

test('parseImportText: bóc tách bảng ChatGPT khi copy dạng TSV từ trình duyệt', () => {
  const tsvTable = `No.\tVocabulary\tPart of Speech\tVietnamese Meaning\tExample Sentence
1\tsustainable\tadj.\tbền vững\tWe need to find sustainable sources of energy.
2\tdeforestation\tn.\tnạn phá rừng\tDeforestation threatens many endangered species.`;

  const result = parseImportText(tsvTable, '\t', '\n');
  assert.equal(result.length, 2);

  assert.equal(result[0].term, 'sustainable');
  assert.equal(result[0].definition, 'bền vững');
  assert.equal(result[0].pos, 'adj.');
  assert.equal(result[0].example, 'We need to find sustainable sources of energy.');

  assert.equal(result[1].term, 'deforestation');
  assert.equal(result[1].definition, 'nạn phá rừng');
  assert.equal(result[1].pos, 'n.');
  assert.equal(result[1].example, 'Deforestation threatens many endangered species.');
});

test('parseImportText: tự động nhận diện bảng Markdown ngay cả khi termSep là tab', () => {
  const markdownTable = `
| No. | Vocabulary | Part of Speech | Vietnamese Meaning | Example Sentence |
|---|---|---|---|---|
| 1 | ecosystem | n. | hệ sinh thái | Pollution damages the fragile marine ecosystem. |
`;
  const result = parseImportText(markdownTable, '\t', '\n');
  assert.equal(result.length, 1);
  assert.equal(result[0].term, 'ecosystem');
  assert.equal(result[0].definition, 'hệ sinh thái');
  assert.equal(result[0].pos, 'n.');
  assert.equal(result[0].example, 'Pollution damages the fragile marine ecosystem.');
});

test('parseImportText: bóc tách POS prefix dính liền trong definition "(phr.) Dựng lều"', () => {
  const markdownTable = `
| No. | Vocabulary | Vietnamese Meaning | Example Sentence |
|---|---|---|---|
| 1 | pitch a tent | (phr.) Dựng lều | We pitched a tent near the lake. |
`;
  const result = parseImportText(markdownTable, 'auto', '\n');
  assert.equal(result.length, 1);
  assert.equal(result[0].term, 'pitch a tent');
  assert.equal(result[0].pos, 'phr.');
  assert.equal(result[0].definition, 'Dựng lều');
  assert.equal(result[0].example, 'We pitched a tent near the lake.');
});

test('parseImportText: bóc tách POS tổ hợp [n., v.] và giữ nguyên ô rỗng giữa dòng bảng Markdown pipe', () => {
  const markdownTable = `
| No. | Vocabulary | Part of Speech | Vietnamese Meaning | Example Sentence |
|---|---|---|---|---|
| 1 | work | (n., v.) | làm việc | I work hard every day. |
| 2 | apple | | quả táo | An apple a day keeps the doctor away. |
`;
  const result = parseImportText(markdownTable, 'auto', '\n');
  assert.equal(result.length, 2);

  // Row 1: combination POS
  assert.equal(result[0].term, 'work');
  assert.equal(result[0].pos, 'n., v.');
  assert.equal(result[0].definition, 'làm việc');
  assert.equal(result[0].example, 'I work hard every day.');

  // Row 2: empty POS cell should NOT collapse/shift meaning into POS
  assert.equal(result[1].term, 'apple');
  assert.equal(result[1].pos, '');
  assert.equal(result[1].definition, 'quả táo');
  assert.equal(result[1].example, 'An apple a day keeps the doctor away.');
});

test('parseImportText: ánh xạ chuẩn theo header schema khi thứ tự cột bị đảo', () => {
  const nonStandardTable = `
| No. | Part of Speech | Vocabulary | Example Sentence | Vietnamese Meaning |
|---|---|---|---|---|
| 1 | v. | run | He runs fast. | chạy bộ |
`;
  const result = parseImportText(nonStandardTable, 'auto', '\n');
  assert.equal(result.length, 1);
  assert.equal(result[0].term, 'run');
  assert.equal(result[0].pos, 'v.');
  assert.equal(result[0].definition, 'chạy bộ');
  assert.equal(result[0].example, 'He runs fast.');
});


