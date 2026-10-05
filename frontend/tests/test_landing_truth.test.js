import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(path.join(root, 'public', 'landing-quizfast-public.html'), 'utf8');

test('landing: khong con claim chua kiem chung (gap 3 lan / 3 giay / 90%)', () => {
  for (const s of ['gấp 3 lần', '3 giây', '90%']) {
    assert.ok(!src.includes(s), `landing còn claim "${s}"`);
  }
});

test('landing: khong nhac tien bac (Mien phi / free / Plus / phi / gia / dat do)', () => {
  assert.ok(!src.includes('Miễn phí'), 'còn "Miễn phí"');
  assert.ok(!src.includes('MIỄN PHÍ'), 'còn "MIỄN PHÍ"');
  assert.ok(!/free/i.test(src), 'còn "free"');
  assert.ok(!/plus/i.test(src), 'còn "Plus"');
  assert.ok(!src.includes('phí'), 'còn "phí"');
  assert.ok(!src.includes('giá'), 'còn "giá"');
  assert.ok(!src.includes('đắt đỏ'), 'còn "đắt đỏ"');
});

test('landing: da xoa banner pending-notice-banner', () => {
  assert.ok(!src.includes('pending-notice-banner'), 'còn "pending-notice-banner"');
});

test('landing: SpeechSynthesisUtterance khong còn là nguồn phát chính', () => {
  const audioIdx = src.indexOf('demo-persist-nova.mp3');
  assert.ok(audioIdx !== -1, 'thiếu file demo audio');
  assert.ok(src.includes('new Audio'), 'thiếu new Audio()');
  const synthIdx = src.indexOf('SpeechSynthesisUtterance');
  if (synthIdx !== -1) {
    assert.ok(synthIdx > audioIdx, 'SpeechSynthesisUtterance vẫn là nguồn phát chính');
  }
});

test('landing: co audio demo that + register that + link /app', () => {
  assert.ok(src.includes('demo-persist-nova.mp3'), 'thiếu "demo-persist-nova.mp3"');
  assert.ok(src.includes('/api/auth/register'), 'thiếu "/api/auth/register"');
  assert.ok(src.includes('"/app"'), 'thiếu \'"/app"\'');
});
