/**
 * QuizFast Extension — background service worker (v1.5.0).
 * Mọi request API đều đi qua đây (tránh CORS ở content script; token chỉ giữ ở worker).
 *
 * Tính năng v1.5:
 * 1. Tự động phát hiện tài khoản QuizFast (AUTO_CONNECT) trong ô nhỏ popup, KHÔNG mở tab mới.
 * 2. Tự động bù tạo bộ từ mặc định "Từ vựng từ web" nếu tài khoản chưa có bộ từ nào.
 * 3. Nâng cấp âm thanh phát âm đa tầng (US mp3 -> Google Human TTS -> Web Speech API).
 * 4. Tra từ & quản lý bộ từ trực tiếp trong ô popup.
 */
import { lemmaCandidates } from './lemmatize.js';

const DEFAULT_SET_TITLE = 'Từ vựng từ web';
const DICT_API = 'https://api.dictionaryapi.dev/api/v2/entries/en/';
const MYMEMORY_API = 'https://api.mymemory.translated.net/get';
const FETCH_TIMEOUT_MS = 6000;
const CACHE_MAX = 500;
const DEFAULT_API_BASE = 'https://quizfast.nntz.tech';

async function getApiBase() {
  try {
    const st = await chrome.storage.local.get('qfApiBase');
    return st.qfApiBase || DEFAULT_API_BASE;
  } catch (_) {
    return DEFAULT_API_BASE;
  }
}

// Loại từ: nhãn tiếng Việt cho popup + tag lưu vào QuizFast.
const POS_MAP = {
  noun: { tag: 'n', label: 'Danh từ' },
  verb: { tag: 'v', label: 'Động từ' },
  adjective: { tag: 'adj', label: 'Tính từ' },
  adverb: { tag: 'adv', label: 'Trạng từ' },
  preposition: { tag: 'prep', label: 'Giới từ' },
  conjunction: { tag: 'other', label: 'Liên từ' },
  interjection: { tag: 'other', label: 'Thán từ' },
  pronoun: { tag: 'other', label: 'Đại từ' },
  determiner: { tag: 'other', label: 'Từ hạn định' },
  article: { tag: 'other', label: 'Mạo từ' },
  abbreviation: { tag: 'other', label: 'Viết tắt' },
};

async function fetchJson(url, timeoutMs = FETCH_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    let data = null;
    try { data = await res.json(); } catch (_) { /* giữ null */ }
    return { status: res.status, data };
  } finally {
    clearTimeout(t);
  }
}

// ---------- Cache (chrome.storage.local) ----------
async function cacheGet(key) {
  const obj = await chrome.storage.local.get('qfWordCache');
  const cache = obj.qfWordCache || {};
  return cache[key] || null;
}

async function cacheSet(key, value) {
  const obj = await chrome.storage.local.get('qfWordCache');
  const cache = obj.qfWordCache || {};
  cache[key] = value;
  const keys = Object.keys(cache);
  if (keys.length > CACHE_MAX) {
    for (const k of keys.slice(0, keys.length - CACHE_MAX + 100)) delete cache[k];
  }
  await chrome.storage.local.set({ qfWordCache: cache });
}

// ---------- MyMemory ----------
async function translateVi(text) {
  const url = `${MYMEMORY_API}?q=${encodeURIComponent(text)}&langpair=en|vi`;
  const { status, data } = await fetchJson(url);
  const translated = data && data.responseData && data.responseData.translatedText;
  if (status !== 200 || !translated || /MYMEMORY WARNING|QUOTA/i.test(translated)) {
    throw new Error('translate unavailable');
  }
  return translated.trim();
}

