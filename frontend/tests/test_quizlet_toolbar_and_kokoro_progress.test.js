import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const learnContent = fs.readFileSync(path.join(ROOT, 'src/components/LearnMode.jsx'), 'utf8');
const settingsContent = fs.readFileSync(path.join(ROOT, 'src/components/SettingsModal.jsx'), 'utf8');
const cssContent = fs.readFileSync(path.join(ROOT, 'src/index.css'), 'utf8');

test('LearnMode.jsx: card-header-bar trên cả 2 mặt thẻ có nút Hoàn tác bên cạnh Loa và Sao', () => {
  // Mặt trước và mặt sau đều có nút hoàn tác btn-card-undo
  const undoMatches = learnContent.match(/btn-card-undo/g);
  assert.ok(undoMatches && undoMatches.length >= 2, 'Cả mặt trước và mặt sau đều phải có nút btn-card-undo');

  // Kiểm tra thuộc tính của nút hoàn tác trên card-header-bar
  assert.match(learnContent, /title="Hoàn tác thẻ vừa chấm \(Ctrl\+Z\)"/, 'Nút hoàn tác trên thẻ phải có tooltip đúng');
  assert.match(learnContent, /disabled=\{!canUndo\}/, 'Nút hoàn tác phải disable khi !canUndo');
  assert.match(learnContent, /<RotateCcw size=\{16\}/, 'Icon hoàn tác trên thẻ phải có size 16');
});

test('LearnMode.jsx: Thanh điều khiển dưới thẻ chuẩn Quizlet', () => {
  // Container quizlet-control-bar
  assert.match(learnContent, /className="quizlet-control-bar"/, 'Phải có container quizlet-control-bar');
  assert.match(learnContent, /className="quizlet-ctrl-side quizlet-ctrl-left"/, 'Bên trái phải để trống giữ nhịp cân bằng');

  // Cụm giữa: nút đỏ X, counter, nút xanh Check
  assert.match(learnContent, /className="srs-round-btn btn-again"/, 'Nút đỏ Chưa thuộc tròn srs-round-btn btn-again');
  assert.match(learnContent, /title="Chưa thuộc \(1 \/ ←\)"/, 'Nút Chưa thuộc có title hotkey');
  assert.match(learnContent, /className="quizlet-counter"/, 'Bộ đếm quizlet-counter');
  assert.match(learnContent, /\{currentIndex \+ 1\} \/ \{totalCards/, 'Bộ đếm hiển thị currentIndex + 1 / totalCards');
  assert.match(learnContent, /className="srs-round-btn btn-good"/, 'Nút xanh Thuộc tròn srs-round-btn btn-good');
  assert.match(learnContent, /title="Thuộc \(2 \/ →\)"/, 'Nút Thuộc có title hotkey');

  // Cụm bên phải: Hoàn tác, Xáo trộn, Toàn màn hình
  assert.match(learnContent, /className="quizlet-ctrl-side quizlet-ctrl-right"/, 'Cụm bên phải quizlet-ctrl-right');
  assert.match(learnContent, /title="Hoàn tác \(Ctrl\+Z\)"/, 'Nút Hoàn tác cụm phải');
  assert.match(learnContent, /title="Xáo trộn thứ tự thẻ"/, 'Nút Xáo trộn cụm phải');
  assert.match(learnContent, /title="Toàn màn hình \/ Chế độ tập trung"/, 'Nút Toàn màn hình cụm phải');

  // TUYỆT ĐỐI KHÔNG có nút Cài đặt ở thanh quizlet-control-bar
  const quizletBarMatch = learnContent.match(/<div className="quizlet-control-bar">[\s\S]*?<\/div>\s*<\/div>/);
  assert.ok(quizletBarMatch, 'Tìm thấy khối quizlet-control-bar');
  assert.doesNotMatch(quizletBarMatch[0], /Cài đặt|Settings|btn-settings/, 'Tuyệt đối không có nút Cài đặt ở quizlet-control-bar');

  // Dải phím tắt gợi ý phía dưới gọn gàng
  assert.match(learnContent, /keyboard-shortcuts-hint[\s\S]*?⌨ Phím tắt:[\s\S]*?Lật thẻ[\s\S]*?Chưa thuộc[\s\S]*?Thuộc[\s\S]*?Hoàn tác/, 'Dải phím tắt gợi ý chuẩn');
});

test('SettingsModal.jsx: Thanh tiến trình % tải Kokoro và badge Đã sẵn sàng ngoại tuyến', () => {
  // Khi loading hiển thị nhãn Đang tải gói AI ngoại tuyến: {kokoroState.progress?.progress || 0}%
  assert.match(settingsContent, /kokoroState\.status === 'loading'/, 'Phải kiểm tra trạng thái loading của Kokoro');
  assert.match(settingsContent, /Đang tải gói AI ngoại tuyến: \{kokoroState\.progress\?\.progress \|\| 0\}%/, 'Nhãn % tiến trình tải Kokoro');

  // Có thanh progress bar hiển thị trực quan
  assert.match(settingsContent, /width:\s*`\$\{Math\.min\(100,\s*Math\.max\(0,\s*kokoroState\.progress\?\.progress/, 'Thanh progress bar tính % đúng');

  // Khi ready hiển thị badge xanh Đã sẵn sàng ngoại tuyến
  assert.match(settingsContent, /kokoroState\.status === 'ready'/, 'Phải kiểm tra trạng thái ready');
  assert.match(settingsContent, /Đã sẵn sàng ngoại tuyến/, 'Hiển thị badge Đã sẵn sàng ngoại tuyến khi ready');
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
