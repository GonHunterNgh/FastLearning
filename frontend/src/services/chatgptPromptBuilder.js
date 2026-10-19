/**
 * Builds the structured ChatGPT prompt for IELTS-standard vocabulary list generation.
 *
 * @param {string} topic - Vocabulary topic (e.g., Environment, Technology)
 * @param {string} level - Learner level (e.g., B1, B2, IELTS 6.5)
 * @param {number|string} count - Number of words to generate
 * @returns {string} Fully formatted prompt string
 */
export function buildChatGPTVocabPrompt(topic, level, count) {
  return `Bạn là một giáo viên tiếng Anh chuyên xây dựng bảng từ vựng theo chủ đề, phù hợp với người học IELTS.

**Yêu cầu đầu vào:**
- Chủ đề: ${topic || '[Nhập chủ đề]'}
- Trình độ: ${level || 'B1 / B2'}
- Số lượng: ${count || '20'}

**Yêu cầu đầu ra:**

1. Chỉ xuất ra **một bảng từ vựng hoàn chỉnh** cho chủ đề được yêu cầu. Không viết lời mở đầu, kết luận, mẹo học hay nội dung ngoài bảng.
2. Liệt kê các từ và cụm từ quan trọng, hữu ích và tự nhiên trong đời sống liên quan trực tiếp đến chủ đề.
3. Chọn từ đúng với trình độ yêu cầu. Nếu chọn nhiều trình độ, hãy kết hợp chúng một cách hợp lý.
4. Bao gồm cả danh từ, động từ, tính từ, trạng từ và cụm từ thông dụng khi phù hợp.
5. Ưu tiên từ vựng có tính ứng dụng cao, giúp người học hiểu và diễn đạt về chủ đề trong giao tiếp và IELTS.
6. Không lặp từ, không thêm từ ngoài chủ đề chỉ để đủ số lượng, không chọn từ quá cơ bản nếu có lựa chọn hữu ích hơn ở cùng trình độ.
7. Mỗi từ phải có ví dụ tiếng Anh ngắn, tự nhiên, đúng ngữ pháp và phù hợp với trình độ người học. Không dùng ví dụ quá khó.
8. Dịch nghĩa tiếng Việt chính xác theo ngữ cảnh. Nếu từ có nghĩa đặc biệt trong chủ đề, ghi đúng nghĩa đó.
9. Ghi rõ loại từ: noun (n.), verb (v.), adjective (adj.), adverb (adv.), phrasal verb (phr. v.) hoặc phrase (phr.).
10. Đánh số thứ tự từ 1 đến đúng số lượng được yêu cầu. Không tự ý thêm hoặc bớt từ.

**Định dạng bảng bắt buộc:**

| No. | Vocabulary | Part of Speech | Vietnamese Meaning | Example Sentence |
|---|---|---|---|---|

Hãy kiểm tra lại chủ đề, trình độ, số lượng, tính chính xác và độ tự nhiên của ví dụ trước khi xuất kết quả.`;
}
