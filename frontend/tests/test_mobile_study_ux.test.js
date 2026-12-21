import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import postcss from 'postcss';

const read = (name) => fs.readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');

const cardJsx = read('components/Card3DContainer.jsx');
const modeNavJsx = read('components/ModeNavigation.jsx');
const spellingJsx = read('components/SpellingMode.jsx');
const matchJsx = read('components/MatchMode.jsx');
const quizJsx = read('components/QuizMode.jsx');
const shadowingJsx = read('components/ShadowingMode.jsx');
const handsFreeJsx = read('components/HandsFreeAudioModal.jsx');

const css03 = postcss.parse(read('styles/03-flashcard-3d-and-swipe.css'));
const css05 = postcss.parse(read('styles/05-library-terms-and-settings.css'));
const css06 = postcss.parse(read('styles/06-games-match-spelling-quiz.css'));
const css09 = postcss.parse(read('styles/09-srs-and-daily-quotas.css'));
const css13 = postcss.parse(read('styles/13-warm-paper-cards-and-catalog.css'));

function declValues(root, selector, prop, mediaPattern = null) {
  const values = [];
  root.walkRules((rule) => {
    if (!rule.selectors.includes(selector)) return;
    if (mediaPattern) {
      const parent = rule.parent;
      if (!parent || parent.type !== 'atrule' || parent.name !== 'media' || !mediaPattern.test(parent.params)) {
        return;
      }
    }
    rule.nodes.forEach((node) => {
      if (node.type === 'decl' && node.prop === prop) {
        values.push(node.value);
      }
    });
  });
  return values;
}

function pxNumber(val) {
  const m = String(val || '').match(/(\d+(?:\.\d+)?)px/);
  return m ? Number(m[1]) : NaN;
}

