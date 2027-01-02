import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('PR A: Onboarding dismiss prevents modal cascade, persists dismiss, resets scroll, and keeps roadmap scrollable', () => {
  const app = read('src/App.jsx');
  const onboard = read('src/components/OnboardingGuideModal.jsx');
  const css = read('src/styles/15-onboarding-guide.css');

  assert.match(app, /handleDismissOnboardingGuide[\s\S]*?startupGreetingEvaluatedRef\.current = true/);
  assert.match(app, /handleDismissOnboardingGuide[\s\S]*?window\.scrollTo\(\{ top: 0/);
  assert.match(onboard, /finishAndClose\(\{ saveGoal: false, forcePersistDismiss: true \}\)/);
  assert.match(css, /\.qf-onboard-body\s*\{[^}]*min-height:\s*0;/);
  assert.match(css, /\.qf-onboard-body\s*\{[^}]*overscroll-behavior:\s*contain;/);
});

test('PR A: Sidebar mySetsCount matches personal sets.length and tab switch clears ?q= dictionary query', () => {
  const catalog = read('src/components/catalog/CatalogWorkspace.jsx');
  assert.match(catalog, /mySetsCount=\{sets\.length\}/);
  assert.doesNotMatch(catalog, /mySetsCount=\{sets\.length \+ enrolledSets\.length\}/);
  assert.match(catalog, /nextTab === 'dictionary' \? \{ tab: tabParam \} : \{ tab: tabParam, q: null \}/);
});

test('PR A: SpellingMode shows base deck count separately from retry queue tail', () => {
  const spelling = read('src/components/SpellingMode.jsx');
  assert.match(spelling, /const baseTotal = Math\.max\(1, initialTotal \|\| effectiveCards\.length \|\| queue\.length\)/);
  assert.match(spelling, /const retryCount = Math\.max\(0, queue\.length - baseTotal\)/);
  assert.match(spelling, /Ôn lại từ sai/);
});

test('PR A: DictionaryView shows explicit loading spinner and guards against echo-only fallback entries', () => {
  const dict = read('src/components/DictionaryView.jsx');
  assert.match(dict, /Đang tra từ\.\.\./);
  assert.match(dict, /isEchoOnlyFallback/);
});
