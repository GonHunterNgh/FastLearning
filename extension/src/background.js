/**
 * QuizFast Extension — background service worker (v1.6.2).
 * Mọi request API đều đi qua đây (tránh CORS ở content script; token chỉ giữ ở worker).
 *
 * Tính năng v1.6:
 * 1. Tự động phát hiện tài khoản QuizFast (AUTO_CONNECT) trong ô nhỏ popup, KHÔNG mở tab mới.
 * 2. Tự động bù tạo bộ từ mặc định "Từ vựng từ web" nếu tài khoản chưa có bộ từ nào.
 * 3. Nâng cấp âm thanh phát âm đa tầng (dictionary MP3 -> QuizFast TTS -> Web Speech API).
 * 4. Tra từ & quản lý bộ từ trực tiếp trong ô popup.
 */
import { lemmaCandidates, synthesizeInflectionIpa } from './linguistics.js';

const DICT_API = 'https://api.dictionaryapi.dev/api/v2/entries/en/';
const MYMEMORY_API = 'https://api.mymemory.translated.net/get';
const GTX_API = 'https://translate.googleapis.com/translate_a/single';
const FETCH_TIMEOUT_MS = 6000;
const TTS_TIMEOUT_MS = 12000;
const TTS_MEM_CACHE_MAX = 50;
const ttsMemCache = new Map();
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
  const value = cache[key];
  return value && (!value.expiresAt || value.expiresAt > Date.now()) ? value : null;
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

// ---------- Translation (Google GTX primary + MyMemory fallback) ----------
function escapeRegex(s) {
  return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function translateGtx(text, timeoutMs = FETCH_TIMEOUT_MS) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const url = `${GTX_API}?client=gtx&sl=en&tl=vi&dt=t&q=${encodeURIComponent(clean.slice(0, 500))}`;
  const { status, data } = await fetchJson(url, timeoutMs);
  if (status !== 200 || !Array.isArray(data) || !Array.isArray(data[0])) {
    return '';
  }
  return data[0].map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : '')).join('').trim();
}

async function translateContextGtx(term, context, timeoutMs = FETCH_TIMEOUT_MS) {
  const cleanTerm = String(term || '').trim();
  const cleanCtx = String(context || '').replace(/\s+/g, ' ').trim();
  if (!cleanTerm || !cleanCtx) return { meaningVi: '', exampleVi: '' };
  const isRealMeaning = (v) => Boolean(v && v.toLowerCase() !== cleanTerm.toLowerCase());
  const re = new RegExp(`\\b(${escapeRegex(cleanTerm)})\\b`, 'i');
  // Avoid bracket collision when context already contains '[' or ']' (e.g. Wikipedia [1], [Note])
  // or when target term does not appear verbatim in context.
  if (/[\[\]]/.test(cleanCtx) || !re.test(cleanCtx)) {
    const [wordVi, exVi] = await Promise.all([
      translateGtx(cleanTerm, timeoutMs).catch(() => ''),
      translateGtx(cleanCtx, timeoutMs).catch(() => ''),
    ]);
    return { meaningVi: isRealMeaning(wordVi) ? wordVi : '', exampleVi: exVi };
  }
  const marked = cleanCtx.replace(re, '[$1]');
  const out = await translateGtx(marked, timeoutMs).catch(() => '');
  if (!out) return { meaningVi: '', exampleVi: '' };
  const m = out.match(/\[([^\]]+)\]/);
  const exampleVi = out.replace(/\[([^\]]+)\]/g, '$1').trim();
  const extracted = m ? m[1].trim() : '';
  if (isRealMeaning(extracted)) {
    return { meaningVi: extracted, exampleVi };
  }
  const fallbackVi = await translateGtx(cleanTerm, Math.min(3000, timeoutMs)).catch(() => '');
  return { meaningVi: isRealMeaning(fallbackVi) ? fallbackVi : '', exampleVi };
}

async function translateMyMemory(text, timeoutMs = FETCH_TIMEOUT_MS) {
  const url = `${MYMEMORY_API}?q=${encodeURIComponent(text)}&langpair=en|vi`;
  const { status, data } = await fetchJson(url, timeoutMs);
  const translated = data && data.responseData && data.responseData.translatedText;
  if (status !== 200 || (data.responseStatus && Number(data.responseStatus) !== 200) || typeof translated !== 'string' || !translated.trim() || /MYMEMORY WARNING|QUOTA/i.test(translated)) {
    throw new Error('Dịch tạm thời không khả dụng. Thử lại sau ít phút.');
  }
  return translated.trim();
}

async function translateVi(text, timeoutMs = FETCH_TIMEOUT_MS) {
  try {
    const gtx = await translateGtx(text, Math.min(4000, timeoutMs));
    if (gtx) return gtx;
  } catch (_) {}
  return translateMyMemory(text, timeoutMs);
}

// ---------- Tra từ ----------
function shortContextHash(context) {
  const norm = String(context || '').trim().toLowerCase().replace(/\s+/g, ' ');
  let hash = 2166136261;
  for (let i = 0; i < norm.length; i++) {
    hash ^= norm.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

const CLIENT_STOPWORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her', 'was',
  'one', 'our', 'out', 'has', 'his', 'how', 'its', 'may', 'new', 'now', 'old', 'see',
  'way', 'who', 'did', 'get', 'let', 'put', 'say', 'she', 'too', 'use', 'that', 'this',
  'with', 'have', 'from', 'they', 'will', 'would', 'there', 'their', 'what', 'about',
  'which', 'when', 'make', 'like', 'time', 'just', 'know', 'take', 'into', 'your',
  'some', 'could', 'them', 'than', 'then', 'look', 'only', 'come', 'over', 'also',
  'been', 'were', 'very', 'much', 'more', 'most', 'such', 'here', 'where', 'why',
]);

