import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('Header and navigation components do not contain hardcoded dark colors or blue icons', () => {
  const headerPath = fs.existsSync(path.resolve('frontend/src/components/Header.jsx'))
    ? path.resolve('frontend/src/components/Header.jsx')
    : path.resolve('src/components/Header.jsx');
  const headerContent = fs.readFileSync(headerPath, 'utf8');
  assert.doesNotMatch(headerContent, /rgba\(66,\s*85,\s*255,\s*0\.15\)/, 'Should use var(--accent-blue-light) instead of hardcoded rgba(66, 85, 255)');
  assert.doesNotMatch(headerContent, /color:\s*['"]#4255ff['"]/, 'Should use var(--accent-blue) instead of hardcoded #4255ff in header create dropdown');

  const cssPath = fs.existsSync(path.resolve('frontend/src/index.css'))
    ? path.resolve('frontend/src/index.css')
    : path.resolve('src/index.css');
  const css = fs.readFileSync(cssPath, 'utf8');
  const logoBlock = css.match(/\.logo-icon\s*\{[^}]+\}/);
  assert.ok(logoBlock, 'Must define .logo-icon');
  assert.doesNotMatch(logoBlock[0], /#4255ff|#853bce/, 'Logo must use red gradient, not old blue/purple');

  const greetingPath = fs.existsSync(path.resolve('frontend/src/components/DailyDueGreetingModal.jsx'))
    ? path.resolve('frontend/src/components/DailyDueGreetingModal.jsx')
    : path.resolve('src/components/DailyDueGreetingModal.jsx');
  const greetingContent = fs.readFileSync(greetingPath, 'utf8');
  assert.doesNotMatch(greetingContent, /linear-gradient\(180deg,\s*#13123b/, 'DailyDueGreetingModal must not have hardcoded dark gradient');
});

test('Header eliminates folder name redundancy and provides proper tooltips', () => {
  const headerPath = fs.existsSync(path.resolve('frontend/src/components/Header.jsx'))
    ? path.resolve('frontend/src/components/Header.jsx')
    : path.resolve('src/components/Header.jsx');
  const headerContent = fs.readFileSync(headerPath, 'utf8');

  // Should not repeat activeFolder.name inside folder button text
  assert.doesNotMatch(headerContent, /<span>\{activeFolder\s*\?\s*activeFolder\.name\s*:\s*['"]Thư mục['"]\}<\/span>/, 'Folder button should not duplicate activeFolder.name');
  assert.match(headerContent, /<span>Thư mục<\/span>/, 'Folder button should display constant label "Thư mục"');
  assert.match(headerContent, /folder-count-badge/, 'Folder button should use folder-count-badge');
  assert.match(headerContent, /title="Hủy lọc \(Xem tất cả học phần\)"/, 'Clear filter button must have clear tooltip');
  assert.match(headerContent, /title=\{`Đang lọc: \$\{activeFolder\.name\}`\}/, 'Left badge must have clear filter tooltip');

  const cssPath = fs.existsSync(path.resolve('frontend/src/index.css'))
    ? path.resolve('frontend/src/index.css')
    : path.resolve('src/index.css');
  const css = fs.readFileSync(cssPath, 'utf8');
  assert.match(css, /\.folder-count-badge\s*\{/, 'index.css must define .folder-count-badge');
  assert.match(css, /\.header-active-folder-badge\s*\{/, 'index.css must define .header-active-folder-badge');
});
