import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCssWithImports } from './helpers/readSource.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

test('B7: Two-Flag Relearning Pill supports stage zero (0/2)', () => {
  const learnModePath = path.join(rootDir, 'src/components/LearnMode.jsx');
  const content = fs.readFileSync(learnModePath, 'utf8');

  assert.ok(
    content.includes('const isRelearnStageZero = Boolean('),
    'LearnMode.jsx must declare isRelearnStageZero reactive check'
  );
  assert.ok(
    content.includes('(currentCard.masteryFlags ?? 0) === 0'),
    'isRelearnStageZero must check for masteryFlags === 0'
  );
  assert.ok(
    content.includes('relearn-flag-badge-zero'),
    'LearnMode.jsx must render relearn-flag-badge-zero class'
  );
  assert.ok(
    content.includes('Ôn lại · đúng 0/2'),
    'LearnMode.jsx must display explicit 0/2 relearning label'
  );

  const cssContent = readCssWithImports('src/index.css');
  assert.ok(
    cssContent.includes('.relearn-flag-badge.relearn-flag-badge-zero'),
    'index.css must provide styling for .relearn-flag-badge-zero'
  );
});

test('B9: ETag 304 guard prevents orphaning local-only sets', () => {
  const authPath = path.join(rootDir, 'src/services/auth.js');
  const authContent = fs.readFileSync(authPath, 'utf8');
  assert.ok(
    authContent.includes('quizfast_synced_set_ids_'),
    'auth.js must persist synced set IDs to correlate during 304 responses'
  );
  assert.ok(
    authContent.includes('cachedSetIds'),
    'auth.js 304 branch must return cachedSetIds'
  );

  const appPath = path.join(rootDir, 'src/App.jsx');
  const appContent = fs.readFileSync(appPath, 'utf8');
  assert.ok(
    appContent.includes('if (cloudData?.unchanged) {'),
    'App.jsx must wrap unchanged 304 handling in a guarded block'
  );
  assert.ok(
    appContent.includes('localOnlySets.length > 0'),
    'App.jsx must check localOnlySets before returning early on 304'
  );
  assert.ok(
    appContent.includes('syncUserData(currentLocalSets, currentLocalFolders)'),
    'App.jsx must sync localOnlySets if found during 304'
  );
});

test('B3: Landing page has removed mock metric 12.4s and 6/6', () => {
  const landingPath = path.join(rootDir, 'public/landing-quizfast-public.html');
  const content = fs.readFileSync(landingPath, 'utf8');

  assert.ok(
    !content.includes('12.4s'),
    'landing-quizfast-public.html must NOT contain mock time metric 12.4s'
  );
  assert.ok(
    !content.includes('Đã ghép hoàn tất 6/6'),
    'landing-quizfast-public.html must NOT contain mock counter 6/6'
  );
});