// ---------- Tra từ ----------
function parseEntry(entry) {
  const phonetics = Array.isArray(entry.phonetics) ? entry.phonetics : [];
  let ipa = entry.phonetic || '';
  if (!ipa) {
    const p = phonetics.find((x) => x && x.text);
    if (p) ipa = p.text;
  }
  let audioUrl = '';
  // Ưu tiên 1: file audio giọng Mỹ (-us.mp3)
  const usAudio = phonetics.find((x) => x && x.audio && x.audio.toLowerCase().includes('-us.mp3'));
  if (usAudio && usAudio.audio) {
    audioUrl = usAudio.audio;
  } else {
    // Ưu tiên 2: bất kỳ file audio nào có sẵn
    const pa = phonetics.find((x) => x && x.audio);
    if (pa && pa.audio) audioUrl = pa.audio;
  }
  if (audioUrl && audioUrl.startsWith('//')) {
    audioUrl = 'https:' + audioUrl;
  }

  const meanings = Array.isArray(entry.meanings) ? entry.meanings : [];
  const first = meanings[0] || {};
  const posInfo = POS_MAP[(first.partOfSpeech || '').toLowerCase()] || { tag: 'other', label: first.partOfSpeech || '' };

  let definitionEn = '';
  let example = '';
  const synonyms = [];
  for (const m of meanings) {
    for (const s of (m.synonyms || [])) if (!synonyms.includes(s)) synonyms.push(s);
    for (const d of (m.definitions || [])) {
      if (!definitionEn && d.definition) definitionEn = d.definition;
      if (!example && d.example) example = d.example;
      for (const s of (d.synonyms || [])) if (!synonyms.includes(s)) synonyms.push(s);
    }
  }
  return { ipa, audioUrl, posTag: posInfo.tag, posLabel: posInfo.label, definitionEn, example, synonyms: synonyms.slice(0, 6) };
}

async function lookupWord(rawText, contextSentence) {
  const cacheKey = 'w:' + rawText.toLowerCase();
  const cached = await cacheGet(cacheKey);
  if (cached) return { ...cached, fromCache: true };

  const candidates = lemmaCandidates(rawText);
  let found = null;
  let foundWord = '';
  for (const cand of candidates) {
    const { status, data } = await fetchJson(DICT_API + encodeURIComponent(cand));
    if (status === 200 && Array.isArray(data) && data[0]) {
      found = data[0];
      foundWord = cand;
      break;
    }
  }
  if (!found) {
    return { ok: false, error: 'Từ điển chưa có từ này. Thử bôi đen từ gốc xem sao.' };
  }

  const parsed = parseEntry(found);
  let meaningVi = '';
  try { meaningVi = await translateVi(foundWord); } catch (_) { /* hạ cấp: vẫn hiện thẻ từ điển */ }
  let exampleVi = '';
  const example = parsed.example || contextSentence || '';
  if (example) {
    try { exampleVi = await translateVi(example); } catch (_) { /* bỏ qua */ }
  }

  const googleTtsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&tl=en&client=tw-ob&q=${encodeURIComponent(foundWord)}`;

  const result = {
    ok: true,
    mode: 'word',
    term: rawText,
    lemma: foundWord,
    ipa: parsed.ipa,
    posTag: parsed.posTag,
    posLabel: parsed.posLabel,
    meaningVi,
    definitionEn: parsed.definitionEn,
    synonyms: parsed.synonyms,
    audioUrl: parsed.audioUrl || googleTtsUrl,
    audioFallbackUrl: googleTtsUrl,
    example,
    exampleVi,
  };
  await cacheSet(cacheKey, result);
  return result;
}

async function lookupPhrase(text) {
  const cacheKey = 'p:' + text.toLowerCase().slice(0, 200);
  const cached = await cacheGet(cacheKey);
  if (cached) return { ...cached, fromCache: true };
  try {
    const translation = await translateVi(text);
    const result = {
      ok: true,
      mode: 'phrase',
      original: text,
      translation,
      audioUrl: `https://translate.google.com/translate_tts?ie=UTF-8&tl=en&client=tw-ob&q=${encodeURIComponent(text.slice(0, 200))}`,
    };
    await cacheSet(cacheKey, result);
    return result;
  } catch (_) {
    return { ok: false, error: 'Chưa dịch được (mạng hoặc hết lượt dịch free hôm nay).' };
  }
}

// ---------- QuizFast account ----------
async function getToken() {
  const { qfToken } = await chrome.storage.local.get('qfToken');
  return qfToken || '';
}

