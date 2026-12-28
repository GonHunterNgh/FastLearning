import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const landingPath = path.resolve(__dirname, '../public/landing-quizfast-public.html');

const localStore = new Map();
const sessionStore = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
    setItem: (k, v) => localStore.set(k, String(v)),
    removeItem: (k) => localStore.delete(k),
  },
});
Object.defineProperty(globalThis, 'sessionStorage', {
  configurable: true,
  value: {
    getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
    setItem: (k, v) => sessionStore.set(k, String(v)),
    removeItem: (k) => sessionStore.delete(k),
  },
});
globalThis.window = {
  dispatchEvent: () => {},
  addEventListener: () => {},
  removeEventListener: () => {},
};
globalThis.CustomEvent = class CustomEvent {
  constructor(type, opts) {
    this.type = type;
    this.detail = opts?.detail;
  }
};

const {
  buildLearningRoadmap,
  pickRecommendedSets,
} = await import('../src/services/learningRoadmap.js');

const {
  ONBOARDING_GUIDE_VERSION,
  getLearningProfile,
  saveLearningProfile,
  shouldShowOnboardingGuide,
  dismissOnboardingForSession,
} = await import('../src/services/studyPreferences.js');

test('learningRoadmap builds IELTS and TOEIC roadmaps with matching catalog tracks', () => {
  const ielts = buildLearningRoadmap({
    learningGoal: 'ielts',
    currentLevel: 'ielts_4_5',
    targetLevel: 'ielts_7_0',
  });
  assert.equal(ielts.goal.id, 'ielts');
  assert.deepEqual(ielts.recommendedTrackIds, ['essential_3000', 'academic_nawl', 'ielts_topic']);

  const toeicStarter = buildLearningRoadmap({
    learningGoal: 'toeic',
    currentLevel: 'toeic_starter',
    targetLevel: 'toeic_750',
  });
  assert.deepEqual(toeicStarter.recommendedTrackIds, ['essential_1000', 'toeic_lesson', 'toeic_core']);

  const picked = pickRecommendedSets(ielts, [
    { id: 'e3_01', track: 'essential_3000', title: '3000 Bộ 1', lemmaCount: 30, learnedCount: 30 },
    { id: 'e3_02', track: 'essential_3000', title: '3000 Bộ 2', lemmaCount: 30, learnedCount: 5 },
    { id: 'nawl_01', track: 'academic_nawl', title: 'NAWL Bộ 1', lemmaCount: 30, learnedCount: 0 },
    { id: 'ielts_01', track: 'ielts_topic', title: 'Education', lemmaCount: 30, learnedCount: 0 },
  ]);
  assert.equal(picked.length, 3);
  assert.equal(picked[0].id, 'e3_02'); // skips already completed e3_01
  assert.equal(picked[1].id, 'nawl_01');
  assert.equal(picked[2].id, 'ielts_01');
});

test('onboarding guide treats all users as new until checkbox permanently dismisses it', async () => {
  localStore.clear();
  sessionStore.clear();

  assert.equal(shouldShowOnboardingGuide('guest'), true);

  // Skip without checking "don't show again" -> only hides for current session
  dismissOnboardingForSession('guest');
  assert.equal(shouldShowOnboardingGuide('guest'), false);

  // Next session (new browser visit) -> shows again!
  sessionStore.clear();
  assert.equal(shouldShowOnboardingGuide('guest'), true);

  // Check "don't show again" -> persists onboardingGuideVersion = 2
  await saveLearningProfile({
    learningGoal: 'toeic',
    currentLevel: 'toeic_450',
    targetLevel: 'toeic_750',
    onboardingGuideVersion: ONBOARDING_GUIDE_VERSION,
  }, 'guest');

  const profile = getLearningProfile('guest');
  assert.equal(profile.learningGoal, 'toeic');
  assert.equal(profile.onboardingGuideVersion, ONBOARDING_GUIDE_VERSION);
  assert.equal(shouldShowOnboardingGuide('guest'), false);
});

test('landing page caps auto-audio to 3 unique words (1x each, no loop), keeps manual speaker, and omits mute/live badges', () => {
  const html = fs.readFileSync(landingPath, 'utf8');
  assert.match(html, /var _AUTO_PLAY_MAX = 3;/);
  assert.match(html, /var _autoPlayedWords = \{\};/);
  assert.match(html, /if \(_autoPlayCount >= _AUTO_PLAY_MAX \|\| _autoPlayedWords\[term\]\)/);
  assert.doesNotMatch(html, /id="stageMuteBtn"/);
  assert.doesNotMatch(html, /stage-badge-live">● Trực quan/);
  // Simulation passes isAuto=true so it cannot loop audio forever
  assert.match(html, /playCurrentCardAudio\(null, true\);/);
  assert.match(html, /playCurrentCardAudio\(sampleCards\[0\], true\);/);
  // Manual speaker button still calls playCurrentCardAudio() without isAuto
  assert.match(html, /onclick="handleStageSpeakerClick\(event\)"/);
  assert.match(html, /onclick="playCurrentCardAudio\(\)"/);
  // Uses pre-generated Kokoro af_bella articulate demo audio
  assert.match(html, /'\/audio\/demo-' \+ term \+ '\.mp3'/);
});
