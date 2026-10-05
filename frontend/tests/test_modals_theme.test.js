import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const p = (rel) => {
  const fromRoot = path.resolve('frontend', rel);
  if (fs.existsSync(fromRoot)) return fromRoot;
  return path.resolve(rel.replace(/^frontend\//, ''));
};

test('Modals do not have fallback dark navy background #0a092d or hardcoded #131435', () => {
  const analyticsContent = fs.readFileSync(p('frontend/src/components/AnalyticsModal.jsx'), 'utf8');
  assert.doesNotMatch(analyticsContent, /#0a092d/, 'AnalyticsModal should not use hardcoded #0a092d');

  const handsFreeContent = fs.readFileSync(p('frontend/src/components/HandsFreeAudioModal.jsx'), 'utf8');
  assert.doesNotMatch(handsFreeContent, /#131435/, 'HandsFreeAudioModal should not use hardcoded #131435');
});
