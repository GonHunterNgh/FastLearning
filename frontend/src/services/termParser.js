const POS_MAP = [
  { pattern: /\((?:n[,\/]\s*v|v[,\/]\s*n|noun[,\/]\s*verb|verb[,\/]\s*noun)\)/i, tag: 'n, v', label: 'danh / động từ', full: 'noun & verb' },
  { pattern: /\((?:prep[,\/]\s*adv|adv[,\/]\s*prep)\)/i, tag: 'prep, adv', label: 'giới / trạng từ', full: 'preposition & adverb' },
  { pattern: /\((?:art|mạo từ)\)/i, tag: 'art', label: 'mạo từ', full: 'article' },
  { pattern: /\((?:det|từ hạn định)\)/i, tag: 'det', label: 'từ hạn định', full: 'determiner' },
  { pattern: /\((?:mod|modal)\)/i, tag: 'mod', label: 'động từ khuyết thiếu', full: 'modal verb' },
  { pattern: /\((?:num|số từ)\)/i, tag: 'num', label: 'số từ', full: 'number' },
  { pattern: /\((?:ord|số thứ tự)\)/i, tag: 'ord', label: 'số thứ tự', full: 'ordinal number' },
  { pattern: /\((?:n|n\.|noun)\)/i, tag: 'n', label: 'danh từ', full: 'noun' },
  { pattern: /\((?:v|v\.|verb)\)/i, tag: 'v', label: 'động từ', full: 'verb' },
  { pattern: /\((?:adj|adj\.|a|adjective)\)/i, tag: 'adj', label: 'tính từ', full: 'adjective' },
  { pattern: /\((?:adv|adv\.|adverb)\)/i, tag: 'adv', label: 'trạng từ', full: 'adverb' },
  { pattern: /\((?:prep|prep\.|preposition)\)/i, tag: 'prep', label: 'giới từ', full: 'preposition' },
  { pattern: /\((?:conj|conj\.|conjunction)\)/i, tag: 'conj', label: 'liên từ', full: 'conjunction' },
  { pattern: /\((?:pron|pron\.|pronoun)\)/i, tag: 'pron', label: 'đại từ', full: 'pronoun' },
  { pattern: /\((?:phr\s*v|phrasal\s*verb)\)/i, tag: 'phr v', label: 'cụm động từ', full: 'phrasal verb' },
  { pattern: /\((?:phr\.|phr|phrase|cụm\s*từ)\)/i, tag: 'phr', label: 'cụm từ', full: 'phrase' },
  { pattern: /\((?:idiom)\)/i, tag: 'idiom', label: 'thành ngữ', full: 'idiom' },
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

  // Normalize HTML breaks into newlines first
  const normalized = rawTerm
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(?:div|p)[^>]*>/gi, '\n')
    .trim();

  let primary = normalized;
  let exampleText = '';

  // 1a. Extract bracketed inline IPA e.g. [fəˈnɑməˌnɑn] or [/əkˈwɑtɪk/]
  let inlineIpa = '';
  const bracketMatch = normalized.match(/\[([a-zA-Z0-9ˈˌːθðʃʒŋæɑɔəɛɪʊʌ\s\.\,\-\'\/\:]+)\]/);
  if (bracketMatch) {
    const candidate = bracketMatch[1].trim();
    const isPosTag = /^(?:n|v|adj|adv|prep|conj|pron|phr|noun|verb|adjective|adverb)$/i.test(candidate.toLowerCase());
    if (!isPosTag) {
      inlineIpa = '/' + candidate.replace(/^\/+|\/+$/g, '').trim() + '/';
      primary = primary.replace(bracketMatch[0], '').replace(/\s+/g, ' ').trim();
    }
  }

  // 1. Primary check: check if there are newlines (Quizlet standard delimiter for term vs example)
  if (normalized.includes('\n')) {
    const lines = normalized.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    primary = lines[0] || '';
    if (bracketMatch && primary.includes(bracketMatch[0])) {
      primary = primary.replace(bracketMatch[0], '').replace(/\s+/g, ' ').trim();
    }
    exampleText = lines.slice(1).join(' ');
  } else {
    // 2. Check for quote-enclosed example sentence: e.g. 'balance (n) "I checked my bank balance online."'
    const quoteMatch = primary.match(/^(.+?)\s+["“\u201c](.+?)["”\u201d]?$/);
    if (quoteMatch && quoteMatch[2].trim().split(/\s+/).length >= 3) {
      primary = quoteMatch[1].trim();
      exampleText = quoteMatch[2].trim();
    } else {
      // 3. Check if a single line contains word + POS followed by a capitalized sentence
      // e.g., "conversion (n) The conversion of sunlight into energy is how solar panels work."
      const posInlineMatch = primary.match(
        /^([a-zA-Z0-9\s\-']+\s*\([a-zA-Z\s,./]+\))\s+([A-Z][^.?!]*[.?!]?.*)$/
      );
      if (posInlineMatch) {
        primary = posInlineMatch[1].trim();
        exampleText = posInlineMatch[2].trim();
      } else {
      // 3. Check for repeated phrase at start of sentence (phrase can be multi-word, e.g. "at present"):
      // e.g., "at present At present, we don't have any available rooms."
      const words = primary.split(/\s+/);
      let foundRepeat = false;
      for (let len = 1; len <= Math.min(5, Math.floor(words.length / 2)); len++) {
        const phrase1 = words.slice(0, len).join(' ');
        const phrase2 = words.slice(len, len * 2).join(' ');
        if (phrase1.toLowerCase() === phrase2.toLowerCase()) {
          primary = phrase1;
          exampleText = words.slice(len).join(' ');
          foundRepeat = true;
          break;
        }
      }

      // 4. Check for term without POS followed by a full capitalized sentence with punctuation:
      // e.g., "at all He didn't help me at all."
      if (!foundRepeat) {
        const sentenceMatch = primary.match(
          /^([a-zA-Z0-9\s\-']+?)\s+([A-Z][a-zA-Z0-9\s\-',;:"'()’“”]+[.?!]['"”’]?)$/
        );
        if (sentenceMatch) {
          const termWords = sentenceMatch[1].trim().split(/\s+/);
          const sentWords = sentenceMatch[2].trim().split(/\s+/);
          // Term must be a concise phrase (<= 5 words) and sentence must be at least 3 words
          if (termWords.length >= 1 && termWords.length <= 5 && sentWords.length >= 3) {
            primary = sentenceMatch[1].trim();
            exampleText = sentenceMatch[2].trim();
          }
        }
      }
    }
  }
}

  // 5. Extract Part of Speech (POS) from primary
  let pos = null;
  let cleanWord = primary;

  for (const item of POS_MAP) {
    if (item.pattern.test(primary)) {
      pos = { tag: item.tag, label: item.label, full: item.full };
      cleanWord = primary.replace(item.pattern, '').trim();
      break;
    }
  }

  // Strip phonetic transcription enclosed in slashes or brackets
  cleanWord = cleanWord.replace(/\[[^\]]*\]/g, '').replace(/\/[^\/\n]+\//g, '').replace(/\s+/g, ' ').trim();

  return {
    original: rawTerm.trim(),
    cleanWord,
    pos,
    exampleText,
    inlineIpa,
  };
}

/**
 * Cleans string before sending to Azure TTS so it doesn't read out "(n)" or "(v)"
 */
export function cleanTextForTTS(text, options = {}) {
  if (!text) return '';
  let cleaned = text.trim();

  // If text contains newlines or HTML breaks, take only the headword/first line unless preserveNewlines is set
  cleaned = cleaned.replace(/<br\s*\/?>/gi, '\n');
  if (cleaned.includes('\n')) {
    if (options && options.preserveNewlines) {
      cleaned = cleaned.replace(/\r?\n+/g, ' ').trim();
    } else {
      cleaned = cleaned.split(/\r?\n/)[0].trim();
    }
  }

  // Strip POS like (n), (v), (adj), (noun), (verb)...
  for (const item of POS_MAP) {
    cleaned = cleaned.replace(item.pattern, '');
  }

  // Strip closed parentheses and brackets
  cleaned = cleaned.replace(/\([^)]*\)/g, '').replace(/\[[^\]]*\]/g, '');

  // Strip phonetic transcription enclosed in slashes: e.g. "/ˌser.ənˈdɪp.ə.ti/"
  cleaned = cleaned.replace(/\/[^\/\n]+\//g, '');

  // Strip unclosed parentheses and brackets at end of string: e.g. "abandon (v", "adapt [adj"
  cleaned = cleaned.replace(/\s*\([a-zA-Z0-9\s.,\-_/]*$/, '').replace(/\s*\[[a-zA-Z0-9\s.,\-_/]*$/, '');

  // Strip hyphen/colon/comma POS suffixes: e.g. "abandon - v", "abandon, n.", "adapt: v"
  cleaned = cleaned.replace(/\s*[-:,/]\s*(?:n|v|adj|adv|prep|conj|pron|phr\s*v|idiom)\.?\s*$/i, '');

  // Strip study symbols like ~
  cleaned = cleaned.replace(/~/g, '');

  // Expand dictionary abbreviations to full words so TTS reads naturally:
  // sth -> something, sb -> somebody, s.o. -> someone (never bare "so": real word)
  cleaned = cleaned
    .replace(/\bs\.o\.?/gi, 'someone')
    .replace(/\bs\.t\.?/gi, 'something')
    .replace(/\bsth\b\.?/gi, 'something')
    .replace(/\bsb\b\.?/gi, 'somebody');

  // Normalize smart quotes and apostrophes to standard ASCII
  cleaned = cleaned.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');

  // Strip Chinese Hanzi characters & CJK symbols from TTS text
  cleaned = cleaned.replace(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/g, '');

  // Clean extra spaces and punctuation left over
  cleaned = cleaned.replace(/\s+/g, ' ').trim();
  return cleaned;
}

/**
 * Cleans example sentence for TTS while preserving multi-line sentences
 */
export function cleanExampleForTTS(text) {
  return cleanTextForTTS(text, { preserveNewlines: true });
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

export function parseDefinitionContent(rawDef, term = '') {
  if (!rawDef || typeof rawDef !== 'string') {
    return { cleanDef: '', pos: null, ipa: null, exampleText: '', exampleVi: '' };
  }

  let text = rawDef.trim();

  // 1. Extract POS
  let extractedPos = null;
  for (const item of POS_MAP) {
    const m = text.match(item.pattern);
    if (m) {
      extractedPos = { tag: item.tag, label: item.label, full: item.full };
      text = text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length);
      break;
    }
  }

  // 2. Extract IPA: /.../ or /.../ hoặc /.../
  let extractedIpa = null;
  const ipaMatch = text.match(/\/(?:[^\/]+)\/(?:\s*(?:hoặc|or|,)\s*\/(?:[^\/]+)\/)*/);
  if (ipaMatch) {
    extractedIpa = ipaMatch[0].trim();
    text = text.slice(0, ipaMatch.index) + ' ' + text.slice(ipaMatch.index + ipaMatch[0].length);
  }

  // 3. Check for example split
  let exEn = '';
  let exVi = '';
  let cleanDef = '';

  const parts = text.split(/\|\s*v[íi]\s*dụ\s*:\s*|v[íi]\s*dụ\s*:\s*|\|\s*example\s*:\s*/i);
  if (parts.length > 1) {
    const leftPart = parts[0].trim();
    const rawEx = parts[1].trim();
    const leftCleaned = leftPart.replace(/\s+/g, ' ').replace(/^[;,|\-\s]+|[;,|\-\s]+$/g, '');

    const enSentMatch = rawEx.match(/([A-Z0-9"'“‘].*?[.?!]['"”’]?)/);
    if (!leftCleaned && enSentMatch) {
      const enStart = enSentMatch.index;
      cleanDef = rawEx.slice(0, enStart).trim().replace(/^[;,|\-\s…]+|[;,|\-\s…]+$/g, '');
      exEn = enSentMatch[1].trim();
      exVi = rawEx.slice(enStart + enSentMatch[0].length).trim();
    } else if (enSentMatch) {
      cleanDef = leftCleaned;
      exEn = enSentMatch[1].trim();
      exVi = rawEx.slice(enSentMatch.index + enSentMatch[0].length).trim();
    } else {
      cleanDef = leftCleaned;
      exEn = rawEx;
    }
  } else {
    const enSentMatch = text.match(/([A-Z][a-zA-Z0-9\s,;'\-_!?–—"'’“”]+\b[.?!]['"”’]?)/);
    if (enSentMatch) {
      cleanDef = text.slice(0, enSentMatch.index).trim().replace(/^[;,|\-\s]+|[;,|\-\s]+$/g, '');
      exEn = enSentMatch[1].trim();
      exVi = text.slice(enSentMatch.index + enSentMatch[0].length).trim();
    } else {
      cleanDef = text.trim().replace(/^[;,|\-\s]+|[;,|\-\s]+$/g, '');
    }
  }

  cleanDef = cleanDef.replace(/\s+/g, ' ').replace(/^[;,|\-\s]+|[;,|\-\s]+$/g, '');
  if (!cleanDef && term) {
    cleanDef = term;
  }

  return {
    cleanDef,
    pos: extractedPos,
    ipa: extractedIpa,
    exampleText: exEn,
    exampleVi: exVi,
  };
}

export const cleanChineseText = removeChineseCharacters;

export const parseCardContent = parseCardTerm;

/**
 * Normalizes a raw POS tag/string (e.g. 'n', 'v', 'adj', '(n)') into a structured POS object
 * { tag: 'n', label: 'danh từ', full: 'noun' } for badge display across all study modes.
 */
export function resolvePos(posInput) {
  if (!posInput) return null;
  if (typeof posInput === 'object' && posInput.tag) {
    return posInput;
  }
  if (typeof posInput !== 'string') return null;
  const clean = posInput.trim().toLowerCase().replace(/[()]/g, '');
  if (!clean || clean === 'other' || clean === 'khác') return null;

  // Direct match in POS_MAP tags or labels
  const found = POS_MAP.find(
    (item) => item.tag.toLowerCase() === clean || item.label.toLowerCase() === clean
  );
  if (found) {
    return { tag: found.tag, label: found.label, full: found.full };
  }

  // Regex pattern match e.g. "(n)" or "noun"
  const parenStr = `(${clean})`;
  const match = POS_MAP.find((item) => item.pattern.test(parenStr) || item.pattern.test(`(${posInput.trim()})`));
  if (match) {
    return { tag: match.tag, label: match.label, full: match.full };
  }

  return { tag: clean, label: clean, full: clean };
}

/**
 * Sanitizes an IPA transcription string so it never contains full sentences.
 * If the IPA string contains more words than the target headword, it slices
 * down to the exact number of words in the headword.
 */
export function sanitizeDisplayIpa(rawIpa, word) {
  if (!rawIpa || typeof rawIpa !== 'string') return '';
  const trimmed = rawIpa.trim();
  if (!trimmed) return '';
  if (!word || typeof word !== 'string') return trimmed;

  const cleanWord = word.split(/\r?\n/)[0].replace(/\([^)]*\)/g, '').trim();
  if (!cleanWord) return trimmed;
  const wordTokens = cleanWord.split(/\s+/).filter(Boolean);
  if (wordTokens.length === 0) return trimmed;

  const inner = trimmed.replace(/^\/|\/$/g, '').trim();
  const ipaWords = inner.split(/\s+/).filter(Boolean);

  // If IPA has strictly more words than the headword, take only the headword's IPA count
  if (ipaWords.length > wordTokens.length) {
    return `/${ipaWords.slice(0, wordTokens.length).join(' ')}/`;
  }
  return trimmed;
}

