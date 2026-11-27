import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCssWithImports } from './helpers/readSource.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('TermsList and Autocomplete dropdown use semantic theme variables', () => {
  const termsListContent = fs.readFileSync(path.join(ROOT, 'src/components/TermsList.jsx'), 'utf8');
  // Không hardcode màu xanh #10b981 trong thư viện ví dụ có sẵn
  assert.doesNotMatch(termsListContent, /color:\s*['"]#10b981['"]/, 'Should use var(--accent-green) instead of hardcoded #10b981');

  const css = readCssWithImports('src/index.css');
  assert.match(css, /\[data-theme=["']light["']\]\s*\.term-card-row/, 'Must define light theme for .term-card-row');
});

test('TermsList provides POS (Part of Speech) selection pills and state for adding new words', () => {
  const termsListContent = fs.readFileSync(path.join(ROOT, 'src/components/TermsList.jsx'), 'utf8');
  assert.match(termsListContent, /newPos,\s*setNewPos/, 'Must maintain newPos state');
  assert.match(termsListContent, /Loại từ \(Part of Speech\)/, 'Must display POS selector label in add form');
  assert.match(termsListContent, /POS_OPTIONS\.map/, 'Must render POS pills for quick selection');
  assert.match(termsListContent, /pos:\s*newPos\s*\|\|\s*null/, 'Must save pos attribute when creating new card');
});

test('TermsList auto backfills missing IPA on edit start, save, and blur', () => {
  const termsListContent = fs.readFileSync(path.join(ROOT, 'src/components/TermsList.jsx'), 'utf8');
  assert.match(termsListContent, /!card\.ipa\s*&&\s*clean/, 'Must check missing IPA on edit start');
  assert.match(termsListContent, /fetchBatchPhonetics\(\[clean\]\)/, 'Must fetch phonetics on edit start');
  assert.match(termsListContent, /!finalIpa/, 'Must verify missing IPA on save edit');
  assert.match(termsListContent, /fetchBatchPhonetics\(\[editWord\.trim\(\)\]\)/, 'Must fetch phonetics on save edit');
});

