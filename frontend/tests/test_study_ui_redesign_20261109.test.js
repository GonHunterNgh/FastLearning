import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCssWithImports } from './helpers/readSource.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SRC_DIR = path.resolve(__dirname, '../src');

test('UI Redesign: ModeNavigation must NOT contain mode-back-btn or Trang chủ (4 modes symmetrical)', () => {
  const code = fs.readFileSync(path.join(SRC_DIR, 'components/ModeNavigation.jsx'), 'utf-8');
  assert.ok(!code.includes('mode-back-btn'), 'ModeNavigation must not contain .mode-back-btn');
  assert.ok(!code.includes('Trang chủ'), 'ModeNavigation must not contain Trang chủ button');
  assert.ok(code.includes('Thẻ ghi nhớ'), 'ModeNavigation must contain Thẻ ghi nhớ');
  assert.ok(code.includes('Trắc nghiệm'), 'ModeNavigation must contain Trắc nghiệm');
  assert.ok(code.includes('Ghép thẻ'), 'ModeNavigation must contain Ghép thẻ');
  assert.ok(code.includes('Chính tả'), 'ModeNavigation must contain Chính tả');
});

test('UI Redesign: App.jsx renders study-back-btn next to deck title and ModeNavigation has no onBackToLibrary', () => {
  const code = fs.readFileSync(path.join(SRC_DIR, 'App.jsx'), 'utf-8');
  assert.ok(code.includes('study-back-btn'), 'App.jsx must render .study-back-btn in study view header');
  assert.match(code, /<button[^>]*study-back-btn[\s\S]*?<ArrowLeft[\s\S]*?activeSet\?\.title/s, 'study-back-btn must precede activeSet.title');
  assert.ok(!code.includes('onBackToLibrary='), 'App.jsx must not pass onBackToLibrary to ModeNavigation');
});

test('Mobile study header replaces dangerous 1-tap logout with safe quick actions while keeping logout in Mobile Drawer', () => {
  const appCode = fs.readFileSync(path.join(SRC_DIR, 'App.jsx'), 'utf-8');
  const headerCode = fs.readFileSync(path.join(SRC_DIR, 'components/Header.jsx'), 'utf-8');
  const cssCode = readCssWithImports('src/index.css');
  assert.doesNotMatch(appCode, /study-mobile-logout/, 'Study Header must not expose dangerous 1-tap unconfirmed logout');
  assert.match(appCode, /study-mobile-quick-actions/);
  assert.match(appCode, /onClick=\{handleOpenCommandPalette\}/);
  assert.match(appCode, /onClick=\{handleToggleTheme\}/);
  assert.match(headerCode, /mobile-drawer-logout-btn[\s\S]*?onLogout\(\)/);
  assert.match(cssCode, /\.study-mobile-quick-actions\s*\{[\s\S]*display:\s*inline-flex/);
});

test('UI Redesign: SRSFeedbackBar keeps Undo on left, moves Shuffle and Settings to right', () => {
  const code = fs.readFileSync(path.join(SRC_DIR, 'components/SRSFeedbackBar.jsx'), 'utf-8');
  assert.match(code, /quizlet-ctrl-left[\s\S]*?btn-card-undo-pill/s, 'quizlet-ctrl-left must contain Undo');
  assert.ok(!code.includes('Maximize2'), 'SRSFeedbackBar must remove Maximize2 fullscreen button');
  assert.match(code, /quizlet-ctrl-right[\s\S]*?handleShuffle[\s\S]*?Settings/s, 'quizlet-ctrl-right must contain Shuffle and Settings buttons');
});

test('UI Redesign: MatchMode gameplay provides game-exit-btn while Quiz/Spelling headers are clean', () => {
  const matchCode = fs.readFileSync(path.join(SRC_DIR, 'components/MatchMode.jsx'), 'utf-8');
  const quizCode = fs.readFileSync(path.join(SRC_DIR, 'components/QuizMode.jsx'), 'utf-8');
  const spellingCode = fs.readFileSync(path.join(SRC_DIR, 'components/SpellingMode.jsx'), 'utf-8');

  assert.ok(matchCode.includes('game-exit-btn'), 'MatchMode gameplay must use .game-exit-btn');
  assert.ok(!quizCode.includes('className="game-exit-btn"'), 'QuizMode must remove .game-exit-btn for clean header');
  assert.ok(!spellingCode.includes('className="game-exit-btn"'), 'SpellingMode must remove .game-exit-btn for clean header');
});
