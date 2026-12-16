import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCssWithImports } from './helpers/readSource.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SRC_DIR = path.resolve(__dirname, '../src');
const PUB_DIR = path.resolve(__dirname, '../public');

// --- BATCH 1 TESTS ---
test('Batch 1 (A2): Header set-dropdown-footer must not duplicate create buttons', () => {
  const code = fs.readFileSync(path.join(SRC_DIR, 'components/Header.jsx'), 'utf-8');
  assert.ok(!code.includes('set-dropdown-footer'), 'Redundant set-dropdown-footer must be removed from Header');
});

test('Batch 1 (A3): LibraryHome folder head must not have clutter of icon-only action buttons', () => {
  const code = fs.readFileSync(path.join(SRC_DIR, 'components/LibraryHome.jsx'), 'utf-8');
  assert.ok(!code.includes('lib-folder-icon-actions'), 'lib-folder-icon-actions should be removed or cleaned');
  assert.ok(code.includes('Đổi tên') && code.includes('Xóa'), 'Folder actions must use clear labeled text buttons');
});

test('Batch 1 (A4): Continue learning carousel card must not duplicate rename action', () => {
  const code = fs.readFileSync(path.join(SRC_DIR, 'components/LibraryHome.jsx'), 'utf-8');
  assert.ok(!code.includes('lib-jump-more-btn'), 'MoreVertical rename button on carousel card must be removed');
});

test('Batch 1 (A5): MatchMode back button must be unified into clear Về Flashcard label', () => {
  const code = fs.readFileSync(path.join(SRC_DIR, 'components/MatchMode.jsx'), 'utf-8');
  assert.ok(code.includes('Về Flashcard'), 'MatchMode must render clear labeled Về Flashcard button');
});

test('Batch 1 (A8): Focus mode bottom counter must be hidden to prevent redundancy', () => {
  const css = readCssWithImports('src/index.css');
  assert.ok(css.includes('.zen-focus-active .quizlet-counter'), 'Focus mode counter rule must be defined');
});

// --- BATCH 2 TESTS ---
test('Batch 2 (C4 & C5): CreateSetModal counter must reflect filled cards and placeholders use vd: prefix', () => {
  const code = fs.readFileSync(path.join(SRC_DIR, 'components/CreateSetModal.jsx'), 'utf-8');
  assert.ok(code.includes('c.term?.trim() || c.definition?.trim()'), 'CreateSetModal must accurately count filled cards');
  assert.ok(code.includes('vd: resilient') || code.includes('vd: "IELTS Core'), 'Placeholders should use soft vd: prefix');
});

test('Batch 2 (C6): QuizMode progressPercent must track answered count and options filter by length', () => {
  const code = fs.readFileSync(path.join(SRC_DIR, 'components/QuizMode.jsx'), 'utf-8');
  assert.ok(code.includes('answeredCount'), 'QuizMode must compute answeredCount from userAnswers');
  assert.ok(code.includes('effectiveCards.length >= 5'), 'Question count choices must be guarded by deck size');
});

test('Batch 2 (C7): quizEngine explainWrongAnswer must attribute userExtra to user answer, not correct answer', () => {
  const code = fs.readFileSync(path.join(SRC_DIR, 'services/quizEngine.js'), 'utf-8');
  assert.ok(code.includes('userAns || \'(Bỏ trống)\'}${userExtraText}'), 'userExtra must be attached to userAns');
});

test('Batch 2 (C9): Header notification dropdown must have overflow protection and no button clipping', () => {
  const css = readCssWithImports('src/index.css');
  assert.ok(css.includes('.notif-mark-all-btn'), 'notif-mark-all-btn class must exist in index.css');
  assert.ok(css.includes('max-height: calc(100vh - 100px)'), 'header-notif-dropdown must have max-height constraint');
});

test('Batch 2 (C10): TermsList must have clear search result count badge', () => {
  const code = fs.readFileSync(path.join(SRC_DIR, 'components/TermsList.jsx'), 'utf-8');
  assert.ok(code.includes('Tìm thấy ${filteredCards.length} / ${cards.length} từ'), 'TermsList badge must show clear found count text');
});

test('Batch 2 (C11): MatchMode victory banner must not collide with trophy icon', () => {
  const code = fs.readFileSync(path.join(SRC_DIR, 'components/MatchMode.jsx'), 'utf-8');
  assert.ok(code.includes('match-new-record-tag'), 'match-new-record-tag must be rendered');
  assert.ok(code.includes('👑') || code.includes('KỶ LỤC MỚI'), 'New record banner must be clearly distinguished');
});

test('Batch 2 (C12): Card3DContainer back face must display headword hint for mnemonic linkage', () => {
  const code = fs.readFileSync(path.join(SRC_DIR, 'components/Card3DContainer.jsx'), 'utf-8');
  assert.ok(
    code.includes('card-back-headword-hint') ||
      (code.includes('renderHeadwordAndMeta(false)') && code.includes('qf-paper-headword')),
    'Back face must render headword mnemonic linkage'
  );
  assert.ok(code.includes('effectiveWord'), 'Back face hint must include effectiveWord');
});

test('Batch 2 (B2): Header streak badge must display "ngày" unit', () => {
  const code = fs.readFileSync(path.join(SRC_DIR, 'components/Header.jsx'), 'utf-8');
  assert.ok(code.includes('streakCount || 0} ngày'), 'Streak badge must display "ngày" label');
});

// --- BATCH 3 TESTS ---
test('Batch 3 (L1): Popcat sound must play meow audio instead of pop.mp3', () => {
  const html = fs.readFileSync(path.join(PUB_DIR, 'landing-quizfast-public.html'), 'utf-8');
  assert.ok(html.includes('meow.mp3') || html.includes('meow.m4a') || html.includes('meow.ogg'), 'Landing must play meow audio');
  assert.ok(!html.includes('pop.mp3'), 'Old pop.mp3 must be replaced');
  assert.ok(fs.existsSync(path.join(PUB_DIR, 'assets/popcat/meow.mp3')), 'assets/popcat/meow.mp3 must exist');
});

test('Batch 3 (L2): Landing page must include standard footer and valid section links', () => {
  const html = fs.readFileSync(path.join(PUB_DIR, 'landing-quizfast-public.html'), 'utf-8');
  assert.ok(html.includes('class="public-footer"'), 'Landing page must render public-footer');
  assert.ok(html.includes('4 Chế độ học'), 'Landing nav must use valid 4 Chế độ học link');
});

test('Batch 3 (E4): Landing page must provide mobile hamburger navigation', () => {
  const html = fs.readFileSync(path.join(PUB_DIR, 'landing-quizfast-public.html'), 'utf-8');
  assert.ok(html.includes('btn-mobile-nav'), 'Landing page must contain btn-mobile-nav button');
  assert.ok(html.includes('mobileNavDropdown'), 'Landing page must contain mobileNavDropdown');
  assert.ok(html.includes('toggleMobileNav'), 'Landing page must define toggleMobileNav function');
});
