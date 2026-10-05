import { lookupDictionary, saveCustomWord } from './dictionaryService.js';

const SKIP_SECTIONS = new Set([
  'từ nguyên',
  'tham khảo',
  'cách phát âm',
  'cách dùng',
]);

const POS_MAP = {
  'danh từ': 'n',
  'ngoại động từ': 'v',
  'nội động từ': 'v',
  'động từ': 'v',
  'tính từ': 'adj',
  'trạng từ': 'adv',
  'giới từ': 'prep',
  'liên từ': 'conj',
  'đại từ': 'pron',
  'thán từ': 'interj',
  'mạo từ': 'art',
  'quán từ': 'art',
  'hạn định từ': 'det',
  'số từ': 'num',
  'trợ từ': 'part',
};

function extractEnglishText(extract) {
  const text = extract || '';
  const hasLanguageSection = /^==\s*[^=\n].*==\s*$/m.test(text);
  if (!hasLanguageSection) return text;

  const match = /^==\s*Tiếng Anh\s*==\s*$/im.exec(text);
  if (!match) return '';

  const rest = text.slice(match.index + match[0].length);
  const next = rest.search(/^==\s*[^=\n]/m);
  return next === -1 ? rest : rest.slice(0, next);
}

function isExampleLine(line) {
  return line.includes('—') || line.includes(' - ');
}

function stripLeadingMarks(line) {
  let s = line.trim();
  s = s.replace(/^(?:[\*#•]+\s*)+/, '');
  s = s.replace(/^\d+[.)]\s*/, '');
  s = s.replace(/^[\-–]\s+/, '');
  return s.trim();
}

function stripLeadingNotes(line) {
  let s = line;
  while (/^\([^)]*\)\s*/.test(s)) {
    s = s.replace(/^\([^)]*\)\s*/, '');
  }
  return s.trim();
}

function splitExample(line) {
  const s = stripLeadingNotes(stripLeadingMarks(line));
  let idx = s.indexOf('—');
  let sepLen = 1;
  if (idx === -1) {
    idx = s.indexOf(' - ');
    sepLen = 3;
  }
  if (idx === -1) return { en: s, vi: '' };
  return {
    en: s.slice(0, idx).trim(),
    vi: s.slice(idx + sepLen).trim(),
  };
}

function parseSenses(englishText) {
  const senses = [];
  let currentPos = '';
  let currentDef = null;
  let inSkip = false;

  for (const rawLine of englishText.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;

    const heading = line.match(/^(={3,})\s*(.+?)\s*\1\s*$/);
    if (heading) {
      const title = heading[2].trim().toLowerCase();
      if (SKIP_SECTIONS.has(title)) {
        inSkip = true;
        currentPos = '';
        currentDef = null;
        continue;
      }
      inSkip = false;
      currentPos = POS_MAP[title] || '';
      currentDef = null;
      continue;
    }

    if (inSkip || !currentPos) continue;
    if (/^==/.test(line)) continue;

    if (isExampleLine(line)) {
      if (!currentDef) continue;
      const { en, vi } = splitExample(line);
      if (en && !currentDef.example) {
        currentDef.example = en;
        currentDef.example_vi = vi;
      }
      continue;
    }

    const definition = stripLeadingNotes(stripLeadingMarks(line));
    if (!definition) continue;

    currentDef = {
      id: 'sense-' + senses.length,
      pos: currentPos,
      definition,
      example: '',
      example_vi: '',
    };
    senses.push(currentDef);
  }

  return senses;
}

/**
 * Look up a word on Vietnamese Wiktionary and pair Vietnamese senses
 * with English examples. Returns null when the word is empty or the request fails.
 */
export async function lookupWiktionary(word) {
  const cleanWord = (word || '').split('\n')[0].replace(/\([^)]*\)/g, '').trim().toLowerCase();
  if (!cleanWord) return null;

  try {
    const url = `https://vi.wiktionary.org/w/api.php?action=query&titles=${encodeURIComponent(cleanWord)}&prop=extracts&explaintext=1&format=json&origin=*`;
    const resp = await fetch(url);
    if (!resp.ok) {
      throw new Error(`Wiktionary API error: ${resp.status}`);
    }

    const data = await resp.json();
    const pages = data?.query?.pages || {};
    const page = Object.values(pages)[0] || {};
    const englishText = extractEnglishText(page.extract || '');

    const ipaMatch = englishText.match(/IPA(?:[^\n:]*):\s*\/([^\/]+)\//);
    const ipa = ipaMatch ? `/${ipaMatch[1]}/` : '';

    const senses = parseSenses(englishText);

    if (senses.length > 0 && !senses[0].example) {
      const dict = await lookupDictionary(cleanWord);
      if (dict?.primaryExample) {
        senses[0].example = dict.primaryExample;
      }
    }

    saveCustomWord(cleanWord);

    return {
      word: cleanWord,
      ipa,
      senses,
      primarySense: senses[0] || null,
      definitions: senses.map((sense) => sense.definition).filter(Boolean),
      examples: senses
        .filter((sense) => sense.example)
        .map((sense) => ({ en: sense.example, vi: sense.example_vi || '' })),
    };
  } catch (err) {
    console.warn('Wiktionary lookup failed:', err);
    return null;
  }
}
