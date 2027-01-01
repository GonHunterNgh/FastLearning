import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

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
  const audioIdx = src.indexOf('demo-journey.mp3') !== -1 ? src.indexOf('demo-journey.mp3') : src.indexOf('demo-persist-nova.mp3');
  assert.ok(audioIdx !== -1, 'thiếu file demo audio');
  assert.ok(src.includes('new Audio'), 'thiếu new Audio()');
  const synthIdx = src.indexOf('SpeechSynthesisUtterance');
  if (synthIdx !== -1) {
    assert.ok(synthIdx > audioIdx, 'SpeechSynthesisUtterance vẫn là nguồn phát chính');
  }
});

test('landing: co audio demo that + register that + link /app', () => {
  assert.ok(src.includes('demo-journey.mp3') || src.includes('demo-persist-nova.mp3'), 'thiếu demo audio mp3');
  assert.ok(src.includes('/api/auth/register'), 'thiếu "/api/auth/register"');
  assert.ok(src.includes('"/home"'), 'thiếu \'"/home"\'');
});

test('landing: tu de hieu, khong jargon (Azure / Spaced Repetition / Collocations / Tru cot)', () => {
  for (const s of ['Azure', 'Spaced Repetition', 'ngắt quãng', 'Collocations', 'Trụ cột']) {
    assert.ok(!src.includes(s), `landing còn jargon "${s}"`);
  }
});

test('landing: chi quang cao bo tu co that', () => {
  const noOptions = src.replace(/<option>.*?<\/option>/gs, '');
  for (const s of ['Oxford 3000', 'TOEIC', 'Viết Email']) {
    assert.ok(!noOptions.includes(s), `landing còn bộ từ không có thật "${s}"`);
  }
  assert.ok(src.includes('Trải nghiệm nhanh'), 'thiếu bộ demo có thật');
});

test('landing: co hieu ung reveal + giam chuyen dong', () => {
  assert.ok(src.includes('IntersectionObserver'), 'thiếu reveal khi cuộn');
  assert.ok(src.includes('prefers-reduced-motion'), 'thiếu tôn trọng giảm chuyển động');
});

test('landing: chi giao dien sang, logo viet lien QuizFast', () => {
  assert.ok(!src.includes('[data-theme="dark"]'), 'landing còn block dark mode');
  assert.ok(!src.includes('toggleTheme'), 'landing còn nút chuyển theme');
  assert.ok(src.includes('>QuizFast</a>'), 'logo phải viết liền QuizFast');
});

test('landing: modal co dang nhap + ma moi, khong hoi nhu cau', () => {
  assert.ok(src.includes('/api/auth/login'), 'thiếu đăng nhập');
  assert.ok(src.includes('regInvite'), 'thiếu ô mã mời');
  assert.ok(!src.includes('regGoal'), 'còn hỏi nhu cầu học');
});

test('landing: co nen luoi 3D + meo bay', () => {
  assert.ok(src.includes('space-grid'), 'thiếu nền lưới 3D');
  assert.ok(src.includes('spaceCat'), 'thiếu mèo bay');
});

