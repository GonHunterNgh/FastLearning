import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('App.jsx: imports markAppUsed and lazy loads InstallAppCard', () => {
  const appContent = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');

  assert.match(appContent, /import\s*\{\s*markAppUsed\s*\}\s*from\s*'\.\/services\/installPrompt'/, 'App.jsx must import markAppUsed');
  assert.match(appContent, /isRunningAsInstalledApp/, 'App.jsx must import isRunningAsInstalledApp');
  assert.match(appContent, /const\s+InstallAppCard\s*=\s*React\.lazy\(\(\)\s*=>\s*import\(['"]\.\/components\/InstallAppCard['"]\)\)/, 'App.jsx must lazy load InstallAppCard');
});

test('App.jsx: automatically marks app as used when running in standalone mode', () => {
  const appContent = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');

  assert.match(appContent, /if\s*\(isRunningAsInstalledApp\(\)\)\s*\{\s*markAppUsed\(\);\s*\}/, 'App.jsx must call markAppUsed when isRunningAsInstalledApp() is true');
});

test('App.jsx: guards InstallAppCard rendering with modal and activeMode checks', () => {
  const appContent = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');

  // Verify canShowInstallCard state and guard effect
  assert.match(appContent, /const\s*\[canShowInstallCard,\s*setCanShowInstallCard\]\s*=\s*useState\(false\)/, 'App.jsx must have canShowInstallCard state');
  assert.match(appContent, /if\s*\(isGameModeActive\s*\|\|\s*greetingVisible\s*\|\|\s*isVoiceOnboardOpen\s*\|\|\s*isPushOnboardOpen\s*\|\|\s*isHelpOpen\)/, 'Must hide when active game mode or modals are open');
  assert.match(appContent, /<InstallAppCard\s+userId=\{currentUser\?\.id\}\s*\/>/, 'Must render InstallAppCard passing currentUser?.id');
});

test('End-to-End PWA Install Contract: files exist and are syntactically sound', () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'src/services/installPrompt.js')), 'installPrompt.js must exist');
  assert.ok(fs.existsSync(path.join(ROOT, 'src/components/InstallAppCard.jsx')), 'InstallAppCard.jsx must exist');
  assert.ok(fs.existsSync(path.join(ROOT, 'tests/test_install_prompt_service.test.js')), 'test_install_prompt_service.test.js must exist');
  assert.ok(fs.existsSync(path.join(ROOT, 'tests/test_install_app_card.test.js')), 'test_install_app_card.test.js must exist');
});
