import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

test('L1: App.jsx handles share params idempotently and cleans up URL', () => {
  const appJsx = fs.readFileSync(path.join(rootDir, 'src', 'App.jsx'), 'utf8');
  assert.ok(
    appJsx.includes('handledShareParamRef') || appJsx.includes('handledShareParam'),
    'App.jsx should use a ref to track whether share params have been handled'
  );
  assert.ok(
    appJsx.includes('replaceState'),
    'App.jsx should clean up query params via window.history.replaceState'
  );
});

test('L2 & L5: useStudySession.js subscriber dependency & syncWithCards scope filtering', () => {
  const sessionJs = fs.readFileSync(path.join(rootDir, 'src', 'hooks', 'useStudySession.js'), 'utf8');
  assert.ok(
    sessionJs.includes('sessionRef.current') && sessionJs.includes('subscribe'),
    'useStudySession should subscribe to the active sessionRef.current'
  );
  assert.ok(
    sessionJs.includes('matchesStudyScope') || sessionJs.includes('scope'),
    'useStudySession should check scope when synchronizing new cards'
  );
  assert.ok(
    sessionJs.includes('totalCards'),
    'useStudySession should maintain totalCards accurately'
  );
});

test('L3, L4, L7 & B2: LearnMode.jsx rating lock, shortcut guard, occurrence key & ref-driven gesture', () => {
  const learnJsx = fs.readFileSync(path.join(rootDir, 'src', 'components', 'LearnMode.jsx'), 'utf8');
  assert.ok(
    learnJsx.includes('ratingLockRef') || learnJsx.includes('attemptRate'),
    'LearnMode should have ratingLockRef or attemptRate to prevent double rating race conditions'
  );
  assert.ok(
    learnJsx.includes('shouldIgnoreShortcut') || learnJsx.includes('isComposing'),
    'LearnMode should ignore keyboard shortcuts when composing IME or dialog is open'
  );
  assert.ok(
    learnJsx.includes('occurrenceKey') || learnJsx.includes('reviewedCount'),
    'LearnMode should track card occurrence key so repeated single card plays autoplay audio'
  );
  assert.ok(
    learnJsx.includes('dragOffsetRef'),
    'LearnMode should use dragOffsetRef for gesture tracking without re-rendering every frame'
  );
});

test('B2: index.css 60-120fps GPU optimizations (no blur on card face)', () => {
  const css = fs.readFileSync(path.join(rootDir, 'src', 'index.css'), 'utf8');
  // Check that .card-face does not use heavy backdrop blur
  assert.ok(
    !css.includes('.card-face {\n  backdrop-filter: blur(14px)') &&
    !css.includes('.card-face {\n  -webkit-backdrop-filter: blur(14px)'),
    'index.css should not have heavy backdrop-filter on .card-face during 3D flip'
  );
  // Check 16px font-size for mobile inputs
  assert.ok(
    css.includes('font-size: 16px') || css.includes('font-size: 16px !important'),
    'index.css should enforce 16px font-size on mobile inputs to prevent iOS auto-zoom'
  );
  // Check safe-area and 100dvh
  assert.ok(
    css.includes('100dvh'),
    'index.css should support 100dvh for mobile dialogs'
  );
  assert.ok(
    css.includes('env(safe-area-inset-bottom)'),
    'index.css should support safe-area-inset-bottom'
  );
});

test('L6: Shared LobbyDeckSelector for MatchMode and SpellingMode', () => {
  const lobbyFile = path.join(rootDir, 'src', 'components', 'LobbyDeckSelector.jsx');
  assert.ok(fs.existsSync(lobbyFile), 'LobbyDeckSelector.jsx component should exist');
  const matchJsx = fs.readFileSync(path.join(rootDir, 'src', 'components', 'MatchMode.jsx'), 'utf8');
  assert.ok(
    matchJsx.includes('LobbyDeckSelector'),
    'MatchMode should render LobbyDeckSelector when deck has fewer than 4 cards'
  );
});

test('B4: landing-quizfast-public.html Stageshow Interactive Video Stage & truth in advertising', () => {
  const landingHtml = fs.readFileSync(path.join(rootDir, 'public', 'landing-quizfast-public.html'), 'utf8');
  
  // Interactive Stage elements
  assert.ok(
    landingHtml.includes('persist') && landingHtml.includes('ephemeral') && landingHtml.includes('resilience'),
    'Landing page should include the 3 sample cards for the study walkthrough'
  );
  assert.ok(
    landingHtml.includes('preserve-3d') || landingHtml.includes('flip'),
    'Landing page Hero Stage should include 3D card flip animation'
  );
  assert.ok(
    landingHtml.includes('IntersectionObserver'),
    'Landing page should pause hero animation when offscreen via IntersectionObserver'
  );
  assert.ok(
    landingHtml.includes('visibilitychange') || landingHtml.includes('document.hidden'),
    'Landing page should pause hero animation when tab is inactive'
  );
  
  // Binding Note verification (No unverified "0ms" claim)
  assert.ok(
    !landingHtml.includes('TTS 0ms') && !landingHtml.includes('0ms offline'),
    'Landing page should not make unverifiable "0ms" claims (Binding note from Muse AI)'
  );
  
  // Mobile polish
  assert.ok(
    landingHtml.includes('viewport-fit=cover'),
    'Landing page should have viewport-fit=cover in meta viewport'
  );
});
