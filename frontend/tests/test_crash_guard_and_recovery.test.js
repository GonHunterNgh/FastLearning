import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Mock localStorage & sessionStorage in Node.js test environment
const localStore = new Map();
globalThis.localStorage = {
  getItem: (key) => (localStore.has(key) ? localStore.get(key) : null),
  setItem: (key, val) => localStore.set(key, String(val)),
  removeItem: (key) => localStore.delete(key),
  clear: () => localStore.clear(),
  get length() {
    return localStore.size;
  },
  key: (i) => Array.from(localStore.keys())[i] || null,
};

const sessionStore = new Map();
globalThis.sessionStorage = {
  getItem: (key) => (sessionStore.has(key) ? sessionStore.get(key) : null),
  setItem: (key, val) => sessionStore.set(key, String(val)),
  removeItem: (key) => sessionStore.delete(key),
  clear: () => sessionStore.clear(),
};

function getFilePath(relPath) {
  if (fs.existsSync(path.resolve('frontend', relPath))) {
    return path.resolve('frontend', relPath);
  }
  return path.resolve(relPath);
}

const {
  CRASH_GUARD_KEY,
  SAFE_MODE_KEY,
  MODE_BREADCRUMB_KEY,
  recordCrashAndCheckSafeMode,
  clearCrashGuard,
  emergencySafeReset,
  emergencyLogout,
  isChunkLoadError,
} = await import('../src/services/crashRecovery.js');

const { sanitizeSetsData } = await import('../src/services/storage.js');

test('RC0 TDZ Guard: LearnMode declares const currentCard BEFORE any render-body access to currentCard', () => {
  const learnContent = fs.readFileSync(getFilePath('src/components/LearnMode.jsx'), 'utf8');

  const declIdx = learnContent.indexOf('const currentCard = useMemo(');
  const presUsageIdx = learnContent.indexOf('const currentCardSeqKey = currentCard?.id');

  assert.ok(declIdx > 0, 'LearnMode must declare const currentCard = useMemo(...)');
  assert.ok(presUsageIdx > 0, 'LearnMode must track monotonic presentation sequence');
  assert.ok(
    declIdx < presUsageIdx,
    `const currentCard declaration (offset ${declIdx}) must appear BEFORE its first render-body access (offset ${presUsageIdx}) to prevent TDZ ReferenceError`
  );
});

