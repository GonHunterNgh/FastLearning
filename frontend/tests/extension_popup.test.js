import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const popupPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'extension', 'src', 'popup.js');
const popupSource = readFileSync(popupPath, 'utf8');

const flush = () => new Promise((r) => setTimeout(r, 40));

function makeEl(id) {
  const classes = new Set();
  const attrs = new Map();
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
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
      toggle: (c, force) => {
        if (force === undefined) { if (classes.has(c)) classes.delete(c); else classes.add(c); }
        else if (force) classes.add(c); else classes.delete(c);
      },
    },
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => attrs.get(k) ?? null,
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
  let pickerHooks = null;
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
    globalThis: {},
    QuizFastUI: {
      DEFAULT_FOLDER_NAME: 'Sổ tay Extension',
      DEFAULT_SET_TITLE: 'Từ lưu nhanh',
      ICONS: { speaker: '<svg></svg>', speakerSm: '<svg></svg>', folder: '<svg></svg>', chevronDown: '<svg></svg>' },
      escapeHtml: (s) => String(s || ''),
      applyTheme: () => 'light',
      formatDestinationParts: (t) => ({ folderName: t?.folderName || 'Sổ tay Extension', setTitle: t?.setTitle || 'Từ lưu nhanh' }),
      mountDestinationPicker: (opts) => {
        pickerHooks = opts;
        return { update(next) { Object.assign(pickerHooks, next); }, focusSearch() {}, destroy() {} };
      },
    },
    document: {
      documentElement: makeEl('html'),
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
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(popupSource, sandbox);
  return {
    el, sent, audioInstances, speech,
    getPickerHooks: () => pickerHooks,
    ready: () => docHandlers.DOMContentLoaded(),
  };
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

test('TDD: popup SAVE payload mang setId từ Folder-First picker và nút chỉ hiện "Lưu"', async () => {
  const h = loadPopup({ router: baseRouter() });
  await openMainView(h);
  h.el('destination-pill').dispatch('click');
  await flush();
  await h.getPickerHooks().onSelect({ setId: 's2', setTitle: 'Bộ B', folderName: 'Ielts' });
  await flush();
  await lookup(h);
  assert.equal(h.el('btn-res-save').textContent, 'Lưu');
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

test('TDD: ngắt phát âm giữa nút từ và nút ví dụ trong popup phải khôi phục opacity nút cũ ngay lập tức', async () => {
  const h = loadPopup({
    router: baseRouter({
      LOOKUP: () => ({ ...WORD_RESULT, example: 'Hello world.' }),
      SYNTHESIZE_TTS: () => ({ ok: true, audioDataUrl: 'data:audio/mpeg;base64,AQID' }),
    }),
  });
  await openMainView(h);
  await lookup(h);

  const wordBtn = h.el('btn-res-audio');
  const exBtn = h.el('btn-res-example-audio');

  // 1. Click word audio -> word button turns active (.is-playing)
  wordBtn.dispatch('click');
  assert.equal(wordBtn.classList.contains('is-playing'), true);
  assert.equal(wordBtn.getAttribute('aria-pressed'), 'true');

  // 2. Interrupt with example audio before word audio finishes -> word button must reset immediately
  exBtn.dispatch('click');
  assert.equal(wordBtn.classList.contains('is-playing'), false, 'Nút nghe từ cũ phải tắt trạng thái is-playing khi bị ngắt');
  assert.equal(wordBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(exBtn.classList.contains('is-playing'), true);

  // 3. Finish example audio -> example button also resets cleanly
  await flush();
  const lastAudio = h.audioInstances[h.audioInstances.length - 1];
  if (lastAudio && lastAudio.onended) lastAudio.onended();
  assert.equal(exBtn.classList.contains('is-playing'), false);
  assert.equal(wordBtn.classList.contains('is-playing'), false);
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

test('TDD: canSaveRaw bật ô tự nhập nghĩa + nút Lưu thô và gửi customMeaning / allowRawPlaceholder', async () => {
  const h = loadPopup({
    router: baseRouter({
      LOOKUP: () => ({
        ok: false,
        errorCode: 'LOOKUP_UNAVAILABLE',
        canSaveRaw: true,
        mode: 'word',
        term: 'blorp',
        lemma: 'blorp',
        ipa: '/blɔrp/',
        example: 'A blorp appeared.',
        error: 'Chưa kết nối được nguồn tra từ.',
      }),
    }),
  });
  await openMainView(h);
  await lookup(h, 'blorp');

  assert.equal(h.el('quick-result').hidden, false);
  assert.equal(h.el('res-raw-box').hidden, false);
  assert.equal(h.el('btn-res-save').hidden, false);
  assert.equal(h.el('btn-res-save').disabled, false);

  h.el('res-raw-meaning').value = 'nghĩa tự nhập';
  h.el('res-raw-meaning').dispatch('input');
  h.el('btn-res-save').dispatch('click');
  await flush();

  const saveMsg = h.sent.find((m) => m.type === 'SAVE');
  assert.ok(saveMsg);
  assert.equal(saveMsg.payload.customMeaning, 'nghĩa tự nhập');
  assert.equal(saveMsg.payload.allowRawPlaceholder, true);
});

test('TDD: lỗi tra từ không hỗ trợ lưu thô sẽ ẩn kết quả cũ', async () => {
  let failNext = false;
  const h = loadPopup({
    router: baseRouter({
      LOOKUP: () => (failNext ? { ok: false, error: 'Mất mạng hoàn toàn' } : WORD_RESULT),
    }),
  });
  await openMainView(h);
  await lookup(h, 'hello');
  assert.equal(h.el('quick-result').hidden, false);

  failNext = true;
  await lookup(h, 'offline-phrase-too-long');
  assert.equal(h.el('quick-result').hidden, true);
  assert.match(h.el('quick-error-msg').textContent, /Mất mạng/);
});

test('Review fix: stale target in loadSets persists SET_TARGET reset to default', async () => {
  const h = loadPopup({
    router: baseRouter({
      TARGET_GET: () => ({ ok: true, setId: 'deleted-set-id', setTitle: 'Deleted', recentIds: [] }),
    }),
  });
  await openMainView(h);
  const resetMsg = h.sent.find((m) => m.type === 'SET_TARGET' && m.setId === '');
  assert.ok(resetMsg, 'popup phải persist SET_TARGET về mặc định khi phát hiện bộ đã bị xoá');
  assert.match(h.el('set-msg').textContent, /Đã chuyển về bộ mặc định/i);
});

test('Review fix: stale target does not claim reset success when SET_TARGET fails', async () => {
  const h = loadPopup({
    router: baseRouter({
      TARGET_GET: () => ({ ok: true, setId: 'deleted-set-id', setTitle: 'Deleted', recentIds: [] }),
      SET_TARGET: () => ({ ok: false }),
    }),
  });
  await openMainView(h);
  assert.doesNotMatch(h.el('set-msg').textContent, /Đã chuyển về bộ mặc định/i);
  assert.match(h.el('set-msg').textContent, /chưa chuyển được/i);
});

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const extensionDir = path.join(repoRoot, 'extension');
const extensionPublicDir = path.join(repoRoot, 'frontend', 'public', 'extension');

function listFiles(dir, prefix = '') {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === '.DS_Store' || entry.name === '__MACOSX') return [];
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    return entry.isDirectory() ? listFiles(path.join(dir, entry.name), rel) : [rel];
  });
}

test('TDD: extension/index.html khớp version với extension/manifest.json', () => {
  const manifest = JSON.parse(readFileSync(path.join(extensionDir, 'manifest.json'), 'utf8'));
  const indexHtml = readFileSync(path.join(extensionPublicDir, 'index.html'), 'utf8');
  assert.ok(indexHtml.includes(`quizfast-extension.zip?v=${manifest.version}`), `href trong index.html phải dùng ?v=${manifest.version}`);
  assert.ok(indexHtml.includes(`— v${manifest.version}`), `nhãn tải trong index.html phải hiển thị v${manifest.version}`);
});

test('TDD: quizfast-extension.zip khớp extension/ (manifest, background, content, popup) và sạch rác macOS', () => {
  const zipPath = path.join(extensionPublicDir, 'quizfast-extension.zip');
  const zipEntries = execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' })
    .split(/\r?\n/)
    .filter(Boolean);
  assert.equal(
    zipEntries.some((name) => name.includes('__MACOSX') || path.posix.basename(name) === '.DS_Store'),
    false,
    'zip không được chứa __MACOSX hoặc .DS_Store',
  );
  const expectedFiles = listFiles(extensionDir).sort();
  assert.deepEqual([...zipEntries].sort(), expectedFiles, 'danh sách file trong zip phải khớp đúng thư mục extension/');
  const sourceManifest = JSON.parse(readFileSync(path.join(extensionDir, 'manifest.json'), 'utf8'));
  const zipManifest = JSON.parse(execFileSync('unzip', ['-p', zipPath, 'manifest.json'], { encoding: 'utf8' }));
  assert.equal(zipManifest.version, sourceManifest.version, 'version manifest.json trong zip phải khớp extension/manifest.json');
  for (const rel of expectedFiles) {
    const zipped = execFileSync('unzip', ['-p', zipPath, rel]);
    const source = readFileSync(path.join(extensionDir, rel));
    assert.equal(Buffer.compare(zipped, source), 0, `${rel} trong zip phải khớp byte-for-byte với extension/${rel}`);
  }
});

test('TDD: extension/src/*.js không dựng URL Google Translate TTS (tw-ob / translate_tts)', () => {
  const srcDir = path.join(extensionDir, 'src');
  for (const file of readdirSync(srcDir).filter((f) => f.endsWith('.js'))) {
    const code = readFileSync(path.join(srcDir, file), 'utf8');
    assert.doesNotMatch(code, /tw-ob/i, `${file} không được chứa client=tw-ob`);
    assert.doesNotMatch(code, /https?:\/\/[^\s'"`]*translate_tts/i, `${file} không được dựng URL Google translate_tts`);
    const withoutCacheStripper = code.replace(
      "parsed.hostname === 'translate.google.com' && parsed.pathname === '/translate_tts'",
      '',
    );
    assert.doesNotMatch(
      withoutCacheStripper,
      /translate_tts|translate\.google\.com/i,
      `${file} không được tham chiếu Google Translate ngoài bộ lọc cache cũ`,
    );
  }
});
