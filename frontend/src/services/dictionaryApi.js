import { authHeaders } from './api.js';
import { createLruCache } from './lruCache.js';
import { audioEngine } from './audioEngine.js';

const suggestCache = createLruCache(200);
const lookupCache = createLruCache(120);

export async function lookupDictionaryWord(term, context = '') {
  const clean = String(term || '').trim();
  if (!clean) return null;
  const key = `${clean.toLowerCase()}||${String(context || '').trim().slice(0, 120)}`;
  const cached = lookupCache.get(key);
  if (cached) return cached;

  const params = new URLSearchParams({ term: clean, include_rich: '1' });
  if (context && context.trim()) params.set('context', context.trim().slice(0, 400));

  const res = await fetch(`/api/dict/lookup?${params.toString()}`, {
    method: 'GET',
    headers: authHeaders(false),
  });
  if (!res.ok) throw new Error(`Dictionary lookup failed (${res.status})`);
  const data = await res.json();
  if (data && data.found && !data.degraded && !data.senses_degraded && !data.rich_degraded) {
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

export async function playDictionaryAudio(text, { accent = 'uk', lemmaId = null, pos = '', ipa = '' } = {}) {
  const clean = String(text || '').trim();
  if (!clean) return;
  try {
    await audioEngine.playHumanWordOrTTS(clean, {
      accent: accent === 'us' ? 'us' : 'uk',
      pos,
      ipa,
      lemmaId,
      rate: '0%',
    });
  } catch (_) {}
}

export async function playPhonemeAudio(phonemeId) {
  const cleanId = String(phonemeId || '').trim();
  if (!cleanId) return;
  try {
    await audioEngine.playStaticAudio(`/audio/ipa/${cleanId}.mp3`, `ipa_phoneme:${cleanId}`);
  } catch (_) {}
}

const POS_ALIAS_MAP = {
  noun: 'n',
  verb: 'v',
  adjective: 'adj',
  adverb: 'adv',
  preposition: 'prep',
  conjunction: 'conj',
  pronoun: 'pron',
};

const KNOWN_POS_TAGS = new Set(['n', 'v', 'adj', 'adv', 'prep', 'conj', 'pron', 'phr', 'idiom', 'det', 'interj']);

export function normalizePosTag(pos) {
  const clean = String(pos || '').trim().toLowerCase().replace(/\.+$/, '');
  return POS_ALIAS_MAP[clean] || clean;
}

/**
 * Shared POS-aware card deduplication for single & batch saves in DictionaryView.
 * Treats missing-POS cards as matching any POS for the same headword, while allowing
 * distinct POS entries (e.g. "record (n)" + "record (v)") and recognizing legacy "word (pos)" terms.
 */
export function isDuplicateDictionaryCard(cards, entry) {
  const normWord = String(entry?.word || '').trim().toLowerCase();
  if (!normWord) return false;
  const normEntryPos = normalizePosTag(entry?.pos);
  return (cards || []).some((c) => {
    const rawTerm = String(c?.term || '').trim().toLowerCase();
    let cardHeadword = rawTerm;
    let cardPos = normalizePosTag(c?.pos);
    const legacyMatch = rawTerm.match(/^(.+?)\s*\(([^)]+)\)$/);
    if (legacyMatch) {
      const candidatePos = normalizePosTag(legacyMatch[2]);
      if (KNOWN_POS_TAGS.has(candidatePos)) {
        cardHeadword = legacyMatch[1].trim();
        if (!cardPos) cardPos = candidatePos;
      }
    }
    if (cardHeadword !== normWord) return false;
    return !normEntryPos || !cardPos || cardPos === normEntryPos;
  });
}
