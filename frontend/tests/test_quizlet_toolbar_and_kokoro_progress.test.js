import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCssWithImports } from './helpers/readSource.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const learnContent = [
  fs.readFileSync(path.join(ROOT, 'src/components/LearnMode.jsx'), 'utf8'),
  fs.existsSync(path.join(ROOT, 'src/components/Card3DContainer.jsx')) ? fs.readFileSync(path.join(ROOT, 'src/components/Card3DContainer.jsx'), 'utf8') : '',
  fs.existsSync(path.join(ROOT, 'src/components/SRSFeedbackBar.jsx')) ? fs.readFileSync(path.join(ROOT, 'src/components/SRSFeedbackBar.jsx'), 'utf8') : '',
  fs.existsSync(path.join(ROOT, 'src/components/StudyActionBar.jsx')) ? fs.readFileSync(path.join(ROOT, 'src/components/StudyActionBar.jsx'), 'utf8') : '',
].join('\n');
const settingsContent = fs.readFileSync(path.join(ROOT, 'src/components/SettingsModal.jsx'), 'utf8');
const cssContent = readCssWithImports('src/index.css');

test('LearnMode.jsx: card-header-bar trên cả 2 mặt thẻ chỉ để sao, edit, phát âm và cờ (không bị trùng lặp nút Hoàn tác/Toàn màn hình)', () => {
  // Tìm khối card-header-bar (legacy) hoặc qf-paper-topbar (Warm Paper renderTopActions dùng chung cả 2 mặt)
  const legacyBars = learnContent.match(/<div className="card-header-bar"[\s\S]*?<\/div>\s*<\/div>/g);
  const paperTopbar = learnContent.match(/<div[\s\S]{0,120}className="qf-paper-topbar"[\s\S]*?<\/div>/);
  const topbarCalls = (learnContent.match(/\{renderTopActions\(\)\}/g) || []).length;
  const headerBars = legacyBars && legacyBars.length >= 2
    ? legacyBars
    : (paperTopbar && topbarCalls >= 2 ? [paperTopbar[0]] : null);
  assert.ok(headerBars && headerBars.length >= 1, 'Cả mặt trước và mặt sau đều phải có topbar hành động');

  headerBars.forEach((bar) => {
    // Chỉ có: Phát âm (btn-audio / Volume2), Sao (btn-star), Sửa (btn-card-edit-top), Cờ (btn-card-flag)
    assert.match(bar, /btn-star/, 'Phải có nút sao');
    assert.match(bar, /btn-card-edit-top/, 'Phải có nút sửa nhanh');
    assert.match(bar, /btn-card-flag/, 'Phải có nút cờ báo lỗi');

    // Tuyệt đối KHÔNG trùng lặp nút Hoàn tác hay Toàn màn hình bên trong thẻ (đã có ở toolbar bên dưới)
    assert.doesNotMatch(bar, /btn-card-undo/, 'Tuyệt đối không có nút Hoàn tác trùng lặp bên trong thẻ');
    assert.doesNotMatch(bar, /btn-focus-trigger/, 'Tuyệt đối không có nút Toàn màn hình trùng lặp bên trong thẻ');
  });
});

test('LearnMode.jsx & SettingsModal.jsx: Dải phím tắt đã được xóa khỏi LearnMode và chuyển vào SettingsModal mục Cẩm nang phím tắt', () => {
  // Dải phím tắt gợi ý phía dưới thẻ đã được xóa sạch theo yêu cầu
  assert.doesNotMatch(learnContent, /keyboard-shortcuts-hint/, 'Không còn dải keyboard-shortcuts-hint dưới thẻ trong LearnMode');

  // Mục Cẩm nang phím tắt đã được đưa vào SettingsModal
  assert.match(settingsContent, /Cẩm nang phím tắt/, 'SettingsModal phải có mục Cẩm nang phím tắt');
  assert.match(settingsContent, /Space/, 'Cẩm nang phím tắt có Space Lật thẻ');
  assert.match(settingsContent, /Ctrl\+Z/, 'Cẩm nang phím tắt có Ctrl+Z Hoàn tác');
  assert.match(settingsContent, /Chưa thuộc/, 'Cẩm nang phím tắt có Chưa thuộc');
  assert.match(settingsContent, /Thuộc/, 'Cẩm nang phím tắt có Thuộc');
});

