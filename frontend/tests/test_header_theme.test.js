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

test('Header eliminates folder button (Ảnh 6) and provides sidebar toggle button (Ảnh 4)', () => {
  const headerPath = fs.existsSync(path.resolve('frontend/src/components/Header.jsx'))
    ? path.resolve('frontend/src/components/Header.jsx')
    : path.resolve('src/components/Header.jsx');
  const headerContent = fs.readFileSync(headerPath, 'utf8');

  assert.doesNotMatch(headerContent, /title="Quản lý thư mục học phần"/, 'Folder button removed from header as per Ảnh 6');
  assert.match(headerContent, /header-sidebar-toggle/, 'Must have hamburger button to toggle sidebar as per Ảnh 4');
  assert.doesNotMatch(headerContent, /title="Hủy lọc \(Xem tất cả học phần\)"/, 'Must not have clear filter button');
  assert.doesNotMatch(headerContent, /onClearFolderFilter/, 'Must not use onClearFolderFilter');
});

test('Header create button has width: auto and displays label without clipping', () => {
  const cssPath = fs.existsSync(path.resolve('frontend/src/index.css'))
    ? path.resolve('frontend/src/index.css')
    : path.resolve('src/index.css');
  const css = fs.readFileSync(cssPath, 'utf8');
  const btnBlock = css.match(/\.header-create-btn\s*\{[^}]+\}/);
  assert.ok(btnBlock, 'Must define .header-create-btn');
  assert.match(btnBlock[0], /width:\s*auto;/, 'Button must have width: auto');
  assert.doesNotMatch(btnBlock[0], /width:\s*36px;/, 'Button must not hardcode width: 36px');
});
