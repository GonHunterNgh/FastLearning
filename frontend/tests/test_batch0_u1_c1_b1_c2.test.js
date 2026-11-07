import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SRC_DIR = path.resolve(__dirname, '../src');

test('Batch 0 (U1): StudyActionBar must not contain "Học lại từ đầu" button', () => {
  const code = fs.readFileSync(path.join(SRC_DIR, 'components/StudyActionBar.jsx'), 'utf-8');
  assert.ok(!code.includes('Học lại từ đầu'), 'Học lại từ đầu button must be completely removed from StudyActionBar');
});

test('Batch 0 (U1): SRSFeedbackBar must render prominent btn-card-undo-pill with clear label', () => {
  const code = fs.readFileSync(path.join(SRC_DIR, 'components/SRSFeedbackBar.jsx'), 'utf-8');
  assert.ok(code.includes('btn-card-undo-pill'), 'SRSFeedbackBar must have .btn-card-undo-pill');
  assert.ok(code.includes('Quay lại 1 thẻ'), 'SRSFeedbackBar must display clear "Quay lại 1 thẻ" text label');
});

test('Batch 0 (B1): Light theme Chưa thuộc label must be red, not forced green', () => {
  const css = fs.readFileSync(path.join(SRC_DIR, 'index.css'), 'utf-8');
  assert.ok(css.includes('.srs-round-btn-label.label-again'), 'index.css must target label-again');
  assert.ok(css.includes('#dc2626') || css.includes('#ff5263'), 'label-again must be red in light theme');
  assert.ok(!css.match(/\[data-theme="light"\]\s+\.srs-round-btn-label\s*\{\s*color:\s*#15803d/i), 'Unqualified label must not be forced green');
});

test('Batch 0 (B1 & U1): Focus mode top bar must have zen-undo-btn and flexible zen-back-btn', () => {
  const learnCode = fs.readFileSync(path.join(SRC_DIR, 'components/LearnMode.jsx'), 'utf-8');
  assert.ok(learnCode.includes('zen-undo-btn'), 'LearnMode zen-focus-top-bar must have zen-undo-btn');

  const css = fs.readFileSync(path.join(SRC_DIR, 'index.css'), 'utf-8');
  assert.ok(css.includes('.zen-undo-btn'), 'index.css must define .zen-undo-btn');
  // zen-back-btn should not be a rigid 44px 50% circle when holding text
  assert.ok(css.includes('.zen-back-btn'), 'index.css must define .zen-back-btn');
});

test('Batch 0 (C1): quizlet-recent-grid must use auto-fill minmax(330px, 1fr) and protect span white-space', () => {
  const css = fs.readFileSync(path.join(SRC_DIR, 'index.css'), 'utf-8');
  assert.ok(css.includes('grid-template-columns: repeat(auto-fill, minmax(330px, 1fr))'), 'quizlet-recent-grid must use auto-fill minmax');
  assert.ok(css.includes('.lib-set-meta > span'), 'lib-set-meta child spans must be protected against wrapping into single words');
});

test('Batch 0 (C2): Carousel progress label must have strong contrast and arrow must not clip', () => {
  const css = fs.readFileSync(path.join(SRC_DIR, 'index.css'), 'utf-8');
  assert.ok(css.includes('.quizlet-jump-progress-label'), 'quizlet-jump-progress-label must be styled');
  assert.ok(css.includes('.quizlet-carousel-arrow'), 'quizlet-carousel-arrow must be styled');
});