async function saveCard(payload) {
  if (!payload || payload.mode !== 'word') {
    return { ok: false, error: 'Chỉ lưu được từng từ ở bản này.' };
  }
  const token = await getToken();
  if (!token) return { ok: false, needLogin: true, error: 'Chưa kết nối tài khoản QuizFast.' };
  const body = {
    term: payload.lemma || payload.term || '',
    pos: payload.posTag || 'other',
    ipa: payload.ipa || '',
    definition: payload.meaningVi || payload.definitionEn || '',
    example: payload.example || '',
    example_vi: payload.exampleVi || '',
  };
  if (payload.setId) {
    body.set_id = payload.setId;
  } else {
    const tgt = await chrome.storage.local.get(['qfTargetSetId']);
    if (tgt.qfTargetSetId) body.set_id = tgt.qfTargetSetId;
  }
  let res;
  const apiBase = await getApiBase();
  try {
    res = await fetch(apiBase + '/api/extension/cards', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    });
  } catch (_) {
    return { ok: false, error: 'Không kết nối được QuizFast khi lưu.' };
  }
  if (res.status === 401) {
    await chrome.storage.local.remove(['qfToken', 'qfUsername', ...CONTEXT_KEYS]);
    return { ok: false, needLogin: true, error: 'Kết nối đã hết hạn. Hãy kết nối lại.' };
  }
  if (res.status === 403) return { ok: false, error: 'Tài khoản chưa được duyệt.' };
  if (res.status === 429) return { ok: false, error: 'Bộ từ đã đầy (tối đa 5000 thẻ).' };
  if (res.status !== 200) return { ok: false, error: 'Lưu chưa được (mã ' + res.status + ').' };
  let data = null;
  try { data = await res.json(); } catch (_) { /* giữ null */ }
  return { ok: true, duplicate: !!(data && data.duplicate), setTitle: (data && data.setTitle) || DEFAULT_SET_TITLE };
}

// ---------- Ghép đôi bằng mã (v1.1) ----------
async function pairStart() {
  const apiBase = await getApiBase();
  let res;
  try {
    res = await fetch(apiBase + '/api/extension/pair/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
  } catch (_) {
    return { ok: false, error: 'Không kết nối được QuizFast. Kiểm tra mạng rồi thử lại.' };
  }
  let data = null;
  try { data = await res.json(); } catch (_) { /* giữ null */ }
  if (res.status === 200 && data && data.code && data.pair_secret) {
    await chrome.storage.local.set({
      qfPairCode: data.code,
      qfPairSecret: data.pair_secret,
      qfPairExpiresAt: Date.now() + (data.expires_in || 600) * 1000,
    });
    return { ok: true, code: data.code, expiresIn: data.expires_in || 600 };
  }
  if (res.status === 429) return { ok: false, error: 'Có quá nhiều mã đang chờ. Đợi vài phút rồi thử lại.' };
  return { ok: false, error: 'Chưa tạo được mã (mã ' + res.status + ').' };
}

async function pairPoll() {
  const apiBase = await getApiBase();
  const st = await chrome.storage.local.get(['qfPairCode', 'qfPairSecret', 'qfPairExpiresAt']);
  if (!st.qfPairCode || !st.qfPairSecret) return { ok: false, status: 'none' };
  if (st.qfPairExpiresAt && Date.now() > st.qfPairExpiresAt) {
    await chrome.storage.local.remove(['qfPairCode', 'qfPairSecret', 'qfPairExpiresAt']);
    return { ok: true, status: 'expired' };
  }
  let res;
  try {
    res = await fetch(apiBase + '/api/extension/pair/poll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: st.qfPairCode, pair_secret: st.qfPairSecret }),
    });
  } catch (_) {
    return { ok: true, status: 'pending' };
  }
  let data = null;
  try { data = await res.json(); } catch (_) { /* giữ null */ }
  if (res.status === 200 && data && data.status === 'ok' && data.access_token) {
    await chrome.storage.local.set({ qfToken: data.access_token, qfUsername: data.username || '' });
    await chrome.storage.local.remove(['qfPairCode', 'qfPairSecret', 'qfPairExpiresAt']);
    return { ok: true, status: 'ok', username: data.username || '' };
  }
  if (res.status === 200 && data && data.status === 'expired') {
    await chrome.storage.local.remove(['qfPairCode', 'qfPairSecret', 'qfPairExpiresAt']);
    return { ok: true, status: 'expired' };
  }
  return { ok: true, status: 'pending' };
}

// ---------- Tự động phát hiện & Kết nối (v1.5) ----------
const ACCOUNT_KEYS = ['qfToken', 'qfUsername', 'qfDetectedWebToken', 'qfDetectedWebUser'];
const CONTEXT_KEYS = ['qfTargetSetId', 'qfTargetSetTitle', 'qfApiBase', 'qfDetectedOrigin'];

