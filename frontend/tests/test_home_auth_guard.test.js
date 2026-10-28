import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function resolvePath(rel) {
  if (fs.existsSync(path.resolve(rel))) return path.resolve(rel);
  if (fs.existsSync(path.resolve('frontend', rel))) return path.resolve('frontend', rel);
  return path.resolve(process.cwd(), rel);
}

test('Guard /home: index.html checks localStorage and redirects unauthenticated users to /?auth=login', () => {
  const indexPath = resolvePath('index.html');
  const indexHtml = fs.readFileSync(indexPath, 'utf8');
  assert.match(indexHtml, /localStorage\.getItem\(['"]quizfast_token_v1['"]\)/);
  assert.match(indexHtml, /localStorage\.getItem\(['"]quizfast_user_v1['"]\)/);
  assert.match(indexHtml, /window\.location\.replace\(['"]\/\?auth=login['"]\)/);
});

test('Landing page: auto opens login modal and focuses on username when ?auth=login', () => {
  const landingPath = resolvePath('public/landing-quizfast-public.html');
  const landingHtml = fs.readFileSync(landingPath, 'utf8');
  assert.match(landingHtml, /checkUrlAuthTrigger/);
  assert.match(landingHtml, /openRegister\(\)/);
  assert.match(landingHtml, /switchAuthTab\(['"]login['"]\)/);
  assert.match(landingHtml, /document\.getElementById\(['"]loginUsername['"]\)/);
  assert.match(landingHtml, /showForgotForm/);
  assert.match(landingHtml, /\/api\/auth\/forgot-password/);
});

test('Header & App.jsx: redirects to /?auth=login and eliminates duplicate in-SPA AuthModal rendering', () => {
  const headerPath = resolvePath('src/components/Header.jsx');
  const headerContent = fs.readFileSync(headerPath, 'utf8');
  assert.match(headerContent, /window\.location\.href\s*=\s*['"]\/\?auth=login['"]/);

  const appPath = resolvePath('src/App.jsx');
  const appContent = fs.readFileSync(appPath, 'utf8');
  assert.doesNotMatch(appContent, /<AuthModal/, 'Must not render old in-SPA AuthModal in App.jsx');
  assert.doesNotMatch(appContent, /const AuthModal = React\.lazy/, 'Must not lazy import AuthModal in App.jsx');
  assert.match(appContent, /window\.location\.replace\(['"]\/\?auth=login['"]\)/, 'App.jsx must redirect unauthenticated visitors to /?auth=login');
});
