import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseCardTerm,
  parseDefinitionContent,
  sanitizeDisplayIpa,
} from '../src/services/termParser.js';
import {
  getSpellingProgress,
  saveSpellingProgress,
  clearSpellingProgress,
} from '../src/services/storage.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('BN1: sanitizeDisplayIpa preserves U+0261 (ɡ) and broad ASCII IPA while rejecting OOV and Vietnamese text', () => {
  // Script g (U+0261)
  assert.equal(sanitizeDisplayIpa('/ˈɡɑː.dən/', 'garden'), '/ˈɡɑː.dən/');
  assert.equal(sanitizeDisplayIpa('/ɡoʊ/', 'go'), '/ɡoʊ/');

  // Broad ASCII IPA for short English words
  assert.equal(sanitizeDisplayIpa('/hit/', 'hit'), '/hit/');
  assert.equal(sanitizeDisplayIpa('/ˈfluːɪd/', 'fluid'), '/ˈfluːɪd/');

  // Multi-pronunciation with 'hoặc' or ','
  assert.equal(sanitizeDisplayIpa('/ˈfluːɪd/ hoặc /ˈflʊɪd/', 'fluid'), '/ˈfluːɪd/ hoặc /ˈflʊɪd/');

  // Fake OOV IPA where raw English word is wrapped in slashes
  assert.equal(sanitizeDisplayIpa('/electroreception/', 'electroreception'), '');

  // Polluted Vietnamese definition leaked into IPA field
  assert.equal(sanitizeDisplayIpa('/nhựa cây / chất lỏng/', 'fluid'), '');
  assert.equal(sanitizeDisplayIpa('sự tiếp nhận điện', 'electroreception'), '');
});

test('BN1: parseCardTerm extracts valid inline IPA from line 1 only and ignores grammar tags or line 2 brackets', () => {
  const withIpa = parseCardTerm('fluid [ˈfluːɪd] (n)\nWater is a vital [fluid] for life.');
  assert.equal(withIpa.cleanWord, 'fluid');
  assert.equal(withIpa.inlineIpa, '/ˈfluːɪd/');
  assert.equal(withIpa.pos?.tag, 'n');

  const withGrammarTag = parseCardTerm('advice [U] (n)');
  assert.equal(withGrammarTag.cleanWord, 'advice');
  assert.equal(withGrammarTag.inlineIpa, '');

  const withPageRef = parseCardTerm('abandon [see p.12] (v)');
  assert.equal(withPageRef.inlineIpa, '');

  const withLine2Bracket = parseCardTerm('admire (v)\nEveryone admires [him] for his courage.');
  assert.equal(withLine2Bracket.cleanWord, 'admire');
  assert.equal(withLine2Bracket.inlineIpa, '');
});

test('BN1: parseDefinitionContent preserves Vietnamese slash-separated meanings instead of stripping as fake IPA', () => {
  const parsed = parseDefinitionContent('nhựa cây / chất lỏng / dung dịch');
  assert.equal(parsed.ipa, null);
  assert.equal(parsed.cleanDef, 'nhựa cây / chất lỏng / dung dịch');

  const withRealIpa = parseDefinitionContent('/ˈfluːɪd/ chất lỏng, dung dịch');
  assert.equal(withRealIpa.ipa, '/ˈfluːɪd/');
  assert.equal(withRealIpa.cleanDef, 'chất lỏng, dung dịch');
});

test('BN4: storage.js persists and isolates spelling progress per user and deck', () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };

  // User A saves progress on set-1
  globalThis.localStorage.setItem('quizfast_user_v1', JSON.stringify({ id: 'user-A' }));
  saveSpellingProgress('set-1', {
    queueCardIds: ['c1', 'c2', 'c3'],
    currentIndex: 2,
    initialTotal: 3,
    firstTryCorrectCount: 2,
    attemptedFirstTimeIds: ['c1', 'c2'],
  });

  const restoredA = getSpellingProgress('set-1');
  assert.ok(restoredA, 'User A should restore saved progress on set-1');
  assert.equal(restoredA.currentIndex, 2);
  assert.deepEqual(restoredA.queueCardIds, ['c1', 'c2', 'c3']);
  assert.deepEqual(restoredA.attemptedFirstTimeIds, ['c1', 'c2']);

  // User B on same browser must NOT see User A's progress
  globalThis.localStorage.setItem('quizfast_user_v1', JSON.stringify({ id: 'user-B' }));
  const restoredB = getSpellingProgress('set-1');
  assert.equal(restoredB, null, 'User B must be isolated from User A spelling progress');

  // Switch back to User A and clear
  globalThis.localStorage.setItem('quizfast_user_v1', JSON.stringify({ id: 'user-A' }));
  clearSpellingProgress('set-1');
  assert.equal(getSpellingProgress('set-1'), null, 'Progress should be cleared');
});

