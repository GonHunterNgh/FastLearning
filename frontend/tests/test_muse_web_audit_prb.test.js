import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('PR B Landing page: Popcat docked with dismiss button, 5 study modes, © 2027, public Dictionary/Feedback links', () => {
  const html = read('public/landing-quizfast-public.html');
  assert.doesNotMatch(html, /4 Chế độ học/);
  assert.match(html, /5 Chế độ học/);
  assert.match(html, /© 2027 QuizFast/);
  assert.doesNotMatch(html, /© 2026 QuizFast/);
  assert.match(html, /id="popcatCloseBtn"/);
  assert.match(html, /id="popcatTrigger"/);
  assert.match(html, /quizfast_hide_popcat/);
  assert.match(html, /var reduce = window\.matchMedia/);
  assert.doesNotMatch(html, /setInterval\(hop/);
  assert.doesNotMatch(html, /function farSpot/);
  assert.match(html, /href="\/home\?tab=dictionary"/);
  assert.match(html, /href="\/home\?tab=feedback"/);
  assert.match(html, /\.stage-flip-hint\s*\{[^}]*white-space:\s*nowrap;/);
});

test('PR B Extension page: provides top navigation bar back to home and app', () => {
  const html = read('public/extension/index.html');
  assert.match(html, /class="ext-topbar"/);
  assert.match(html, /href="\/"[\s\S]*?Về trang chủ/);
  assert.match(html, /href="\/home"/);
  assert.doesNotMatch(html, /nhập học phần Quizlet/);
});

test('PR B Study Mode tabs, Preview modal, 1099px search & long titles', () => {
  const modeNav = read('src/components/ModeNavigation.jsx');
  const css04 = read('src/styles/04-study-controls-and-modals.css');
  const css10 = read('src/styles/10-mobile-responsive-and-ios.css');
  const css14 = read('src/styles/14-command-palette-and-header-pills.css');
  const catalog = read('src/components/catalog/CatalogWorkspace.jsx');
  const libHome = read('src/components/LibraryHome.jsx');

  assert.match(modeNav, /title=\{`\$\{dueCount\} từ cần ôn hôm nay`\}/);
  assert.doesNotMatch(css10, /\.mode-tab-btn\.has-due:not\(\.active\)\s*\{\s*background:\s*var\(--amber-soft\)/);
  assert.match(css04, /\.catalog-preview-overlay\s*\{[^}]*position:\s*fixed;/);
  assert.match(css04, /\.catalog-preview-header\s*\{[^}]*flex-shrink:\s*0;/);
  assert.match(css14, /@media \(max-width: 960px\) \{\s*\.header-cmd-placeholder/);
  assert.match(catalog, /className="catalog-card-title" title=\{formatCatalogText\(s\.title\)\}/);
  assert.match(libHome, /className="lib-set-title" title=\{s\.title\}/);
});
