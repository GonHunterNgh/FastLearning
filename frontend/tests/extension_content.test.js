import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const contentPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'extension', 'src', 'content.js');
const contentSource = readFileSync(contentPath, 'utf8');

const flush = () => new Promise((r) => setTimeout(r, 40));

function loadContent({ token = null, protocol = 'https:', router = () => ({ ok: true }), audioBehavior = () => 'resolve' } = {}) {
  const sent = [];
  const audioInstances = [];
  const speech = { speaking: false, count: 0, cancel() {}, getVoices: () => [], speak() { this.count += 1; } };
  const docHandlers = {};
  const winHandlers = {};
  const pending = [];
  const storageData = new Map();
  if (token) storageData.set('quizfast_token_v1', token);
  storageData.set('quizfast_user_v1', JSON.stringify({ id: 'u1', username: 'learner' }));

  class FakeAudio {
    constructor(url) {
      this.url = url;
      this.onerror = null;
      this.onended = null;
      audioInstances.push(this);
    }
    play() { return audioBehavior() === 'reject' ? Promise.reject(new Error('play blocked')) : Promise.resolve(); }
    pause() {}
  }

  const speakBtn = {
    getAttribute: (name) => (name === 'data-act' ? 'speak' : null),
    handlers: {},
    addEventListener(type, fn) { (this.handlers[type] ||= []).push(fn); },
    classList: { add() {}, remove() {} },
  };
  const shadow = {
    innerHTML: '',
    querySelectorAll: (sel) => (sel === '[data-act]' ? [speakBtn] : []),
    getElementById: () => null,
    querySelector: () => null,
  };
  const hostEl = {
    id: '',
    style: { cssText: '' },
    offsetHeight: 200,
    attachShadow: () => shadow,
  };

  const origin = `${protocol}//quizfast.nntz.tech`;
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    location: { hostname: 'quizfast.nntz.tech', host: 'quizfast.nntz.tech', origin, href: origin + '/study', protocol },
    localStorage: {
      getItem: (k) => (storageData.has(k) ? storageData.get(k) : null),
      setItem: (k, v) => storageData.set(k, String(v)),
      removeItem: (k) => storageData.delete(k),
    },
    document: {
      cookie: '',
      activeElement: null,
      body: {},
      documentElement: { appendChild() {} },
      createElement: () => hostEl,
      addEventListener: (type, fn) => { (docHandlers[type] ||= []).push(fn); },
    },
    window: {
      speechSynthesis: speech,
      innerWidth: 1280,
      innerHeight: 800,
      scrollX: 0, scrollY: 0,
      requestAnimationFrame: fn => fn(),
      addEventListener(type, fn) { (winHandlers[type] ||= []).push(fn); },
      getSelection: () => ({
        isCollapsed: false,
        rangeCount: 1,
        toString: () => 'hello',
        getRangeAt: () => ({
          getBoundingClientRect: () => ({ left: 10, right: 60, top: 10, bottom: 30, width: 50, height: 20 }),
          startContainer: { textContent: 'hello world this is a longer context sentence', parentElement: null },
        }),
      }),
    },
    speechSynthesis: speech,
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    Audio: FakeAudio,
    chrome: {
      runtime: {
        lastError: null,
        sendMessage: (msg, cb) => {
          sent.push(msg);
          const r = router(msg);
          if (cb) { if (r === 'pending') pending.push(cb); else cb(r); return undefined; }
          return Promise.resolve(r);
        },
        onMessage: { addListener() {} },
      },
      storage: {
        local: {
          get: (keys, cb) => cb({}),
          set: (obj, cb) => { if (cb) cb(); },
        },
      },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(contentSource, sandbox);
  return {
    sent, audioInstances, speech, speakBtn, shadow, hostEl,
    respond: res => pending.shift()(res),
    fireWindow: type => (winHandlers[type] || []).forEach(fn => fn({})),

    fireDoc: (type, ev) => (docHandlers[type] || []).forEach((fn) => fn(ev)),
    getCookie: () => sandbox.document.cookie,
  };
}

test('scroll keeps lookup visible and a closed request cannot reopen it', () => {
  const h = loadContent({ router: msg => msg.type === 'LOOKUP' ? 'pending' : {ok:true} });
  h.fireDoc('keydown', {key:'Control'});
  h.fireDoc('keyup', {key:'Control'});
  assert.equal(h.hostEl.style.display, 'block');
  h.fireWindow('scroll');
  assert.equal(h.hostEl.style.display, 'block');
  h.fireDoc('keydown', {key:'Escape'});
  h.respond({ok:true, mode:'word', term:'hello', meaningVi:'xin chào'});
  assert.equal(h.hostEl.style.display, 'none');
});

test('invalidated context shows reload guidance instead of stuck loading', () => {
  const h = loadContent({router: msg => { if (msg.type === 'LOOKUP') throw new Error('Extension context invalidated.'); return {ok:true}; }});
  h.fireDoc('keydown', {key:'Control'});
  assert.doesNotThrow(() => h.fireDoc('keyup', {key:'Control'}));
  assert.match(h.shadow.innerHTML, /Tải lại trang/);
});

const WORD_RESULT = {
  ok: true,
  mode: 'word',
  term: 'hello',
  lemma: 'hello',
  meaningVi: 'xin chào',
  audioUrl: 'https://dict.example/hello-us.mp3',
  audioFallbackUrl: 'https://tts.example/g.mp3',
};

test('TDD: trang QuizFast đã logout phải gửi sync xóa token detected (token null)', async () => {
  const h = loadContent({ token: null });
  const sync = h.sent.find((m) => m.type === 'SYNC_QUIZFAST_ACCOUNT');
  assert.ok(sync, 'content.js phải báo cho background khi localStorage không còn token');
  assert.equal(sync.token, null, 'token null để background xóa qfDetectedWebToken cũ');
});

test('TDD: cookie mirror trên HTTPS phải có cờ Secure', async () => {
  const h = loadContent({ token: 'jwt-abc', protocol: 'https:' });
  assert.match(h.getCookie(), /quizfast_token_v1=jwt-abc/);
  assert.match(h.getCookie(), /Secure/, 'JWT không được gửi qua kênh http thường');
});

test('TDD: cookie mirror trên HTTP (localhost dev) không gắn Secure', async () => {
  const h = loadContent({ token: 'jwt-abc', protocol: 'http:' });
  assert.doesNotMatch(h.getCookie(), /Secure/);
});

test('TDD: content playAudio fallback chỉ chạy MỘT lần khi onerror + play().catch cùng bắn', async () => {
  const h = loadContent({
    router: (msg) => (msg.type === 'LOOKUP' ? WORD_RESULT : { ok: true }),
    audioBehavior: () => 'reject',
  });
  h.fireDoc('keydown', { key: 'Control' });
  h.fireDoc('keyup', { key: 'Control' });
  await flush();
  assert.ok(h.audioInstances.length === 0, 'chưa bấm loa thì chưa phát');
  h.speakBtn.handlers.click[0]();
  await flush();
  const primary = h.audioInstances[0];
  assert.equal(primary.url, WORD_RESULT.audioUrl);
  primary.onerror();
  await flush();
  const fallbacks = h.audioInstances.filter((a) => a.url === WORD_RESULT.audioFallbackUrl);
  assert.equal(fallbacks.length, 1, 'không được tạo 2 audio fallback đua nhau');
  fallbacks.forEach((a) => a.onerror && a.onerror());
  await flush();
  assert.equal(h.speech.count, 1, 'Web Speech API chỉ được gọi một lần');
});