test('SpellingMode.jsx: pauses on correct answer, hides missing-letter spoilers on wrong, and saves progress', () => {
  const src = readSrc('src/components/SpellingMode.jsx');

  // Must NOT auto-advance after 1000ms on correct answer
  assert.doesNotMatch(
    src,
    /setTimeout\(\(\)\s*=>\s*\{\s*handleAdvance\(\);\s*\},\s*1000\)/,
    'SpellingMode must not auto-advance after 1000ms on correct answer'
  );

  // Must provide Enter key listener with IME and modal/button guards to advance when correct
  assert.match(src, /e\.isComposing/, 'Must guard against IME composition when pressing Enter');
  assert.match(src, /Từ tiếp theo →/, 'Must render Next Word button on correct feedback banner');

  // Must NOT print expected missing letter in diff badge or auto-increment hintLevel on wrong submit
  assert.doesNotMatch(src, /`\[\$\{token\.expected\}\]`/, 'Must not leak missing character in diff badge');
  assert.doesNotMatch(
    src,
    /setFeedback\('wrong'\);\s*setHintLevel/s,
    'Must not auto-increment hintLevel on wrong answer'
  );

  // Must persist spelling progress and guard streak activity to first attempt per card (BN4 & BN5)
  assert.match(src, /saveSpellingProgress/, 'Must save spelling progress');
  assert.match(src, /getSpellingProgress/, 'Must restore spelling progress');
  assert.match(src, /!attemptedFirstTimeSet\.has\(cardId\)/, 'Must guard study activity recording to first attempt per card');

  // Must NOT render in-game deck selector pill row
  assert.doesNotMatch(src, /className="spelling-deck-pill-row"/, 'Must hide in-game deck selector pill in SpellingMode');
});

test('QuizMode.jsx & MatchMode.jsx: hide in-game deck selectors and display sanitized IPA in QuizMode', () => {
  const quizSrc = readSrc('src/components/QuizMode.jsx');
  const matchSrc = readSrc('src/components/MatchMode.jsx');

  assert.doesNotMatch(quizSrc, /className="quiz-header-deck-select"/, 'QuizMode must not show deck selector during quiz');
  assert.match(quizSrc, /className="quiz-prompt-ipa"/, 'QuizMode must display IPA below word prompt');
  assert.match(quizSrc, /sanitizeDisplayIpa/, 'QuizMode must sanitize displayed IPA');

  assert.doesNotMatch(matchSrc, /id="match-deck-select"/, 'MatchMode lobby must not show deck switcher');
  assert.match(matchSrc, /id="match-few-cards-deck-select"/, 'MatchMode must keep fallback selector when deck has < 4 cards');
});

test('LibraryHome.jsx, CatalogWorkspace.jsx & App.jsx: Quizlet Home Dashboard layout and BN2 showLibrary priority lifecycle', () => {
  const libSrc = readSrc('src/components/LibraryHome.jsx');
  const catalogSrc = readSrc('src/components/catalog/CatalogWorkspace.jsx');
  const sidebarSrc = readSrc('src/components/catalog/WorkspaceSidebar.jsx');
  const appSrc = readSrc('src/App.jsx');

  assert.match(catalogSrc, /quizlet-dashboard-layout/, 'CatalogWorkspace must use Quizlet dashboard layout');
  assert.match(sidebarSrc, /quizlet-sidebar/, 'WorkspaceSidebar must render left sidebar');
  assert.match(libSrc, /Học tiếp/, 'LibraryHome must render Học tiếp section');
  assert.match(libSrc, /Đã học được \{sorted\}\/\{total\} thẻ/, 'LibraryHome must display learned card progress');
  assert.match(libSrc, /quizlet-recent-grid/, 'LibraryHome must render 2-column Gần đây grid');

  assert.match(appSrc, /quizfast_in_study_view_v1/, 'App.jsx must track active study view in sessionStorage (BN2)');

  // Verify sortedCount is declared before isDue / isUnlearned to prevent ReferenceError
  const sortedCountIdx = libSrc.indexOf('let sortedCount =');
  const isDueIdx = libSrc.indexOf('const isDue =');
  assert.ok(sortedCountIdx !== -1, 'sortedCount must be declared in setStatsMap');
  assert.ok(isDueIdx !== -1, 'isDue must be declared in setStatsMap');
  assert.ok(sortedCountIdx < isDueIdx, 'sortedCount must be declared before isDue to avoid ReferenceError');
});