test('Mobile Flashcard Back: expands height on flip, keeps pan-y & clip, adds fade affordance & bottom clearance', () => {
  // Card3DContainer exposes .is-flipped on .card-perspective-box and wraps back body
  assert.match(cardJsx, /className=\{`card-perspective-box \$\{isFlipped \? 'is-flipped' : ''\}/);
  assert.match(cardJsx, /className="qf-paper-body-back-wrap"/);

  // AGENTS 2.7: pan-y and overflow-x: clip preserved on mobile
  const touchActions = declValues(css06, '.card-perspective-box', 'touch-action', /max-width:\s*768px/);
  assert.ok(touchActions.some((v) => v.includes('pan-y')), 'Mobile .card-perspective-box must keep touch-action: pan-y');
  assert.ok(!touchActions.some((v) => v.trim() === 'none'), 'Mobile .card-perspective-box must NEVER use touch-action: none');
  const overflowX = declValues(css06, '.card-perspective-box', 'overflow-x', /max-width:\s*768px/);
  assert.ok(overflowX.some((v) => v.includes('clip')), 'Mobile .card-perspective-box must keep overflow-x: clip');

  // Flipped card expands generously on mobile
  const flippedHeights = declValues(css06, '.card-perspective-box.is-flipped', 'height', /max-width:\s*768px/);
  assert.ok(flippedHeights.some((v) => /clamp\(3\d\dpx,\s*5\ddvh/.test(v)), `Expected generous flipped height clamp, got ${flippedHeights}`);

  // Back non-clipping auto-height layout (no white fade cutoff trap) + mobile height override
  const fadeBg = declValues(css13, '.qf-paper-body-back-wrap::after', 'background');
  assert.equal(fadeBg.length, 0, 'Back body wrap must not render bottom fade gradient cutoff');
  const backOverflow = declValues(css13, '.qf-paper-body.qf-paper-body-back', 'overflow');
  assert.ok(backOverflow.includes('visible'), `Expected overflow: visible on back body, got ${backOverflow}`);
  const backPadBottom = declValues(css13, '.qf-paper-body.qf-paper-body-back', 'padding-bottom');
  assert.ok(backPadBottom.some((v) => pxNumber(v) <= 10), `Expected compact bottom padding, got ${backPadBottom}`);
  const mobileAutoHeight = declValues(css13, '.card-perspective-box.is-flipped', 'height', /max-width:\s*768px/);
  assert.ok(mobileAutoHeight.includes('auto'), `Expected mobile flipped card height: auto, got ${mobileAutoHeight}`);
});

test('ModeNavigation: mobile uses smooth horizontal snap-scroll capsule with >=12.5px labels and centers active tab', () => {
  assert.match(modeNavJsx, /scrollIntoView\(\{\s*inline:\s*'center',\s*block:\s*'nearest',\s*behavior:\s*'smooth'\s*\}\)/);

  const mobile = /max-width:\s*768px/;
  assert.ok(declValues(css06, '.mode-tabs-container', 'overflow-x', mobile).some((v) => v.includes('auto')));
  assert.ok(declValues(css06, '.mode-tabs-container', 'scroll-snap-type', mobile).some((v) => v.includes('x proximity')));
  assert.ok(declValues(css06, '.mode-tabs-grid .mode-tab-btn', 'flex', mobile).some((v) => v.includes('0 0 auto')));
  assert.ok(declValues(css06, '.mode-tabs-grid .mode-tab-btn', 'min-height', mobile).some((v) => pxNumber(v) >= 44));

  const labelFont = declValues(css06, '.mode-tabs-grid .mode-tab-btn .mode-label', 'font-size', mobile);
  assert.ok(labelFont.some((v) => pxNumber(v) >= 12.5), `Mode label font must be >=12.5px, got ${labelFont}`);

  const dueFont = declValues(css06, '.mode-tab-btn.has-due .mode-label', 'font-size', mobile);
  assert.ok(dueFont.some((v) => pxNumber(v) >= 12.5), `.has-due .mode-label must be >=12.5px, got ${dueFont}`);
});

test('Flashcard touch targets meet >=40-44px accessibility floor', () => {
  assert.ok(declValues(css13, '.qf-paper-speak-btn', 'min-width').some((v) => pxNumber(v) >= 44));
  assert.ok(declValues(css13, '.qf-paper-speak-btn', 'min-height').some((v) => pxNumber(v) >= 44));
  assert.ok(declValues(css13, '.qf-paper-example-audio', 'min-width').some((v) => pxNumber(v) >= 40));
  assert.ok(declValues(css13, '.qf-paper-example-audio', 'min-height').some((v) => pxNumber(v) >= 40));
  assert.ok(declValues(css13, '.qf-dir-toggle', 'min-height').some((v) => pxNumber(v) >= 40));
  assert.ok(declValues(css13, '.qf-paper-flip-btn', 'min-height').some((v) => pxNumber(v) >= 40));
  assert.ok(declValues(css13, '.qf-paper-example-card .btn-translate-example', 'min-height').some((v) => pxNumber(v) >= 40));
  assert.ok(declValues(css13, '.qf-paper-topbar .btn-icon', 'min-height').some((v) => pxNumber(v) >= 40));
});

test('SpellingMode: removes hardcoded crimson #c0392b clash in Dark mode, raises touch targets, compacts mobile top spacing', () => {
  // Base Dark styles in 05-*.css must use theme accent tokens, not hardcoded #c0392b
  for (const selector of ['.spelling-speaker-btn', '.spelling-submit-btn', '.spelling-input:focus', '.match-tile.selected']) {
    const ruleText = [];
    css05.walkRules((rule) => {
      if (rule.selectors.includes(selector)) ruleText.push(rule.toString());
    });
    assert.ok(ruleText.length > 0, `Missing ${selector}`);
    for (const txt of ruleText) {
      assert.doesNotMatch(txt, /#c0392b|rgba\(192,\s*57,\s*43/i, `${selector} in dark base must not hardcode light crimson`);
    }
  }

  assert.ok(declValues(css05, '.spelling-submit-btn', 'width').some((v) => pxNumber(v) >= 44));
  assert.ok(declValues(css05, '.spelling-submit-btn', 'height').some((v) => pxNumber(v) >= 44));
  assert.ok(declValues(css05, '.btn-spelling-hint', 'min-height').some((v) => pxNumber(v) >= 40));

  // Compact mobile layout keeps input above ~300px soft keyboard
  const mobile = /max-width:\s*768px/;
  assert.ok(declValues(css05, '.spelling-audio-hero', 'flex-direction', mobile).includes('row'));
  assert.ok(declValues(css05, '.spelling-speaker-btn', 'height', mobile).some((v) => pxNumber(v) <= 56));
  assert.match(spellingJsx, /spelling-progress-bar/);
});

test('MatchMode, QuizMode, ShadowingMode: mobile 4-pair default & >=40px controls', () => {
  // MatchMode defaults to 4 pairs on short/narrow mobile viewports and exposes 4-pair pill option
  assert.match(matchJsx, /window\.innerHeight < 720 \|\| window\.innerWidth <= 430/);
  assert.match(matchJsx, /\[4,\s*6,\s*12,\s*18\]/);
  assert.match(matchJsx, /lobby-pair-pill/);
  assert.ok(declValues(css03, '.game-exit-btn', 'min-height').some((v) => pxNumber(v) >= 40));

  // QuizMode chips & select >= 40px
  assert.match(quizJsx, /className=\{`quiz-type-chip[\s\S]*?minHeight:\s*40/);
  assert.match(quizJsx, /quiz-header-count-select/);

  // ShadowingMode scope toggles >= 40px
  const scopeMatches = shadowingJsx.match(/className=\{`shadowing-scope-btn[\s\S]{0,260}?minHeight:\s*40/g) || [];
  assert.equal(scopeMatches.length, 2, 'Both Shadowing scope buttons must enforce minHeight: 40');
});

test('HandsFreeAudioModal: mobile bottom sheet, >=44x40 pause targets, and AA Dark badge token', () => {
  // AA Dark interactive text token on headword/meaning phase badge
  assert.match(handsFreeJsx, /case 'headword':[\s\S]*?var\(--accent-interactive-text/);
  assert.match(handsFreeJsx, /case 'meaning':[\s\S]*?var\(--accent-interactive-text/);
  assert.match(handsFreeJsx, /hands-free-sheet-handle/);

  // Pause & delay buttons >= 44x40
  const pauseBtnBlocks = handsFreeJsx.match(/hands-free-pause-btn[\s\S]{0,360}?minWidth:\s*44,\s+minHeight:\s*40/g) || [];
  assert.equal(pauseBtnBlocks.length, 2, 'Both recall pause and delay speed button groups must be >=44x40');

  // Mobile Bottom Sheet styling in 09-*.css (keeps 06-*.css <= 1000 lines, zero !important)
  const mobile = /max-width:\s*768px/;
  assert.ok(declValues(css09, '.modal-overlay.hands-free-overlay', 'align-items', mobile).some((v) => v.includes('flex-end')));
  assert.ok(declValues(css09, '.modal-dialog.hands-free-dialog', 'border-radius', mobile).some((v) => v.includes('20px 20px 0 0')));
  assert.ok(declValues(css09, '.modal-dialog.hands-free-dialog', 'padding', mobile).some((v) => v.includes('safe-area-inset-bottom')));
  // Prevent flex collapse/overflow of center hero card on compact mobile viewports
  assert.ok(declValues(css09, '.modal-dialog.hands-free-dialog > *', 'flex-shrink', mobile).some((v) => v === '0'));
  assert.ok(declValues(css09, '.modal-dialog.hands-free-dialog .hands-free-card-hero', 'flex-shrink', mobile).some((v) => v === '0'));
  assert.ok(declValues(css09, '.modal-dialog.hands-free-dialog .hands-free-card-hero', 'min-height', mobile).some((v) => v.includes('auto')));
  // Lobby deck select >= 40px touch target on mobile (Shadowing/Match/Quiz)
  assert.ok(declValues(css06, '.lobby-deck-select', 'min-height', mobile).some((v) => pxNumber(v) >= 40));
  // CSS partial size guard (<= 1000 lines)
  assert.ok(read('styles/06-games-match-spelling-quiz.css').split('\n').length <= 1000, '06-games-match-spelling-quiz.css must stay <= 1000 lines');
  assert.ok(read('styles/09-srs-and-daily-quotas.css').split('\n').length <= 1000, '09-srs-and-daily-quotas.css must stay <= 1000 lines');
});

test('Terms search scroll-margin-top, 44px height & Drawer badge high-contrast token', () => {
  const mobile = /max-width:\s*768px/;
  assert.ok(declValues(css06, '.terms-search-input', 'scroll-margin-top', mobile).some((v) => pxNumber(v) >= 72));
  assert.ok(declValues(css06, '.terms-section', 'scroll-margin-top', mobile).some((v) => pxNumber(v) >= 72));
  assert.ok(declValues(css06, '.terms-search-input', 'min-height', mobile).some((v) => pxNumber(v) >= 44));

  const drawerBadgeColors = declValues(css06, '.drawer-badge', 'color', mobile);
  assert.ok(drawerBadgeColors.some((v) => v.includes('var(--accent-interactive-text')), `Expected token color on .drawer-badge, got ${drawerBadgeColors}`);
  assert.ok(!drawerBadgeColors.some((v) => v.includes('#7282ff')), '.drawer-badge must not hardcode low-contrast #7282ff');
});
