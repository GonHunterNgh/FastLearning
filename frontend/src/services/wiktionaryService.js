import { lookupDictionary, saveCustomWord } from './dictionaryService.js';

const SKIP_SECTIONS = new Set([
  'từ nguyên',
  'tham khảo',
  'cách phát âm',
  'cách dùng',
  'chia động từ',
  'từ phái sinh',
  'dịch',
  'từ đồng nghĩa',
  'trái nghĩa',
  'từ liên quan',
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

function isHeadwordLine(line, word) {
  if (!word) return false;
  const s = line.trim().toLowerCase();
  const w = word.toLowerCase();
  return s === w || s.startsWith(w + ' ') || s.startsWith(w + '/') || s.startsWith(w + '\t') || s.startsWith(w + '(');
}

export function isValidDefinition(def) {
  if (!def || typeof def !== 'string') return false;
  const s = def.trim();
  if (s.length < 2) return false;
  // Bỏ các định nghĩa bị cụt lửng dạng kết thúc bằng "..." hoặc "…"
  if (/\.{2,}$|…$/.test(s)) return false;
  // Bỏ các cụm bị cụt bắt đầu bằng "to ..." hoặc "a state of..."
  if (/^(?:to\s+[a-z]+(?:\s+[a-z]+)*\s*\.{2,}|a\s+state\s+of\s*\.{2,})/i.test(s)) return false;
  return true;
}

function parseSenses(englishText, cleanWord) {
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

    if (isHeadwordLine(line, cleanWord)) continue;

    const definition = stripLeadingNotes(stripLeadingMarks(line));
    if (!definition || !isValidDefinition(definition)) continue;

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

    const senses = parseSenses(englishText, cleanWord);

    // Prioritize a sense that has an example if one exists, otherwise pick the first sense
    const primaryWithExample = senses.find((s) => s.example && s.example.trim());
    const primarySense = primaryWithExample || senses[0] || null;

    // Fallback: If primary sense has no example, try Free Dictionary API
    if (primarySense && !primarySense.example) {
      try {
        const dict = await lookupDictionary(cleanWord);
        if (dict?.primaryExample) {
          primarySense.example = dict.primaryExample;
        }
      } catch (e) {
        // ignore fallback error
      }
    }

    saveCustomWord(cleanWord);

    return {
      word: cleanWord,
      ipa,
      senses,
      primarySense,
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
