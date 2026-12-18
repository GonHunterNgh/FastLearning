import { authHeaders } from './api.js';
import { createLruCache } from './lruCache.js';
import { audioEngine } from './audioEngine.js';

const suggestCache = createLruCache(200);
const lookupCache = createLruCache(120);

let playSeq = 0;

export async function lookupDictionaryWord(term, context = '') {
  const clean = String(term || '').trim();
  if (!clean) return null;
  const key = `${clean.toLowerCase()}||${String(context || '').trim().slice(0, 120)}`;
  const cached = lookupCache.get(key);
  if (cached) return cached;

  const params = new URLSearchParams({ term: clean });
  if (context && context.trim()) params.set('context', context.trim().slice(0, 400));

  const res = await fetch(`/api/dict/lookup?${params.toString()}`, {
    method: 'GET',
    headers: authHeaders(false),
  });
  if (!res.ok) throw new Error(`Dictionary lookup failed (${res.status})`);
  const data = await res.json();
  if (data && data.found) {
    lookupCache.set(key, data);
  }
  return data;
}

export async function suggestDictionaryWords(query, limit = 10) {
  const clean = String(query || '').trim().toLowerCase();
  if (!clean) return [];
  const cached = suggestCache.get(clean);
  if (cached) return cached;

  const params = new URLSearchParams({ q: clean, limit: String(limit) });
  const res = await fetch(`/api/dict/suggest?${params.toString()}`, {
    method: 'GET',
    headers: authHeaders(false),
  });
  if (!res.ok) return [];
  const data = await res.json();
  const items = Array.isArray(data?.items) ? data.items : [];
  suggestCache.set(clean, items);
  return items;
}

export async function fetchRandomDictionaryWords(cefr = '', limit = 1) {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cefr) params.set('cefr', cefr);
  const res = await fetch(`/api/dict/random?${params.toString()}`, {
    method: 'GET',
    headers: authHeaders(false),
  });
  if (!res.ok) return [];
  const data = await res.json();
  return Array.isArray(data?.items) ? data.items : [];
}

function speakBrowserFallback(text, accent = 'uk') {
  if (typeof window === 'undefined' || !window.speechSynthesis) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = accent === 'us' ? 'en-US' : 'en-GB';
    u.rate = 0.92;
    window.speechSynthesis.speak(u);
  } catch (_) {}
}

export async function playDictionaryAudio(text, { accent = 'uk', lemmaId = null } = {}) {
  const clean = String(text || '').trim();
  if (!clean) return;
  const mySeq = ++playSeq;

  const voice = accent === 'us' ? 'en-US-JennyNeural' : 'en-GB-SoniaNeural';
  const kokoroVoice = accent === 'us' ? 'af_bella' : 'bf_emma';
  try {
    await audioEngine.play(clean, {
      voice,
      kokoroVoice,
      rate: '0%',
      lemmaId,
    });
  } catch (_) {
    if (mySeq === playSeq) speakBrowserFallback(clean, accent);
  }
}
