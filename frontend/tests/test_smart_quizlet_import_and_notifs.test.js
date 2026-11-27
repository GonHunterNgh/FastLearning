import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseQuizletSlug } from '../src/services/importParser.js';
import { readModuleGraph, readOwnedSource } from './helpers/readSource.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

test('parseQuizletSlug: extracts clean capitalized titles from various Quizlet URLs', () => {
  assert.equal(
    parseQuizletSlug('https://quizlet.com/12345/oxford-3000-vocabulary-flash-cards/'),
    'Oxford 3000 vocabulary'
  );
  assert.equal(
    parseQuizletSlug('https://quizlet.com/vn/987654/ielts_band_7_topic_words-flashcards'),
    'Ielts band 7 topic words'
  );
  assert.equal(
    parseQuizletSlug('https://quizlet.com/55555/toefl-essential-verbs-flash-cards?fun=1'),
    'Toefl essential verbs'
  );
  assert.equal(
    parseQuizletSlug('quizlet.com/11111/basic-medical-english/'),
    'Basic medical english'
  );
});

test('ImportModal.jsx: supports smart link extraction, title auto-suggestion and re-entry safety', () => {
  const source = readFileSync(join(__dirname, '../src/components/ImportModal.jsx'), 'utf8');

  // Must strip trailing punctuation from sentences / dirty text
  assert.ok(source.includes('const cleanedRaw = raw.replace('), 'Must clean trailing punctuation from URLs');

  // Must auto-populate title when 1 URL is pasted
  assert.ok(source.includes('parseQuizletSlug(detectedUrls[0])'), 'Must auto-suggest title from slug');

  // Must use extracted URL instead of dirty free text
  assert.ok(source.includes('let targetUrl = (detectedUrls[0] || quizletUrl).trim()'), 'Must prioritize clean extracted URL');

  // Must prevent auto-close if modal opens with stale completed job
  assert.ok(source.includes("initialJobStatusRef.current === 'completed'"), 'Must guard against closing on stale completed jobs');
  assert.ok(source.includes("initialJobStatusRef.current !== 'completed'"), 'Must not display completed theater on stale completed jobs');

  // Must reset stale completed guard when a new job starts so re-entrant imports auto-close properly
  assert.ok(
    source.includes("activeImportJob.status === 'queued' || activeImportJob.status === 'processing'") &&
    source.includes('initialJobStatusRef.current = null'),
    'Must reset stale completed guard when a new job is queued or processing'
  );
});

test('App.jsx: resets completed jobs on modal open and consolidates batch notifications', () => {
  const source = readOwnedSource('src/App.jsx');
  const appGraph = readModuleGraph('src/App.jsx');
  const importHookSource = readOwnedSource('src/hooks/useBackgroundImportQueue.js');

  assert.ok(appGraph.orderedPaths.some((p) => p.endsWith('/useBackgroundImportQueue.js')), 'App must import useBackgroundImportQueue');

  // handleOpenImport must clear completed/failed jobs
  assert.ok(
    source.includes("activeImportJob.status === 'completed'") &&
    source.includes('setActiveImportJob(null)'),
    'handleOpenImport must clear completed activeImportJob'
  );

  // BackgroundImportWidget must route modal opening through handleOpenImport for clean state
  assert.ok(
    source.includes('<BackgroundImportWidget') &&
    source.includes('onOpenModal={handleOpenImport}'),
    'BackgroundImportWidget must wire onOpenModal to handleOpenImport'
  );

  // Batch loop must NOT call new Notification inside the loop
  const batchLoopPart = importHookSource.slice(importHookSource.indexOf('handleStartBatchImport'), importHookSource.indexOf('setActiveBatchJob({'));
  assert.ok(
    !batchLoopPart.includes('new Notification(`✅ Đã tải xong bộ'),
    'Batch import loop must not spam individual OS notifications'
  );

  // Batch completion must fire 1 summary notification with tag
  assert.ok(
    importHookSource.includes("tag: 'quizfast-batch-import'"),
    'Batch completion must consolidate into 1 notification with quizfast-batch-import tag'
  );

  // Must suppress greeting modal after import
  assert.ok(
    source.includes('quizfast_greeting_dismissed') && importHookSource.includes('setIsDailyGreetingOpen(false)'),
    'Must suppress greeting pop-up right after import'
  );
});

test('Header.jsx: provides Mark All as Read and individual dismiss for notifications', () => {
  const source = readFileSync(join(__dirname, '../src/components/Header.jsx'), 'utf8');

  // Must track read notifications
  assert.ok(source.includes('quizfast_read_notifs_'), 'Header must persist read notifications by date in localStorage');
  assert.ok(source.includes('handleMarkAllRead'), 'Header must implement handleMarkAllRead');
  assert.ok(source.includes('handleDismissNotif'), 'Header must implement handleDismissNotif');

  // Bell badge must reflect unreadCount
  assert.ok(source.includes('unreadCount > 0'), 'Bell badge must check unreadCount');
  assert.ok(source.includes('<span className="header-notif-badge">{unreadCount}</span>'), 'Badge must render unreadCount');

  // Header dropdown must have Mark All Read button
  assert.ok(source.includes('notif-mark-all-btn'), 'Dropdown header must have mark all as read button');
});
