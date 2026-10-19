import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChatGPTVocabPrompt } from '../src/services/chatgptPromptBuilder.js';

test('buildChatGPTVocabPrompt: tạo đúng cấu trúc prompt với chủ đề, trình độ, số lượng', () => {
  const prompt = buildChatGPTVocabPrompt('Environment & Climate Change', 'B2', 25);

  assert.ok(prompt.includes('- Chủ đề: Environment & Climate Change'));
  assert.ok(prompt.includes('- Trình độ: B2'));
  assert.ok(prompt.includes('- Số lượng: 25'));
  assert.ok(prompt.includes('Bạn là một giáo viên tiếng Anh chuyên xây dựng bảng từ vựng theo chủ đề, phù hợp với người học IELTS.'));
  assert.ok(prompt.includes('| No. | Vocabulary | Part of Speech | Vietnamese Meaning | Example Sentence |'));
  assert.ok(prompt.includes('|---|---|---|---|---|'));
  assert.ok(prompt.includes('Chỉ xuất ra **một bảng từ vựng hoàn chỉnh**'));
});

test('buildChatGPTVocabPrompt: fallback mặc định khi thiếu tham số', () => {
  const prompt = buildChatGPTVocabPrompt('', '', '');

  assert.ok(prompt.includes('- Chủ đề: [Nhập chủ đề]'));
  assert.ok(prompt.includes('- Trình độ: B1 / B2'));
  assert.ok(prompt.includes('- Số lượng: 20'));
});
