import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readModuleGraph, readOwnedSource } from './helpers/readSource.js';

function resolvePath(rel) {
  if (fs.existsSync(path.resolve(rel))) return path.resolve(rel);
  if (fs.existsSync(path.resolve('frontend', rel))) return path.resolve('frontend', rel);
  return path.resolve(process.cwd(), rel);
}

test('Guard /home: index.html allows guest catalog browsing on /home while gating invite, my-sets, and open_set', () => {
  const indexPath = resolvePath('index.html');
  const indexHtml = fs.readFileSync(indexPath, 'utf8');
  assert.match(indexHtml, /localStorage\.getItem\(['"]quizfast_token_v1['"]\)/);
  assert.match(indexHtml, /localStorage\.getItem\(['"]quizfast_user_v1['"]\)/);
  assert.match(indexHtml, /pathname === '\/'/);
  assert.match(indexHtml, /pathname === '\/home'/);
  assert.match(indexHtml, /(?:pathname === '\/home'|isPublicGuestRoute)\s*&&\s*!needsAuthOnHome/);
  assert.match(indexHtml, /tab === 'my-sets'/);
  assert.match(indexHtml, /params\.get\(['"]invite['"]\)/);
  assert.match(indexHtml, /auth=register&invite=/);
  assert.match(indexHtml, /window\.location\.replace\(['"]\/\?auth=login['"]\)/);
});

test('Landing page: auto opens modal, handles invite & username, preserves returnUrl', () => {
  const landingPath = resolvePath('public/landing-quizfast-public.html');
  const landingHtml = fs.readFileSync(landingPath, 'utf8');
  assert.match(landingHtml, /checkUrlAuthTrigger/);
  assert.match(landingHtml, /openRegister\(\)/);
  assert.match(landingHtml, /switchAuthTab\(['"]login['"]\)/);
  assert.match(landingHtml, /switchAuthTab\(['"]register['"]\)/);
  assert.match(landingHtml, /params\.get\(['"]invite['"]\)/);
  assert.match(landingHtml, /document\.getElementById\(['"]regInvite['"]\)/);
  assert.match(landingHtml, /params\.get\(['"]returnUrl['"]\)/);
  assert.match(landingHtml, /showForgotForm/);
  assert.match(landingHtml, /\/api\/auth\/forgot-password/);
  assert.match(landingHtml, /loginExpiredNotice/, 'Landing page must contain expired notice container');
  assert.match(landingHtml, /params\.get\(['"]expired['"]\)/, 'Landing page must detect expired parameter');
});

test('Header & App.jsx: clean removal of AuthModal, no leftover setters, redirect on approve and invite', () => {
  const headerPath = resolvePath('src/components/Header.jsx');
  const headerContent = fs.readFileSync(headerPath, 'utf8');
  assert.match(headerContent, /window\.location\.href\s*=\s*['"]\/\?auth=login['"]/);

  const appContent = readOwnedSource('src/App.jsx');
  const appGraphContent = readModuleGraph('src/App.jsx').combined;
  assert.doesNotMatch(appGraphContent, /<AuthModal/, 'Must not render old in-SPA AuthModal in App.jsx');
  assert.doesNotMatch(appGraphContent, /const AuthModal = React\.lazy/, 'Must not lazy import AuthModal in App.jsx');
  assert.doesNotMatch(appGraphContent, /setAuthNotice/, 'Must not call deleted setAuthNotice');
  assert.doesNotMatch(appGraphContent, /setAuthInitialMode/, 'Must not call deleted setAuthInitialMode');
  assert.doesNotMatch(appGraphContent, /isAuthModalOpen/, 'Must not reference undeclared isAuthModalOpen');
  assert.match(appGraphContent, /RefreshCw/, 'App graph must import RefreshCw from lucide-react');
  assert.match(appContent, /auth=login&expired=1/, 'Must redirect with expired=1 on auth expiration');
  assert.match(appContent, /window\.location\.replace\(['"]\/\?auth=login['"]\)/, 'App.jsx must redirect unauthenticated visitors to /?auth=login');
});
