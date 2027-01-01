import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const contentPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'extension', 'src', 'content.js');
const contentSource = readFileSync(contentPath, 'utf8');

const flush = () => new Promise((r) => setTimeout(r, 40));

function loadContent({ token = null, protocol = 'https:', router = () => ({ ok: true }), audioBehavior = () => 'resolve', AudioContext = undefined } = {}) {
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

  const messageListeners = [];
  const localStore = new Map();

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
      ...(AudioContext ? { AudioContext } : {}),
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
    atob: globalThis.atob,
    chrome: {
      runtime: {
        id: 'test-quizfast-ext-id',
        lastError: null,
        sendMessage: (msg, cb) => {
          sent.push(msg);
          const r = router(msg);
          if (cb) { if (r === 'pending') pending.push(cb); else cb(r); return undefined; }
          return Promise.resolve(r);
        },
        onMessage: {
          addListener: (fn) => { messageListeners.push(fn); },
        },
      },
      storage: {
        local: {
          get: (keys, cb) => {
            const list = typeof keys === 'string' ? [keys] : (Array.isArray(keys) ? keys : Object.keys(keys || {}));
            const out = {};
            for (const k of list) if (localStore.has(k)) out[k] = localStore.get(k);
            if (cb) cb(out);
            return Promise.resolve(out);
          },
          set: (obj, cb) => {
            for (const [k, v] of Object.entries(obj)) localStore.set(k, v);
            if (cb) cb();
            return Promise.resolve();
          },
        },
      },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(contentSource, sandbox);
  return {
    sent, audioInstances, speech, speakBtn, shadow, hostEl, localStore,
    respond: res => pending.shift()(res),
    fireWindow: type => (winHandlers[type] || []).forEach(fn => fn({})),
    fireDoc: (type, ev) => (docHandlers[type] || []).forEach((fn) => fn(ev)),
    fireMessage: (msg, sender = { id: 'test-quizfast-ext-id' }) => new Promise((resolve) => {
      let answered = false;
      for (const fn of messageListeners) {
        fn(msg, sender, (res) => { answered = true; resolve(res); });
      }
      if (!answered) resolve(undefined);
    }),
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

test('TDD: content.js xóa sạch cookie mirror cũ bằng max-age=0 trên HTTPS kèm cờ Secure', async () => {
  const h = loadContent({ token: 'jwt-abc', protocol: 'https:' });
  // Không bao giờ lưu token jwt-abc vào document.cookie nữa
  assert.doesNotMatch(h.getCookie(), /jwt-abc/, 'Token tuyệt đối không còn được mirror vào document.cookie');
  // Thay vào đó xóa cookie cũ bằng max-age=0 và có Secure trên HTTPS
  assert.match(h.getCookie(), /quizfast_token_v1=;\s*path=\/;\s*max-age=0;\s*SameSite=Lax;\s*Secure/);
});

test('HTTP pages cannot read or synchronize QuizFast credentials', async () => {
  const h = loadContent({ token: 'jwt-abc', protocol: 'http:' });
  assert.equal(h.getCookie(), '');
  assert.equal(await h.fireMessage({ type: 'GET_QUIZFAST_AUTH' }), null);
});

test('B60 & B12: GET_QUIZFAST_AUTH responds on production to own extension sender, rejects others', async () => {
  const h = loadContent({ token: 'jwt-verified', protocol: 'https:' });

  // 1. Đúng extension sender -> trả về auth
  const resValid = await h.fireMessage({ type: 'GET_QUIZFAST_AUTH' }, { id: 'test-quizfast-ext-id' });
  assert.ok(resValid, 'GET_QUIZFAST_AUTH phải phản hồi cho extension chính chủ');
  assert.equal(resValid.token, 'jwt-verified');
  assert.equal(resValid.origin, 'https://quizfast.nntz.tech');

  // 2. Sender lạ (id khác) -> từ chối (null)
  const resEvil = await h.fireMessage({ type: 'GET_QUIZFAST_AUTH' }, { id: 'evil-foreign-extension-id' });
  assert.equal(resEvil, null, 'GET_QUIZFAST_AUTH phải từ chối extension id lạ');
  assert.equal(await h.fireMessage({ type: 'GET_QUIZFAST_AUTH' }, {}), null);
});

test('B14: tier-1 and tier-2 audio failures record bounded diagnostics without telemetry', async () => {
  const h = loadContent({
    router: (msg) => (msg.type === 'LOOKUP' ? WORD_RESULT : (msg.type === 'SYNTHESIZE_TTS'
      ? { ok: true, audioDataUrl: 'data:audio/mpeg;base64,AQID' }
      : { ok: true })),
    audioBehavior: () => 'reject',
  });
  h.fireDoc('keydown', { key: 'Control' });
  h.fireDoc('keyup', { key: 'Control' });
  await flush();
  h.speakBtn.handlers.click[0]();
  await flush();

  const primary = h.audioInstances[0];
  primary.onerror();
  await flush();

  const fallbacks = h.audioInstances.filter((a) => a.url === 'data:audio/mpeg;base64,AQID');
  fallbacks.forEach((a) => a.onerror && a.onerror());
  await flush();

  const diag = h.localStore.get('qfAudioDiag');
  assert.ok(diag, 'Phải có bảng chẩn đoán âm thanh qfAudioDiag');
  assert.ok(diag.tier1Fails >= 1, 'tier1Fails phải được ghi nhận');
  assert.ok(diag.tier2Fails >= 1, 'tier2Fails phải được ghi nhận khi QuizFast TTS lỗi');
  // Đảm bảo không chứa telemetry nhạy cảm (không có words, URLs, tokens)
  assert.equal(diag.words, undefined);
  assert.equal(diag.urls, undefined);
  assert.equal(diag.tokens, undefined);
});

test('TDD: content playAudio fallback chỉ chạy MỘT lần khi onerror + play().catch cùng bắn', async () => {
  const h = loadContent({
    router: (msg) => (msg.type === 'LOOKUP' ? WORD_RESULT : (msg.type === 'SYNTHESIZE_TTS'
      ? { ok: true, audioDataUrl: 'data:audio/mpeg;base64,AQID' }
      : { ok: true })),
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
  const fallbacks = h.audioInstances.filter((a) => a.url === 'data:audio/mpeg;base64,AQID');
  assert.equal(fallbacks.length, 1, 'không được tạo 2 audio fallback đua nhau');
  fallbacks.forEach((a) => a.onerror && a.onerror());
  await flush();
  assert.equal(h.speech.count, 1, 'Web Speech API chỉ được gọi một lần');
});

test('TDD: content playAudio ưu tiên Web Audio API để vượt CSP media-src khi HTMLAudioElement bị chặn', async () => {
  const webAudioStarts = [];
  class FakeAudioContext {
    constructor() {
      this.state = 'suspended';
      this.destination = { kind: 'dest' };
    }
    async resume() { this.state = 'running'; }
    async decodeAudioData(buf) { return { byteLength: buf.byteLength }; }
    createBufferSource() {
      const node = {
        buffer: null,
        onended: null,
        connect() {},
        start(when) { webAudioStarts.push({ when, bytes: this.buffer?.byteLength }); },
        stop() {},
      };
      return node;
    }
  }
  const h = loadContent({
    router: (msg) => (msg.type === 'LOOKUP' ? WORD_RESULT : (msg.type === 'SYNTHESIZE_TTS'
      ? { ok: true, audioDataUrl: 'data:audio/mpeg;base64,AQIDBA==' }
      : { ok: true })),
    audioBehavior: () => 'reject',
    AudioContext: FakeAudioContext,
  });
  h.fireDoc('keydown', { key: 'Control' });
  h.fireDoc('keyup', { key: 'Control' });
  await flush();
  h.speakBtn.handlers.click[0]();
  await flush();
  assert.equal(webAudioStarts.length, 1, 'Phải giải mã và phát TTS qua Web Audio API');
  assert.equal(webAudioStarts[0].bytes, 4, 'Phải giải mã đúng 4 bytes base64');
  assert.equal(
    h.audioInstances.filter((a) => a.url.startsWith('data:')).length,
    0,
    'Không tạo HTMLAudioElement với data: URI khi Web Audio API đã phát thành công'
  );
  assert.equal(h.speech.count, 0, 'Không rơi xuống Web Speech khi Web Audio đã phát');
});

test('TDD: stale onplaying callback từ audio A không được hủy timeout 2.5s của audio B mới', async () => {
  let nextTimerId = 1;
  const timers = new Map();
  const fakeSetTimeout = (fn, ms) => {
    const id = nextTimerId++;
    timers.set(id, { fn, ms });
    return id;
  };
  const fakeClearTimeout = (id) => {
    timers.delete(id);
  };

  const sent = [];
  const audioInstances = [];
  const speech = { speaking: false, pending: false, count: 0, cancel() {}, resume() {}, getVoices: () => [], speak() { this.count += 1; } };
  const docHandlers = {};
  const winHandlers = {};
  const speakBtn = {
    attrs: { 'data-act': 'speak' },
    handlers: {},
    classList: { add() {}, remove() {} },
    getAttribute(k) { return this.attrs[k]; },
    addEventListener(type, fn) { (this.handlers[type] ||= []).push(fn); },
  };
  const shadow = {
    innerHTML: '',
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: (sel) => (sel === '[data-act]' ? [speakBtn] : []),
  };
  const hostEl = {
    style: {},
    attachShadow: () => shadow,
    getBoundingClientRect: () => ({ width: 320, height: 180 }),
  };

  class PendingAudio {
    constructor(url) {
      this.url = url;
      this.onplaying = null;
      this.onended = null;
      this.onerror = null;
      audioInstances.push(this);
    }
    pause() {}
    play() {
      // Pending forever until timeout or explicit event
      return new Promise(() => {});
    }
  }

  const sandbox = {
    console,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    URL,
    atob: globalThis.atob,
    location: { origin: 'https://example.com', protocol: 'https:', host: 'example.com', href: 'https://example.com/a' },
    document: {
      cookie: '',
      documentElement: { appendChild() {} },
      createElement: () => hostEl,
      addEventListener: (type, fn) => { (docHandlers[type] ||= []).push(fn); },
    },
    window: {
      speechSynthesis: speech,
      innerWidth: 1280,
      innerHeight: 800,
      scrollX: 0,
      scrollY: 0,
      requestAnimationFrame: (fn) => fn(),
      addEventListener(type, fn) { (winHandlers[type] ||= []).push(fn); },
      getSelection: () => ({
        isCollapsed: false,
        rangeCount: 1,
        toString: () => 'hello',
        getRangeAt: () => ({
          getBoundingClientRect: () => ({ left: 10, right: 60, top: 10, bottom: 30, width: 50, height: 20 }),
          startContainer: { textContent: 'hello world context sentence', parentElement: null },
        }),
      }),
    },
    speechSynthesis: speech,
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    Audio: PendingAudio,
    chrome: {
      runtime: {
        id: 'test-quizfast-ext-id',
        lastError: null,
        sendMessage: (msg, cb) => {
          sent.push(msg);
          if (cb) {
            if (msg.type === 'LOOKUP') cb(WORD_RESULT);
            else if (msg.type === 'SYNTHESIZE_TTS') cb({ ok: true, audioDataUrl: 'data:audio/mpeg;base64,AQID' });
            else cb({ ok: true });
          }
        },
        onMessage: { addListener() {} },
      },
      storage: {
        onChanged: { addListener() {} },
        local: { get: (_k, cb) => cb && cb({}), set: () => {} },
      },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(contentSource, sandbox);

  (docHandlers.keydown || []).forEach((fn) => fn({ key: 'Control' }));
  (docHandlers.keyup || []).forEach((fn) => fn({ key: 'Control' }));
  await Promise.resolve();

  // Play A
  speakBtn.handlers.click[0]();
  const audioA = audioInstances[0];
  const staleOnPlayingA = audioA.onplaying;
  assert.equal(typeof staleOnPlayingA, 'function');

  // Start B before A finishes (stopAudio clears A's handlers and bumps playbackSeq)
  speakBtn.handlers.click[0]();
  assert.equal(audioA.onplaying, null, 'stopAudio phải gỡ onplaying của audio cũ');

  // Even if browser had already queued staleOnPlayingA, invoking it must NOT cancel B's 2500ms timer
  staleOnPlayingA();
  const activeTimers = [...timers.values()].filter((t) => t.ms === 2500);
  assert.equal(activeTimers.length, 1, 'Timeout 2.5s của audio B phải vẫn còn sống sau stale callback của A');

  // Fire B's timeout -> must fallback to SYNTHESIZE_TTS
  activeTimers[0].fn();
  await new Promise((r) => globalThis.setTimeout(r, 10));
  assert.equal(
    sent.filter((m) => m.type === 'SYNTHESIZE_TTS').length,
    1,
    'Audio B pending phải fallback sang SYNTHESIZE_TTS khi hết 2.5s'
  );
});

test('TDD: content overlay dùng nút loa SVG, nút Lưu ngắn gọn và Destination Pill thay cho <select>', async () => {
  const h = loadContent({
    router: (msg) => {
      if (msg.type === 'LOOKUP') return WORD_RESULT;
      return { ok: true };
    },
  });
  h.fireDoc('keydown', { key: 'Control' });
  h.fireDoc('keyup', { key: 'Control' });
  await flush();
  assert.match(h.shadow.innerHTML, /<svg[^>]*class="qf-ico-speaker"/, 'Phải dùng SVG speaker icon');
  assert.doesNotMatch(h.shadow.innerHTML, /🔊/, 'Không dùng emoji loa thô');
  assert.match(h.shadow.innerHTML, /id="qf-destination-pill"/, 'Phải dùng Destination Pill chọn nơi lưu');
  assert.match(h.shadow.innerHTML, />Lưu<\/button>/, 'Nút lưu chỉ hiển thị ngắn gọn "Lưu"');
});

test('TDD: content.js speaks highlighted term (not lemma) and does not eagerly fetch SETS_LIST on lookup', async () => {
  const h = loadContent({
    router: (msg) => {
      if (msg.type === 'LOOKUP') {
        return {
          ok: true,
          mode: 'word',
          term: 'stopped',
          lemma: 'stop',
          ipa: '/stɒpt/',
          meaningVi: 'đã dừng lại',
          audioUrl: '',
        };
      }
      if (msg.type === 'SYNTHESIZE_TTS') {
        return { ok: true, audioDataUrl: 'data:audio/mpeg;base64,AQID' };
      }
      return { ok: true };
    },
  });
  h.fireDoc('keydown', { key: 'Control' });
  h.fireDoc('keyup', { key: 'Control' });
  await flush();
  assert.equal(
    h.sent.filter((m) => m.type === 'SETS_LIST').length,
    0,
    'Mở popup tra từ không được tự động gọi SETS_LIST mỗi lần bấm Ctrl',
  );
  h.speakBtn.handlers.click[0]();
  await flush();
  const ttsMsg = h.sent.find((m) => m.type === 'SYNTHESIZE_TTS');
  assert.ok(ttsMsg, 'phải gọi SYNTHESIZE_TTS khi bấm loa');
  assert.equal(ttsMsg.text, 'stopped', 'phải phát âm đúng từ đang tra (stopped), không phải lemma (stop)');
});