function inferClientPos(term, context) {
  const t = String(term || '').trim().toLowerCase();
  const ctx = String(context || '').trim().toLowerCase();
  if (!t || !ctx) return '';
  if (t.endsWith('ly') && t.length > 4 && !['family', 'friendly', 'likely', 'early', 'only', 'lonely', 'lovely', 'daily'].includes(t)) {
    return 'adverb';
  }
  const tokens = ctx.match(/[a-z]+(?:'[a-z]+)?/g) || [];
  const idx = tokens.indexOf(t);
  if (idx !== -1) {
    const prev1 = idx > 0 ? tokens[idx - 1] : '';
    const next1 = idx + 1 < tokens.length ? tokens[idx + 1] : '';
    if (prev1 === 'to' && t.endsWith('s') && !/(ss|us|is|ous)$/.test(t) && t.length > 3) {
      return 'noun';
    }
    if (['to', 'will', 'would', 'can', 'could', 'should', 'must', 'may', 'might', 'do', 'does', 'did', "don't", "doesn't", "didn't", 'please', "let's", 'i', 'you', 'we', 'they'].includes(prev1)) {
      return 'verb';
    }
    if (['very', 'quite', 'too', 'so', 'more', 'most', 'extremely', 'really'].includes(prev1)) {
      return 'adjective';
    }
    if (['a', 'an', 'the', 'this', 'that', 'these', 'those', 'my', 'your', 'his', 'her', 'its', 'our', 'their', 'some', 'any', 'every', 'each', 'no', 'of', 'in', 'on', 'at', 'for', 'with', 'from', 'by', 'about', 'into'].includes(prev1)) {
      const nonNoun = ['is', 'are', 'was', 'were', 'will', 'would', 'can', 'could', 'in', 'on', 'at', 'of', 'for', 'with', 'to', 'from', 'and', 'or', 'but', 'that', 'which'];
      if (next1 && !nonNoun.includes(next1) && !next1.endsWith('ly') && !next1.endsWith('ed')) return 'adjective';
      return 'noun';
    }
  }
  if (/(ous|ful|less|able|ible|ive|al|ic)$/.test(t) && t.length > 4) return 'adjective';
  return '';
}

function parseEntry(entry, contextSentence = '', rawText = '') {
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
  const cleanCtx = String(contextSentence || '').trim();
  let chosenMeaning = meanings[0] || {};
  let definitionEn = '';
  let example = '';

  if (cleanCtx && meanings.length > 0) {
    const targetPos = inferClientPos(rawText, cleanCtx);
    const termLower = String(rawText || '').trim().toLowerCase();
    const ctxWords = new Set(
      (cleanCtx.toLowerCase().match(/[a-z]{3,}/g) || []).filter((w) => w !== termLower && !CLIENT_STOPWORDS.has(w))
    );
    let bestScore = -1;
    for (const m of meanings) {
      const mPos = (m.partOfSpeech || '').toLowerCase();
      const defs = Array.isArray(m.definitions) && m.definitions.length ? m.definitions : [{}];
      for (const d of defs) {
        let score = targetPos && mPos === targetPos ? 10 : 0;
        const blobWords = new Set(
          `${d.definition || ''} ${d.example || ''} ${(d.synonyms || []).join(' ')} ${(m.synonyms || []).join(' ')}`
            .toLowerCase()
            .match(/[a-z]{3,}/g) || []
        );
        for (const w of ctxWords) {
          if (blobWords.has(w)) score += 3;
        }
        const weighted = score * 2 + (d.example ? 1 : 0);
        if (weighted > bestScore) {
          bestScore = weighted;
          chosenMeaning = m;
          definitionEn = d.definition || '';
          example = d.example || '';
        }
      }
    }
  }

  const posInfo = POS_MAP[(chosenMeaning.partOfSpeech || '').toLowerCase()] || { tag: 'other', label: chosenMeaning.partOfSpeech || '' };

  const synonyms = [];
  for (const m of [chosenMeaning, ...meanings]) {
    if (!m) continue;
    for (const s of (m.synonyms || [])) if (!synonyms.includes(s)) synonyms.push(s);
    for (const d of (m.definitions || [])) {
      if (!definitionEn && d.definition) definitionEn = d.definition;
      if (!example && d.example) example = d.example;
      for (const s of (d.synonyms || [])) if (!synonyms.includes(s)) synonyms.push(s);
    }
  }
  return { ipa, audioUrl, posTag: posInfo.tag, posLabel: posInfo.label, definitionEn, example, synonyms: synonyms.slice(0, 6) };
}

function cleanCachedAudioResult(result) {
  if (!result || typeof result !== 'object') return result;
  const clean = { ...result };
  const isGoogleTts = (url) => {
    try {
      const parsed = new URL(url);
      return parsed.hostname === 'translate.google.com' && parsed.pathname === '/translate_tts';
    } catch (_) { return false; }
  };
  if (isGoogleTts(clean.audioUrl)) clean.audioUrl = '';
  if (isGoogleTts(clean.audioFallbackUrl)) clean.audioFallbackUrl = '';
  return clean;
}

async function fetchBackendContextLookup(rawText, cleanContext, timeoutMs = 4500) {
  const apiBase = await getApiBase();
  const token = await getToken();
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(apiBase + '/api/extension/lookup-context', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify({ term: rawText, context: cleanContext }),
      signal: ctrl.signal,
    });
    if (res.status !== 200) return null;
    const data = await res.json();
    if (data && data.ok === false && data.errorCode === 'LOOKUP_UNAVAILABLE') {
      return {
        ok: false,
        errorCode: 'LOOKUP_UNAVAILABLE',
        mode: 'word',
        term: rawText,
        lemma: data.lemma || rawText,
        ipa: data.ipa || '',
        posTag: data.posTag || 'other',
        posLabel: data.posLabel || '',
        example: data.example || cleanContext || '',
      };
    }
    if (!data || data.ok !== true || data.mode !== 'word') return null;
    return cleanCachedAudioResult({
      ...data,
      term: rawText,
      audioFallbackUrl: data.audioFallbackUrl || '',
      synonyms: Array.isArray(data.synonyms) ? data.synonyms : [],
      example: data.example || cleanContext || '',
      exampleVi: data.exampleVi || '',
    });
  } catch (_) {
    return null;
  } finally {
    clearTimeout(t);
  }
}

const QF_POS_VI_LABELS = {
  n: 'Danh từ',
  v: 'Động từ',
  adj: 'Tính từ',
  adv: 'Trạng từ',
  prep: 'Giới từ',
  conj: 'Liên từ',
  pron: 'Đại từ',
  det: 'Hạn định từ',
  interj: 'Thán từ',
  phrase: 'Cụm từ',
};

function mapQuizFastDictEntry(rawText, contextSentence, data) {
  if (!data || !data.found || !Array.isArray(data.entries) || !data.entries.length) {
    return null;
  }
  const primary = data.entries[0];
  const shortVi = primary.short_meaning_vi || '';
  const detailVi = primary.meaning_vi || '';
  const meaningVi = shortVi || detailVi;
  const definitionEn = primary.meaning_en || '';
  if (!meaningVi && !definitionEn) {
    return null;
  }
  const lemma = primary.word || rawText;
  const posTag = primary.pos || 'other';
  const inflectedIpa =
    rawText.toLowerCase() !== String(lemma).toLowerCase()
      ? synthesizeInflectionIpa(lemma, rawText, primary.ipa)
      : null;
  return {
    ok: true,
    mode: 'word',
    term: rawText,
    word: lemma,
    lemma,
    lemmaId: primary.lemma_id || null,
    ipa: inflectedIpa || primary.ipa || primary.ipa_us || '',
    ipaUs: primary.ipa_us || primary.ipa || '',
    pos: posTag,
    posTag,
    posLabel: QF_POS_VI_LABELS[posTag] || '',
    cefr: primary.cefr || '',
    meaningVi,
    shortMeaningVi: shortVi,
    meaningViDetail: detailVi,
    definitionEn,
    example: primary.example_en || contextSentence || '',
    exampleVi: primary.example_vi || '',
    collocations: Array.isArray(primary.collocations) ? primary.collocations : [],
    synonyms: Array.isArray(primary.synonyms) ? primary.synonyms : [],
    antonyms: Array.isArray(primary.antonyms) ? primary.antonyms : [],
    confusables: Array.isArray(primary.confusables) ? primary.confusables : [],
    sourceKind: primary.source_kind || data.source_kind || 'base',
    degraded: Boolean(data.degraded),
    source: 'quizfast_dict',
  };
}

