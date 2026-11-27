import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readModuleGraph, readOwnedSource } from './helpers/readSource.js';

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

test('SettingsModal keeps server voice locked and provides kokoroVoice selector', () => {
  const settingsModalPath = getFilePath('src/components/SettingsModal.jsx');
  const content = fs.readFileSync(settingsModalPath, 'utf8');

  // Must not have dropdown selector for speechVoice
  assert.doesNotMatch(content, /<select[^>]*speechVoice/, 'SettingsModal must not allow user to select different server speechVoice');
  assert.match(content, /handleChange\('kokoroVoice'/, 'SettingsModal cho phép chọn giọng đọc AI tự nhiên');
});

test('storage.js enforces en-GB-SoniaNeural as default and migrates all old voice settings', () => {
  const storagePath = getFilePath('src/services/storage.js');
  const content = fs.readFileSync(storagePath, 'utf8');

  assert.match(content, /speechVoice:\s*'en-GB-SoniaNeural'/, 'storage.js defaults must specify en-GB-SoniaNeural');
  assert.match(content, /parsed\.speechVoice !== 'en-GB-SoniaNeural'/, 'storage.js must migrate non-Sonia voice to en-GB-SoniaNeural');
});

test('App.jsx prefetch effect guards against all active study modes including due to prevent audio abort race condition', () => {
  const appPath = getFilePath('src/App.jsx');
  const content = fs.readFileSync(appPath, 'utf8');

  // Must anchor specifically to the effect that calls audioPrefetchManager.setCards(activeSet.cards)
  assert.match(
    content,
    /useEffect\(\(\)\s*=>\s*\{[\s\S]*?activeMode === 'due'[\s\S]*?audioPrefetchManager\.setCards\(activeSet\.cards\)/,
    'App.jsx sliding window prefetch effect must guard against activeMode === "due"'
  );
});

test('handleLearnNowImported switches to learn mode for newly imported deck', () => {
  const appGraph = readModuleGraph('src/App.jsx');
  assert.ok(appGraph.orderedPaths.some((p) => p.endsWith('/useBackgroundImportQueue.js')), 'App must import useBackgroundImportQueue');
  const content = readOwnedSource('src/hooks/useBackgroundImportQueue.js');

  const fnMatch = content.match(/const handleLearnNowImported\s*=\s*\(setId\)\s*=>\s*\{([\s\S]*?)\};/);
  assert.ok(fnMatch, 'handleLearnNowImported function must exist');
  assert.match(fnMatch[1], /setActiveStudyMode\(['"]learn['"]\)/, 'handleLearnNowImported must set studyMode to learn');
  assert.match(fnMatch[1], /setActiveMode\(['"]learn['"]\)/, 'handleLearnNowImported must set activeMode to learn');
});

test('playSuccessChime releases AudioContext on ended or fallback timeout to prevent zombie context lock', () => {
  const content = readOwnedSource('src/hooks/useBackgroundImportQueue.js');

  assert.match(
    content,
    /osc\.onended\s*=\s*safeClose[\s\S]*?setTimeout\(safeClose,\s*800\)/,
    'playSuccessChime must close audioCtx on osc.onended and have fallback timer'
  );
});
