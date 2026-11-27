import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCssWithImports } from './helpers/readSource.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('HelpModal layout & Mẹo nhanh visibility enhancements', () => {
  const helpPath = path.join(ROOT, 'src/components/HelpModal.jsx');

  const helpSrc = fs.readFileSync(helpPath, 'utf-8');
  const cssSrc = readCssWithImports('src/index.css');

  // 1. HelpModal classes
  assert.ok(helpSrc.includes('help-modal-dialog'), 'HelpModal phải có class help-modal-dialog');
  assert.ok(helpSrc.includes('help-modal-body'), 'HelpModal phải có class help-modal-body');
  assert.ok(helpSrc.includes('help-modes-grid'), 'HelpModal phải có class help-modes-grid chia 2 cột');
  assert.ok(helpSrc.includes('help-terms-grid'), 'HelpModal phải có class help-terms-grid chia 2 cột');
  assert.ok(helpSrc.includes('help-quick-tips'), 'HelpModal phải có container nổi bật cho Mẹo nhanh');

  // 2. Mẹo nhanh icon & content
  assert.ok(helpSrc.includes('Sparkles'), 'Mẹo nhanh có icon biểu trưng nổi bật');
  assert.ok(helpSrc.includes('Mẹo nhanh'), 'Tiêu đề Mẹo nhanh được giữ nguyên');
  assert.ok(helpSrc.includes('bấm 🔊 để nghe phát âm'), 'Nội dung mẹo phát âm được giữ nguyên');

  // 3. CSS definitions
  assert.ok(cssSrc.includes('.help-modal-dialog'), 'index.css phải định nghĩa .help-modal-dialog');
  assert.ok(cssSrc.includes('.help-modal-body'), 'index.css phải định nghĩa .help-modal-body');
  assert.ok(cssSrc.includes('.help-modes-grid'), 'index.css phải định nghĩa .help-modes-grid');
  assert.ok(cssSrc.includes('.help-terms-grid'), 'index.css phải định nghĩa .help-terms-grid');
  assert.ok(cssSrc.includes('.help-quick-tips'), 'index.css phải định nghĩa .help-quick-tips');
  assert.ok(cssSrc.includes('padding: 18px 24px 28px;'), 'help-modal-body phải có padding-bottom >= 24px chống tràn');
  assert.ok(cssSrc.includes('flex-shrink: 0;'), 'modal-footer phải có flex-shrink: 0');

  // 4. B5: onSelectMode connection in DialogStack.jsx and HelpModal.jsx
  const appPath = path.join(ROOT, 'src/components/modals/DialogStack.jsx');
  const appSrc = fs.readFileSync(appPath, 'utf-8');
  assert.match(appSrc, /<HelpModal[^>]+onSelectMode=\{/, 'DialogStack.jsx phải truyền onSelectMode cho HelpModal');
  assert.match(helpSrc, /onSelectMode/, 'HelpModal phải nhận prop onSelectMode');
  assert.match(helpSrc, /QuizFastModeShowcase\s+onSelectMode=\{/, 'QuizFastModeShowcase phải nhận callback onSelectMode');

  // 5. B6: Mẹo nhanh section positioned above the fold (before IPU and terms sections)
  const quickTipsIdx = helpSrc.indexOf('className="help-quick-tips"');
  const termsIdx = helpSrc.indexOf('className="help-terms-grid"');
  assert.ok(quickTipsIdx > 0, 'help-quick-tips must be present');
  assert.ok(termsIdx > 0, 'help-terms-grid must be present');
  assert.ok(
    quickTipsIdx < termsIdx,
    `Mẹo nhanh (offset ${quickTipsIdx}) phải nằm TRƯỚC thuật ngữ (offset ${termsIdx}) để hiển thị ngay trên nếp gấp`
  );
});

