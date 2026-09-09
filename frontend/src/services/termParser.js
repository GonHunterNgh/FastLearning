const POS_MAP = [
  { pattern: /\((?:n|n\.)\)/i, tag: 'n', label: 'danh từ', full: 'noun' },
  { pattern: /\((?:v|v\.)\)/i, tag: 'v', label: 'động từ', full: 'verb' },
  { pattern: /\((?:adj|adj\.|a)\)/i, tag: 'adj', label: 'tính từ', full: 'adjective' },
  { pattern: /\((?:adv|adv\.)\)/i, tag: 'adv', label: 'trạng từ', full: 'adverb' },
  { pattern: /\((?:prep|prep\.)\)/i, tag: 'prep', label: 'giới từ', full: 'preposition' },
  { pattern: /\((?:conj|conj\.)\)/i, tag: 'conj', label: 'liên từ', full: 'conjunction' },
  { pattern: /\((?:pron|pron\.)\)/i, tag: 'pron', label: 'đại từ', full: 'pronoun' },
  { pattern: /\((?:phr\s*v|phrasal\s*verb)\)/i, tag: 'phr v', label: 'cụm động từ', full: 'phrasal verb' },
  { pattern: /\((?:idiom)\)/i, tag: 'idiom', label: 'thành ngữ', full: 'idiom' },
  { pattern: /\((?:n,\s*v|v,\s*n)\)/i, tag: 'n, v', label: 'danh / động từ', full: 'noun & verb' },
];

/**
 * Parses raw term string from Quizlet cards into structured:
 * - cleanWord (headword without POS tag)
 * - pos (tag, label, full)
 * - exampleText (context sentence if separated by newline or attached)
 */
export function parseCardTerm(rawTerm) {
  if (!rawTerm || typeof rawTerm !== 'string') {
    return { cleanWord: '', pos: null, exampleText: '' };
  }

  const raw = rawTerm.trim();
  let primary = raw;
  let exampleText = '';

  // 1. Check if there are newlines
  if (raw.includes('\n')) {
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    primary = lines[0] || '';
    exampleText = lines.slice(1).join(' ');
  } else {
    // 2. Check if a single line contains word + POS followed by a capitalized sentence
    // e.g., "conversion (n) The conversion of sunlight into energy is how solar panels work."
    const inlineMatch = raw.match(
      /^([a-zA-Z0-9\s\-']+(?:\s*\([a-zA-Z\s,.]+\))?)\s+([A-Z][^.?!]*[.?!]?.*)$/
    );
    if (inlineMatch) {
      primary = inlineMatch[1].trim();
      exampleText = inlineMatch[2].trim();
    }
  }

  // 3. Extract Part of Speech (POS) from primary
  let pos = null;
  let cleanWord = primary;

  for (const item of POS_MAP) {
    if (item.pattern.test(primary)) {
      pos = { tag: item.tag, label: item.label, full: item.full };
      cleanWord = primary.replace(item.pattern, '').trim();
      break;
    }
  }

  return {
    original: raw,
    cleanWord,
    pos,
    exampleText,
  };
}

/**
 * Cleans string before sending to Azure TTS so it doesn't read out "(n)" or "(v)"
 */
export function cleanTextForTTS(text) {
  if (!text) return '';
  let cleaned = text.trim();

  // Strip POS like (n), (v), (adj)
  for (const item of POS_MAP) {
    cleaned = cleaned.replace(item.pattern, '');
  }

  // Clean extra spaces
  cleaned = cleaned.replace(/\s+/g, ' ').trim();
  return cleaned;
}
