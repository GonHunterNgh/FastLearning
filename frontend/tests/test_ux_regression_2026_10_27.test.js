import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('Regression B0 & A9: HelpModal.jsx không bị dính chữ khi trích xuất text thuần', () => {
  const helpPath = path.join(ROOT, 'src/components/HelpModal.jsx');
  const src = fs.readFileSync(helpPath, 'utf-8');

  // Kiểm tra JSX chứa khoảng trắng an toàn quanh icon và phím kbd
  assert.ok(src.includes("{' '}→{' '}"), 'Phải có space quanh mũi tên tiến độ SRS');
  assert.ok(src.includes("Gắn sao {' '}<Star"), 'Phải có space quanh icon Star');
  assert.ok(src.includes("Stage (Cấp độ nhớ)"), 'Phải có mục từ điển giải thích Stage');
  assert.ok(src.includes("IPU (Spaced Repetition)"), 'Phải có mục từ điển giải thích IPU');
  assert.ok(src.includes("POS (Part of Speech)"), 'Phải có mục từ điển giải thích POS');
  assert.ok(src.includes("Streak (Chuỗi ngày học)"), 'Phải có mục từ điển giải thích Streak');
  assert.ok(
    src.includes('3 dạng câu hỏi') || src.includes('3 dạng cơ bản'),
    'Mô tả Quiz phải giải thích đầy đủ 3 dạng bài tập'
  );
});

test('Regression A1 & B1: SpellingMode.jsx có 4 lớp phòng vệ chống sai ma', () => {
  const spellingPath = path.join(ROOT, 'src/components/SpellingMode.jsx');
  const src = fs.readFileSync(spellingPath, 'utf-8');

  // Lớp 1: Nút Từ tiếp theo và disabled submit khi không answering
  assert.ok(src.includes('Từ tiếp theo →'), 'Phải có nút Từ tiếp theo rõ ràng trong banner đúng');
  assert.ok(src.includes("disabled={evalState !== 'answering'}"), 'Nút submit phải disabled khi không answering');

  // Lớp 2: Idempotent advance bằng ref
  assert.ok(src.includes('advancedForRef'), 'Phải có ref chống gọi handleAdvance nhiều lần');

  // Lớp 3: Guard rỗng trong handleSubmit
  assert.ok(src.includes('!userInput.trim()'), 'Phải chặn đứng submit khi userInput rỗng');

  // Lớp 4: Phase an toàn bằng evalStateRef
  assert.ok(src.includes('evalStateRef'), 'Phải cập nhật và đọc evalState qua ref để tránh stale state');
});

test('Regression A2 & B2: QuizMode.jsx so sánh isSelected strictly theo id và action sticky', () => {
  const quizPath = path.join(ROOT, 'src/components/QuizMode.jsx');
  const src = fs.readFileSync(quizPath, 'utf-8');

  assert.ok(src.includes('selectedOption.id === opt.id'), 'isSelected phải so sánh strictly bằng opt.id');
  assert.ok(src.includes('advancedForQuestionRef'), 'handleNextQuestion phải idempotent');
  assert.ok(src.includes('position: \'sticky\''), 'Nút Câu tiếp theo phải sticky ở đáy');
});

test('Regression A3 & A4: AuthModal.jsx đã gỡ bỏ và landing page xử lý đăng nhập/đăng ký', () => {
  const authPath = path.join(ROOT, 'src/components/AuthModal.jsx');
  assert.equal(fs.existsSync(authPath), false, 'AuthModal.jsx cũ phải được gỡ bỏ khỏi codebase');

  const landingPath = path.join(ROOT, 'public/landing-quizfast-public.html');
  const landingHtml = fs.readFileSync(landingPath, 'utf-8');
  assert.ok(landingHtml.includes('Đăng nhập thành công!'), 'Landing page phải có thông báo đăng nhập thành công');
  assert.ok(landingHtml.includes('/api/auth/google'), 'Landing page phải đăng nhập qua Google OAuth');
  assert.equal(landingHtml.includes('/api/auth/register'), false, 'Landing page không còn gọi /api/auth/register');
});

