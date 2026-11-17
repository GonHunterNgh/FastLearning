import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const popupPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'extension', 'src', 'popup.js');
const popupSource = readFileSync(popupPath, 'utf8');

const flush = () => new Promise((r) => setTimeout(r, 40));

function makeEl(id) {
  return {
    id,
    hidden: false,
    disabled: false,
    value: '',
    textContent: '',
    innerHTML: '',
    className: '',
    style: {},
    children: [],
    handlers: {},
    addEventListener(type, fn) { (this.handlers[type] ||= []).push(fn); },
    dispatch(type, ev) { (this.handlers[type] || []).forEach((fn) => fn(ev || {})); },
    appendChild(c) { this.children.push(c); return c; },
    focus() {},
  };
}

function loadPopup({ router, audioBehavior = () => 'resolve' }) {
  const elements = new Map();
  const el = (id) => { if (!elements.has(id)) elements.set(id, makeEl(id)); return elements.get(id); };
  const docHandlers = {};
  const sent = [];
  const audioInstances = [];
  const speech = { speaking: false, count: 0, cancel() {}, getVoices: () => [], speak() { this.count += 1; } };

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

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    document: {
      getElementById: el,
      createElement: (tag) => makeEl(tag),
      addEventListener: (type, fn) => { docHandlers[type] = fn; },
    },
    chrome: {
      runtime: {
        sendMessage: async (msg) => { sent.push(msg); return router(msg); },
      },
    },
    window: { speechSynthesis: speech },
    speechSynthesis: speech,
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    Audio: FakeAudio,
    location: { reload() {} },
  };
  vm.createContext(sandbox);
  vm.runInContext(popupSource, sandbox);
  return { el, sent, audioInstances, speech, ready: () => docHandlers.DOMContentLoaded() };
}

const WORD_RESULT = {
  ok: true,
  mode: 'word',
  term: 'hello',
  lemma: 'hello',
  ipa: '/həˈloʊ/',
  posLabel: 'Thán từ',
  meaningVi: 'xin chào',
  audioUrl: 'https://dict.example/hello-us.mp3',
  audioFallbackUrl: 'https://tts.example/g.mp3',
};

function baseRouter(overrides = {}) {
  return (msg) => {
    if (overrides[msg.type]) return overrides[msg.type](msg);
    switch (msg.type) {
      case 'AUTH_STATE': return { ok: true, loggedIn: true, username: 'learner' };
      case 'SETS_LIST': return { ok: true, sets: [{ id: 's1', title: 'Bộ A', cards: 1 }, { id: 's2', title: 'Bộ B', cards: 2 }], folders: [] };
      case 'TARGET_GET': return { ok: true, setId: 's1', setTitle: 'Bộ A' };
      case 'SET_TARGET': return { ok: true };
      case 'LOOKUP': return WORD_RESULT;
      case 'SAVE': return { ok: true, setTitle: 'Bộ B' };
      default: return { ok: true };
    }
  };
}

async function openMainView(h) {
  await h.ready();
  await flush();
}

async function lookup(h, text = 'hello') {
  h.el('quick-input').value = text;
  h.el('btn-quick-lookup').dispatch('click');
  await flush();
}

test('TDD: popup SAVE payload mang setId của dropdown (không phải targetSetId)', async () => {
  const h = loadPopup({ router: baseRouter() });
  await openMainView(h);
  h.el('set-select').value = 's2';
  h.el('set-select').dispatch('change');
  await flush();
  await lookup(h);
  h.el('btn-res-save').dispatch('click');
  await flush();
  const saveMsg = h.sent.find((m) => m.type === 'SAVE');
  assert.ok(saveMsg, 'phải gửi message SAVE');
  assert.equal(saveMsg.payload.setId, 's2', 'saveCard() chỉ đọc payload.setId — popup phải gửi đúng trường đó');
});

test('TDD: popup dùng QuizFast TTS làm tier-2 khi MP3 chính lỗi', async () => {
  const h = loadPopup({ router: baseRouter({
    SYNTHESIZE_TTS: () => ({ ok: true, audioDataUrl: 'data:audio/mpeg;base64,AQID' }),
  }) });
  await openMainView(h);
  await lookup(h);
  assert.equal(h.audioInstances.length, 0, 'lookup must not autoplay');
  h.el('btn-res-audio').dispatch('click');
  assert.equal(h.audioInstances[0].url, WORD_RESULT.audioUrl);
  h.audioInstances[0].onerror();
  await flush();
  assert.ok(
    h.audioInstances.some((a) => a.url === 'data:audio/mpeg;base64,AQID'),
    'phải phát audio chính thức QuizFast TTS khi MP3 từ điển lỗi',
  );
});

test('TDD: fallback chỉ chạy MỘT lần khi cả onerror lẫn play().catch cùng bắn', async () => {
  const h = loadPopup({
    router: baseRouter({ SYNTHESIZE_TTS: () => ({ ok: true, audioDataUrl: 'data:audio/mpeg;base64,AQID' }) }),
    audioBehavior: () => 'reject',
  });
  await openMainView(h);
  await lookup(h);
  h.el('btn-res-audio').dispatch('click');
  await flush();
  const primary = h.audioInstances[0];
  primary.onerror();
  await flush();
  const fallbacks = h.audioInstances.filter((a) => a.url === 'data:audio/mpeg;base64,AQID');
  assert.equal(fallbacks.length, 1, 'onerror + play().catch không được tạo 2 audio fallback đua nhau');
  fallbacks.forEach((a) => a.onerror && a.onerror());
  await flush();
  assert.equal(h.speech.count, 1, 'Web Speech API chỉ được gọi một lần');
});

test('TDD: SETS_LIST trả needLogin thì quay về view-connect kèm thông báo hết hạn', async () => {
  const h = loadPopup({
    router: baseRouter({
      SETS_LIST: () => ({ ok: false, needLogin: true, error: 'Kết nối đã hết hạn. Hãy kết nối lại nhé.' }),
    }),
  });
  await openMainView(h);
  assert.equal(h.el('view-connect').hidden, false, 'phải hiện lại màn hình kết nối');
  assert.equal(h.el('view-main').hidden, false, 'hết phiên lưu không được ẩn ô tra từ');
  await lookup(h);
  assert.equal(h.el('quick-result').hidden, false);
  assert.match(h.el('connect-msg').textContent, /hết hạn/i);
});

test('TDD: kết quả phrase ẩn nút lưu (saveCard chỉ nhận word)', async () => {
  const h = loadPopup({
    router: baseRouter({
      LOOKUP: () => ({ ok: true, mode: 'phrase', original: 'hello world', translation: 'xin chào thế giới' }),
    }),
  });
  await openMainView(h);
  await lookup(h, 'hello world');
  assert.equal(h.el('btn-res-save').hidden, true, 'phrase không lưu được — phải ẩn nút lưu');
});

test('TDD: kết quả word vẫn hiện nút lưu', async () => {
  const h = loadPopup({ router: baseRouter() });
  await openMainView(h);
  await lookup(h);
  assert.equal(h.el('btn-res-save').hidden, false);
});
