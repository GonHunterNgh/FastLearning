import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const srcPath = (rel) => {
  const clean = rel.replace(/^frontend\//, '');
  const fromRoot = path.resolve('frontend', clean);
  return fs.existsSync(fromRoot) ? fromRoot : path.resolve(clean);
};

test('Modals do not have fallback dark navy background #0a092d or hardcoded #131435', () => {
  const analyticsContent = fs.readFileSync(srcPath('src/components/AnalyticsModal.jsx'), 'utf8');
  assert.doesNotMatch(analyticsContent, /#0a092d/, 'AnalyticsModal should not use hardcoded #0a092d');

  const handsFreeContent = fs.readFileSync(srcPath('src/components/HandsFreeAudioModal.jsx'), 'utf8');
  assert.doesNotMatch(handsFreeContent, /#131435/, 'HandsFreeAudioModal should not use hardcoded #131435');
});
