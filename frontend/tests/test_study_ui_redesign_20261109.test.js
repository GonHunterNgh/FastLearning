import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

test('UI Redesign: SRSFeedbackBar moves Shuffle to left, removes Maximize2, and keeps Settings on right', () => {
  const code = fs.readFileSync(path.join(SRC_DIR, 'components/SRSFeedbackBar.jsx'), 'utf-8');
  assert.match(code, /quizlet-ctrl-left[\s\S]*?btn-card-undo-pill[\s\S]*?handleShuffle/s, 'quizlet-ctrl-left must contain Undo and Shuffle');
  assert.ok(!code.includes('Maximize2'), 'SRSFeedbackBar must remove Maximize2 fullscreen button');
  assert.match(code, /quizlet-ctrl-right[\s\S]*?onOpenSettings[\s\S]*?Settings/s, 'quizlet-ctrl-right must contain Settings button');
});

test('UI Redesign: Game modes (Match, Quiz, Spelling) provide consistent game-exit-btn during gameplay', () => {
  const matchCode = fs.readFileSync(path.join(SRC_DIR, 'components/MatchMode.jsx'), 'utf-8');
  const quizCode = fs.readFileSync(path.join(SRC_DIR, 'components/QuizMode.jsx'), 'utf-8');
  const spellingCode = fs.readFileSync(path.join(SRC_DIR, 'components/SpellingMode.jsx'), 'utf-8');

  assert.ok(matchCode.includes('game-exit-btn'), 'MatchMode must use .game-exit-btn');
  assert.ok(quizCode.includes('game-exit-btn'), 'QuizMode must use .game-exit-btn during quiz');
  assert.ok(spellingCode.includes('game-exit-btn'), 'SpellingMode must use .game-exit-btn');
});
