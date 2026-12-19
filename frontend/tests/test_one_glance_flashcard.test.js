import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import postcss from 'postcss';

const read = (relPath) => fs.readFileSync(new URL(`../src/${relPath}`, import.meta.url), 'utf8');

const cardSrc = read('components/Card3DContainer.jsx');
const learnSrc = read('components/LearnMode.jsx');
const css02Raw = read('styles/02-base-buttons-and-header.css');
const css13Raw = read('styles/13-warm-paper-cards-and-catalog.css');
const css02 = postcss.parse(css02Raw);
const css13 = postcss.parse(css13Raw);

function getDeclValues(root, selector, prop, mediaPattern = null) {
  const values = [];
  root.walkRules((rule) => {
    if (!rule.selectors.includes(selector)) return;
    if (mediaPattern) {
      const parent = rule.parent;
      if (!parent || parent.type !== 'atrule' || parent.name !== 'media' || !mediaPattern.test(parent.params)) {
        return;
      }
    } else if (rule.parent && rule.parent.type === 'atrule' && rule.parent.name === 'media') {
      return;
    }
    rule.nodes.forEach((node) => {
      if (node.type === 'decl' && node.prop === prop) {
        values.push(node.value);
      }
    });
  });
  return values;
}

test('One-Glance Mode: LearnMode persists quizfast_single_glance_v1 and wires shortcut V', () => {
  assert.match(learnSrc, /quizfast_single_glance_v1/);
  assert.match(learnSrc, /const \[isSingleGlance, setIsSingleGlance\] = useState/);
  assert.match(learnSrc, /handleToggleSingleGlance/);
  assert.match(learnSrc, /e\.key === 'v' \|\| e\.key === 'V'/);
  assert.match(learnSrc, /isSingleGlance=\{isSingleGlance\}/);
  assert.match(learnSrc, /onToggleSingleGlance=\{handleToggleSingleGlance\}/);
  // Compact vertical rhythm on study stage
  assert.match(learnSrc, /learn-progress-track" style=\{\{ margin: '4px 0 10px 0' \}\}/);
  assert.match(learnSrc, /learn-mode-terms-section" style=\{\{ marginTop: 24 \}\}/);
});

test('One-Glance Mode: Card3DContainer renders toggle pill, unified single face, and hides redundant flip btn', () => {
  assert.match(cardSrc, /data-testid="toggle-single-glance"/);
  assert.match(cardSrc, /aria-pressed=\{isSingleGlance\}/);
  assert.match(cardSrc, /isSingleGlance \? 'Lật 2 mặt' : 'Xem 1 mặt'/);
  assert.match(cardSrc, /\{!isSingleGlance && \(\s*<button[\s\S]*?qf-paper-flip-btn/);
  assert.match(cardSrc, /\{isSingleGlance \? \(\s*renderRevealedBody\(\)/);
  assert.match(cardSrc, /\{!isSingleGlance && \(\s*<div className="card-face card-back qf-paper-card"/);
  assert.match(cardSrc, /is-single-glance/);
  // Toggle button blocks click and touch propagation
  assert.match(cardSrc, /data-testid="toggle-single-glance"[\s\S]*?onClick=\{\(e\) => \{\s*e\.stopPropagation\(\);[\s\S]*?onTouchStart=\{\(e\) => e\.stopPropagation\(\)\}/);
});

test('Flashcard Grid Stack: auto-height non-clipping layout replaces fixed 440px lock', () => {
  assert.deepEqual(getDeclValues(css02, '.card-perspective-box', 'height'), ['auto']);
  assert.deepEqual(getDeclValues(css02, '.card-perspective-box', 'margin'), ['8px 0']);
  assert.deepEqual(getDeclValues(css02, '.card-perspective-box', 'touch-action'), ['pan-y']);
  assert.deepEqual(getDeclValues(css02, '.card-perspective-box', 'overflow-x'), ['clip']);

  assert.deepEqual(getDeclValues(css02, '.flashcard-inner', 'display'), ['grid']);
  assert.deepEqual(getDeclValues(css02, '.flashcard-inner', 'height'), ['auto']);
  assert.deepEqual(getDeclValues(css02, '.card-face', 'grid-area'), ['1 / 1']);
  assert.deepEqual(getDeclValues(css02, '.card-face', 'position'), ['relative']);
  assert.deepEqual(getDeclValues(css02, '.card-face', 'height'), ['auto']);

  // Inactive face collapses to avoid giant blank front space
  assert.deepEqual(getDeclValues(css02, '.flashcard-inner:not(.is-flipped) .card-back', 'max-height'), ['300px']);
  assert.deepEqual(getDeclValues(css02, '.flashcard-inner.is-flipped .card-front', 'max-height'), ['300px']);
  assert.deepEqual(getDeclValues(css02, '.flashcard-inner:not(.is-flipped) .card-front', 'max-height'), ['none']);
  assert.deepEqual(getDeclValues(css02, '.flashcard-inner.is-flipped .card-back', 'max-height'), ['none']);

  // Mobile overrides 06-*.css fixed height locks cleanly
  const mobile = /max-width:\s*768px/;
  assert.deepEqual(getDeclValues(css13, '.card-perspective-box', 'height', mobile), ['auto']);
  assert.deepEqual(getDeclValues(css13, '.card-perspective-box.is-flipped', 'height', mobile), ['auto']);
  assert.deepEqual(getDeclValues(css13, '.card-perspective-box .card-face.card-front.qf-paper-card', 'min-height', mobile), ['220px']);
});

test('Flashcard Back: removes white fade cutoff trap, keeps overflow visible, refines underline & size gates', () => {
  // White fade gradient pseudo-element must be completely removed
  assert.equal(getDeclValues(css13, '.qf-paper-body-back-wrap::after', 'background').length, 0);
  assert.ok(!css13Raw.includes('.qf-paper-body-back-wrap::after'), 'Fade trap rule must be removed completely');

  assert.deepEqual(getDeclValues(css13, '.card-perspective-box .card-face.qf-paper-card', 'position'), ['relative']);
  assert.deepEqual(getDeclValues(css13, '.card-perspective-box .card-face.qf-paper-card', 'overflow'), ['visible']);
  assert.deepEqual(getDeclValues(css13, '.card-perspective-box .card-face.qf-paper-card', 'padding'), ['16px 22px 14px']);
  assert.deepEqual(getDeclValues(css13, '.card-perspective-box .card-face.card-front.qf-paper-card', 'min-height'), ['250px']);

  assert.deepEqual(getDeclValues(css13, '.qf-paper-body.qf-paper-body-back', 'overflow'), ['visible']);
  assert.deepEqual(getDeclValues(css13, '.qf-paper-body.qf-paper-body-back', 'padding-bottom'), ['6px']);
  assert.deepEqual(getDeclValues(css13, '.qf-paper-body.qf-paper-body-back', 'gap'), ['8px']);

  // Crisp underline that never collides with descenders
  assert.deepEqual(getDeclValues(css13, '.qf-example-hl', 'text-decoration'), ['underline']);
  assert.deepEqual(getDeclValues(css13, '.qf-example-hl', 'text-decoration-color'), ['var(--highlight-underline)']);
  assert.deepEqual(getDeclValues(css13, '.qf-example-hl', 'text-decoration-thickness'), ['2px']);
  assert.deepEqual(getDeclValues(css13, '.qf-example-hl', 'text-underline-offset'), ['3px']);
  assert.deepEqual(getDeclValues(css13, '.qf-example-hl', 'border-bottom'), ['none']);

  // Touch target floor >= 40px for new toggle
  assert.deepEqual(getDeclValues(css13, '.qf-glance-toggle', 'min-height'), ['40px']);

  // CSS size gate & zero new priority overrides in 13
  assert.ok(css13Raw.split('\n').length <= 1000, '13-warm-paper-cards-and-catalog.css must stay <= 1000 lines');
  assert.ok(!css13Raw.includes('!' + 'important'), '13-warm-paper-cards-and-catalog.css must stay free of priority overrides');
});