test('SettingsModal.jsx: Ẩn hoàn toàn tiến trình cài đặt tải AI, xóa nhãn ngoại tuyến, gom 1 nút Xoá bộ nhớ đệm', () => {
  // Quá trình cài đặt / thanh tiến trình tải AI đã được ẩn hoàn toàn để không làm phiền người học
  assert.doesNotMatch(settingsContent, /kokoro-progress-card/, 'Đã ẩn hoàn toàn thanh tiến trình cài đặt');
  assert.doesNotMatch(settingsContent, /Đang tải gói AI ngoại tuyến/, 'Đã ẩn hoàn toàn nhãn Đang tải gói AI ngoại tuyến');
  assert.doesNotMatch(settingsContent, /phát âm ngoại tuyến/, 'Đã xóa chữ ngoại tuyến khỏi phần phát âm/cài đặt');

  // Dung lượng hiển thị đã ẩn hoàn toàn kích thước 290MB & KOKORO_MODEL_SIZE_MB để tránh đoán ra mô hình
  assert.doesNotMatch(settingsContent, /~42 MB/, 'Không còn hardcode ~42 MB');
  assert.doesNotMatch(settingsContent, /KOKORO_MODEL_SIZE_MB/, 'Đã ẩn hoàn toàn KOKORO_MODEL_SIZE_MB');
  assert.doesNotMatch(settingsContent, /290\s*MB/i, 'Đã ẩn kích thước 290MB');

  // Đã xóa nút switch on/off, chỉ giữ lại chọn giọng cho người học
  assert.doesNotMatch(settingsContent, /aria-label="Bật giọng đọc AI/i, 'Đã xóa nút switch bật/tắt giọng đọc');
  assert.doesNotMatch(settingsContent, /Azure TTS/, 'Đã xóa hoàn toàn từ Azure TTS');
  assert.doesNotMatch(settingsContent, />Xóa model</, 'Đã xóa nút Xóa model gây thừa thãi cho người học');
  assert.doesNotMatch(settingsContent, />Dọn cache</, 'Đã xóa nút Dọn cache gây thừa thãi cho người học');
  assert.doesNotMatch(settingsContent, /Xoá mô hình AI/, 'Đã xóa nút riêng Xoá mô hình AI');
  assert.match(settingsContent, /Xoá âm thanh đã lưu/, 'Có đúng 1 nút Xoá âm thanh đã lưu duy nhất');
  assert.match(settingsContent, /handleChange\('voiceId'/, 'Chỉ giữ lại dropdown chọn giọng');

  // Đã xóa nhãn thừa Đã sẵn sàng ngoại tuyến
  assert.doesNotMatch(settingsContent, /Đã sẵn sàng ngoại tuyến/, 'Đã xóa hoàn toàn nhãn Đã sẵn sàng ngoại tuyến thừa thãi');
});

test('LearnMode.jsx: Nút Hoàn tác (RotateCcw) và Xáo trộn (Shuffle) nằm ở quizlet-ctrl-left, bên phải có Cài đặt', () => {
  // Nút RotateCcw và Shuffle nằm bên trong khối quizlet-ctrl-left
  assert.match(learnContent, /<div className="quizlet-ctrl-side quizlet-ctrl-left">\s*<button[^>]*btn-card-undo[^>]*>[\s\S]*?<RotateCcw/s, 'Nút Hoàn tác phải nằm ở cụm quizlet-ctrl-left');
  assert.match(learnContent, /<div className="quizlet-ctrl-side quizlet-ctrl-left">[\s\S]*?<Shuffle/s, 'Nút Xáo trộn phải nằm ở cụm quizlet-ctrl-left');
  // Cụm quizlet-ctrl-right chứa Settings
  assert.match(learnContent, /<div className="quizlet-ctrl-side quizlet-ctrl-right">[\s\S]*?<Settings/s, 'Cụm bên phải chứa Settings');
});

test('index.css: CSS cho .srs-round-btn, .quizlet-control-bar, dark/light mode và responsive', () => {
  // Class .quizlet-control-bar và cấu trúc 3 phần
  assert.match(cssContent, /\.quizlet-control-bar\s*\{/, 'Phải có CSS cho .quizlet-control-bar');
  assert.match(cssContent, /\.quizlet-ctrl-center\s*\{/, 'Phải có CSS cho .quizlet-ctrl-center');
  assert.match(cssContent, /\.quizlet-ctrl-right\s*\{/, 'Phải có CSS cho .quizlet-ctrl-right');

  // Nút tròn 46px .srs-round-btn
  assert.match(cssContent, /\.srs-round-btn\s*\{[^}]*width:\s*46px;/s, '.srs-round-btn width 46px');
  assert.match(cssContent, /\.srs-round-btn\s*\{[^}]*height:\s*46px;/s, '.srs-round-btn height 46px');
  assert.match(cssContent, /\.srs-round-btn\s*\{[^}]*border-radius:\s*50%;/s, '.srs-round-btn tròn 50%');

  // Ripple effect
  assert.match(cssContent, /\.srs-round-btn::after/, 'Phải có ripple effect ::after');

  // Dark & Light mode
  assert.match(cssContent, /\.srs-round-btn\.btn-again/, 'Dark mode style cho btn-again');
  assert.match(cssContent, /\.srs-round-btn\.btn-good/, 'Dark mode style cho btn-good');
  assert.match(cssContent, /\[data-theme="light"\]\s+\.srs-round-btn\.btn-again/, 'Light mode style cho btn-again');
  assert.match(cssContent, /\[data-theme="light"\]\s+\.srs-round-btn\.btn-good/, 'Light mode style cho btn-good');

  // Mobile responsive
  assert.match(cssContent, /@media\s*\(max-width:\s*(?:768|640|600)px\)[\s\S]*?\.quizlet-control-bar/, 'Có responsive cho mobile');
});

test('App.jsx & LearnMode.jsx: Khi chọn bộ từ trên điện thoại, tự động cuộn lên đầu trang (focus vào thẻ từ vựng)', () => {
  const appContent = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');

  // App.jsx phải có scrollToTop helper
  assert.match(appContent, /const scrollToTop = useCallback/, 'App.jsx phải có scrollToTop helper');

  // Từng handler riêng biệt phải có lệnh gọi scrollToTop trong thân hàm
  assert.match(appContent, /handleSelectMode = useCallback\([^)]*\)\s*=>\s*\{[\s\S]*?scrollToTop\(\);[\s\S]*?\}, \[scrollToTop\]/, 'handleSelectMode phải gọi scrollToTop()');
  assert.match(appContent, /handleSelectSet = useCallback\(async \([^)]*\)\s*=>\s*\{[\s\S]*?scrollToTop\(\);[\s\S]*?\}, \[activeMode, clearActiveLibrarySet, scrollToTop, waitForStudyWrites\]/, 'handleSelectSet phải gọi scrollToTop()');
  assert.match(appContent, /handleStartSetDue = useCallback\([^)]*\)\s*=>\s*\{[\s\S]*?scrollToTop\(\);[\s\S]*?\}, \[activeSetId, clearActiveLibrarySet, closeModal, scrollToTop\]/, 'handleStartSetDue phải gọi scrollToTop()');
  assert.match(appContent, /handleStartGlobalDue = useCallback\([^)]*\)\s*=>\s*\{[\s\S]*?scrollToTop\(\);[\s\S]*?\}, \[todayStr, dailyNewLimit, clearActiveLibrarySet, closeModal, scrollToTop\]/, 'handleStartGlobalDue phải gọi scrollToTop()');

  // LearnMode.jsx phải có hook cuộn trang khi mount hoặc đổi bộ từ
  assert.match(learnContent, /window\.scrollTo\(\{\s*top:\s*0,\s*left:\s*0,\s*behavior:\s*'instant'\s*\}\)/, 'LearnMode phải gọi window.scrollTo top 0');
  assert.match(learnContent, /requestAnimationFrame\(\(\)\s*=>\s*\{[\s\S]*?window\.scrollTo/, 'LearnMode phải dùng requestAnimationFrame chống reflow mobile');
});