async function fetchQuizFastDictLookup(rawText, contextSentence, timeoutMs = 2200) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const apiBase = await getApiBase();
    const params = new URLSearchParams({ term: rawText });
    if (contextSentence) params.set('context', contextSentence.slice(0, 400));
    const res = await fetch(`${apiBase}/api/dict/lookup?${params.toString()}`, {
      method: 'GET',
      signal: ctrl.signal,
    });
    if (res.status !== 200) return null;
    const data = await res.json();
    return mapQuizFastDictEntry(rawText, contextSentence, data);
  } catch (_) {
    return null;
  } finally {
    clearTimeout(t);
  }
}

async function lookupWord(rawText, contextSentence) {
  const cleanContext = String(contextSentence || '').trim();
  const hasContext = Boolean(cleanContext);
  const cacheKey = hasContext
    ? 'w:' + rawText.toLowerCase() + ':ctx:' + shortContextHash(cleanContext)
    : 'w:' + rawText.toLowerCase();
  const cached = await cacheGet(cacheKey);
  if (cached) return { ...cleanCachedAudioResult(cached), fromCache: true };

  // Tier 1: Unified QuizFast Dictionary API (WordBank Level 2 + live fallback, zero-AI runtime)
  const qfDict = await fetchQuizFastDictLookup(rawText, cleanContext, 3000);
  if (qfDict && (qfDict.meaningVi || (!qfDict.degraded && qfDict.definitionEn))) {
    qfDict.expiresAt = Date.now() + (qfDict.degraded || !qfDict.meaningVi ? 300000 : 24 * 60 * 60 * 1000);
    await cacheSet(cacheKey, qfDict);
    return qfDict;
  }

  let fallbackIpa = (qfDict && qfDict.ipa) || '';
  let fallbackPosTag = (qfDict && qfDict.posTag && qfDict.posTag !== 'other') ? qfDict.posTag : '';
  let fallbackPosLabel = (qfDict && qfDict.posLabel) || '';
  let fallbackExample = (qfDict && qfDict.example) || '';
  const fallbackDefEn = (qfDict && qfDict.definitionEn) || '';

  const deadline = Date.now() + 8000;
  const remaining = () => Math.max(1, deadline - Date.now());
  const candidates = lemmaCandidates(rawText);

  const dictTask = (async () => {
    let found = null;
    let foundWord = rawText;
    let lastStatus = 0;
    for (const cand of candidates) {
      if (remaining() <= 3000) break;
      try {
        const { status, data } = await fetchJson(DICT_API + encodeURIComponent(cand), Math.min(4000, remaining() - 2500));
        lastStatus = status;
        if (status === 200 && Array.isArray(data) && data[0]) {
          found = data[0];
          foundWord = cand;
          break;
        }
        if (status !== 404) break;
      } catch (_) { break; }
    }
    return { found, foundWord, lastStatus };
  })();

  const gtxTask = (async () => {
    try {
      if (hasContext) {
        return await translateContextGtx(rawText, cleanContext, 4500);
      }
      const meaningVi = await translateGtx(rawText, 4500);
      return { meaningVi, exampleVi: '' };
    } catch (_) {
      return { meaningVi: '', exampleVi: '' };
    }
  })();

  const [{ found, foundWord, lastStatus }, gtxRes] = await Promise.all([dictTask, gtxTask]);

  const rawGtxVi = gtxRes.meaningVi || '';
  let meaningVi = (rawGtxVi && rawGtxVi.toLowerCase() !== rawText.toLowerCase()) ? rawGtxVi : '';
  let exampleVi = gtxRes.exampleVi || '';

  // Backend fallback:
  // 1) Context lookup when GTX failed/echoed to produce a real Vietnamese meaning
  // 2) Any 404 word (missing from dictionaryapi.dev) to recover CMUDict IPA, POS, or Wiktionary sense
  const needBackendForContext = hasContext && !meaningVi;
  const needBackendFor404 = !found && lastStatus === 404;
  if (needBackendForContext || needBackendFor404) {
    const backendRes = await fetchBackendContextLookup(rawText, cleanContext, Math.min(4500, Math.max(2500, remaining())));
    if (backendRes) {
      if (backendRes.ok && (backendRes.meaningVi || backendRes.definitionEn)) {
        const mergedExampleVi = exampleVi || backendRes.exampleVi || '';
        const merged = {
          ...backendRes,
          meaningVi: meaningVi || backendRes.meaningVi || '',
          example: (hasContext && exampleVi) ? cleanContext : (backendRes.example || cleanContext || ''),
          exampleVi: mergedExampleVi,
        };
        if (!merged.meaningVi || merged.dictionaryUnavailable) {
          merged.expiresAt = Date.now() + 300000;
        }
        await cacheSet(cacheKey, merged);
        return merged;
      }
      fallbackIpa = backendRes.ipa || fallbackIpa;
      fallbackPosTag = backendRes.posTag || fallbackPosTag;
      fallbackPosLabel = backendRes.posLabel || fallbackPosLabel;
      fallbackExample = backendRes.example || fallbackExample;
    }
  }

  const parsed = found
    ? parseEntry(found, cleanContext, rawText)
    : { ipa: '', posTag: 'other', posLabel: '', definitionEn: '', synonyms: [], audioUrl: '' };
  if (!meaningVi) {
    try { meaningVi = await translateMyMemory(foundWord, Math.max(2500, remaining())); } catch (_) {}
  }
  if (!meaningVi && !needBackendForContext && !needBackendFor404) {
    const backupBackend = await fetchBackendContextLookup(rawText, cleanContext, Math.min(3500, Math.max(2000, remaining())));
    if (backupBackend && backupBackend.ok && backupBackend.meaningVi) {
      meaningVi = backupBackend.meaningVi;
      if (!fallbackIpa && backupBackend.ipa) fallbackIpa = backupBackend.ipa;
      if (!fallbackPosLabel && backupBackend.posLabel) {
        fallbackPosTag = backupBackend.posTag || fallbackPosTag;
        fallbackPosLabel = backupBackend.posLabel;
      }
      if (!fallbackExample && backupBackend.example) fallbackExample = backupBackend.example;
    }
  }
  const effectiveDefEn = parsed.definitionEn || fallbackDefEn;
  if (!found && !meaningVi && !effectiveDefEn) {
    return {
      ok: false,
      errorCode: 'LOOKUP_UNAVAILABLE',
      canSaveRaw: true,
      mode: 'word',
      term: rawText,
      lemma: rawText,
      ipa: parsed.ipa || fallbackIpa || '',
      posTag: (parsed.posTag && parsed.posTag !== 'other') ? parsed.posTag : (fallbackPosTag || 'other'),
      posLabel: parsed.posLabel || fallbackPosLabel || '',
      example: parsed.example || fallbackExample || cleanContext || '',
      error: 'Chưa kết nối được nguồn tra từ. Bạn có thể tự nhập nghĩa hoặc bấm Lưu thô.',
    };
  }
  const example = (hasContext && exampleVi)
    ? cleanContext
    : (parsed.example || fallbackExample || cleanContext || '');

  const result = {
    ok: true,
    mode: 'word',
    term: rawText,
    lemma: foundWord,
    ipa: parsed.ipa || fallbackIpa || '',
    posTag: (parsed.posTag && parsed.posTag !== 'other') ? parsed.posTag : (fallbackPosTag || 'other'),
    posLabel: parsed.posLabel || fallbackPosLabel || '',
    meaningVi,
    definitionEn: effectiveDefEn,
    synonyms: parsed.synonyms,
    audioUrl: parsed.audioUrl,
    audioFallbackUrl: '',
    example,
    exampleVi,
    dictionaryUnavailable: !found,
    ...(hasContext ? { contextMatched: true } : {}),
    ...(!found || !meaningVi ? { expiresAt: Date.now() + 300000 } : {}),
  };
  if (result.meaningVi || result.definitionEn) {
    await cacheSet(cacheKey, result);
  }
  return result;
}

