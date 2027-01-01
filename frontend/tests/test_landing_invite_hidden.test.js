import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function resolvePath(rel) {
  if (fs.existsSync(path.resolve(rel))) return path.resolve(rel);
  if (fs.existsSync(path.resolve('frontend', rel))) return path.resolve('frontend', rel);
  return path.resolve(process.cwd(), rel);
}

test('Landing page: invite code and legacy local auth removed, Google OAuth redirect active', () => {
  const landingPath = resolvePath('public/landing-quizfast-public.html');
  const landingHtml = fs.readFileSync(landingPath, 'utf8');

  // Legacy invite/password inputs must be completely removed
  assert.doesNotMatch(landingHtml, /id=["']regInvite["']/);
  assert.doesNotMatch(landingHtml, /\/api\/auth\/register/);

  // Verify Google OAuth handler stores session and redirects to /home
  assert.match(landingHtml, /\/api\/auth\/google/);
  assert.match(landingHtml, /localStorage\.setItem\(['"]quizfast_token_v1['"],\s*data\.access_token\)/);
  assert.match(landingHtml, /localStorage\.setItem\(['"]quizfast_user_v1['"],\s*JSON\.stringify\(data\.user\)\)/);
  assert.match(landingHtml, /window\.location\.replace\(targetUrl\)/);
});