test('RC1 & B4 Null-Safety: Card3DContainer, LearnMode, TermsList, and sanitizeSetsData guard against null/corrupted cards', () => {
  const card3DContent = fs.readFileSync(getFilePath('src/components/Card3DContainer.jsx'), 'utf8');
  assert.match(
    card3DContent,
    /if\s*\(\s*!currentCard\s*\|\|\s*!currentCard\.id\s*\)\s*return\s+null/,
    'Card3DContainer must early-return null when !currentCard || !currentCard.id'
  );
  assert.match(
    card3DContent,
    /key=\{currentCard\?\.id\s*\?\s*`\$\{currentCard\?\.originSetId \|\| ''\}:\$\{currentCard\.id\}`\s*:\s*['"]empty-card['"]\}/,
    'Card3DContainer must use optional chaining with composite originSetId:id key and empty-card fallback'
  );

  const termsContent = fs.readFileSync(getFilePath('src/components/TermsList.jsx'), 'utf8');
  assert.match(
    termsContent,
    /if\s*\(\s*!card\s*\|\|\s*typeof\s+card\s*!==\s*['"]object['"]\s*\|\|\s*!card\.id\s*\)\s*return\s+false/,
    'TermsList filteredCards must filter out null/invalid cards'
  );

  // Runtime test of sanitizeSetsData with null/corrupted entries
  const dirtySets = [
    null,
    undefined,
    { id: '', title: 'Invalid Set' },
    {
      id: 'set-valid-1',
      title: 'Valid Set',
      cards: [
        null,
        undefined,
        { id: null, term: 'broken' },
        { id: 'c-1', term: 'resilient (adj)', definition: 'kiên cường' },
      ],
    },
  ];
  const { sanitized, hasModifications } = sanitizeSetsData(dirtySets);
  assert.strictEqual(hasModifications, true, 'sanitizeSetsData must flag modifications when null entries are stripped');
  assert.strictEqual(sanitized.length, 2, 'Valid sets and repairable missing-id sets must remain');
  const repairedSet = sanitized.find((set) => set.title === 'Invalid Set');
  const validSet = sanitized.find((set) => set.id === 'set-valid-1');
  assert.ok(repairedSet?.id.startsWith('set_repaired_'), 'Missing set IDs must be repaired deterministically');
  assert.strictEqual(validSet.cards.length, 1, 'Only valid cards with non-empty id must remain');
  assert.strictEqual(validSet.cards[0].id, 'c-1');
});

test('RC2 & B2 Two-Phase Commit & StudyModeErrorBoundary: App.jsx isolates study modes and defers mode persistence until render commits', () => {
  const appContent = fs.readFileSync(getFilePath('src/App.jsx'), 'utf8');
  const stageContent = fs.readFileSync(getFilePath('src/components/StudyModeStage.jsx'), 'utf8');

  assert.match(appContent, /modeSwitchGenerationRef/, 'App.jsx must track modeSwitchGenerationRef for Two-Phase Commit');
  assert.match(appContent, /<StudyModeStage/, 'App.jsx must render StudyModeStage');
  assert.match(stageContent, /<StudyModeErrorBoundary[\s\S]*?>[\s\S]*?<LearnMode[\s\S]*?<\/StudyModeErrorBoundary>/, 'StudyModeStage must wrap study modes inside StudyModeErrorBoundary');
  assert.match(appContent, /window\.__QF_BOOTED__\s*=\s*true/, 'App.jsx must set window.__QF_BOOTED__ = true on mount');
});

test('RC3 & B3 Empty Due State: LearnMode renders explicit learn-empty-due state with studyAll CTA when dueCount is 0', () => {
  const learnContent = fs.readFileSync(getFilePath('src/components/LearnMode.jsx'), 'utf8');

  assert.match(learnContent, /data-testid="learn-empty-due"/, 'LearnMode must have explicit learn-empty-due empty state');
  assert.match(
    learnContent,
    /studyScope\s*===\s*['"]due['"]\s*&&\s*dueCardsList\.length\s*===\s*0/,
    'LearnMode must check studyScope === "due" && dueCardsList.length === 0 before skeleton fallback'
  );
  assert.match(learnContent, /Ôn tập toàn bộ thẻ/, 'Empty due state must provide CTA to study all cards');
});

test('B1 & B7 Crash Guard & Emergency Recovery preserve 100% of sets/folders/SRS while breaking infinite crash loops', () => {
  localStorage.clear();
  sessionStorage.clear();

  // Seed user sets, folders, auth, and corrupted active mode/session
  const mockSets = JSON.stringify([{ id: 's1', title: 'TOEIC', cards: [{ id: 'c1', term: 'hello', definition: 'xin chào', srs: { stage: 3 } }] }]);
  const mockFolders = JSON.stringify([{ id: 'f1', name: 'Folder 1', setIds: ['s1'] }]);
  localStorage.setItem('quizlet_jenny_sets_v1', mockSets);
  localStorage.setItem('quizlet_folders_v1', mockFolders);
  localStorage.setItem('quizfast_user_v1', JSON.stringify({ id: 1, username: 'thoai' }));
  localStorage.setItem('quizfast_token_v1', 'jwt-token-xyz');
  localStorage.setItem('quizlet_study_mode_v1', 'due');
  localStorage.setItem('quizlet_jenny_active_set_id_v1', 's1');
  localStorage.setItem('quizfast_session_progress_v1', JSON.stringify({ s1: { remainingCardIds: ['c1'] } }));

  // 1st crash does not trigger safe mode yet
  const err = new ReferenceError("Cannot access 'currentCard' before initialization");
  const first = recordCrashAndCheckSafeMode(err, 'StudyMode:due');
  assert.strictEqual(first.count, 1);
  assert.strictEqual(first.safeModeTriggered, false);
  assert.strictEqual(localStorage.getItem(SAFE_MODE_KEY), null);

  // 2nd crash within 60s triggers Safe Mode and resets quizlet_study_mode_v1 to 'learn'
  const second = recordCrashAndCheckSafeMode(err, 'StudyMode:due');
  assert.strictEqual(second.count, 2);
  assert.strictEqual(second.safeModeTriggered, true);
  assert.strictEqual(localStorage.getItem(SAFE_MODE_KEY), '1');
  assert.strictEqual(localStorage.getItem('quizlet_study_mode_v1'), 'learn');

  // Test emergencySafeReset preserves sets, folders, and auth while clearing ephemeral session pointers
  emergencySafeReset({ navigate: false });
  assert.strictEqual(localStorage.getItem('quizlet_jenny_sets_v1'), mockSets, 'Sets & SRS must be 100% preserved');
  assert.strictEqual(localStorage.getItem('quizlet_folders_v1'), mockFolders, 'Folders must be 100% preserved');
  assert.strictEqual(localStorage.getItem('quizfast_user_v1') !== null, true, 'User auth must be preserved on safe reset');
  assert.strictEqual(localStorage.getItem('quizlet_study_mode_v1'), 'learn', 'Study mode must reset to learn');
  assert.strictEqual(localStorage.getItem('quizlet_jenny_active_set_id_v1'), null, 'Active set pointer must be cleared');
  assert.strictEqual(localStorage.getItem('quizfast_session_progress_v1'), null, 'Ephemeral session progress must be cleared');
  assert.strictEqual(localStorage.getItem(SAFE_MODE_KEY), '1', 'Safe mode flag must be set');

  // Clear crash guard when render commits
  clearCrashGuard();
  assert.strictEqual(localStorage.getItem(CRASH_GUARD_KEY), null);
  assert.strictEqual(localStorage.getItem(SAFE_MODE_KEY), null);

  // Test emergencyLogout clears auth tokens while preserving sets/folders
  emergencyLogout({ navigate: false });
  assert.strictEqual(localStorage.getItem('quizfast_user_v1'), null, 'User auth must be removed on emergencyLogout');
  assert.strictEqual(localStorage.getItem('quizfast_token_v1'), null, 'Token must be removed on emergencyLogout');
  assert.strictEqual(localStorage.getItem('quizlet_jenny_sets_v1'), mockSets, 'Local sets still preserved on logout');
});

test('B6 Boot Watchdog & Chunk Error detection work accurately', () => {
  assert.strictEqual(isChunkLoadError(new Error('Failed to fetch dynamically imported module: /assets/LearnMode-abc.js')), true);
  assert.strictEqual(isChunkLoadError(new Error('Importing a module script failed.')), true);
  assert.strictEqual(isChunkLoadError(new TypeError("Cannot read properties of null (reading 'id')")), false);

  const indexHtml = fs.readFileSync(getFilePath('index.html'), 'utf8');
  assert.match(indexHtml, /window\.__QF_BOOTED__/, 'index.html must include Tier -1 Boot Watchdog checking window.__QF_BOOTED__');
  assert.match(indexHtml, /data-testid="boot-watchdog-recovery"/, 'index.html must include boot rescue overlay');
});

test('B4: Crash Guard 4 seams resolution (__APP_VERSION__, setId in fingerprint, boundaryKey composite, sanitize non-array)', () => {
  // 1. vite.config.js defines __APP_VERSION__
  const viteConfig = fs.readFileSync(getFilePath('vite.config.js'), 'utf8');
  assert.match(viteConfig, /__APP_VERSION__:/, 'vite.config.js must define __APP_VERSION__');

  // 2. recordCrashAndCheckSafeMode incorporates setId into fingerprint
  clearCrashGuard();
  const resWithSet = recordCrashAndCheckSafeMode(new Error('Sample set error'), 'StudyMode:match', 'set-custom-123');
  assert.ok(
    resWithSet.fingerprint.includes('set-custom-123'),
    'fingerprint must include setId to prevent cross-deck fingerprint collisions'
  );

  // 3. StudyModeErrorBoundary uses composite key format
  const boundaryJsx = fs.readFileSync(getFilePath('src/components/StudyModeErrorBoundary.jsx'), 'utf8');
  assert.match(
    boundaryJsx,
    /key=\{`\$\{boundaryKey\}-\$\{activeSetId \|\| 'none'\}-\$\{activeMode \|\| 'learn'\}`\}/,
    'StudyModeErrorBoundary must use composite key to ensure remount on mode or set changes'
  );

  // 4. sanitizeSetsData returns hasModifications true for non-array corrupted inputs
  const corrupt1 = sanitizeSetsData('not an array');
  assert.strictEqual(corrupt1.hasModifications, true, 'Corrupted string must return hasModifications: true');
  assert.deepStrictEqual(corrupt1.sanitized, [], 'Corrupted string must sanitize to empty array');

  const corrupt2 = sanitizeSetsData({ foo: 'bar' });
  assert.strictEqual(corrupt2.hasModifications, true, 'Corrupted object must return hasModifications: true');
  assert.deepStrictEqual(corrupt2.sanitized, [], 'Corrupted object must sanitize to empty array');

  const cleanNull = sanitizeSetsData(null);
  assert.strictEqual(cleanNull.hasModifications, false, 'null input hasModifications should be false');
});