test('landing: checkbox dong y dieu khoan mac dinh chua tick va thuc su chan fetch khi chua tick', async () => {
  const cbMatch = src.match(/<input[^>]*id="landingPrivacyCheckbox"[^>]*>/);
  assert.ok(cbMatch, 'thiếu checkbox landingPrivacyCheckbox');
  assert.ok(!/\bchecked\b/i.test(cbMatch[0]), 'checkbox không được tick sẵn theo Luật 91/2025/QH15');
  assert.ok(src.includes('function toggleLandingGoogleState()'), 'thiếu hàm khóa/mở nút Google theo checkbox');
  assert.ok(src.includes('function handleConsentGateClick()'), 'thiếu handler nhắc tick khi bấm nút Google bị khóa');
  assert.ok(src.includes('href="/privacy"') && src.includes('href="/terms"'), 'thiếu link /privacy và /terms');

  // Extract both handlers verbatim from landing HTML and execute in isolated VM with mocked fetch
  const googleFnMatch = src.match(/async function handleLandingGoogleCredential\(response\)\s*\{[\s\S]*?\n    \}/);
  const registerFnMatch = src.match(/async function handleRegisterSubmit\(e\)\s*\{[\s\S]*?\n    \}/);
  assert.ok(googleFnMatch, 'không trích xuất được handleLandingGoogleCredential');
  assert.ok(registerFnMatch, 'không trích xuất được handleRegisterSubmit');

  function createHarness(checkboxState) {
    const fetchCalls = [];
    const alerts = [];
    const elements = {
      landingPrivacyCheckbox: checkboxState === 'missing' ? null : { checked: Boolean(checkboxState), focus() {} },
      landingGoogleBtnSlot: { innerHTML: '', style: {} },
      landingConsentBox: { style: {} },
      regUsername: { value: 'student01' },
      regPassword: { value: 'Password123!' },
      regFullName: { value: 'Student One' },
      regInvite: { value: '' },
    };
    const sandbox = {
      document: { getElementById: (id) => elements[id] ?? null },
      window: { location: { search: '', origin: 'https://quizfast.nntz.tech', replace() {} } },
      localStorage: { setItem() {}, getItem() { return null; } },
      sessionStorage: { removeItem() {} },
      URLSearchParams,
      URL,
      console: { error() {}, warn() {}, log() {} },
      alert: (msg) => alerts.push(msg),
      handleConsentGateClick() {},
      renderLandingGoogleButton() {},
      switchAuthTab() {},
      fetch: async (url, opts) => {
        fetchCalls.push({ url, body: opts?.body ? JSON.parse(opts.body) : null });
        return { ok: true, json: async () => ({ access_token: 'tok', user: { id: 1 } }) };
      },
    };
    vm.createContext(sandbox);
    vm.runInContext(`${googleFnMatch[0]}\n${registerFnMatch[0]}`, sandbox);
    return { sandbox, fetchCalls, alerts };
  }

  // 1. Missing or unchecked checkbox MUST abort without calling fetch
  for (const state of ['missing', false]) {
    const h = createHarness(state);
    await h.sandbox.handleLandingGoogleCredential({ credential: 'fake-google-id-token-12345' });
    assert.equal(h.fetchCalls.length, 0, `Google handler không được gọi fetch khi checkbox=${state}`);
    assert.ok(h.alerts.length >= 1, `Google handler phải cảnh báo khi checkbox=${state}`);

    const h2 = createHarness(state);
    await h2.sandbox.handleRegisterSubmit({
      preventDefault() {},
      target: { querySelector: () => ({ disabled: false, innerHTML: 'Tạo tài khoản' }) },
    });
    assert.equal(h2.fetchCalls.length, 0, `Register handler không được gọi fetch khi checkbox=${state}`);
    assert.ok(h2.alerts.length >= 1, `Register handler phải cảnh báo khi checkbox=${state}`);
  }

  // 2. Checked checkbox MUST proceed and POST privacy_accepted: true
  const hOk = createHarness(true);
  await hOk.sandbox.handleLandingGoogleCredential({ credential: 'fake-google-id-token-12345' });
  assert.equal(hOk.fetchCalls.length, 1);
  assert.equal(hOk.fetchCalls[0].url, '/api/auth/google');
  assert.equal(hOk.fetchCalls[0].body.privacy_accepted, true);

  const hRegOk = createHarness(true);
  await hRegOk.sandbox.handleRegisterSubmit({
    preventDefault() {},
    target: { querySelector: () => ({ disabled: false, innerHTML: 'Tạo tài khoản' }) },
  });
  assert.equal(hRegOk.fetchCalls.length, 1);
  assert.equal(hRegOk.fetchCalls[0].url, '/api/auth/register');
  assert.equal(hRegOk.fetchCalls[0].body.privacy_accepted, true);
});