async function lookupPhrase(text) {
  const cacheKey = 'p:' + text.toLowerCase().slice(0, 200);
  const cached = await cacheGet(cacheKey);
  if (cached) return { ...cleanCachedAudioResult(cached), fromCache: true };
  try {
    const translation = await translateVi(text);
    const result = {
      ok: true,
      mode: 'phrase',
      original: text,
      translation,
      audioUrl: '',
    };
    await cacheSet(cacheKey, result);
    return result;
  } catch (_) {
    return { ok: false, errorCode: 'TRANSLATION_UNAVAILABLE', error: 'Chưa dịch được. Kiểm tra mạng hoặc thử lại sau ít phút.' };
  }
}

// ---------- QuizFast account ----------
function accountIdentity(token, origin) {
  try {
    const encoded = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return `${origin}:${JSON.parse(atob(encoded)).sub}`;
  } catch (_) { return `${origin}:${token}`; }
}

function isExtensionToken(token) {
  if (!token || typeof token !== 'string') return false;
  try {
    const parts = token.split('.');
    if (parts.length === 3) {
      const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
      return payload && payload.purpose === 'extension';
    }
    return false;
  } catch (_) {
    return false;
  }
}

async function acceptAccount(token, username, origin) {
  if (!isExtensionToken(token)) {
    throw new Error('Chỉ chấp nhận token extension từ máy chủ.');
  }
  const safeOrigin = origin || DEFAULT_API_BASE;
  const previous = await chrome.storage.local.get(['qfToken', 'qfApiBase']);
  const identity = accountIdentity(token, safeOrigin);
  if (!previous.qfToken || accountIdentity(previous.qfToken, previous.qfApiBase || DEFAULT_API_BASE) !== identity) {
    await chrome.storage.local.remove(['qfTargetSetId', 'qfTargetSetTitle', 'qf_last_set_id', 'qf_last_folder_id']);
    await chrome.storage.session?.remove('qfLookupDraft');
  }
  await chrome.storage.local.set({ qfToken: token, qfUsername: username, qfApiBase: safeOrigin, qfAccountIdentity: identity });
}

async function getTarget() {
  const st = await chrome.storage.local.get(['qfToken', 'qfApiBase', 'qfTargets', 'qfTargetSetId', 'qfTargetSetTitle']);
  if (!st.qfToken) return {ok:true,setId:'',setTitle:'import'};
  const identity = accountIdentity(st.qfToken, st.qfApiBase || DEFAULT_API_BASE);
  return {ok:true,...(st.qfTargets?.[identity] || {setId:st.qfTargetSetId || '',setTitle:st.qfTargetSetTitle || 'import'})};
}

let librarySession = '';
let libraryPending = null;
async function loadLibrary() {
  const token = await getToken();
  const session = `${await getApiBase()}:${token}`;
  if (!token) return {ok:false,needLogin:true,error:'Kết nối tài khoản để chọn nơi lưu.'};
  if (librarySession === session) return apiAuthed('/api/extension/sets');
  if (libraryPending?.session === session) return libraryPending.promise;
  const promise = apiAuthed('/api/extension/bootstrap', {method:'POST'}).then(res=>{
    if (res?.ok) librarySession=session;
    return res;
  }).finally(()=>{if(libraryPending?.session===session) libraryPending=null;});
  libraryPending={session,promise};
  return promise;
}

async function getToken() {
  const { qfToken } = await chrome.storage.local.get('qfToken');
  return qfToken || '';
}

const RAW_MEANING_PLACEHOLDER = '[Chưa có nghĩa — bổ sung sau]';

async function saveCard(payload) {
  if (!payload || (payload.mode !== 'word' && !payload.canSaveRaw)) {
    return { ok: false, error: 'Chỉ lưu được từng từ ở bản này.' };
  }
  const token = await getToken();
  if (!token) return { ok: false, needLogin: true, error: 'Chưa kết nối tài khoản QuizFast.' };
  const customMeaning = String(payload.customMeaning || '').trim();
  const baseMeaning = customMeaning || String(payload.meaningVi || payload.definitionEn || '').trim();
  const finalDefinition = baseMeaning || (payload.allowRawPlaceholder ? RAW_MEANING_PLACEHOLDER : '');
  const body = {
    term: payload.lemma || payload.term || '',
    pos: payload.posTag || 'other',
    ipa: payload.ipa || '',
    definition: finalDefinition,
    example: payload.example || '',
    example_vi: payload.exampleVi || '',
  };
  if (Object.prototype.hasOwnProperty.call(payload, 'setId')) {
    if (payload.setId) body.set_id = payload.setId;
  } else {
    const tgt = await getTarget();
    if (tgt.setId) body.set_id = tgt.setId;
  }
  let res;
  const apiBase = await getApiBase();
  try {
    res = await fetch(apiBase + '/api/extension/cards', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
  } catch (_) {
    return { ok: false, error: 'Không kết nối được QuizFast khi lưu.' };
  }
  if (await getToken() !== token) return {ok:false,error:'Tài khoản đã thay đổi. Thử lại trong tài khoản hiện tại.'};
  if (res.status === 401) {
    await chrome.storage.local.remove(['qfToken', 'qfUsername', ...CONTEXT_KEYS]);
    return { ok: false, needLogin: true, error: 'Kết nối đã hết hạn. Hãy kết nối lại.' };
  }
  if (res.status === 403) return { ok: false, error: 'Tài khoản chưa được duyệt.' };
  if (res.status === 429) return { ok: false, error: 'Bộ từ đã đầy (tối đa 5000 thẻ).' };
  let data = null;
  try { data = await res.json(); } catch (_) {}
  if (res.status !== 200 || !data?.ok) return { ok: false, error: typeof data?.detail === 'string' ? data.detail : 'Chưa xác nhận được kết quả lưu. Bấm Lưu để thử lại.' };
  return data;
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
      qfPairOrigin: apiBase,
      qfPairExpiresAt: Date.now() + (data.expires_in || 600) * 1000,
    });
    return { ok: true, code: data.code, expiresIn: data.expires_in || 600 };
  }
  if (res.status === 429) return { ok: false, error: 'Có quá nhiều mã đang chờ. Đợi vài phút rồi thử lại.' };
  return { ok: false, error: 'Chưa tạo được mã (mã ' + res.status + ').' };
}

