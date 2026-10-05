import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function getFilePath(relPath) {
  if (fs.existsSync(path.resolve('frontend', relPath))) {
    return path.resolve('frontend', relPath);
  }
  return path.resolve(relPath);
}

test('LearnMode does not contain hardcoded blue gradients in progress bar and respects flashcard rules', () => {
  const learnPath = getFilePath('src/components/LearnMode.jsx');
  const learnContent = fs.readFileSync(learnPath, 'utf8');
  assert.doesNotMatch(learnContent, /linear-gradient\(90deg,\s*#4255ff,\s*#23c289\)/, 'Progress bar should use CSS variable or class');

  const cssPath = getFilePath('src/index.css');
  const css = fs.readFileSync(cssPath, 'utf8');
  // CẤM viền dày 6px theo quy tắc spec
  assert.doesNotMatch(css, /border-top:\s*6px\s*solid/, 'Forbidden thick 6px border on card');
});

test('Theme styles for LearnMode progress bar, status indicators, and mode badge exist in index.css', () => {
  const cssPath = getFilePath('src/index.css');
  const css = fs.readFileSync(cssPath, 'utf8');

  // Progress bar styling
  assert.match(css, /\[data-theme="light"\]\s*[\s\S]*?\.learn-progress-fill/, 'Light theme progress fill class should exist');
  assert.match(css, /\[data-theme="light"\]\s*[\s\S]*?\.learn-progress-track/, 'Light theme progress track class should exist');

  // Status badges & indicators
  assert.match(css, /\.card-status-pill/, 'Status pill class should exist');
  assert.match(css, /\.card-status-dot/, 'Status dot class should exist');

  // Mode badge active inside mode tab button
  assert.match(css, /\[data-theme="light"\]\s*\.mode-tab-btn\.active\s*\.mode-badge/, 'Active mode badge should be styled');
});
