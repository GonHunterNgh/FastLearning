const POS_MAP = [
  { pattern: /\((?:n|n\.|noun)\)/i, tag: 'n', label: 'danh từ', full: 'noun' },
  { pattern: /\((?:v|v\.|verb)\)/i, tag: 'v', label: 'động từ', full: 'verb' },
  { pattern: /\((?:adj|adj\.|a|adjective)\)/i, tag: 'adj', label: 'tính từ', full: 'adjective' },
  { pattern: /\((?:adv|adv\.|adverb)\)/i, tag: 'adv', label: 'trạng từ', full: 'adverb' },
  { pattern: /\((?:prep|prep\.|preposition)\)/i, tag: 'prep', label: 'giới từ', full: 'preposition' },
  { pattern: /\((?:conj|conj\.|conjunction)\)/i, tag: 'conj', label: 'liên từ', full: 'conjunction' },
  { pattern: /\((?:pron|pron\.|pronoun)\)/i, tag: 'pron', label: 'đại từ', full: 'pronoun' },
  { pattern: /\((?:phr\s*v|phrasal\s*verb)\)/i, tag: 'phr v', label: 'cụm động từ', full: 'phrasal verb' },
  { pattern: /\((?:idiom)\)/i, tag: 'idiom', label: 'thành ngữ', full: 'idiom' },
  { pattern: /\((?:n[,\/]\s*v|v[,\/]\s*n|noun[,\/]\s*verb|verb[,\/]\s*noun)\)/i, tag: 'n, v', label: 'danh / động từ', full: 'noun & verb' },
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
      /^([a-zA-Z0-9\s\-']+\s*\([a-zA-Z\s,./]+\))\s+([A-Z][^.?!]*[.?!]?.*)$/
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

  // Strip POS like (n), (v), (adj), (noun), (verb)...
  for (const item of POS_MAP) {
    cleaned = cleaned.replace(item.pattern, '');
  }

  // Strip closed parentheses and brackets
  cleaned = cleaned.replace(/\([^)]*\)/g, '').replace(/\[[^\]]*\]/g, '');

  // Strip unclosed parentheses and brackets at end of string: e.g. "abandon (v", "adapt [adj"
  cleaned = cleaned.replace(/\s*\([a-zA-Z0-9\s.,\-_/]*$/, '').replace(/\s*\[[a-zA-Z0-9\s.,\-_/]*$/, '');

  // Strip hyphen/colon/comma POS suffixes: e.g. "abandon - v", "abandon, n.", "adapt: v"
  cleaned = cleaned.replace(/\s*[-:,/]\s*(?:n|v|adj|adv|prep|conj|pron|phr\s*v|idiom)\.?\s*$/i, '');

  // Strip study symbols like ~
  cleaned = cleaned.replace(/~/g, '');

  // Normalize smart quotes and apostrophes to standard ASCII
  cleaned = cleaned.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');

  // Strip Chinese Hanzi characters & CJK symbols from TTS text
  cleaned = cleaned.replace(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/g, '');

  // Clean extra spaces and punctuation left over
  cleaned = cleaned.replace(/\s+/g, ' ').trim();
  return cleaned;
}

/**
 * Removes Chinese Hanzi characters (Unicode ranges: CJK Unified Ideographs & symbols) and cleans punctuation
 */
export function removeChineseCharacters(text) {
  if (!text || typeof text !== 'string') return '';
  let cleaned = text.replace(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/g, '');
  cleaned = cleaned.replace(/\s*,\s*/g, ', ');
  cleaned = cleaned.replace(/,\s*,+/g, ', ');
  cleaned = cleaned.replace(/\s+/g, ' ').trim();
  cleaned = cleaned.replace(/^[,\s]+/, '').replace(/[,\s]+$/, '');
  return cleaned;
}

export const cleanChineseText = removeChineseCharacters;

export const parseCardContent = parseCardTerm;