async function handleAutoConnect() {
  const defaultBase = await getApiBase();
  const candidates = [];
  const seen = new Set();
  const addCandidate = (token, user, origin) => {
    if (!token || seen.has(token)) return;
    seen.add(token);
    candidates.push({ token, user: user || null, origin: origin || defaultBase });
  };

  // 1. Token LIVE từ các tab QuizFast đang mở (tươi nhất — ưu tiên trước token cache)
  if (chrome.tabs && chrome.tabs.query) {
    try {
      const tabs = await chrome.tabs.query({ url: ['*://quizfast.nntz.tech/*', '*://*.nntz.tech/*', '*://localhost/*', '*://127.0.0.1/*'] });
      for (const tab of tabs) {
        if (!tab.id) continue;
        if (chrome.scripting && chrome.scripting.executeScript) {
          try {
            const results = await chrome.scripting.executeScript({
              target: { tabId: tab.id },
              func: () => {
                try {
                  const t = localStorage.getItem('quizfast_token_v1');
                  const u = localStorage.getItem('quizfast_user_v1');
                  return { token: t, user: u ? JSON.parse(u) : null, origin: location.origin };
                } catch (_) { return null; }
              }
            });
            if (results && results[0] && results[0].result && results[0].result.token) {
              addCandidate(results[0].result.token, results[0].result.user, results[0].result.origin);
            }
          } catch (_) {}
        }
      }
    } catch (_) {}
  }

  // 2. Cookie mirror trên các origin QuizFast đã biết
  if (chrome.cookies) {
    const origins = [...new Set([defaultBase, ...candidates.map((c) => c.origin)])];
    for (const origin of origins) {
      try {
        const cookie = await chrome.cookies.get({ url: origin, name: 'quizfast_token_v1' });
        if (cookie && cookie.value) {
          addCandidate(decodeURIComponent(cookie.value), null, origin);
        }
      } catch (_) {}
    }
  }

  // 3. Token cache từ lần sync content.js trước đó (có thể đã cũ — thử cuối cùng)
  try {
    const st = await chrome.storage.local.get(['qfDetectedWebToken', 'qfDetectedWebUser', 'qfDetectedOrigin']);
    addCandidate(st.qfDetectedWebToken, st.qfDetectedWebUser, st.qfDetectedOrigin);
  } catch (_) {}

  if (!candidates.length) {
    return {
      ok: false,
      notLoggedIn: true,
      error: 'Không tìm thấy tài khoản QuizFast đang đăng nhập trên trình duyệt. Hãy đăng nhập QuizFast trên web trước rồi bấm Kết nối lại.'
    };
  }

  // 4. Đổi từng token lấy extension token qua quick-token; 401 thì thử nguồn tiếp theo
  for (const cand of candidates) {
    try {
      const res = await fetch(cand.origin + '/api/extension/pair/quick-token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + cand.token,
        },
      });
      if (res.status === 200) {
        const data = await res.json();
        if (data && data.access_token) {
          const username = data.username || (cand.user && (cand.user.full_name || cand.user.username)) || '';
          await chrome.storage.local.set({
            qfToken: data.access_token,
            qfUsername: username,
            qfApiBase: cand.origin,
          });
          return { ok: true, username };
        }
      }
    } catch (_) {}
  }

  const { token: webToken, user: webUser, origin: apiBase } = candidates[0];

  // Fallback 5: Gọi pairStart + claim + poll ngầm không mở tab
  try {
    const pStart = await pairStart();
    if (pStart && pStart.ok && pStart.code) {
      const claimRes = await fetch(apiBase + '/api/extension/pair/claim', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + webToken,
        },
        body: JSON.stringify({ code: pStart.code }),
      });
      if (claimRes.status === 200) {
        const pollRes = await pairPoll();
        if (pollRes && pollRes.ok && pollRes.status === 'ok') {
          await chrome.storage.local.set({ qfApiBase: apiBase });
          return { ok: true, username: pollRes.username || '' };
        }
      }
    }
  } catch (_) {}

  // Fallback 6: Nếu token web hợp lệ trực tiếp
  try {
    const testSets = await fetch(apiBase + '/api/extension/sets', {
      headers: { Authorization: 'Bearer ' + webToken },
    });
    if (testSets.status === 200) {
      const username = (webUser && (webUser.full_name || webUser.username)) || 'QuizFast User';
      await chrome.storage.local.set({
        qfToken: webToken,
        qfUsername: username,
        qfApiBase: apiBase,
      });
      return { ok: true, username };
    }
  } catch (_) {}

  return { ok: false, error: 'Chưa thể kết nối. Kiểm tra mạng hoặc đăng nhập lại trên web nhé.' };
}

