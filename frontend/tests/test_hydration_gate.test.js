import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('HydrationGate Component Test Suite', async (t) => {
  const componentPath = fs.existsSync(path.resolve('frontend/src/components/HydrationGate.jsx'))
    ? path.resolve('frontend/src/components/HydrationGate.jsx')
    : path.resolve('src/components/HydrationGate.jsx');
  assert.ok(fs.existsSync(componentPath), 'HydrationGate.jsx must exist');

  const content = fs.readFileSync(componentPath, 'utf8');

  await t.test('1. Implements accessibility standards for loading state', () => {
    assert.match(content, /role=["']status["']/, 'Must define role="status"');
    assert.match(content, /aria-busy=["']true["']/, 'Must set aria-busy="true" during hydration');
    assert.match(content, /aria-live=["']polite["']/, 'Must set aria-live="polite"');
    assert.match(content, /aria-label=/, 'Must have an accessible aria-label');
  });

  await t.test('2. Checks isHydrated prop to toggle between Skeleton and Children', () => {
    assert.match(content, /if\s*\(\s*isHydrated\s*\)/, 'Must check isHydrated prop');
    assert.match(content, /children/, 'Must render children when hydrated');
    assert.match(content, /hydration-gate-container/, 'Must have skeleton container wrapper');
  });

  await t.test('3. Includes shimmer pulse animation and responsive layout', () => {
    assert.match(content, /@keyframes hydration-pulse/, 'Must define hydration-pulse keyframe');
    assert.match(content, /animation:\s*hydration-pulse/, 'Must apply pulse animation');
    assert.match(content, /var\(--bg-card/, 'Must use design system tokens for theme consistency');
  });
});
