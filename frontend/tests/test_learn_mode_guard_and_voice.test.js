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

test('LearnMode declares onOpenSettings in props destructuring to prevent ReferenceError', () => {
  const learnPath = getFilePath('src/components/LearnMode.jsx');
  const content = fs.readFileSync(learnPath, 'utf8');

  // Verify onOpenSettings is in the function signature
  const funcMatch = content.match(/function\s+LearnMode\s*\(\{([\s\S]*?)\}\)/);
  assert.ok(funcMatch, 'LearnMode function signature should exist');
  assert.ok(funcMatch[1].includes('onOpenSettings'), 'LearnMode props destructuring must include onOpenSettings');
});

test('Root main.jsx wraps App inside ErrorBoundary', () => {
  const mainPath = getFilePath('src/main.jsx');
  const content = fs.readFileSync(mainPath, 'utf8');

  assert.match(content, /import\s+ErrorBoundary\s+from\s+['"]\.\/components\/ErrorBoundary(\.jsx)?['"]/, 'ErrorBoundary must be imported in main.jsx');
  assert.match(content, /<ErrorBoundary>[\s\S]*?<App\s*\/>[\s\S]*?<\/ErrorBoundary>/, 'App must be wrapped in ErrorBoundary');
});

test('SettingsModal locks Azure voice to Sonia and removes voice selector dropdown', () => {
  const settingsModalPath = getFilePath('src/components/SettingsModal.jsx');
  const content = fs.readFileSync(settingsModalPath, 'utf8');

  // Must not have dropdown selector for speechVoice
  assert.doesNotMatch(content, /<select[^>]*speechVoice/, 'SettingsModal must not allow user to select different server speechVoice');
  assert.match(content, /Azure Nữ Anh \(Chuẩn RP\)/, 'SettingsModal must display locked Azure Sonia RP voice');
});

test('storage.js enforces en-GB-SoniaNeural as default and migrates all old voice settings', () => {
  const storagePath = getFilePath('src/services/storage.js');
  const content = fs.readFileSync(storagePath, 'utf8');

  assert.match(content, /speechVoice:\s*'en-GB-SoniaNeural'/, 'storage.js defaults must specify en-GB-SoniaNeural');
  assert.match(content, /parsed\.speechVoice !== 'en-GB-SoniaNeural'/, 'storage.js must migrate non-Sonia voice to en-GB-SoniaNeural');
});
