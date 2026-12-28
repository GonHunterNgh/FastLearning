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
  loadStudyPreferences,
  saveLearningProfile,
  shouldShowOnboardingGuide,
  dismissOnboardingForSession,
} = await import('../src/services/studyPreferences.js');

test('learningRoadmap factors targetLevel and pickRecommendedSets skips empty and mastered tracks', () => {
  const ielts = buildLearningRoadmap({
    learningGoal: 'ielts',
    currentLevel: 'ielts_4_5',
    targetLevel: 'ielts_7_0',
  });
  assert.equal(ielts.goal.id, 'ielts');
  assert.deepEqual(ielts.recommendedTrackIds, ['essential_3000', 'academic_nawl', 'ielts_topic']);

  // current === target (ielts_6_0 -> ielts_6_0) gives shorter focused roadmap than ielts_6_0 -> ielts_8_0
  const ieltsSame = buildLearningRoadmap({
    learningGoal: 'ielts',
    currentLevel: 'ielts_6_0',
    targetLevel: 'ielts_6_0',
  });
  const ieltsHigh = buildLearningRoadmap({
    learningGoal: 'ielts',
    currentLevel: 'ielts_6_0',
    targetLevel: 'ielts_8_0',
  });
  assert.deepEqual(ieltsSame.recommendedTrackIds, ['ielts_topic', 'academic_nawl']);
  assert.deepEqual(ieltsHigh.recommendedTrackIds, ['academic_nawl', 'ielts_topic', 'essential_3000']);

  const toeicStarter = buildLearningRoadmap({
    learningGoal: 'toeic',
    currentLevel: 'toeic_starter',
    targetLevel: 'toeic_750',
  });
  assert.deepEqual(toeicStarter.recommendedTrackIds, ['essential_1000', 'toeic_lesson', 'toeic_core']);

  const picked = pickRecommendedSets(ielts, [
    { id: 'e3_empty', track: 'essential_3000', title: 'Empty', lemmaCount: 0, learnedCount: 0 },
    { id: 'e3_01', track: 'essential_3000', title: '3000 Bộ 1', lemmaCount: 30, learnedCount: 30 },
    { id: 'e3_02', track: 'essential_3000', title: '3000 Bộ 2', lemmaCount: 30, learnedCount: 5 },
    { id: 'nawl_01', track: 'academic_nawl', title: 'NAWL Bộ 1', lemmaCount: 30, learnedCount: 30 }, // mastered track
    { id: 'ielts_01', track: 'ielts_topic', title: 'Education', lemmaCount: 30, learnedCount: 0 },
  ]);
  assert.equal(picked.length, 2);
  assert.equal(picked[0].id, 'e3_02'); // skips empty e3_empty and completed e3_01
  assert.equal(picked[1].id, 'ielts_01'); // skips mastered academic_nawl track
});

test('saveLearningProfile guards against out-of-order PUT race and retries dirty profile on load', async () => {
  localStore.clear();
  sessionStore.clear();
  localStore.set('quizfast_user_v1', JSON.stringify({ id: 42, username: 'tester' }));
  localStore.set('quizfast_token_v1', 'tok_42');

  let resolveFirst;
  let callIdx = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (_url, opts) => {
    callIdx += 1;
    if (callIdx === 1) {
      // Slow PUT #1 returning stale onboardingGuideVersion: 0
      return new Promise((resolve) => {
        resolveFirst = () =>
          resolve({
            ok: true,
            json: async () => ({
              dailyNewLimit: 20,
              learningGoal: 'ielts',
              currentLevel: 'ielts_4_5',
              targetLevel: 'ielts_7_0',
              onboardingGuideVersion: 0,
            }),
          });
      });
    }
    // Fast PUT #2 returning onboardingGuideVersion: 2
    const body = JSON.parse(opts.body);
    return {
      ok: true,
      json: async () => ({
        dailyNewLimit: 20,
        learningGoal: 'ielts',
        currentLevel: 'ielts_4_5',
        targetLevel: 'ielts_7_0',
        onboardingGuideVersion: body.onboardingGuideVersion ?? 2,
      }),
    };
  };

  try {
    const p1 = saveLearningProfile({ learningGoal: 'ielts', currentLevel: 'ielts_4_5', targetLevel: 'ielts_7_0' }, '42');
    const p2 = saveLearningProfile({ onboardingGuideVersion: ONBOARDING_GUIDE_VERSION }, '42');
    await p2;
    resolveFirst();
    await p1;

    // Cache MUST retain version 2 despite PUT #1 resolving last
    assert.equal(getLearningProfile('42').onboardingGuideVersion, ONBOARDING_GUIDE_VERSION);
    assert.equal(shouldShowOnboardingGuide('42'), false);

    // Dirty flag test: PUT fails -> loadStudyPreferences flushes local instead of overwriting with stale server
    let flushedPutBody = null;
    globalThis.fetch = async (_url, opts) => {
      if (opts?.method === 'PUT') {
        if (!flushedPutBody) {
          flushedPutBody = 'failed_once';
          return { ok: false, status: 500 };
        }
        flushedPutBody = JSON.parse(opts.body);
        return {
          ok: true,
          json: async () => ({ dailyNewLimit: 20, ...flushedPutBody }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          dailyNewLimit: 20,
          learningGoal: 'ielts',
          currentLevel: 'ielts_4_5',
          targetLevel: 'ielts_7_0',
          onboardingGuideVersion: 2,
        }),
      };
    };

    await saveLearningProfile({ learningGoal: 'toeic', currentLevel: 'toeic_450', targetLevel: 'toeic_750' }, '42');
    assert.equal(getLearningProfile('42').learningGoal, 'toeic');

    await loadStudyPreferences('42');
    assert.equal(flushedPutBody?.learningGoal, 'toeic');

    // 422 non-retryable error clears dirty flag and allows server profile to recover
    localStore.set('quizfast_learning_profile_dirty_v2__42', '1');
    globalThis.fetch = async (_url, opts) => {
      if (opts?.method === 'PUT') return { ok: false, status: 422 };
      return {
        ok: true,
        json: async () => ({
          dailyNewLimit: 20,
          learningGoal: 'ielts',
          currentLevel: 'ielts_6_0',
          targetLevel: 'ielts_7_0',
          onboardingGuideVersion: 2,
        }),
      };
    };
    await loadStudyPreferences('42');
    assert.equal(localStore.get('quizfast_learning_profile_dirty_v2__42'), undefined);
    assert.equal(getLearningProfile('42').learningGoal, 'ielts');
    assert.equal(getLearningProfile('42').currentLevel, 'ielts_6_0');

    // Network rejection (fetch throws) must set dirty flag without throwing ReferenceError
    globalThis.fetch = async () => {
      throw new Error('Network offline');
    };
    await saveLearningProfile({ learningGoal: 'toeic', currentLevel: 'toeic_650', targetLevel: 'toeic_900' }, '42');
    assert.equal(localStore.get('quizfast_learning_profile_dirty_v2__42'), '1');
    assert.equal(getLearningProfile('42').learningGoal, 'toeic');
  } finally {
    globalThis.fetch = origFetch;
  }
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
  assert.match(html, /var _autoPlayedWords = Object\.create\(null\);/);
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