async function pairPoll() {
  const apiBase = await getApiBase();
  const st = await chrome.storage.local.get(['qfPairCode', 'qfPairSecret', 'qfPairOrigin', 'qfPairExpiresAt']);
  if (!st.qfPairCode || !st.qfPairSecret) return { ok: false, status: 'none' };
  if (st.qfPairOrigin && st.qfPairOrigin !== apiBase) {
    await chrome.storage.local.remove(['qfPairCode', 'qfPairSecret', 'qfPairOrigin', 'qfPairExpiresAt']);
    return { ok: false, status: 'expired', error: 'Mã pairing thuộc origin khác.' };
  }
  if (st.qfPairExpiresAt && Date.now() > st.qfPairExpiresAt) {
    await chrome.storage.local.remove(['qfPairCode', 'qfPairSecret', 'qfPairOrigin', 'qfPairExpiresAt']);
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
    await acceptAccount(data.access_token, data.username || '', apiBase);
    await chrome.storage.local.remove(['qfPairCode', 'qfPairSecret', 'qfPairOrigin', 'qfPairExpiresAt']);
    return { ok: true, status: 'ok', username: data.username || '' };
  }
  if (res.status === 200 && data && data.status === 'expired') {
    await chrome.storage.local.remove(['qfPairCode', 'qfPairSecret', 'qfPairOrigin', 'qfPairExpiresAt']);
    return { ok: true, status: 'expired' };
  }
  return { ok: true, status: 'pending' };
}

// ---------- Tự động phát hiện & Kết nối (v1.6) ----------
const ACCOUNT_KEYS = ['qfToken', 'qfUsername', 'qfDetectedWebToken', 'qfDetectedWebUser', 'qfAccountIdentity'];
const CONTEXT_KEYS = ['qfTargetSetId', 'qfTargetSetTitle', 'qfApiBase', 'qfDetectedOrigin'];

let transientCandidate = null;

function isAllowedExtensionSender(sender) {
  return Boolean(chrome.runtime?.id && sender?.id === chrome.runtime.id);
}

function isInternalExtensionSender(sender) {
  if (!isAllowedExtensionSender(sender)) return false;
  if (!sender.url) return false;
  try {
    const u = new URL(sender.url);
    const extId = chrome.runtime?.id;
    return u.protocol === 'chrome-extension:' && (!extId || u.hostname === extId);
  } catch (_) {
    return false;
  }
}

function getSenderOrigin(sender) {
  const raw = sender?.tab?.url || sender?.url;
  if (!raw) return null;
  try {
    return new URL(raw).origin;
  } catch (_) {
    return null;
  }
}

function safeHost(url) {
  try {
    return url ? new URL(url).host : '';
  } catch (_) {
    return '';
  }
}

async function sendTabMessage(tabId, message) {
  if (!chrome.tabs?.sendMessage) return null;
  try {
    return await new Promise((resolve) => {
      chrome.tabs.sendMessage(tabId, message, (res) => {
        if (chrome.runtime?.lastError) resolve(null);
        else resolve(res);
      });
    });
  } catch (_) {
    return null;
  }
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isQuizletHostname(hostname) {
  const h = String(hostname || '').toLowerCase();
  return h === 'quizlet.com' || h.endsWith('.quizlet.com');
}

function isAllowedQuizletImportSender(sender) {
  const origin = getSenderOrigin(sender);
  if (!origin) return false;
  try {
    const u = new URL(origin);
    const h = u.hostname.toLowerCase();
    return isQuizletHostname(h) || h === 'localhost' || h === '127.0.0.1';
  } catch (_) {
    return false;
  }
}

function isAllowedBridgeOrigin(origin) {
  if (!origin) return false;
  return origin === 'https://quizfast.nntz.tech' || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
}

function validateScrapeTargetUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch (_) {
    return { ok: false, error: 'URL Quizlet không hợp lệ.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Chỉ hỗ trợ URL http/https thuộc quizlet.com.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (isQuizletHostname(host)) {
    return { ok: true, url: parsed.href };
  }
  if ((host === 'localhost' || host === '127.0.0.1') && parsed.pathname.includes('/__mock_quizlet__/')) {
    return { ok: true, url: parsed.href };
  }
  return { ok: false, error: 'Chỉ hỗ trợ trích xuất URL thuộc quizlet.com.' };
}

function waitForTabComplete(tabId, timeoutMs = 18000) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (completed) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (chrome.tabs?.onUpdated?.removeListener) {
        try { chrome.tabs.onUpdated.removeListener(onUpdated); } catch (_) {}
      }
      resolve(completed);
    };

    const onUpdated = (id, changeInfo) => {
      if (id === tabId && changeInfo && changeInfo.status === 'complete') {
        finish(true);
      }
    };

    const timer = setTimeout(() => finish(false), timeoutMs);
    if (chrome.tabs?.onUpdated?.addListener) {
      chrome.tabs.onUpdated.addListener(onUpdated);
    }

    if (typeof chrome.tabs?.get === 'function') {
      Promise.resolve(chrome.tabs.get(tabId))
        .then((tabInfo) => {
          if (tabInfo && tabInfo.status === 'complete') finish(true);
        })
        .catch(() => {});
    } else if (!chrome.tabs?.onUpdated?.addListener) {
      finish(true);
    }
  });
}

async function handleImportQuizletSet(msg, sender) {
  if (!isAllowedQuizletImportSender(sender)) {
    return { ok: false, error: 'Untrusted sender origin' };
  }
  const cards = Array.isArray(msg?.cards)
    ? msg.cards
        .filter((c) => c && String(c.term || '').trim() && String(c.definition || '').trim())
        .slice(0, 2000)
        .map((c) => ({
          term: String(c.term).trim().slice(0, 500),
          definition: String(c.definition).trim().slice(0, 2000),
          ...(c.example ? { example: String(c.example).trim().slice(0, 1000) } : {}),
          ...(c.example_vi ? { example_vi: String(c.example_vi).trim().slice(0, 1000) } : {}),
          ...(c.pos ? { pos: String(c.pos).trim().slice(0, 40) } : {}),
          ...(c.ipa ? { ipa: String(c.ipa).trim().slice(0, 120) } : {}),
        }))
    : [];
  if (cards.length === 0) {
    return { ok: false, error: 'Không có thẻ từ hợp lệ để nhập.' };
  }

  let token = await getToken();
  if (!token) {
    const auto = await handleAutoConnect();
    if (auto && auto.ok) {
      token = await getToken();
    }
  }
  if (!token) {
    return { ok: false, needsAuth: true, needLogin: true, error: 'Chưa kết nối tài khoản QuizFast.' };
  }

  const apiBase = await getApiBase();
  const safeTitle = String(msg.title || 'Học phần Quizlet').trim().slice(0, 255) || 'Học phần Quizlet';
  const safeSourceUrl = String(msg.sourceUrl || msg.source_url || '').trim().slice(0, 500);
  let res;
  try {
    res = await fetch(apiBase + '/api/extension/import-set', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token,
      },
      body: JSON.stringify({
        title: safeTitle,
        cards,
        source_url: safeSourceUrl || null,
      }),
      signal: AbortSignal.timeout(15000),
    });
  } catch (_) {
    return { ok: false, error: 'Không kết nối được máy chủ QuizFast.' };
  }

  if (res.status === 401) {
    await chrome.storage.local.remove(['qfToken', 'qfUsername', ...CONTEXT_KEYS]);
    return { ok: false, needsAuth: true, needLogin: true, error: 'Kết nối đã hết hạn. Hãy kết nối lại trong icon QuizFast.' };
  }
  let data = null;
  try { data = await res.json(); } catch (_) {}
  if (res.status !== 200 || !data?.ok) {
    let errText = '';
    if (data && typeof data.detail === 'string') {
      errText = data.detail;
    } else if (data && Array.isArray(data.detail) && data.detail.length > 0) {
      errText = data.detail
        .slice(0, 2)
        .map((d) => (d && (d.msg || d.message)) || String(d))
        .filter(Boolean)
        .join('; ');
    }
    return { ok: false, error: errText || `Lỗi nhập học phần (${res.status}).` };
  }
  const openPath = data.url || '/home';
  const openUrl = openPath.startsWith('http://') || openPath.startsWith('https://')
    ? openPath
    : `${apiBase}${openPath.startsWith('/') ? '' : '/'}${openPath}`;
  return {
    ok: true,
    set: data.set,
    count: (data.set && typeof data.set.cards === 'number') ? data.set.cards : cards.length,
    openUrl,
  };
}

