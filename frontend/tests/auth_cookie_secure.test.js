import test from 'node:test';
import assert from 'node:assert/strict';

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

test('TDD: setAuthSession trên HTTPS gắn cờ Secure cho cookie mirror', () => {
  globalThis.location = { protocol: 'https:' };
  globalThis.document.cookie = '';
  setAuthSession('jwt-abc', { id: 'u1', username: 'learner' });
  assert.match(globalThis.document.cookie, /quizfast_token_v1=jwt-abc/);
  assert.match(globalThis.document.cookie, /Secure/, 'cookie JWT phải có Secure trên https');
});

test('TDD: setAuthSession trên HTTP localhost không gắn Secure', () => {
  globalThis.location = { protocol: 'http:' };
  globalThis.document.cookie = '';
  setAuthSession('jwt-abc', { id: 'u1', username: 'learner' });
  assert.match(globalThis.document.cookie, /quizfast_token_v1=jwt-abc/);
  assert.doesNotMatch(globalThis.document.cookie, /Secure/);
});

test('TDD: refreshToken trên HTTPS gắn cờ Secure cho cookie mirror', async () => {
  globalThis.location = { protocol: 'https:' };
  globalThis.document.cookie = '';
  store.set('quizfast_token_v1', 'old-jwt');
  const tok = await refreshToken();
  assert.equal(tok, 'refreshed-jwt');
  assert.match(globalThis.document.cookie, /quizfast_token_v1=refreshed-jwt/);
  assert.match(globalThis.document.cookie, /Secure/);
});

test('TDD: clearAuthSession xóa cookie bằng max-age=0', () => {
  globalThis.document.cookie = '';
  clearAuthSession();
  assert.match(globalThis.document.cookie, /quizfast_token_v1=;/);
  assert.match(globalThis.document.cookie, /max-age=0/);
});