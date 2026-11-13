/**
 * QuizFast Extension — background service worker.
 * Mọi request API đều đi qua đây (tránh CORS ở content script; token chỉ giữ ở worker).
 *
 * Bước 2: tra từ bằng dictionaryapi.dev (IPA/POS/định nghĩa/đồng nghĩa/MP3) + lemmatizer-lite + cache.
 * Bước 3: nghĩa Việt + dịch câu bằng MyMemory (free), lỗi/hết quota thì hạ cấp êm.
 * Bước 4: SAVE POST /api/extension/cards bằng JWT (token giữ ở chrome.storage.local);
 * Kết nối tài khoản bằng MÃ KẾT NỐI (pairing code) — không đăng nhập, không mật khẩu.
 */
import { lemmaCandidates } from './lemmatize.js';

const DEFAULT_SET_TITLE = 'Từ vựng từ web';
const DICT_API = 'https://api.dictionaryapi.dev/api/v2/entries/en/';
const MYMEMORY_API = 'https://api.mymemory.translated.net/get';
const FETCH_TIMEOUT_MS = 6000;
const CACHE_MAX = 500;
const API_BASE = 'https://quizfast.nntz.tech';

// Loại từ: nhãn tiếng Việt cho popup + tag lưu vào QuizFast.
// Tag chỉ dùng các giá trị đã kiểm chứng trong CreateSetModal (n/v/adj/adv/prep),
// phần còn lại -> 'other' cho an toàn.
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
  if (usAudio) {
    audioUrl = usAudio.audio;
  } else {
    // Ưu tiên 2: bất kỳ file audio nào có sẵn
    const pa = phonetics.find((x) => x && x.audio);
    if (pa) audioUrl = pa.audio;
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
    audioUrl: parsed.audioUrl,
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
    const result = { ok: true, mode: 'phrase', original: text, translation };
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
  try {
    res = await fetch(API_BASE + '/api/extension/cards', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    });
  } catch (_) {
    return { ok: false, error: 'Không kết nối được QuizFast khi lưu.' };
  }
  if (res.status === 401) {
    await chrome.storage.local.remove(['qfToken', 'qfUsername']);
    return { ok: false, needLogin: true, error: 'Kết nối đã hết hạn. Mở Tuỳ chọn extension để kết nối lại.' };
  }
  if (res.status === 403) return { ok: false, error: 'Tài khoản chưa được duyệt.' };
  if (res.status === 429) return { ok: false, error: 'Bộ từ đã đầy (tối đa 5000 thẻ).' };
  if (res.status !== 200) return { ok: false, error: 'Lưu chưa được (mã ' + res.status + ').' };
  let data = null;
  try { data = await res.json(); } catch (_) { /* giữ null */ }
  return { ok: true, duplicate: !!(data && data.duplicate), setTitle: (data && data.setTitle) || DEFAULT_SET_TITLE };
}


// ---------- Ghep doi bang ma (v1.1) ----------
async function pairStart() {
  let res;
  try {
    res = await fetch(API_BASE + '/api/extension/pair/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
  } catch (_) {
    return { ok: false, error: 'Không kết nối được QuizFast. Kiểm tra mạng rồi thử lại.' };
  }
  let data = null;
  try { data = await res.json(); } catch (_) { /* giu null */ }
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
  const st = await chrome.storage.local.get(['qfPairCode', 'qfPairSecret', 'qfPairExpiresAt']);
  if (!st.qfPairCode || !st.qfPairSecret) return { ok: false, status: 'none' };
  if (st.qfPairExpiresAt && Date.now() > st.qfPairExpiresAt) {
    await chrome.storage.local.remove(['qfPairCode', 'qfPairSecret', 'qfPairExpiresAt']);
    return { ok: true, status: 'expired' };
  }
  let res;
  try {
    res = await fetch(API_BASE + '/api/extension/pair/poll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: st.qfPairCode, pair_secret: st.qfPairSecret }),
    });
  } catch (_) {
    return { ok: true, status: 'pending' }; // loi mang tam thoi: cu cho tiep
  }
  let data = null;
  try { data = await res.json(); } catch (_) { /* giu null */ }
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

// ---------- Trang đã tắt ----------
async function getDisabledHosts() {
  const { qfDisabledHosts } = await chrome.storage.local.get('qfDisabledHosts');
  return Array.isArray(qfDisabledHosts) ? qfDisabledHosts : [];
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      if (msg && msg.type === 'LOOKUP') {
        const host = msg.href ? new URL(msg.href).host : '';
        const disabled = await getDisabledHosts();
        if (host && disabled.includes(host)) { sendResponse({ disabled: true }); return; }
        const text = (msg.text || '').trim();
        // Nhận diện từ đơn hoặc cụm từ ngắn 2-3 từ (ví dụ phrasal verb: 'give up', 'look forward to')
        const wordCount = text ? text.split(/\s+/).length : 0;
        const isWord = (wordCount === 1 || (wordCount <= 3 && text.length <= 35));
        let res = null;
        if (isWord) {
          res = await lookupWord(text, msg.context || '');
          // Nếu lookupWord không tìm thấy nhưng là cụm nhiều từ, fallback sang dịch cụm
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
        await chrome.storage.local.remove(['qfToken', 'qfUsername']);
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
  return true; // giữ kênh async
});

// ---------- Bo tu dich + menu chuot phai (v1.3.0) ----------
async function apiAuthed(path, opts) {
  const token = await getToken();
  if (!token) return { ok: false, needLogin: true, error: 'Chưa kết nối tài khoản QuizFast.' };
  let res;
  try {
    res = await fetch(API_BASE + path, Object.assign({ headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token } }, opts || {}));
  } catch (_) {
    return { ok: false, error: 'Không kết nối được QuizFast.' };
  }
  if (res.status === 401) {
    await chrome.storage.local.remove(['qfToken', 'qfUsername']);
    return { ok: false, needLogin: true, error: 'Kết nối đã hết hạn. Kết nối lại nhé.' };
  }
  let data = null;
  try { data = await res.json(); } catch (_) { /* giu null */ }
  if (res.status !== 200) return { ok: false, error: (data && data.detail) || ('Lỗi ' + res.status) };
  return data || { ok: true };
}

function notify(message) {
  try {
    chrome.notifications.create({ type: 'basic', iconUrl: 'icons/icon-128.png', title: 'QuizFast', message: String(message || '') });
  } catch (_) { /* bo qua */ }
}

function ensureContextMenu() {
  try {
    chrome.contextMenus.removeAll(() => {
      try {
        chrome.contextMenus.create({ id: 'qf-save-selection', title: 'Tra & lưu vào QuizFast: "%s"', contexts: ['selection'] });
      } catch (_) { /* da ton tai */ }
    });
  } catch (_) { /* bo qua */ }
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
