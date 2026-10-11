import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

test('ImportModal.jsx: watches activeImportJob lifecycle and auto-closes on completion', () => {
  const source = readFileSync(join(__dirname, '../src/components/ImportModal.jsx'), 'utf8');

  // Must watch activeImportJob lifecycle
  assert.ok(source.includes("activeImportJob.status === 'completed'"), 'Must handle completed status');
  assert.ok(source.includes("activeImportJob.status === 'failed'"), 'Must handle failed status');

  // Must auto-close modal on completion
  assert.ok(source.includes('onClose()') && source.includes('setTimeout'), 'Must trigger onClose after completion timeout');

  // Must compute displayPercent dynamically from activeImportJob.progress_percent
  assert.ok(source.includes('activeImportJob?.progress_percent'), 'Must use activeImportJob.progress_percent');
  assert.ok(source.includes('displayPercent'), 'Must define dynamic displayPercent');

  // Must render 100% on job completion
  assert.ok(source.includes('isJobCompleted'), 'Must define isJobCompleted');
  assert.ok(source.includes('🎉 Nhập học phần thành công!'), 'Must celebrate on completion');
});

test('App.jsx: includes fallback auto-close safety for ImportModal', () => {
  const source = readFileSync(join(__dirname, '../src/App.jsx'), 'utf8');

  // Must ensure ImportModal closes on single import completion
  assert.ok(source.includes('setIsImportOpen(false)'), 'App must have safety close for import modal');
});