// ---------- Trang đã tắt ----------
async function getDisabledHosts() {
  const { qfDisabledHosts } = await chrome.storage.local.get('qfDisabledHosts');
  return Array.isArray(qfDisabledHosts) ? qfDisabledHosts : [];
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      if (msg && msg.type === 'AUTO_CONNECT') {
        sendResponse(await handleAutoConnect());
        return;
      }
      if (msg && msg.type === 'SYNC_QUIZFAST_ACCOUNT') {
        if (msg.token) {
          await chrome.storage.local.set({
            qfDetectedWebToken: msg.token,
            qfDetectedWebUser: msg.user || null,
            qfDetectedOrigin: msg.origin || DEFAULT_API_BASE,
          });
        } else {
          await chrome.storage.local.remove(['qfDetectedWebToken', 'qfDetectedWebUser', 'qfDetectedOrigin']);
        }
        sendResponse({ ok: true });
        return;
      }
      if (msg && msg.type === 'LOOKUP') {
        const host = msg.href ? new URL(msg.href).host : '';
        const disabled = await getDisabledHosts();
        if (host && disabled.includes(host)) { sendResponse({ disabled: true }); return; }
        const text = (msg.text || '').trim();
        const wordCount = text ? text.split(/\s+/).length : 0;
        const isWord = (wordCount === 1 || (wordCount <= 3 && text.length <= 35));
        let res = null;
        if (isWord) {
          res = await lookupWord(text, msg.context || '');
          if (!res || !res.ok) {
            if (wordCount > 1) {
              res = await lookupPhrase(text);
            }
          }
        } else {
          res = await lookupPhrase(text);
        }
        sendResponse(res);
        return;
      }
      if (msg && msg.type === 'DISABLE_SITE') {
        const disabled = await getDisabledHosts();
        if (msg.host && !disabled.includes(msg.host)) {
          disabled.push(msg.host);
          await chrome.storage.local.set({ qfDisabledHosts: disabled });
        }
        sendResponse({ ok: true });
        return;
      }
      if (msg && msg.type === 'SAVE') {
        sendResponse(await saveCard(msg.payload));
        return;
      }
      if (msg && msg.type === 'PAIR_START') {
        sendResponse(await pairStart());
        return;
      }
      if (msg && msg.type === 'PAIR_POLL') {
        sendResponse(await pairPoll());
        return;
      }
      if (msg && msg.type === 'PAIR_STATE') {
        const st = await chrome.storage.local.get(['qfPairCode', 'qfPairExpiresAt']);
        sendResponse({ ok: true, code: st.qfPairCode || '', expiresAt: st.qfPairExpiresAt || 0 });
        return;
      }
      if (msg && msg.type === 'PAIR_CANCEL') {
        await chrome.storage.local.remove(['qfPairCode', 'qfPairSecret', 'qfPairExpiresAt']);
        sendResponse({ ok: true });
        return;
      }
      if (msg && msg.type === 'SETS_LIST') {
        sendResponse(await apiAuthed('/api/extension/sets'));
        return;
      }
      if (msg && msg.type === 'SET_CREATE') {
        sendResponse(await apiAuthed('/api/extension/sets', { method: 'POST', body: JSON.stringify({ title: msg.title || '', folder_id: msg.folderId || null }) }));
        return;
      }
      if (msg && msg.type === 'SET_TARGET') {
        await chrome.storage.local.set({ qfTargetSetId: msg.setId || '', qfTargetSetTitle: msg.setTitle || '' });
        sendResponse({ ok: true });
        return;
      }
      if (msg && msg.type === 'TARGET_GET') {
        const st = await chrome.storage.local.get(['qfTargetSetId', 'qfTargetSetTitle']);
        sendResponse({ ok: true, setId: st.qfTargetSetId || '', setTitle: st.qfTargetSetTitle || '' });
        return;
      }
      if (msg && msg.type === 'LOGOUT') {
        await chrome.storage.local.remove([...ACCOUNT_KEYS, ...CONTEXT_KEYS]);
        sendResponse({ ok: true });
        return;
      }
      if (msg && msg.type === 'AUTH_STATE') {
        const st = await chrome.storage.local.get(['qfToken', 'qfUsername']);
        sendResponse({ ok: true, loggedIn: !!st.qfToken, username: st.qfUsername || '' });
        return;
      }
      if (msg && msg.type === 'ENABLE_SITE') {
        const disabled = await getDisabledHosts();
        await chrome.storage.local.set({ qfDisabledHosts: disabled.filter((h) => h !== msg.host) });
        sendResponse({ ok: true });
        return;
      }
      if (msg && msg.type === 'GET_DISABLED_HOSTS') {
        sendResponse({ ok: true, hosts: await getDisabledHosts() });
        return;
      }
      sendResponse({ ok: false, error: 'unknown message' });
    } catch (err) {
      sendResponse({ ok: false, error: String((err && err.message) || err) });
    }
  })();
  return true;
});

