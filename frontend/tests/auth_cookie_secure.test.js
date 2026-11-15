import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
globalThis.document = { cookie: '' };
globalThis.location = { protocol: 'https:' };
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ access_token: 'refreshed-jwt' }) });

const { setAuthSession, clearAuthSession, refreshToken } = await import('../src/services/auth.js');

test('B27: setAuthSession trên HTTPS không mirror JWT vào cookie, chỉ expire legacy cookie với Secure', () => {
  globalThis.location = { protocol: 'https:' };
  globalThis.document.cookie = '';
  setAuthSession('jwt-abc', { id: 'u1', username: 'learner' });
  assert.doesNotMatch(globalThis.document.cookie, /jwt-abc/, 'Token không được mirror vào document.cookie');
  assert.doesNotMatch(globalThis.document.cookie, /max-age=31536000/, 'Không được có positive max-age cookie');
  assert.match(globalThis.document.cookie, /quizfast_token_v1=;\s*path=\/;\s*max-age=0/);
  assert.match(globalThis.document.cookie, /Secure/, 'Lệnh xóa cookie legacy phải có Secure trên https');
});

test('B27: setAuthSession trên HTTP localhost expire legacy cookie không gắn Secure', () => {
  globalThis.location = { protocol: 'http:' };
  globalThis.document.cookie = '';
  setAuthSession('jwt-abc', { id: 'u1', username: 'learner' });
  assert.doesNotMatch(globalThis.document.cookie, /jwt-abc/);
  assert.match(globalThis.document.cookie, /quizfast_token_v1=;\s*path=\/;\s*max-age=0/);
  assert.doesNotMatch(globalThis.document.cookie, /Secure/);
});

test('B27: refreshToken không tạo hoặc ghi đè cookie', async () => {
  globalThis.location = { protocol: 'https:' };
  globalThis.document.cookie = '';
  store.set('quizfast_token_v1', 'old-jwt');
  const tok = await refreshToken();
  assert.equal(tok, 'refreshed-jwt');
  assert.equal(globalThis.document.cookie, '', 'refreshToken không được ghi cookie');
});

test('B27: clearAuthSession xóa cookie legacy bằng max-age=0', () => {
  globalThis.document.cookie = '';
  clearAuthSession();
  assert.match(globalThis.document.cookie, /quizfast_token_v1=;\s*path=\/;\s*max-age=0/);
});

test('emergency logout expires the legacy cookie and clears session credentials', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const boot = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map(match => match[1]).find(script => script.includes('function showBootRecovery'));
  for (const protocol of ['https:', 'http:']) {
    const local = new Map([['quizfast_token_v1', 'web-token'], ['quizfast_user_v1', '{}']]);
    const session = new Map();
    const handlers = new Map();
    const root = {
      children: [], innerHTML: '',
      querySelector: selector => ({ addEventListener: (_, handler) => handlers.set(selector, handler) }),
    };
    const document = { cookie: 'quizfast_token_v1=web-token', getElementById: () => root };
    let onError;
    let destination;
    const context = {
      window: { addEventListener: (_, handler) => { onError = handler; } },
      document,
      localStorage: { removeItem: key => local.delete(key) },
      sessionStorage: { setItem: (key, value) => session.set(key, value) },
      location: { protocol, origin: protocol + '//localhost', replace: url => { destination = url; } },
      setTimeout: handler => handler(),
    };
    runInNewContext(boot, context);
    onError({ filename: protocol + '//localhost/assets/broken.js' });
    assert.doesNotMatch(root.innerHTML, /onclick=/);
    assert.equal(handlers.size, 2);
    handlers.get('[data-recovery-action="logout"]')();
    assert.equal(local.size, 0);
    assert.equal(session.get('explicit_logged_out'), '1');
    assert.equal(destination, '/?auth=login');
    assert.match(document.cookie, /quizfast_token_v1=;\s*path=\/;\s*max-age=0/);
    assert.equal(document.cookie.includes('Secure'), protocol === 'https:');
  }
});