test('Regression A5 & A6: LearnMode.jsx có nhãn chữ nút thuộc, toast shuffle, loa cả 2 mặt và nút thoát Focus', () => {
  const learnPath = path.join(ROOT, 'src/components/LearnMode.jsx');
  const cardPath = path.join(ROOT, 'src/components/Card3DContainer.jsx');
  const srsPath = path.join(ROOT, 'src/components/SRSFeedbackBar.jsx');
  const src = [
    fs.readFileSync(learnPath, 'utf-8'),
    fs.existsSync(cardPath) ? fs.readFileSync(cardPath, 'utf-8') : '',
    fs.existsSync(srsPath) ? fs.readFileSync(srsPath, 'utf-8') : '',
  ].join('\n');

  // Nút tròn có nhãn chữ
  assert.ok(src.includes('Chưa thuộc'), 'Phải có chữ Chưa thuộc dưới nút đỏ');
  assert.ok(src.includes('Thuộc'), 'Phải có chữ Thuộc dưới nút xanh');

  // Bấm Chưa thuộc có nhắc 1 lần/phiên
  assert.ok(src.includes('hasNotifiedRelearningRef'), 'Phải có ref ghi nhận nhắc nhở học lại');

  // Nút loa mặt sau không bị chặn bởi isDefinitionFirst
  assert.ok(
    src.includes('Audio button available on both card faces') ||
      (src.includes('qf-paper-speak-btn btn-audio') &&
        src.includes('renderHeadwordAndMeta(true)') &&
        src.includes('renderHeadwordAndMeta(false)')),
    'Loa phải có sẵn ở cả 2 mặt'
  );

  // Nút thoát Focus có chữ Thoát
  assert.ok(src.includes('Thoát'), 'Nút thoát Focus mode phải có chữ');

  // Có vùng hiển thị bản dịch tiếng Việt cho câu ví dụ
  assert.ok(src.includes('Dịch:') || src.includes('qf-paper-example-vi'), 'Phải có bản dịch tiếng Việt cho câu ví dụ');
});

test('Regression A7: CreateSetModal.jsx chỉ đếm thẻ có nội dung, bỏ qua thẻ trống cuối', () => {
  const createPath = path.join(ROOT, 'src/components/CreateSetModal.jsx');
  const src = fs.readFileSync(createPath, 'utf-8');

  assert.ok(
    src.includes('cards.filter') && src.includes('term?.trim() || c.definition?.trim()'),
    'Bộ đếm thẻ phải lọc bỏ thẻ trống cuối'
  );
  assert.ok(src.includes('toast(`Đã lưu bộ từ'), 'Phải có toast khi lưu bộ từ thành công');
});

test('Regression A8: MatchMode.jsx đồng bộ 1 nguồn finalTimeMs và có hướng dẫn bàn phím', () => {
  const matchPath = path.join(ROOT, 'src/components/MatchMode.jsx');
  const src = fs.readFileSync(matchPath, 'utf-8');

  assert.ok(src.includes('setFinalTime(finalTimeMs)'), 'Phải lưu finalTimeMs vào state khi hoàn thành');
  assert.ok(
    src.includes('isNewRecord ? finalTime') || src.includes('isNewRecord ? (finalTime || elapsedMs)'),
    'Kỷ lục tốt nhất khi lập kỷ lục mới phải trùng finalTime'
  );
  assert.ok(src.includes('Tab'), 'Phải có hướng dẫn bàn phím Tab/Enter dưới lưới ghép thẻ');
});

test('Regression A11: SettingsModal và TermsList hiển thị chính xác nhãn và số lượng kết quả', () => {
  const settingsPath = path.join(ROOT, 'src/components/SettingsModal.jsx');
  const settingsSrc = fs.readFileSync(settingsPath, 'utf-8');
  assert.ok(settingsSrc.includes('Xuất Excel (CSV)'), 'Nút xuất phải ghi rõ Xuất Excel (CSV)');
  assert.ok(settingsSrc.includes('Âm thanh đã lưu trên máy'), 'Hiển thị âm thanh đã lưu trên máy');

  const termsPath = path.join(ROOT, 'src/components/TermsList.jsx');
  const termsSrc = fs.readFileSync(termsPath, 'utf-8');
  assert.ok(termsSrc.includes('kết quả'), 'Khi tìm kiếm phải hiển thị số lượng kết quả');
  assert.ok(termsSrc.includes('Hành động này không thể hoàn tác'), 'Xóa từ phải cảnh báo không thể hoàn tác');
});

test('Regression A7 & A10: Lọc gợi ý cụt và lưu trạng thái autoplay vào localStorage', () => {
  const wikPath = path.join(ROOT, 'src/services/wiktionaryService.js');
  const wikSrc = fs.readFileSync(wikPath, 'utf-8');
  assert.ok(wikSrc.includes('isValidDefinition'), 'wiktionaryService phải có hàm isValidDefinition lọc cụm cụt');

  const createPath = path.join(ROOT, 'src/components/CreateSetModal.jsx');
  const createSrc = fs.readFileSync(createPath, 'utf-8');
  assert.ok(createSrc.includes('card.aiOptions.definitions'), 'CreateSetModal phải lọc aiOptions definitions');

  const learnPath = path.join(ROOT, 'src/components/LearnMode.jsx');
  const learnSrc = fs.readFileSync(learnPath, 'utf-8');
  assert.ok(learnSrc.includes('fastlearning_autoplay'), 'LearnMode phải lưu trạng thái autoplay vào localStorage');

  const landingPath = path.join(ROOT, 'public/landing-quizfast-public.html');
  const landingSrc = fs.readFileSync(landingPath, 'utf-8');
  assert.ok(landingSrc.includes('prefers-color-scheme: dark'), 'Landing page phải hỗ trợ dark mode');
  assert.ok(
    landingSrc.includes('Flashcard (thẻ 2 mặt)') || /Flashcard 3D[\s\S]{0,200}Lật thẻ 3D hai mặt/.test(landingSrc),
    'Landing page phải có chú thích tiếng Việt cho thuật ngữ'
  );
});