function cleanQuizletTitle(raw) {
  return String(raw || '')
    .replace(/\s*[-|–]\s*Quizlet.*$/i, '')
    .replace(/\s*Flashcards\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractQuizletFromHtmlString(htmlStr, url) {
  const html = String(htmlStr || '');
  if (!html) {
    return { ok: false, title: '', cards: [], isIncomplete: false };
  }

  const nextMatch = html.match(/<script\b[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!nextMatch || !nextMatch[1]) {
    return { ok: false, title: '', cards: [], isIncomplete: false };
  }

  try {
    const nextData = JSON.parse(nextMatch[1]);
    const pageProps = nextData?.props?.pageProps || {};
    let reduxState = null;
    if (pageProps.dehydratedReduxStateKey) {
      reduxState = typeof pageProps.dehydratedReduxStateKey === 'string'
        ? JSON.parse(pageProps.dehydratedReduxStateKey)
        : pageProps.dehydratedReduxStateKey;
    }

    const title = cleanQuizletTitle(
      pageProps?.set?.title ||
      reduxState?.setPage?.set?.title ||
      reduxState?.studyModesCommon?.studiableData?.set?.title ||
      ''
    );

    let totalDeclared = 0;
    const declaredCandidates = [
      reduxState?.setPage?.set?.numTerms,
      reduxState?.setPage?.pagingMeta?.total,
      pageProps?.set?.numTerms,
      pageProps?.studyable?.numTerms,
      pageProps?.numTerms,
    ];
    for (const c of declaredCandidates) {
      const parsedNum = Number(c);
      if (Number.isFinite(parsedNum) && parsedNum > totalDeclared) {
        totalDeclared = Math.floor(parsedNum);
      }
    }

    const collectCards = (items, readPair) => {
      const list = [];
      const seen = new Set();
      for (const item of items) {
        const [rawT, rawD] = readPair(item);
        const t = String(rawT || '').trim();
        const d = String(rawD || '').trim();
        if (!t || !d) continue;
        const k = `${t}\u0000${d}`;
        if (seen.has(k)) continue;
        seen.add(k);
        list.push({ term: t, definition: d });
      }
      return list;
    };

    let bestList = [];
    const studiableItems = reduxState?.studyModesCommon?.studiableData?.studiableItems;
    if (Array.isArray(studiableItems) && studiableItems.length > 0) {
      const readSideText = (side) => {
        const media = Array.isArray(side?.media) ? side.media : [];
        const textMedia = media.find((m) => m && m.type === 1 && m.plainText) || media.find((m) => m && m.plainText);
        return textMedia ? textMedia.plainText : '';
      };
      const reduxList = collectCards(studiableItems, (item) => {
        const sides = Array.isArray(item?.cardSides) ? item.cardSides : [];
        const wordSide = sides.find((s) => s?.label === 'word') || sides[0];
        const defSide = sides.find((s) => s?.label === 'definition') || sides[1];
        return [readSideText(wordSide), readSideText(defSide)];
      });
      if (reduxList.length > bestList.length) bestList = reduxList;
    }

    if (Array.isArray(pageProps.terms) && pageProps.terms.length > bestList.length) {
      const directList = collectCards(pageProps.terms, (t) => [t?.word ?? t?.term, t?.definition]);
      if (directList.length > bestList.length) bestList = directList;
    }

    if (Array.isArray(pageProps?.set?.terms) && pageProps.set.terms.length > bestList.length) {
      const setList = collectCards(pageProps.set.terms, (t) => [t?.word ?? t?.term, t?.definition]);
      if (setList.length > bestList.length) bestList = setList;
    }

    const isIncomplete = Boolean(totalDeclared > 0 && bestList.length > 0 && bestList.length < totalDeclared);
    return {
      ok: bestList.length > 0 && !isIncomplete,
      title: title || 'Học phần Quizlet',
      cards: bestList,
      isIncomplete,
      url: url || '',
    };
  } catch (_) {
    return { ok: false, title: '', cards: [], isIncomplete: false };
  }
}

async function handleScrapeQuizletUrlInTab(msg, sender) {
  const senderOrigin = getSenderOrigin(sender);
  if (!isAllowedBridgeOrigin(senderOrigin)) {
    return { ok: false, error: 'Untrusted sender origin' };
  }
  const check = validateScrapeTargetUrl(msg?.url);
  if (!check.ok) {
    return { ok: false, error: check.error };
  }

  // Tier 1 (100% Invisible — 0 tabs, 0 popups): silent fetch() with browser session
  try {
    const res = await fetch(check.url, {
      credentials: 'include',
      signal: AbortSignal.timeout(10000),
    });
    if (res && res.ok) {
      const html = await res.text();
      const parsed = extractQuizletFromHtmlString(html, check.url);
      if (parsed.ok && parsed.cards.length > 0) {
        return {
          ok: true,
          title: parsed.title || '',
          cards: parsed.cards,
          mode: 'silent_fetch',
        };
      }
    }
  } catch (_) {
    // Fall through to Tier 2 background tab
  }

  // Tier 2 (Fallback): background tab extraction
  if (!chrome.tabs?.create) {
    return { ok: false, error: 'Extension không có quyền mở tab.' };
  }

  let tab = null;
  try {
    tab = await chrome.tabs.create({ url: check.url, active: false });
    if (!tab || tab.id == null) {
      return { ok: false, error: 'Không mở được tab Quizlet.' };
    }

    await waitForTabComplete(tab.id, 18000);

    let sawChallenge = false;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const extracted = await sendTabMessage(tab.id, { type: 'EXTRACT_QUIZLET_SET' });
      if (extracted && extracted.ok && Array.isArray(extracted.cards) && extracted.cards.length > 0) {
        return { ok: true, title: extracted.title || '', cards: extracted.cards };
      }
      if (extracted && extracted.isChallenge) {
        sawChallenge = true;
        break;
      }
      if (attempt < 9) await delay(600);
    }

    if (sawChallenge) {
      if (typeof chrome.tabs?.update === 'function') {
        await Promise.resolve(chrome.tabs.update(tab.id, { active: true })).catch(() => {});
      }
      const challengeDeadline = Date.now() + 25000;
      while (Date.now() < challengeDeadline) {
        await delay(1000);
        const extracted = await sendTabMessage(tab.id, { type: 'EXTRACT_QUIZLET_SET' });
        if (extracted && extracted.ok && Array.isArray(extracted.cards) && extracted.cards.length > 0) {
          return { ok: true, title: extracted.title || '', cards: extracted.cards };
        }
      }
      return { ok: false, error: 'Quizlet yêu cầu xác minh trình duyệt. Vui lòng thử lại hoặc mở trực tiếp trang Quizlet để bấm ⚡ Nhập vào QuizFast.' };
    }

    return { ok: false, error: 'Không tìm thấy thẻ từ trên trang Quizlet này.' };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || 'Lỗi trích xuất Quizlet qua Extension.') };
  } finally {
    if (tab && tab.id != null && typeof chrome.tabs?.remove === 'function') {
      await Promise.resolve(chrome.tabs.remove(tab.id)).catch(() => {});
    }
  }
}

