import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('TermsList and Autocomplete dropdown use semantic theme variables', () => {
  const termsListContent = fs.readFileSync(path.join(ROOT, 'src/components/TermsList.jsx'), 'utf8');
  // Không hardcode màu xanh #10b981 trong thư viện ví dụ có sẵn
  assert.doesNotMatch(termsListContent, /color:\s*['"]#10b981['"]/, 'Should use var(--accent-green) instead of hardcoded #10b981');

  const css = fs.readFileSync(path.join(ROOT, 'src/index.css'), 'utf8');
  assert.match(css, /\[data-theme=["']light["']\]\s*\.term-card-row/, 'Must define light theme for .term-card-row');
});