// ---------- Bộ từ đích + menu chuột phải ----------
async function apiAuthed(path, opts) {
  const token = await getToken();
  if (!token) return { ok: false, needLogin: true, error: 'Chưa kết nối tài khoản QuizFast.' };
  const apiBase = await getApiBase();
  let res;
  try {
    res = await fetch(apiBase + path, Object.assign({ headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token } }, opts || {}));
  } catch (_) {
    return { ok: false, error: 'Không kết nối được QuizFast.' };
  }
  if (res.status === 401) {
    await chrome.storage.local.remove(['qfToken', 'qfUsername', ...CONTEXT_KEYS]);
    return { ok: false, needLogin: true, error: 'Kết nối đã hết hạn. Hãy kết nối lại nhé.' };
  }
  let data = null;
  try { data = await res.json(); } catch (_) { /* giữ null */ }
  if (res.status !== 200) return { ok: false, error: (data && data.detail) || ('Lỗi ' + res.status) };
  return data || { ok: true };
}

function notify(message) {
  try {
    chrome.notifications.create({ type: 'basic', iconUrl: 'icons/icon-128.png', title: 'QuizFast', message: String(message || '') });
  } catch (_) { /* bỏ qua */ }
}

function ensureContextMenu() {
  try {
    chrome.contextMenus.removeAll(() => {
      try {
        chrome.contextMenus.create({ id: 'qf-save-selection', title: 'Tra & lưu vào QuizFast: "%s"', contexts: ['selection'] });
      } catch (_) { /* đã tồn tại */ }
    });
  } catch (_) { /* bỏ qua */ }
}
if (chrome.runtime.onInstalled) chrome.runtime.onInstalled.addListener(ensureContextMenu);
if (chrome.runtime.onStartup) chrome.runtime.onStartup.addListener(ensureContextMenu);
ensureContextMenu();

if (chrome.contextMenus && chrome.contextMenus.onClicked) {
  chrome.contextMenus.onClicked.addListener(async (info) => {
    if (!info || info.menuItemId !== 'qf-save-selection') return;
    const text = (info.selectionText || '').trim();
    if (!text) return;
    const token = await getToken();
    if (!token) {
      notify('Cần kết nối tài khoản trước — bấm icon QuizFast rồi bấm "Kết nối QuizFast".');
      return;
    }
    const res = await lookupWord(text).catch(() => null);
    if (!res || !res.ok) {
      notify('Chưa tra được "' + text.slice(0, 40) + '".');
      return;
    }
    if (res.mode !== 'word') {
      notify('"' + (res.term || text) + '" — ' + (res.translation || res.meaningVi || res.definitionEn || 'chưa có nghĩa.'));
      return;
    }
    const sv = await saveCard(res);
    if (sv.ok) {
      notify(sv.duplicate
        ? 'Đã có "' + res.term + '" trong bộ ' + (sv.setTitle || '') + ' rồi.'
        : '\u2713 Đã lưu "' + res.term + '" vào bộ ' + (sv.setTitle || '') + '.');
    } else {
      notify(sv.error || 'Lưu chưa được.');
    }
  });
}
