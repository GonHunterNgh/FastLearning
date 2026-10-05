import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

test('BackgroundImportWidget: supports batch import with % progress bar and set notification info', () => {
  const source = readFileSync(join(__dirname, '../src/components/BackgroundImportWidget.jsx'), 'utf8');

  // Must handle job.isBatch
  assert.ok(source.includes('job.isBatch'), 'Widget must check for job.isBatch');

  // Must render percentage badge and progress bar
  assert.ok(source.includes('job.percent'), 'Widget must display percentage');
  assert.ok(source.includes('linear-gradient'), 'Widget must have glowing progress fill bar');

  // Must display current / total count and active title
  assert.ok(source.includes('job.current') && source.includes('job.total'), 'Must display current/total set counter');
  assert.ok(source.includes('job.activeTitle'), 'Must show current active title being downloaded');

  // Must show celebratory toast on completed batch
  assert.ok(source.includes('job.completedSets'), 'Must show list of completed sets');
});

test('ImportModal: detects multiple Quizlet URLs and delegates to onStartBatchImport', () => {
  const source = readFileSync(join(__dirname, '../src/components/ImportModal.jsx'), 'utf8');

  // Must accept onStartBatchImport prop
  assert.ok(source.includes('onStartBatchImport'), 'ImportModal must accept onStartBatchImport');

  // Must detect multiple URLs via regex
  assert.ok(source.includes('detectedUrls'), 'Must compute detectedUrls');

  // Must show batch button when detectedUrls.length > 1
  assert.ok(source.includes('detectedUrls.length > 1'), 'Must check for multiple detected URLs');
  assert.ok(source.includes('Nhập hàng loạt'), 'Must have batch import button text');
});

test('App.jsx: manages background batch import with individual set notifications and chime', () => {
  const source = readFileSync(join(__dirname, '../src/App.jsx'), 'utf8');

  // Must define activeBatchJob state
  assert.ok(source.includes('activeBatchJob'), 'App must define activeBatchJob state');

  // Must define handleStartBatchImport
  assert.ok(source.includes('handleStartBatchImport'), 'App must implement handleStartBatchImport');

  // Must notify user per set: "Đã nhập thành công bộ"
  assert.ok(source.includes('Đã nhập thành công bộ'), 'Must show toast on each individual completed set');

  // Must pass onStartBatchImport to ImportModal
  assert.ok(source.includes('onStartBatchImport={handleStartBatchImport}'), 'Must pass onStartBatchImport to ImportModal');

  // Must pass activeBatchJob to BackgroundImportWidget
  assert.ok(source.includes('activeBatchJob || activeImportJob'), 'Must render BackgroundImportWidget for batch jobs');
});
