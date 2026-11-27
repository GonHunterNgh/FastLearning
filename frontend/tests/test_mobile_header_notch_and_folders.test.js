import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCssWithImports } from './helpers/readSource.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('Mobile UI: app-header has solid opaque background, notch safe area padding, and hides set-selector on mobile', () => {
  const css = readCssWithImports('src/index.css');

  // Check mobile app-header styling
  assert.match(css, /\.app-header\s*\{[^}]*env\(safe-area-inset-top[^}]*\}/s, 'app-header must have env(safe-area-inset-top) for Dynamic Island notch');
  assert.match(css, /\.app-header\s*\{[^}]*backdrop-filter:\s*none\s*!important/s, 'mobile app-header must disable backdrop-filter to prevent blur bleeding');

  // Check that mobile hides redundant set-selector-wrap so study header matches home header
  assert.match(css, /\.set-selector-wrap\s*\{[^}]*display:\s*none\s*!important/s, 'mobile header must hide set-selector-wrap to match clean home header');
});

test('Mobile UI: modal-overlay has safe-area padding and disabled backdrop-filter on mobile', () => {
  const css = readCssWithImports('src/index.css');

  // Check mobile modal-overlay styling
  assert.match(css, /\.modal-overlay\s*\{[^}]*padding-top:\s*max\([^}]*env\(safe-area-inset-top/s, 'modal-overlay must protect against Dynamic Island notch');
  assert.match(css, /\.modal-overlay\s*\{[^}]*backdrop-filter:\s*none\s*!important/s, 'modal-overlay must disable blur on mobile');
});

test('Mobile UI: LibraryHome mobile folder bar supports inline create and clear filter', () => {
  const libSrc = readSrc('src/components/LibraryHome.jsx');

  // Must have mobile folders bar
  assert.match(libSrc, /quizlet-mobile-folders-bar/, 'LibraryHome must render quizlet-mobile-folders-bar');

  // Must support inline folder creation
  assert.match(libSrc, /onCreateFolder\(trimmed\)/, 'Mobile folder bar must call onCreateFolder directly');

  // Must support clearing folder filter
  assert.match(libSrc, /onClearFolderFilter\(\)/, 'Mobile folder bar must invoke onClearFolderFilter');
});