async function migrateLegacyTokens() {
  try {
    const st = await chrome.storage.local.get(['qfToken', 'qfDetectedWebToken', 'qfUsername']);
    if (st.qfDetectedWebToken) {
      await chrome.storage.local.remove(['qfDetectedWebToken', 'qfDetectedWebUser', 'qfDetectedOrigin']);
    }
    if (st.qfToken && typeof st.qfToken === 'string') {
      const parts = st.qfToken.split('.');
      if (parts.length === 3) {
        try {
          const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
          if (payload && payload.purpose !== 'extension') {
            await chrome.storage.local.remove(['qfToken', 'qfUsername', ...CONTEXT_KEYS]);
          }
        } catch (_) {}
      }
    }
  } catch (_) {}
}
migrateLegacyTokens();

async function handleAutoConnect() {
  const defaultBase = await getApiBase();
  const candidates = [];
  const seen = new Set();
  const addCandidate = (token, user, origin) => {
    if (!token || seen.has(token)) return;
    seen.add(token);
    candidates.push({ token, user: user || null, origin: origin || defaultBase });
  };

  // 1. Token LIVE từ các tab QuizFast production đang mở qua GET_QUIZFAST_AUTH (không dùng scripting)
  if (chrome.tabs && chrome.tabs.query) {
    try {
      const tabs = await chrome.tabs.query({ url: ['https://quizfast.nntz.tech/*'] });
      for (const tab of tabs) {
        if (!tab.id) continue;
        const auth = await sendTabMessage(tab.id, { type: 'GET_QUIZFAST_AUTH' });
        if (auth && auth.token && (!auth.origin || auth.origin === 'https://quizfast.nntz.tech')) {
          addCandidate(auth.token, auth.user, auth.origin || 'https://quizfast.nntz.tech');
        }
      }
    } catch (_) {}
  }

  // 2. Candidate tạm thời trong session / memory (tuyệt đối không đọc từ cookie)
  if (transientCandidate && transientCandidate.token) {
    addCandidate(transientCandidate.token, transientCandidate.user, transientCandidate.origin);
  } else if (chrome.storage?.session) {
    try {
      const { qfTransientCandidate } = await chrome.storage.session.get('qfTransientCandidate');
      if (qfTransientCandidate?.token) {
        addCandidate(qfTransientCandidate.token, qfTransientCandidate.user, qfTransientCandidate.origin);
      }
    } catch (_) {}
  }

  // Dọn dẹp legacy storage nếu có
  try {
    const legacy = await chrome.storage.local.get(['qfDetectedWebToken', 'qfDetectedWebUser', 'qfDetectedOrigin']);
    if (legacy.qfDetectedWebToken) {
      addCandidate(legacy.qfDetectedWebToken, legacy.qfDetectedWebUser, legacy.qfDetectedOrigin);
      await chrome.storage.local.remove(['qfDetectedWebToken', 'qfDetectedWebUser', 'qfDetectedOrigin']);
    }
  } catch (_) {}

  if (!candidates.length) {
    return {
      ok: false,
      notLoggedIn: true,
      error: 'Không tìm thấy tài khoản QuizFast đang đăng nhập trên trình duyệt. Hãy đăng nhập QuizFast trên web trước rồi bấm Kết nối lại.'
    };
  }

  // 3. Đổi từng token lấy extension token qua quick-token; 401 thì thử nguồn tiếp theo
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
          await acceptAccount(data.access_token, username, cand.origin);
          return { ok: true, username };
        }
      }
    } catch (_) {}
  }

  const { token: webToken, user: webUser, origin: apiBase } = candidates[0];

  // Fallback 4: Gọi pairStart + claim + poll ngầm không mở tab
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

  // Fallback 6 đã bị loại bỏ: tuyệt đối không lưu token web trực tiếp làm token extension
  return { ok: false, error: 'Chưa thể kết nối. Kiểm tra mạng hoặc đăng nhập lại trên web nhé.' };
}

// ---------- Trang đã tắt ----------
async function getDisabledHosts() {
  const { qfDisabledHosts } = await chrome.storage.local.get('qfDisabledHosts');
  return Array.isArray(qfDisabledHosts) ? qfDisabledHosts : [];
}

