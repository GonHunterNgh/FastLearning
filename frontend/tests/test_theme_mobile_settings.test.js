import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAppSettings, hasSeenHeroIntro, markHeroIntroSeen } from '../src/services/storage.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// In-memory mock localStorage for node:test environment
const mockStorage = new Map();
globalThis.localStorage = {
  getItem: (key) => (mockStorage.has(key) ? mockStorage.get(key) : null),
  setItem: (key, val) => mockStorage.set(key, String(val)),
  removeItem: (key) => mockStorage.delete(key),
  clear: () => mockStorage.clear(),
};

test('App Settings: examplePlacement default is back_only', () => {
  mockStorage.clear();
  const settings = getAppSettings();
  assert.equal(settings.examplePlacement, 'back_only');
});

test('Hero Intro Seen Guard: marks and remembers seen state per user', () => {
  mockStorage.clear();
  const userId = 'user_test_99';
  assert.equal(hasSeenHeroIntro(userId), false);

  markHeroIntroSeen(userId);
  assert.equal(hasSeenHeroIntro(userId), true);

  // Different user should still be false
  assert.equal(hasSeenHeroIntro('user_other'), false);
});

test('App.jsx: Theme initialization preserves dark mode without forcing light', () => {
  const appJsxPath = path.resolve(__dirname, '../src/App.jsx');
  const content = fs.readFileSync(appJsxPath, 'utf8');

  // Must NOT contain the old bug: if (!stored || stored === 'dark') -> force light
  assert.equal(content.includes("if (!stored || stored === 'dark')"), false, 'App.jsx must not override stored dark to light');
  assert.equal(content.includes("if (stored === 'dark' || stored === 'light') return stored;"), true, 'App.jsx must accept stored dark or light');
});

test('Stageshow CSS: Has explicit light mode token overrides for Bento and Hero bar', () => {
  const cssPath = path.resolve(__dirname, '../src/stageshow/quizfast-stageshow.css');
  const css = fs.readFileSync(cssPath, 'utf8');

  assert.ok(css.includes('[data-theme="light"] .qf-hero-banner-bar'), 'Must style hero banner bar for light theme');
  assert.ok(css.includes('[data-theme="light"] .qf-bento-tile'), 'Must style bento tile for light theme');
  assert.ok(css.includes('[data-theme="light"] .qf-preview-quiz-opt-active'), 'Must style active quiz preview for light theme');
  assert.ok(css.includes('[data-theme="light"] .qf-preview-quiz-opt'), 'Must style unselected quiz preview for light theme');
});

test('index.html: Has inline anti-FOUC script in head', () => {
  const htmlPath = path.resolve(__dirname, '../index.html');
  const html = fs.readFileSync(htmlPath, 'utf8');

  assert.ok(html.includes("localStorage.getItem('fastlearning_theme')"), 'index.html must have inline theme checker to prevent FOUC');
});