const PRIVILEGED_TYPES = new Set([
  'PAIR_START', 'PAIR_POLL', 'PAIR_STATE', 'PAIR_CANCEL',
  'SET_CREATE', 'LOGOUT', 'AUTH_STATE'
]);

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      if (!isAllowedExtensionSender(sender)) {
        sendResponse({ ok: false, error: 'Unauthorized sender' });
        return;
      }
      if (PRIVILEGED_TYPES.has(msg?.type)) {
        if (!isInternalExtensionSender(sender)) {
          sendResponse({ ok: false, error: 'Unauthorized sender' });
          return;
        }
      }
      if (msg && msg.type === 'AUTO_CONNECT') {
        sendResponse(await handleAutoConnect());
        return;
      }
      if (msg && msg.type === 'IMPORT_QUIZLET_SET') {
        sendResponse(await handleImportQuizletSet(msg, sender));
        return;
      }
      if (msg && msg.type === 'SCRAPE_QUIZLET_URL_IN_TAB') {
        sendResponse(await handleScrapeQuizletUrlInTab(msg, sender));
        return;
      }
      if (msg && msg.type === 'SYNC_QUIZFAST_ACCOUNT') {
        if (!isAllowedExtensionSender(sender)) {
          sendResponse({ ok: false, error: 'Unauthorized sender' });
          return;
        }
        if (sender.frameId !== 0) {
          sendResponse({ ok: false, error: 'Top frame required' });
          return;
        }
        const senderOrigin = getSenderOrigin(sender);
        if (senderOrigin !== 'https://quizfast.nntz.tech') {
          sendResponse({ ok: false, error: 'Untrusted sender origin' });
          return;
        }
        if (msg.origin && senderOrigin && msg.origin !== senderOrigin) {
          sendResponse({ ok: false, error: 'Origin mismatch' });
          return;
        }
        if (msg.origin && msg.origin !== 'https://quizfast.nntz.tech') {
          sendResponse({ ok: false, error: 'Untrusted origin' });
          return;
        }
        if (msg.token) {
          transientCandidate = {
            token: msg.token,
            user: msg.user || null,
            origin: msg.origin || DEFAULT_API_BASE,
            timestamp: Date.now(),
          };
          if (chrome.storage?.session) {
            try { await chrome.storage.session.set({ qfTransientCandidate: transientCandidate }); } catch (_) {}
          }
          await chrome.storage.local.remove(['qfDetectedWebToken', 'qfDetectedWebUser', 'qfDetectedOrigin']);
        } else {
          transientCandidate = null;
          if (chrome.storage?.session) {
            try { await chrome.storage.session.remove('qfTransientCandidate'); } catch (_) {}
          }
          await chrome.storage.local.remove(['qfDetectedWebToken', 'qfDetectedWebUser', 'qfDetectedOrigin']);
          const st = await chrome.storage.local.get(['qfApiBase', 'qfToken']);
          if (!st.qfApiBase || st.qfApiBase === 'https://quizfast.nntz.tech') {
            await chrome.storage.session?.remove('qfLookupDraft');
            await chrome.storage.local.remove([...ACCOUNT_KEYS, ...CONTEXT_KEYS, 'qf_last_set_id', 'qf_last_folder_id']);
          }
        }
        sendResponse({ ok: true });
        return;
      }
      if (msg && (msg.type === 'LOOKUP' || msg.type === 'SAVE' || msg.type === 'TRANSLATE_EXAMPLE')) {
        if (!isAllowedExtensionSender(sender)) {
          sendResponse({ ok: false, error: 'Unauthorized sender' });
          return;
        }
      }
      if (msg && msg.type === 'LOOKUP') {
        const senderUrl = sender?.tab?.url || sender?.url || msg.href;
        const host = safeHost(senderUrl);
        const disabled = await getDisabledHosts();
        if (host && disabled.includes(host)) { sendResponse({ disabled: true }); return; }
        const text = String(msg.text || '').replace(/\s+/g, ' ').trim().replace(/^[“”"'‘’.,!?;:()[\]{}]+|[“”"'‘’.,!?;:()[\]{}]+$/g, '').trim();
        if (!text || text.length > 500) { sendResponse({ ok: false, errorCode: 'INVALID_TEXT', error: 'Chọn từ hoặc đoạn tối đa 500 ký tự.' }); return; }
        const wordCount = text ? text.split(/\s+/).length : 0;
        const isWord = (wordCount === 1 || (wordCount <= 3 && text.length <= 35));
        let res = null;
        if (isWord) {
          res = await lookupWord(text, msg.context || '');
          if (!res || !res.ok) {
            if (wordCount > 1) {
              const phraseRes = await lookupPhrase(text);
              if (phraseRes && phraseRes.ok) {
                res = phraseRes;
              }
            }
          }
        } else {
          res = await lookupPhrase(text);
        }
        sendResponse(res);
        return;
      }
      if (msg && msg.type === 'TRANSLATE_EXAMPLE') {
        const text = String(msg.text || '').trim();
        if (!text || text.length > 500) { sendResponse({ok:false}); return; }
        try { sendResponse({ok:true,translation:await translateVi(text)}); }
        catch (_) { sendResponse({ok:false}); }
        return;
      }
      if (msg && msg.type === 'SYNTHESIZE_TTS') {
        const text = String(msg.text || '').replace(/\s+/g, ' ').trim();
        if (!text || text.length > 300) {
          sendResponse({ ok: false, error: 'Văn bản phát âm không hợp lệ.' });
          return;
        }
        const voice = msg.voice || 'en-GB-SoniaNeural';
        const normalizedLemmaId = msg.lemmaId ? String(msg.lemmaId).slice(0, 120) : '';
        const cacheKey = `${voice}|${normalizedLemmaId}|${text.toLowerCase()}`;
        if (ttsMemCache.has(cacheKey)) {
          sendResponse({ ok: true, audioDataUrl: ttsMemCache.get(cacheKey), cached: true });
          return;
        }
        const apiBase = await getApiBase();
        const token = await getToken();
        const response = await fetch(apiBase + '/api/tts', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: 'Bearer ' + token } : {}),
          },
          body: JSON.stringify({
            text,
            voice,
            ...(normalizedLemmaId ? { lemma_id: normalizedLemmaId } : {}),
          }),
          signal: AbortSignal.timeout(TTS_TIMEOUT_MS),
        });
        if (!response.ok) {
          sendResponse({ ok: false, status: response.status, error: response.status === 429
            ? 'Đã chạm giới hạn phát âm. Thử lại sau ít phút.'
            : 'QuizFast chưa tạo được âm thanh.' });
          return;
        }
        const bytes = new Uint8Array(await response.arrayBuffer());
        let binary = '';
        for (let offset = 0; offset < bytes.length; offset += 0x8000) {
          binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
        }
        const audioDataUrl = `data:audio/mpeg;base64,${btoa(binary)}`;
        if (ttsMemCache.size >= TTS_MEM_CACHE_MAX) {
          const oldest = ttsMemCache.keys().next().value;
          if (oldest) ttsMemCache.delete(oldest);
        }
        ttsMemCache.set(cacheKey, audioDataUrl);
        sendResponse({ ok: true, audioDataUrl });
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
        await chrome.storage.local.remove(['qfPairCode', 'qfPairSecret', 'qfPairOrigin', 'qfPairExpiresAt']);
        sendResponse({ ok: true });
        return;
      }
      if (msg && msg.type === 'SETS_LIST') {
        sendResponse(await loadLibrary());
        return;
      }
      if (msg && msg.type === 'SET_CREATE') {
        sendResponse(await apiAuthed('/api/extension/sets', { method: 'POST', body: JSON.stringify({ title: msg.title || '', folder_id: msg.folderId || null }) }));
        return;
      }
      if (msg && (msg.type === 'OPEN_STUDY' || msg.type === 'OPEN_TODAY')) {
        const base = await getApiBase();
        const url = new URL('/home', base);
        if (msg.type === 'OPEN_STUDY') {
          const library = await apiAuthed('/api/extension/sets');
          if (!library?.ok || !library.sets?.some(s => s.id === msg.setId)) {
            sendResponse({ ok: false, error: 'Không tìm thấy bộ từ trong tài khoản hiện tại.' }); return;
          }
          url.searchParams.set('open_set', msg.setId);
          url.searchParams.set('study', 'all');
        } else url.searchParams.set('review', 'today');
        url.searchParams.set('source', 'extension');
        await chrome.tabs.create({ url: url.href });
        sendResponse({ ok: true }); return;
      }
      if (msg && msg.type === 'SET_TARGET') {
        const st = await chrome.storage.local.get(['qfToken','qfApiBase','qfTargets']);
        if (!st.qfToken) { sendResponse({ok:false,needLogin:true,error:'Kết nối tài khoản để chọn nơi lưu.'}); return; }
        const identity = accountIdentity(st.qfToken, st.qfApiBase || DEFAULT_API_BASE);
        await chrome.storage.local.set({ qfTargetSetId: msg.setId || '', qfTargetSetTitle: msg.setTitle || 'import', qfTargets: {...st.qfTargets,[identity]:{setId:msg.setId || '',setTitle:msg.setTitle || 'import'}} });
        sendResponse({ ok: true });
        return;
      }
      if (msg && msg.type === 'TARGET_GET') {
        sendResponse(await getTarget());
        return;
      }
      if (msg && msg.type === 'LOGOUT') {
        await chrome.storage.session?.remove('qfLookupDraft');
        await chrome.storage.local.remove([...ACCOUNT_KEYS, ...CONTEXT_KEYS, 'qf_last_set_id', 'qf_last_folder_id']);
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
    res = await fetch(apiBase + path, Object.assign({ signal: AbortSignal.timeout(10000), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token } }, opts || {}));
  } catch (_) {
    return { ok: false, error: 'Không kết nối được QuizFast.' };
  }
  if (await getToken() !== token) return {ok:false,error:'Tài khoản đã thay đổi. Thử lại trong tài khoản hiện tại.'};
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
